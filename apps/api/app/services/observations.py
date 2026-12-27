"""Market observations. Checking a cache must never re-date a trade."""

from datetime import UTC, datetime
from math import isfinite
from re import fullmatch

from app.schemas.stocks import FxObservation, Observation, Quote
from app.services.equity_sessions import EASTERN as _EASTERN, equity_window
from app.services.fx_observations import currency_unit, review_fx

_TSX = {"TOR", "TORONTO STOCK EXCHANGE", "TSX"}
_TSXV = {"VAN", "TSXV"}
_CA = _TSX | _TSXV | {"CNQ", "NEO", "NEO-L", "CBOE CANADA"}
_US = {"NYQ", "NYSE", "NMS", "NGM", "NCM", "NASDAQ", "PCX", "ASE", "AMEX", "NYSEARCA", "NASDAQGS", "NASDAQGM", "NASDAQCM"}


class ListingConflict(RuntimeError):
    """The provider returned a different listing from the requested one."""


def listing_conflict(symbol: str, exchange: str, returned: str = "") -> bool:
    if returned and returned.upper() != symbol.upper():
        return True
    if symbol.startswith("^") or symbol.endswith(("=F", "=X")):
        return False
    venue = exchange.strip().upper()
    canadian = symbol.endswith((".TO", ".V", ".NE", ".CN"))
    if canadian:
        # Shared trading hours do not make the two Canadian listings interchangeable.
        if (symbol.endswith(".TO") and venue in _TSXV) or (symbol.endswith(".V") and venue in _TSX):
            return True
        return venue in _US or venue in {"LSE", "GER", "FRA", "PAR", "TYO", "HKG", "ASX", "AMS"}
    return venue in _CA or (venue in _US and symbol.endswith(
        (".L", ".DE", ".PA", ".T", ".HK", ".AX", ".AS")
    ))


def market_observation(
    as_of: datetime | None,
    checked: datetime,
    *,
    exchange: str,
    delayed: bool,
    demo: bool,
    fallback: bool,
    currency: str | None,
) -> Observation:
    session, start, end = equity_window(exchange, checked)
    result = Observation(
        as_of=as_of, checked_at=checked, currency=currency or None,
        availability="available" if as_of else "unknown",
        provenance="demo" if demo else "provider",
        fallback=fallback, reason="cache_fallback" if fallback else "demo" if demo else None,
        session=session,
    )
    if as_of is None or as_of.tzinfo is None or as_of > checked or start is None or end is None:
        return result
    # A pre-market or extended-hours tick cannot stand in for a regular print.
    # No elapsed time is charged to a verified close while the market is shut.
    if as_of > end:
        return result
    if as_of < start:
        if (checked - as_of).total_seconds() > 1800:
            result.freshness = "stale"
        return result
    age = ((end if session == "closed" else checked) - as_of).total_seconds()
    result.freshness = "stale" if age > 1800 else "delayed" if delayed or age > 300 else "fresh"
    return result


def quote_quality(
    quote: Quote, checked: datetime, *, fallback: bool = False, fx: FxObservation | None = None,
) -> Observation:
    prior = getattr(quote, "quality", None)
    currency = getattr(quote, "currency", None)
    exchange = getattr(quote, "exchange", "")
    conflict = listing_conflict(quote.ticker, exchange) or (prior and prior.reason == "market_conflict")
    # The stock contract can also carry special symbols and non-equity products.
    equity = (
        not conflict and currency not in {"PTS", "FX"}
        and getattr(quote, "instrument_type", None) in {None, "EQUITY", "ETF"}
        and not quote.ticker.startswith("^") and "=" not in quote.ticker
        and not fullmatch(r"[A-Z.]+[0-9]{6}[CP][0-9]{8}", quote.ticker)
    )
    result = market_observation(
        getattr(quote, "timestamp", None), checked, currency=currency,
        exchange=exchange if equity else "", delayed=getattr(quote, "delayed", True),
        demo=quote.source.lower().startswith("demo"),
        fallback=fallback or bool(prior and prior.fallback),
    )
    native = getattr(quote, "native_currency", None)
    rate = getattr(quote, "fx_rate_to_cad", None)
    converted = currency == "CAD" and (
        (bool(native) and currency_unit(native)[0] != "CAD") or rate not in (None, 1)
    )
    evidence = fx or getattr(prior, "fx", None)
    if converted:
        leg = review_fx(evidence, native, checked) if evidence and native else None
        if leg and rate == leg.rate_to_cad * leg.unit_scale:
            result.fx = leg
        if result.provenance != "demo":
            result.provenance = "derived"
        if not result.fx or not result.fx.eligible:
            if result.freshness != "stale":
                result.freshness = "unknown"
        elif result.freshness == "fresh" and result.fx.freshness == "delayed":
            result.freshness = "delayed"
    if conflict:
        result.reason = "market_conflict"
    elif not currency:
        result.reason = "missing_currency"
    elif not exchange:
        result.reason = "missing_exchange"
    elif currency not in {"CAD", "PTS", "FX"} or (
        converted and (not rate or not isfinite(rate) or rate <= 0 or (evidence and not result.fx))
    ):
        result.reason = "fx_unavailable"
    elif quote.volume is None:
        result.reason = "missing_volume"
    return result


def annotate(quote: Quote, *, fallback: bool = False) -> Quote:
    return quote.model_copy(update={"quality": quote_quality(quote, datetime.now(UTC), fallback=fallback)})


def usable_cad(quote: Quote) -> bool:
    quality = quote_quality(quote, datetime.now(UTC))
    return quote.currency == "CAD" and quality.reason in {None, "cache_fallback", "demo"}


def alert_quality(quote: Quote | None, candles, checked: datetime) -> Observation:
    if not quote:
        return Observation(availability="unavailable", checked_at=checked,
                           provenance="provider", reason="source_unavailable")
    quality = quote_quality(quote, checked)
    if not quality.reason:
        if quality.currency != "CAD" or (quality.provenance == "derived" and not quality.fx):
            quality.reason = "fx_unavailable"
        elif quality.fx and not quality.fx.eligible:
            quality.reason = "fx_indicative"
    if not quality.reason and quality.freshness in {"fresh", "delayed"}:
        last = candles[-1] if candles else None
        if (not last or getattr(last, "fallback", False) or not getattr(last, "time", None)
                or last.time > checked.timestamp()
                or datetime.fromtimestamp(last.time, UTC).date() < quote.timestamp.astimezone(_EASTERN).date()):
            quality.reason = "history"
            quality.fallback = bool(getattr(last, "fallback", False))
    return quality
