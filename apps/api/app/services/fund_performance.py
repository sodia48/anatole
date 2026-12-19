"""Group investment levels by basis. Never interpret an annual return as a NAV."""
from __future__ import annotations

from calendar import monthrange
from datetime import date, timedelta
from math import isfinite
from typing import Literal

Window = Literal["ytd", "1mo", "3mo", "6mo", "1y", "3y", "5y", "10y", "max"]
Levels = dict[date, float]


def clip(points: Levels, window: Window) -> Levels:
    if not points or window == "max":
        return points
    end = max(points)
    if window == "ytd":
        target = date(end.year, 1, 1) - timedelta(days=1)
    else:
        months = int(window[:-2]) if window.endswith("mo") else 12 * int(window[:-1])
        year, month = divmod(end.year * 12 + end.month - 1 - months, 12)
        target = date(year, month + 1, min(end.day, monthrange(year, month + 1)[1]))
    # Include the preceding trading day if the cut-off was not a trading day.
    start = max((d for d in points if target - timedelta(days=6) <= d <= target), default=target)
    return {d: v for d, v in points.items() if d >= start}


def calendar_changes(points: Levels, today: date) -> dict[str, float]:
    """Changes between observed year ends only. Partial years have no annual result."""
    ends = {}
    for day, value in sorted(points.items()):
        if day.year < today.year and day.month == 12 and day.day >= 26:
            ends[day.year] = value
    return {str(year): (end / ends[year - 1] - 1) * 100
            for year, end in ends.items() if year - 1 in ends and ends[year - 1] > 0}


def published_growth(value: float | None, window: Window) -> float | None:
    if value is None or value < -100 or window not in {"1y", "3y", "5y", "10y"}:
        return None
    try:
        growth = ((1 + value / 100) ** int(window[:-1]) - 1) * 100
        return growth if isfinite(growth) else None
    except OverflowError:
        return None


def curve(series: dict[str, Levels], currency: str, basis: str, rows: list[dict]) -> dict | None:
    """Base 100, restricted to common observed days. Calculate before sparsifying for display."""
    if not series or not currency or any(not values for values in series.values()):
        return None
    days = sorted(set.intersection(*(set(values) for values in series.values())))
    if len(days) < 2:
        return None
    first, last = days[0], days[-1]
    years = (last - first).days / 365
    count = min(360, len(days))
    sample = [days[round(i * (len(days)-1) / (count-1))] for i in range(count)]
    lines = {}
    for row in rows:
        code = row["code"]
        values = series[code]
        growth = values[last] / values[first]
        row["price_change" if basis == "price" else "nav_change"] = (growth - 1) * 100
        row.update(start=first, end=last, currency=currency)
        # Match fund_metrics.metrics even when Feb 29 falls in the first year.
        if (last.year, last.month, last.day) >= (first.year + 1, first.month, first.day):
            row["annualized_change"] = (growth ** (1 / years) - 1) * 100
        lines[code] = [values[d] / values[first] for d in sample]
    return dict(basis=basis, currency=currency, dates=sample, lines=lines, observations=len(days))


def year_curve(rows: list[dict], window: Window) -> dict | None:
    """Net distributions reinvested. No interpolation or joining across a missing year."""
    if not rows or len({r["currency"] for r in rows}) != 1 or window not in {"max", "1y", "3y", "5y", "10y"}:
        return None
    years = sorted(set.intersection(*(set(r.get("calendar_returns") or {}) for r in rows)))
    if not years:
        return None
    if window != "max":
        years = years[-int(window[:-1]):]
        if len(years) < int(window[:-1]):
            return None
    if int(years[-1]) - int(years[0]) != len(years) - 1:
        return None
    lines = {}
    for row in rows:
        factors = [1.0]
        for year in years:
            factor = factors[-1] * (1 + row["calendar_returns"][year] / 100)
            if not isfinite(factor) or factor < 0:
                return None
            factors.append(factor)
        lines[row["code"]] = factors
    return dict(basis="calendar_total", currency=rows[0]["currency"],
                dates=[str(int(years[0]) - 1), *years], lines=lines, observations=len(years))
