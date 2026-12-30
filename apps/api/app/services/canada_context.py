"""Read only the existing national snapshot. No quote, fetch or score path."""
from datetime import UTC, date, datetime
from math import isclose, isfinite
from zoneinfo import ZoneInfo

from pydantic import BaseModel

from app.schemas.canada_360 import Canada360Metric, Canada360Snapshot
from app.services.bank_of_canada import CURVE_SOURCE_URL
from app.services.provincial_statistics import METRICS

_TORONTO = ZoneInfo("America/Toronto")
_TABLES = {spec.key: spec for spec in METRICS}
_RATES = {
    "canada_2y": ("Canada 2 ans", "Canada 2Y", "V39051"),
    "canada_10y": ("Canada 10 ans", "Canada 10Y", "V39055"),
    "curve_10y_2y": ("Écart 10 ans − 2 ans", "10Y − 2Y spread", "V39055 − V39051"),
}
_MONTHLY = ("inflation_yoy", "unemployment_rate")


class ContextRow(BaseModel):
    label: str
    value: float | None = None
    unit: str = "%"
    period: str | None = None
    published: date | None = None
    source: str
    url: str
    stale: bool = False


class CanadaContext(BaseModel):
    generated_at: datetime
    refresh_after_seconds: int = 300
    rows: list[ContextRow]


def _period(raw: str | None, annual: bool) -> str | None:
    # Only the precision of the StatCan series is shown, never a made-up day.
    text = raw or ""
    suffix = {4: "-01-01", 7: "-01", 10: ""}.get(len(text))
    if suffix is None or (not annual and len(text) == 4):
        return None
    try:
        parsed = date.fromisoformat(text + suffix)
    except ValueError:
        return None
    if parsed.isoformat() != text + suffix or (annual and parsed.month != 1):
        return None
    return text[:4 if annual else 7]


def _one(items: list[Canada360Metric], key: str, unit: str) -> Canada360Metric | None:
    matches = [item for item in items if item.key == key]
    if len(matches) != 1:
        return None
    item = matches[0]
    if (not item.official or item.delayed or item.unit != unit
            or item.freshness == "unavailable" or item.value is None or not isfinite(item.value)):
        return None
    return item


def _stat(snapshot: Canada360Snapshot, key: str) -> ContextRow:
    spec = _TABLES[key]
    fr = snapshot.language == "fr"
    annual = key == "real_gdp"
    label = spec.label_fr if fr else spec.label_en
    if annual:
        label = "PIB réel · variation annuelle" if fr else "Real GDP · annual change"
    row = ContextRow(label=label, source=f"StatCan · {spec.table_id}",
                     url=f"https://www150.statcan.gc.ca/t1/tbl1/{snapshot.language}/tv.action?pid={spec.simple_view_pid}")
    item = _one(snapshot.macro, key, spec.unit_kind)
    if item is None or item.source_url != row.url:
        return row
    period = _period(item.reference_period, annual)
    at = snapshot.generated_at.astimezone(_TORONTO)
    if not period or period >= at.date().isoformat()[:len(period)]:
        return row
    released = item.observed_at  # _from_statcan maps released_at, not retrieval time.
    if released is not None and released.tzinfo is not None:
        day = released.astimezone(_TORONTO).date()
        if released > at or day.isoformat()[:len(period)] <= period:
            return row
        row.published = day
    value = item.value
    if annual:
        if item.change_kind != "percent" or item.change is None or not isfinite(item.change) or len(item.history) < 2:
            return row.model_copy(update={"published": None})
        prev, last = item.history[-2:]
        if (_period(last.period, True) != period or _period(prev.period, True) != str(int(period) - 1)
                or not isfinite(prev.value) or prev.value <= 0 or last.value != value or last.value <= 0
                or not isclose(item.change, (last.value / prev.value - 1) * 100, abs_tol=1e-9)):
            return row.model_copy(update={"published": None})
        value = item.change
    row.value, row.period, row.stale = value, period, item.freshness == "stale"
    return row


def project_context(snapshot: Canada360Snapshot) -> CanadaContext:
    fr = snapshot.language == "fr"
    rates: list[ContextRow] = []
    for key, (label_fr, label_en, alias) in _RATES.items():
        spread = key == "curve_10y_2y"
        row = ContextRow(label=label_fr if fr else label_en, unit="pp" if spread else "%",
                         source=("BdC" if fr else "BoC") + " · " + alias, url=CURVE_SOURCE_URL)
        rates.append(row)
        item = _one(snapshot.rates, key, "percent")
        if item is None or item.source_url != row.url or item.derived != spread:
            continue
        close = item.observed_at
        if not close or close.tzinfo is None or close > snapshot.generated_at:
            continue
        # Valet stores calendar days at midnight UTC. Never shift them into the prior day.
        day = close.astimezone(UTC).date().isoformat()
        if day > snapshot.generated_at.astimezone(_TORONTO).date().isoformat():
            continue
        if spread:
            two, ten = rates[:2]
            if (two.period != day or ten.period != day or two.value is None or ten.value is None
                    or not isclose(item.value, ten.value - two.value, abs_tol=1e-9)):
                continue
            row.stale = two.stale or ten.stale
        row.value, row.period = item.value, day
        row.stale |= item.freshness == "stale"
    return CanadaContext(generated_at=snapshot.generated_at,
                         rows=rates + [_stat(snapshot, key) for key in (*_MONTHLY, "real_gdp")])
