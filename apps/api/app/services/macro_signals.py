"""Evaluate the public macro rules once per batch, independently of browser sessions."""
from __future__ import annotations

import asyncio
import logging
import math
from datetime import date, timedelta
from functools import cached_property

from app.schemas.macro_alerts import ANNUAL, CROSSINGS, REGIONS, WINDOWS, MacroRule

logger = logging.getLogger(__name__)
RATES = {"yield", "bps", "policy", "spread", "inverse", "normal"}
WEIGHTS = (20, 20, 20, 15, 10, 10, 5)
SCORE_KEYS = ("real_gdp_growth", "unemployment", "net_debt_gdp", "balance_gdp",
              "population_growth", "investment", "inflation")


async def collect_inputs(kinds: set[str]) -> dict:
    """No account details, identifiers or thresholds ever travel to public providers."""
    from app.services.bond_registry import get_auctions, get_registry
    from app.services.economic_lab import business_cycle
    from app.services.public_finance import finance_service
    from app.services.publication_calendar import publication_calendar
    from app.services.rates_intelligence import decisions
    from app.services.rates_series import canadian

    async def fetch(key, loader):
        try:
            result = await asyncio.wait_for(loader(), 30)
            if key == "finance":
                return key, result.model_dump()
            return key, result
        except Exception as exc:
            logger.warning("macro_alert_source_unavailable source=%s error=%s", key, type(exc).__name__)
            return key, {}

    sources = [
        ("rates", RATES, canadian),
        ("finance", ANNUAL, lambda: finance_service().get()),
        ("business", {"housing", "prices"}, business_cycle),
        ("events", {"decision", "change"}, decisions),
        ("registry", {"issue", "maturity"}, get_registry),
        ("calendar", {"budget"}, publication_calendar),
        ("auction", {"auction"}, get_auctions),
    ]
    return dict(await asyncio.gather(*(fetch(key, fn) for key, flags, fn in sources if kinds & flags)))


def _fresh(row):
    return row and not row.get("stale") and row.get("freshness") not in {"stale", "unavailable"}


def _number(x):
    return type(x) in (int, float) and math.isfinite(x)


def _day(raw):
    try:
        return date.fromisoformat(raw)
    except (TypeError, ValueError):
        return None


def _scores(matrix: dict, year: int) -> dict[str, float]:
    """Same complete-cohort midranks and signs as eco-finance.mjs."""
    rows = {}
    for region in REGIONS:
        if region in {"NT", "NU", "YT"}:
            continue
        row = [matrix.get((region, k), {}).get(year) for k in SCORE_KEYS]
        prev = matrix.get((region, "investment"), {}).get(year - 1)
        if not _number(prev) or prev <= 0 or not all(map(_number, row)):
            continue
        row[1], row[2] = -row[1], -row[2]
        row[5] = (row[5] / prev - 1) * 100
        row[6] = -abs(row[6] - 2)
        rows[region] = row
    if len(rows) < 6:
        return {}
    result = dict.fromkeys(rows, 0.0)
    for weight, col in zip(WEIGHTS, zip(*rows.values())):
        for region, x in zip(rows, col):
            rank = sum(n < x for n in col) + (col.count(x) - 1) / 2
            result[region] += rank * weight / (len(rows) - 1)
    return result


class SignalBook:
    """Use only fresh, common observation dates, never interpolated or projected values."""

    def __init__(self, data: dict, today: date):
        self.data = data
        self.today = today
        self._cache = {}

    @cached_property
    def matrix(self):
        finance = self.data.get("finance")
        if not _fresh(finance):
            return {}
        return {
            (r["region"], r["key"]): {
                int(year): x for year, x in r["observations"] if int(year) <= self.today.year and _number(x)
            }
            for r in finance["series"] if _fresh(r) and r.get("phase") not in {"budget", "projection", "schedule"}
        }

    @cached_property
    def scores(self):
        years = sorted({y for (_, k), points in self.matrix.items() if k == "net_debt_gdp"
                        for y in points}, reverse=True)[:5]
        return {year: _scores(self.matrix, year) for year in years}

    @cached_property
    def curve(self):
        rates = self.data.get("rates", {})
        a, b = rates.get("2Y"), rates.get("10Y")
        if not _fresh(a) or not _fresh(b):
            return []
        two = dict(a["history"])
        return [(d, (x - two[d]) * 100) for d, x in b["history"]
                if _number(x) and _number(two.get(d)) and d <= self.today.isoformat()][-2:]

    def _event(self, rule):
        kind = rule.kind
        if kind == "auction":
            rows = self.data.get("auction", {}).get("auctions", [])
            key = "auction_date"
        elif kind == "budget":
            rows = [x for x in self.data.get("calendar", {}).get("events", [])
                    if x["kind"] == "budget" and x["region"] == rule.region]
            key = "day"
        elif kind == "decision":
            events = self.data.get("events")
            if not _fresh(events):
                return None
            rows = events.get("upcoming", [])
            key = "date"
        else:
            rows = [x for x in self.data.get("registry", {}).get("issues", [])
                    if x.get("jurisdiction") == rule.region]
            key = "maturity_date" if kind == "maturity" else "issue_date"
        backward = kind in {"issue", "budget"}
        candidates = {}
        for row in rows:
            day = _day(row.get(key))
            if not _fresh(row) or not day:
                continue
            distance = (day - self.today).days * (-1 if backward else 1)
            if distance >= 0:
                identifier = row.get("isin") or row.get("cusip") or row.get("term") or row.get("issuer")
                candidates.setdefault(day, set())
                if identifier:
                    candidates[day].add(str(identifier))
        if not candidates:
            return None
        closest = (max if backward else min)(candidates)
        tag = ", ".join(sorted(candidates[closest]))
        return closest.isoformat(), abs((closest - self.today).days), "d", tag, None

    def _measure(self, rule):
        k = rule.kind
        if k in WINDOWS:
            return self._event(rule)
        if k in ANNUAL:
            if k == "score":
                if rule.region in {"NT", "NU", "YT"}:
                    finance = self.data.get("finance")
                    if not _fresh(finance):
                        return None
                    points = {v["year"]: v["score"] for v in finance.get("territorial_index", [])
                              if v["region"] == rule.region and v["year"] <= self.today.year and _number(v["score"])}
                    for year in sorted(points, reverse=True):
                        if year - 1 in points:
                            return str(year), points[year] - points[year - 1], "Δ", "", None
                    return None
                for year, table in self.scores.items():
                    prev = self.scores.get(year - 1, {}).get(rule.region)
                    if rule.region in table and prev is not None:
                        return str(year), table[rule.region] - prev, "Δ", "", None
            else:
                obs = self.matrix.get((rule.region, k))
                if obs:
                    return str(max(obs)), obs[max(obs)], "%", "", None
            return None
        if k in {"inverse", "normal", "spread"}:
            if not self.curve:
                return None
            d, x = self.curve[-1]
            day = _day(d)
            if not day or not 0 <= (self.today - day).days <= 5:
                return None
            if k == "spread":
                return d, x, "bp", "", None
            if len(self.curve) < 2:
                return None
            prev = self.curve[-2][1]
            crossed = x < 0 <= prev if k == "inverse" else x >= 0 > prev
            return d, x, "bp", "", crossed
        if k == "change":
            events = self.data.get("events")
            if not _fresh(events):
                return None
            for row in sorted(events["decisions"], key=lambda a: a["date"], reverse=True):
                day = _day(row["date"])
                if day and day <= self.today:
                    x = row.get("change_bps")
                    return row["date"], x, "bp", "", x != 0 and self.today - day <= timedelta(days=7)
            return None
        if k in ("housing", "prices"):
            series = self.data.get("business", {}).get("series", {}).get("Housing" if k == "housing" else "Prices")
            max_age = 100
        else:
            series = self.data.get("rates", {}).get("Policy" if k == "policy" else rule.tenor)
            max_age = 5
        if not _fresh(series) or not series.get("history"):
            return None
        points = series["history"]
        d, x = points[-1]
        day = _day(d)
        if not day or not 0 <= (self.today - day).days <= max_age or not _number(x):
            return None
        if k == "bps":
            if len(points) < 2 or not _number(points[-2][1]) or points[-2][0] >= d:
                return None
            return d, (x - points[-2][1]) * 100, "bp", "", None
        return d, x, {"prices": "index", "housing": "units"}.get(k, "%"), "", None

    def evaluate(self, rule: MacroRule) -> tuple[dict | None, str]:
        key = (rule.kind, rule.region, rule.tenor)
        if key not in self._cache:
            try:
                self._cache[key] = self._measure(rule)
            except (ValueError, IndexError, KeyError, TypeError, AttributeError, OverflowError):
                self._cache[key] = None
        value = self._cache[key]
        if value is None or not _number(value[1]):
            return None, ""
        day, x, unit, tag, triggered = value
        x = round(x, 8)
        if triggered is None:
            triggered = x >= rule.level if rule.dir == "above" else x <= rule.level
        token = f"{day}|{tag}" if rule.kind in WINDOWS | CROSSINGS else "threshold"
        return {"date": day, "x": x, "unit": unit, "tag": tag[:250]}, token if triggered else ""
