"""FX evidence shared by conversion, quote caches and alert evaluation."""

from datetime import datetime
from math import isfinite

from app.schemas.stocks import FxObservation


def currency_unit(value: str | None) -> tuple[str | None, float]:
    raw = str(value or "").strip()
    if not raw:
        return None, 1.0
    upper = raw.upper()
    if upper in {"CAD", "CDN", "C$"}:
        return "CAD", 1.0
    if upper in {"USD", "US$", "$US"}:
        return "USD", 1.0
    if upper in {"GBX", "GBPENCE", "GBP PENCE"} or raw == "GBp":
        return "GBP", 0.01
    return upper, 1.0


def review_fx(
    fx: FxObservation, currency: str, now: datetime,
) -> FxObservation | None:
    """Validate in cache and again at the decision. Never renew the source clock.

    The existing four-day valuation window is independent of the 30-minute
    alert window. A daily close/reference never certifies an intraday price.
    """
    base, scale = currency_unit(currency)
    if not base or base == "CAD" or fx.checked_at > now:
        return None
    reference = fx.source == "BoC"
    expected = f"FX{base}CAD" if reference else (
        f"CAD{base}=X" if fx.inverse else f"{base}CAD=X"
    )
    if (fx.pair != expected or reference != (fx.kind == "reference")
            or not isfinite(fx.rate_to_cad) or fx.rate_to_cad <= 0):
        return None
    stamp = fx.as_of
    if reference:
        if fx.inverse or isinstance(stamp, datetime) or stamp > fx.checked_at.date():
            return None
        if (now.date() - stamp).days > 4:
            return None
        freshness = "unknown"
    else:
        if not isinstance(stamp, datetime) or not stamp.tzinfo or stamp > fx.checked_at:
            return None
        age = (now - stamp).total_seconds()
        if not 0 <= age <= 4 * 86400:
            return None
        freshness = "stale" if age > 1800 else "delayed" if age > 300 else "fresh"
    eligible = fx.kind == "spot" and not fx.fallback and freshness in {"fresh", "delayed"}
    return fx.model_copy(update={
        "unit": "GBp" if scale == 0.01 else base, "unit_scale": scale,
        "freshness": freshness, "eligible": eligible,
    })
