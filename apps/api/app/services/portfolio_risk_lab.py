"""Dated constant-weight daily risk. Strictly reuses the existing portfolio batch."""
from datetime import UTC, datetime
from math import fsum, isfinite, sqrt
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.schemas.workspace import RiskExposure, RiskSample
from app.services.equity_sessions import scheduled_equity_holiday


class LastGoodBatch(dict):
    """Per-reader cache fallback. Keep legacy valuation and never alter shared bars."""


def _closes(bars, ticker, market, now, calendar):
    meta = getattr(bars, "meta", {})
    if (meta.get("symbol") != ticker or meta.get("dataGranularity") != "1d"
            or not 2 <= len(bars) <= 370):
        return None
    currency = meta.get("currency")
    zone = meta.get("exchangeTimezoneName")
    venue = meta.get("exchangeName")
    if market == "FX":
        if (currency != "CAD" or meta.get("instrumentType") != "CURRENCY"
                or venue != "CCY" or zone != "Europe/London"):
            return None
    else:
        if meta.get("instrumentType") not in ("EQUITY", "ETF"):
            return None
        if market == "CA":
            if (not ticker.endswith((".TO", ".V", ".CN", ".NE")) or
                    venue != {"TO": "TOR", "V": "VAN", "CN": "CNQ", "NE": "NEO"}[ticker.rsplit(".", 1)[1]] or zone != "America/Toronto"):
                return None
        elif market == "US":
            if (venue not in ("NMS", "NYQ", "NGM", "NCM", "ASE", "PCX", "BTS")
                    or zone != "America/New_York" or currency != "USD"):
                return None
        else:
            return None
        if currency not in ("CAD", "USD"):
            return None
    tz = ZoneInfo(zone)
    today = now.astimezone(tz).date()
    # Most positions share identical exchange timestamps. Bound reuse to this
    # single analysis and time zone; never retain a portfolio across requests.
    sessions = calendar.setdefault(zone, {})
    values = {}
    for bar in bars:
        if bar.fallback:
            return None
        day = sessions.get(bar.time)
        if day is None:
            day = sessions[bar.time] = datetime.fromtimestamp(bar.time, tz).date()
        if day > today or day in values:
            return None
        if day < today and day.weekday() < 5 and (today - day).days <= 366:
            if not isfinite(bar.close) or not 0 < bar.close <= 1e12:
                return None
            # Never use a bar on a documented equity closure. London FX is a
            # separate series and must still match both eligible endpoints.
            if market != "FX" and scheduled_equity_holiday(venue, day):
                continue
            values[day] = bar.close
    return (currency, values) if len(values) >= 2 else None


def risk_sample(request, tickers, histories, drivers, *, demo=False, now=None, position_quotes=None):
    now = now or datetime.now(UTC)
    state = RiskSample(expected=len(request.positions) + request._risk_exclusions)

    def unavailable(reason):
        return state.model_copy(update={"reason": reason})

    if demo:
        return unavailable("demo")
    if (request._risk_exclusions or not request.positions or
            len(set(tickers.values())) != len(request.positions)):
        return unavailable("scope")
    if isinstance(histories, LastGoodBatch):
        return unavailable("history")
    sources = []
    calendar = {}
    try:
        for p in request.positions:
            ticker = tickers[p.symbol]
            series = _closes(histories.get(ticker), ticker, p.market, now, calendar)
            if series:
                # A converted quote's display currency is not the listing currency.
                quote = position_quotes.get(p.symbol) if position_quotes else None
                if quote is not None and (quote.native_currency or quote.currency) != series[0]:
                    continue
                sources.append((ticker, p.quantity, *series))
        state.covered = len(sources)
        if state.covered != state.expected:
            return unavailable("history")
        state.fx = any(ccy != request.base_currency for _, _, ccy, _ in sources)
        rates = None
        if state.fx:
            if isinstance(drivers, LastGoodBatch):
                return unavailable("fx")
            fx = _closes(drivers.get("CAD=X"), "CAD=X", "FX", now, calendar)
            if not fx:
                return unavailable("fx")
            rates = fx[1]
        ends = {max(prices) for _, _, _, prices in sources}
        end = max(ends)
        if len(ends) != 1 or (now.date() - end).days > 7:
            return unavailable("dates")
        if rates is not None and end not in rates:
            return unavailable("fx")
        common = set.intersection(*(set(prices) for _, _, _, prices in sources))
        if rates is not None:
            common.intersection_update(rates)
        days = sorted(common)
        # No forward fill. Even holidays are skipped conservatively. Friday to
        # Monday counts as one observation, never bridge a missing weekday.
        intervals = [(a, b) for a, b in zip(days, days[1:])
                     if (b - a).days == (3 if a.weekday() == 4 else 1)]
        state.observations = n = len(intervals)
        state.end = end.isoformat()
        if not intervals or intervals[-1][1] != end:
            return unavailable("dates")
        state.start = intervals[0][0].isoformat()
        if n < 60:
            return unavailable("short")
        values, columns = [], []
        for _, quantity, ccy, prices in sources:
            if ccy != request.base_currency:
                prices = {d: prices[d] * rates[d] if ccy == "USD" else prices[d] / rates[d]
                          for d in days}
            values.append(quantity * prices[end])
            columns.append([prices[b] / prices[a] - 1 for a, b in intervals])
        capital = fsum(values)
        if not isfinite(capital) or not 0 < capital <= 1e15:
            return unavailable("history")
        weights = [v / capital for v in values]
        # Var(w'X) = w'Σw. Cov(X_i, w'X) gives exact Euler contributions in
        # O(positions × sessions), without publishing a square matrix.
        portfolio = [fsum(w * x for w, x in zip(weights, row)) for row in zip(*columns)]
        mean = fsum(portfolio) / n
        residuals = [r - mean for r in portfolio]
        ss = fsum(x * x for x in residuals)
        exposures = []
        for (ticker, _, ccy, _), w, series in zip(sources, weights, columns):
            m = fsum(series) / n
            cov = fsum((x - m) * y for x, y in zip(series, residuals))
            exposures.append(RiskExposure(
                ticker=ticker, currency=ccy, weight=w, daily_mean=m,
                daily_sigma=sqrt(fsum((x - m)**2 for x in series) / (n - 1)),
                variance_share=w * cov / ss if ss else None,
            ))
        sigma = sqrt(ss / (n - 1))
        if not all(isfinite(x) for x in [mean, sigma, *(e.variance_share for e in exposures if ss)]):
            return unavailable("history")
        return state.model_copy(update=dict(
            capital=capital, daily_mean=mean, daily_sigma=sigma, exposures=exposures,
        ))
    except (ArithmeticError, AttributeError, ValueError, TypeError, KeyError, OSError, ZoneInfoNotFoundError):
        # Unsupported metadata or arithmetic must not take down legacy valuations.
        return unavailable("history")
