"""Descriptive, equal-count participation of the basket followed by Anatole only."""
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from math import fsum, isfinite, sqrt
from sys import float_info
from statistics import stdev
from time import monotonic
from typing import Literal

from pydantic import BaseModel

from app.core.config import settings
from app.services.cockpit import _canonical_symbol, cockpit_service
from app.services.equity_sessions import EASTERN, equity_window
from app.services.market_data import market_data_service
from app.services.tsx_composite_universe import XIC_UNIVERSE_SOURCE, tsx_composite_universe_service

MIN_COVERAGE = 95  # Operational publication rule, not a calibrated confidence level.
FLAT_PCT = 0.001  # Same unrounded change_percent convention as Cockpit.


class Disabled(BaseModel):
    disabled: Literal[True] = True


class Window(BaseModel):
    start: date | None = None
    session: date
    closed: bool
    valid: int
    requested: int
    score: float | None = None
    advancers: int | None = None
    decliners: int | None = None
    unchanged: int | None = None
    realized_volatility_pct: float | None = None
    volatility_valid: int | None = None


class Participation(BaseModel):
    generated_at: datetime
    expires_at: datetime
    refresh_after_seconds: int = 30
    demo: bool = False
    three_months: Window | None = None
    four_weeks: Window | None = None
    day: Window | None = None
    source: str


def _window(requested, changes, session, closed, start=None) -> Window:
    valid = len(changes)
    result = Window(start=start, session=session, closed=closed, valid=valid, requested=requested)
    if valid * 100 >= MIN_COVERAGE * requested and valid:
        up = sum(v > FLAT_PCT for v in changes)
        down = sum(v < -FLAT_PCT for v in changes)
        flat = valid - up - down
        result.advancers, result.decliners, result.unchanged = up, down, flat
        result.score = 100 * (up + 0.5 * flat) / valid
    return result


def completed_closes(now: datetime, sessions: Literal[20, 60] = 20) -> tuple[datetime, ...]:
    """Return n + 1 exact TSX boundaries, skipping today's still-open session."""
    ends = []
    cursor = now
    for _ in range(sessions + 2):
        state, start, end = equity_window("TSX", cursor)
        if start is None or end is None:
            break
        if state == "closed" and end <= now:
            ends.append(end)
            if len(ends) == sessions + 1:
                return tuple(reversed(ends))
        cursor = start - timedelta(seconds=1)
    return ()


@dataclass(frozen=True)
class ReviewSeries:
    """Local review only. Calendar, reported actions and adjusted basis must agree."""
    ticker: str
    currency: str
    # Pairs of scheduled close instant and price on a common adjusted basis.
    closes: tuple[tuple[datetime, float], ...]
    confirmed_at: datetime
    verified_actions: bool
    complete: bool
    basis: str
    fallback: bool = False


def four_weeks(expected: set[str], now: datetime, fixtures: dict[str, ReviewSeries]) -> Window | None:
    return _period(expected, completed_closes(now), now, fixtures)


def _period(expected, ends, now, fixtures, *, cohort=None) -> Window | None:
    if not ends:
        return None
    changes = []
    paths = {}
    for key in sorted(expected):
        series = fixtures.get(key)
        if (series is None or series.ticker != key.replace(".", "-") + ".TO"
                or series.currency != "CAD" or series.basis != "adjusted-close" or series.fallback
                or series.verified_actions is not True or series.complete is not True
                or series.confirmed_at.tzinfo is None or not ends[-1] <= series.confirmed_at <= now
                or tuple(t for t, _ in series.closes) != ends
                or not all(_positive(v) for _, v in series.closes)):
            continue
        prices = [v for _, v in series.closes]
        moves = [(b - a) / a for a, b in zip(prices, prices[1:])]
        if not all(isfinite(v) and v > -1 for v in moves):
            continue
        paths[key] = moves
        first, last = prices[0], prices[-1]
        # Classify without rounding even exactly at +/- 0.001 percent.
        begin, finish = Decimal(str(first)), Decimal(str(last))
        delta = (finish - begin) * 100_000
        changes.append(1 if delta > begin else -1 if delta < -begin else 0)
    result = _window(len(expected), changes, ends[-1].date(), True, ends[0].date())
    # Fixed membership for every return within this horizon. Equal weight reset
    # each day. Participation uses only the endpoints and never this statistic.
    if result.score is not None:
        if cohort is None:
            cohort = paths.keys()
        if not cohort or not paths.keys() >= cohort:
            return result
        try:
            daily = [fsum(column) / len(cohort) for column in zip(*(paths[k] for k in cohort))]
            vol = 100 * sqrt(252) * stdev(daily)
            if isfinite(vol):
                result.realized_volatility_pct = vol
                result.volatility_valid = len(cohort)
        except OverflowError:
            pass
    return result


def _positive(value):
    return type(value) in (int, float) and 0 < value <= float_info.max


def _chart_series(symbol, chart, stored, ends):
    """Inspect only the existing 3mo/1d response. No synthesis from unadjusted bars."""
    meta = chart["meta"]
    if (chart.get("_fallback") or chart.get("fallback") or chart.get("carried")
            or meta["symbol"] != symbol or meta["exchangeName"] != "TOR"
            or meta["instrumentType"] != "EQUITY" or meta["currency"] != "CAD"
            or meta["exchangeTimezoneName"] != "America/Toronto"
            or meta["range"] != "3mo" or meta["dataGranularity"] != "1d"):
        return None
    days = {end.date(): end for end in ends}
    start, finish = ends[0].date(), ends[-1].date()
    market = meta["regularMarketTime"]
    if not _positive(market) or not ends[-1].timestamp() <= market <= stored.timestamp() + 60:
        return None
    if stored < ends[-1] + timedelta(hours=1):
        return None
    stamps = chart["timestamp"]
    selected = {}
    later = False
    previous = 0
    for i, ts in enumerate(stamps):
        if not _positive(ts) or not previous < ts <= stored.timestamp():
            return None
        previous = ts
        stamp = datetime.fromtimestamp(ts, EASTERN)
        day = stamp.date()
        if day > finish:
            # Intraday bars can establish chronology but can never enter a return.
            state, opened, closed = equity_window("TSX", stamp)
            if not opened or not closed or opened.date() != day or not opened <= stamp <= closed:
                return None
            later = True
        elif day >= start:
            if day in selected or day not in days or not stamp.replace(
                hour=9, minute=30, second=0, microsecond=0
            ) <= stamp <= days[day]:
                return None
            selected[day] = i
    if selected.keys() != days.keys():
        return None
    if not later and not (datetime.fromtimestamp(market, EASTERN).date() == finish
                          and stored.astimezone(EASTERN).date() > finish):
        return None
    indicators = chart["indicators"]
    raw = indicators["quote"][0]
    adj = indicators["adjclose"][0]["adjclose"]
    if len(adj) != len(stamps):
        return None
    for i in selected.values():
        if not _positive(adj[i]) or not all(_positive(raw[k][i]) for k in ("open", "high", "low", "close")):
            return None
        volume = raw["volume"][i]
        if type(volume) not in (float, int) or not isfinite(volume) or volume < 0:
            return None

    # The chart request specifies div,splits. Reject splits and unexplained
    # adjustment-factor jumps. This is source consistency, not certification
    # against an independent record of corporate actions.
    events = chart.get("events", {})
    if not isinstance(events, dict) or any(v for k, v in events.items() if k != "dividends"):
        return None
    dividends = {}
    for event in events.get("dividends", {}).values():
        if not _positive(event["date"]):
            return None
        day = datetime.fromtimestamp(event["date"], EASTERN).date()
        if start < day <= finish:
            if (day not in days or day in dividends or event.get("currency", "CAD") != "CAD"
                    or not _positive(event["amount"])):
                return None
            dividends[day] = event["amount"]
    prev = selected[start]
    for end in ends[1:]:
        i = selected[end.date()]
        expected = 1 - dividends.get(end.date(), 0) / raw["close"][prev]
        factor = (adj[prev] / raw["close"][prev]) / (adj[i] / raw["close"][i])
        # Allow binary32 rounding in the four source prices, not a missing adjustment.
        if not _positive(expected) or not _positive(factor) or abs(factor / expected - 1) > 8 * 2**-23:
            return None
        prev = i
    return ReviewSeries(symbol, "CAD", tuple((end, adj[selected[end.date()]]) for end in ends),
                        stored, True, True, "adjusted-close")


def _history(expected, now, expires):
    # The test-only route reads L1 without touching the loader, remote backend,
    # eviction order or clocks. Keep the daily retention limit and original age.
    yahoo = market_data_service.yahoo
    cache = yahoo._chart_cache
    ttl = min(86400.0, yahoo._cache_policy("3mo", "1d")[1])
    windows = [completed_closes(now, n) for n in (60, 20)]
    data = [{}, {}]
    for key in expected:
        symbol = key.replace(".", "-") + ".TO"
        entry = (symbol, "3mo", "1d")
        age = cache._age(entry, monotonic())
        if age is None or not 0 <= age < ttl:
            continue
        chart = cache.peek(entry, max_age_seconds=ttl)
        if not isinstance(chart, dict):
            continue
        stored = now - timedelta(seconds=age)
        for ends, rows in zip(windows, data):
            if not ends:
                continue
            try:
                series = _chart_series(symbol, chart, stored, ends)
            except (AttributeError, LookupError, ArithmeticError, OSError, TypeError, ValueError):
                continue
            if series:
                rows[key] = series
                expires = min(expires, stored + timedelta(seconds=ttl))
    quarter = _period(expected, windows[0], now, data[0])
    # Preserve each participation denominator. When 60D is available, compare
    # volatility only over the same eligible names, even if more have 20D data.
    if quarter and quarter.score is not None:
        if quarter.valid != len(data[0]):
            quarter.realized_volatility_pct = quarter.volatility_valid = None
        month = _period(expected, windows[1], now, data[1],
                        cohort=data[0].keys() if quarter.volatility_valid else set())
    else:
        month = four_weeks(expected, now, data[1])
    return quarter, month, expires


def participation() -> Participation | Disabled | None:
    # No request-controlled override or privileged production mode. Check before
    # touching either cache, demo state or the clock. A new release is required
    # before any public derived-data access can be enabled.
    if settings.app_env != "test" or settings.local_participation_review is not True:
        return Disabled()
    now = datetime.now(UTC)
    if market_data_service.demo_mode:
        return Participation(demo=True, source="demo", generated_at=now, expires_at=now + timedelta(seconds=30))
    cached = cockpit_service.peek_composite()
    roster = tsx_composite_universe_service.peek_tickers()
    if not cached or not roster:
        return None
    snapshot, ttl = cached
    tickers, roster_ttl = roster
    # Cockpit can substitute today's build date when XIC has no as-of date.
    # Compare first-party dates only when available; never infer historical membership.
    roster_date = tsx_composite_universe_service.as_of
    if roster_date:
        try:
            if roster_date != snapshot.universe_as_of or date.fromisoformat(roster_date) > now.date():
                return None
        except ValueError:
            return None
    expected = {_canonical_symbol(ticker) for ticker in tickers}
    c = snapshot.coverage
    q = snapshot.quality
    generated = snapshot.generated_at
    if (
        snapshot.universe != "S&P/TSX Composite" or snapshot.universe_source != XIC_UNIVERSE_SOURCE
        or not c or not q or q.provenance != "provider" or q.currency != "CAD"
        or q.availability != "available" or generated.tzinfo is None or q.checked_at.tzinfo is None
        or not generated <= q.checked_at <= now
        or len(expected) < 150 or "" in expected or len(expected) != len(tickers)
        or c.requested != len(expected) or c.missing != c.requested - len(snapshot.constituents)
        or c.carried != sum(t.carried for t in snapshot.constituents)
        or c.valid + c.carried != len(snapshot.constituents)
        or (q.fallback and not c.carried)
    ):
        return None

    state, start, end = equity_window("TSX", now)
    if not start or not end or not start <= generated:
        return None
    expires = min(generated + timedelta(seconds=cockpit_service.composite_cache_ttl_seconds),
                  now + timedelta(seconds=min(ttl, roster_ttl)))
    if expires <= now:
        return None
    # Do not retain a reading across an open, a close or the end of calendar coverage.
    if state == "open":
        expires = min(expires, end)
    else:
        next_state, next_start, _ = equity_window("TSX", expires)
        if next_state == "unknown":
            return None
        if next_state == "open" and next_start:
            expires = min(expires, next_start)

    changes = []
    seen: set[str] = set()
    for tile in snapshot.constituents:
        key = _canonical_symbol(tile.symbol)
        if (key in seen or key not in expected or tile.source != "yahoo-public-session"
                or not tile.ticker.endswith(".TO") or _canonical_symbol(tile.ticker) != key):
            return None
        seen.add(key)
        if tile.carried or tile.fallback:
            continue
        if (tile.currency != "CAD" or tile.price <= 0
                or not all(isfinite(v) for v in (tile.price, tile.change, tile.change_percent))):
            continue
        stamp = tile.timestamp
        if stamp.tzinfo is None or not start <= stamp <= min(end, q.checked_at):
            continue
        # Same 30-minute observation guard as market_observation. While closed
        # measure from the actual session end (including early closes).
        deadline = stamp + timedelta(minutes=30)
        if state == "open":
            if deadline <= now:
                continue
            expires = min(expires, deadline)
        elif deadline < end:
            continue
        changes.append(tile.change_percent)

    day = _window(c.requested, changes, start.date(), state == "closed")
    quarter, period, expires = _history(expected, now, expires)
    if not any(w and w.score is not None for w in (day, period, quarter)) or expires <= datetime.now(UTC):
        return None
    return Participation(
        day=day, four_weeks=period, three_months=quarter, generated_at=generated, expires_at=expires,
        source="Cockpit Anatole · BlackRock XIC holdings · Yahoo (delayed)",
    )
