"""Group investment levels by basis. Never interpret an annual return as a NAV."""
from __future__ import annotations

from calendar import monthrange
from datetime import UTC, date, datetime, timedelta
from math import isfinite
from typing import Literal

from app.services.fund_metrics import calendar_metrics

Window = Literal["ytd", "1mo", "3mo", "6mo", "1y", "3y", "5y", "10y", "max"]
Levels = dict[date, float]


def _cutoff(end: date, window: Window) -> date:
    if window == "ytd":
        return date(end.year - 1, 12, 31) if end.year > 1 else date.min
    months = int(window[:-2]) if window.endswith("mo") else 12 * int(window[:-1])
    year, month = divmod(end.year * 12 + end.month - 1 - months, 12)
    if year < 1:
        return date.min
    return date(year, month + 1, min(end.day, monthrange(year, month + 1)[1]))


def clip(points: Levels, window: Window) -> Levels:
    if not points or window == "max":
        return points
    target = _cutoff(max(points), window)
    # Include the preceding trading day if the cut-off was not a trading day.
    start = max((d for d in points if 0 <= (target - d).days <= 6), default=target)
    return {d: v for d, v in points.items() if d >= start}


def calendar_changes(points: Levels, today: date) -> dict[str, float]:
    """Changes between observed year ends only. Partial years have no annual result."""
    ends = {}
    for day, value in sorted(points.items()):
        if day.year < today.year and day.month == 12 and day.day >= 26:
            ends[day.year] = value
    changes = {}
    for year, end in ends.items():
        start = ends.get(year - 1)
        if start is None or not all(isfinite(v) and v > 0 for v in (start, end)):
            continue
        change = (end / start - 1) * 100
        if isfinite(change):
            changes[str(year)] = change
    return changes


def published_growth(value: float | None, window: Window) -> float | None:
    if value is None or isinstance(value, bool) or value < -100 or not isfinite(value):
        return None
    if window == "ytd":
        return value  # Published since year-start, not an annualized percentage.
    if window not in {"1y", "3y", "5y", "10y"}:
        return None
    try:
        growth = ((1 + value / 100) ** int(window[:-1]) - 1) * 100
        return growth if isfinite(growth) else None
    except OverflowError:
        return None


def curve(
    series: dict[str, Levels], currency: str, basis: str, rows: list[dict], *, window: Window = "max"
) -> dict | None:
    """Growth factors on common days. Calculate before sparsifying for display."""
    change = {"price": "price_change", "nav": "nav_change", "total_return": "total_return_change"}.get(basis)
    if not series or not currency or not change or {r["code"] for r in rows} != series.keys():
        return None
    if any(r.get("currency", currency) != currency for r in rows):
        return None
    # Reject the whole comparison before mutating any row. A broken input must
    # not turn one side into a zero, non-JSON value or impossible growth factor.
    for values in series.values():
        if not values or any(isinstance(v, bool) or not isfinite(v) or v <= 0 for v in values.values()):
            return None
        if max(values.values()) / min(values.values()) > 1e140:
            return None
    days = sorted(set.intersection(*(set(values) for values in series.values())))
    if len(days) < 2:
        return None
    first, last = days[0], days[-1]
    latest = max(max(values) for values in series.values())
    if window == "max":
        partial = first != min(min(values) for values in series.values())
    else:
        partial = not 0 <= (_cutoff(latest, window) - first).days <= 6
    partial = partial or last != latest
    years = (last - first).days / 365
    count = min(360, len(days))
    sample = [days[round(i * (len(days)-1) / (count-1))] for i in range(count)]
    lines = {}
    for row in rows:
        code = row["code"]
        values = series[code]
        growth = values[last] / values[first]
        row[change] = (growth - 1) * 100
        row.update(start=first, end=last, currency=currency)
        # Match fund_metrics.metrics even when Feb 29 falls in the first year.
        if (last.year, last.month, last.day) >= (first.year + 1, first.month, first.day):
            row["annualized_change"] = (growth ** (1 / years) - 1) * 100
        lines[code] = [values[d] / values[first] for d in sample]
    return dict(basis=basis, currency=currency, dates=sample, lines=lines, observations=len(days), partial=partial)


def _annual_factors(returns: dict[str, float], years: list[str]) -> list[float] | None:
    selected = {y: returns[y] for y in years if y in returns}
    if len(selected) != len(years) or calendar_metrics(selected)["return_pct"] is None:
        return None
    factors = [1.0]
    for year in years:
        value = factors[-1] * (1 + selected[year] / 100)
        if not isfinite(value * 1e10):  # Maximum accepted initial capital.
            return None
        factors.append(value)
    return factors


def year_curve(rows: list[dict], window: Window) -> dict | None:
    """Net distributions reinvested. No interpolation or joining across a missing year."""
    if not rows or len({r["currency"] for r in rows}) != 1 or window not in {"max", "1y", "3y", "5y", "10y"}:
        return None
    # ETF calendar_changes derived from unadjusted closes are not total returns.
    if any(r.get("kind") == "etf" and r.get("basis") != "total_return" for r in rows):
        return None
    calendars = [set(r.get("calendar_returns") or {}) for r in rows]
    years = sorted(set.intersection(*calendars))
    current = str(datetime.now(UTC).year)
    if not years or years[-1] >= current:
        return None
    if window != "max":
        years = years[-int(window[:-1]):]
        if len(years) < int(window[:-1]):
            return None
    lines = {}
    for row in rows:
        factors = _annual_factors(row["calendar_returns"], years)
        if factors is None or row["code"] in lines:
            return None
        lines[row["code"]] = factors
    partial = any(years[-1] != max(c) or (window == "max" and years[0] != min(c)) for c in calendars)
    chart = dict(basis="calendar_total", currency=rows[0]["currency"], partial=partial,
                 dates=[str(int(years[0]) - 1), *years], lines=lines, observations=len(years))
    # References in the approved fund disclosure are independent of ETF prices.
    # Never shorten the fund's history to accommodate an incomplete reference.
    if len(rows) == 1:
        fund = rows[0]
        for kind, key in (("etf", "etf_code"), ("benchmark", "benchmark")):
            label = fund.get(key)
            currency = fund.get("benchmark_currency") if kind == "benchmark" else fund["currency"]
            if not label or label in lines or currency != fund["currency"]:
                continue
            factors = _annual_factors(fund.get(f"{kind}_calendar_returns") or {}, years)
            if factors is None:
                continue
            url = fund.get("source_url")
            name = fund.get("source_name")
            if not url and not name:
                continue
            lines[label] = factors
            source = {"source_url": url} if url else {"source_name": name}
            chart.setdefault("references", {})[label] = {"kind": kind, **source}
    return chart
