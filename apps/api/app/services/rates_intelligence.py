"""Analysis on dated public series. Differential signs always follow left minus right."""
from __future__ import annotations

import asyncio
import html
import json
import re
from functools import lru_cache
from pathlib import Path
from bisect import bisect_right
from calendar import monthrange
from datetime import date, datetime, timedelta

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.services.boc_calendar import TORONTO
from app.services.ratewatch_calendar import recent_events, reconcile, timed_events, ttl, utc
from app.services.rates_series import BILLS, BONDS, BOC, canadian, oecd, series, treasury, zero_coupon

POLICY_PAGE = "https://www.bankofcanada.ca/core-functions/monetary-policy/key-interest-rate/"
_schedule = shared_data_hub.cache("boc-rate-decisions-v4", max_entries=1)
PERIODS = ("1D", "1W", "1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y", "10Y")
MONTHS = {"1M": 1, "3M": 3, "6M": 6, "1Y": 12, "3Y": 36, "5Y": 60, "10Y": 120}
CANADA_PAIRS = (
    ("10Y", "2Y"), ("5Y", "2Y"), ("10Y", "3M"), ("Long", "5Y"),
    ("Long", "10Y"), ("5Y", "Policy"), ("10Y", "Policy"),
)
NOMINAL = (*BILLS, *BONDS)


def _base(end: date, period: str) -> date:
    if period in ("1D", "1W"):
        return end - timedelta(days=1 if period == "1D" else 7)
    if period == "YTD":
        return date(end.year - 1, 12, 31)
    year, month = divmod(end.year * 12 + end.month - 1 - MONTHS[period], 12)
    return date(year, month + 1, min(end.day, monthrange(year, month + 1)[1]))


def movements(history: list) -> dict:
    """No lookahead. A gap of more than a week invalidates a daily comparison."""
    if not history:
        return {}
    end = date.fromisoformat(history[-1][0])
    changes = {}
    for period in PERIODS:
        target = _base(end, period)
        i = bisect_right(history, target.isoformat(), key=lambda point: point[0]) - 1
        if i < 0 or (target - date.fromisoformat(history[i][0])).days > 6:
            continue
        day, value = history[i]
        changes[period] = {"from": day, "value": value, "bps": round((history[-1][1] - value) * 100, 4)}
    return changes


def _curves(rows: dict) -> dict:
    return {k: {**s, "changes": movements(s["history"])} if k in (*NOMINAL, "30Y", "Policy", "Real Long") else s
            for k, s in rows.items()}


def _crossings(rows: dict) -> list:
    two = dict(rows["2Y"]["history"])
    events = []
    previous = None
    for day, value in rows["10Y"]["history"]:
        if day not in two:
            continue
        change = round((value - two[day]) * 100, 3)
        if change == 0:
            continue
        if previous and (previous[1] < 0) != (change < 0):
            events.append({"date": day, "previous": previous[0], "bps": change,
                           "kind": "inversion" if change < 0 else "normalization"})
        previous = day, change
    return events


async def rates(*, include_zero: bool = False) -> dict:
    if include_zero:
        canada, spot = await asyncio.gather(canadian(), zero_coupon())
        canada["30Y"] = spot
    else:
        canada = await canadian()
    return {"series": _curves(canada), "crossings": _crossings(canada), "periods": PERIODS}


async def references() -> dict:
    ca, loans = await asyncio.gather(rates(), canadian(lending=True))
    return {"series": {**ca["series"], **loans}}


async def international() -> dict:
    ca, us, monthly = await asyncio.gather(canadian(), treasury(), oecd())
    return {"countries": {
        "CA": {"currency": "CAD", "series": _curves({k: ca[k] for k in NOMINAL})},
        "US": {"currency": "USD", "series": _curves(us)},
    }, "monthly": monthly}


def differential(a: dict, b: dict, key: str) -> dict:
    if a["frequency"] != b["frequency"] or a["unit"] != "%" or b["unit"] != "%":
        raise ValueError("Mismatched rate periods or units")
    right = dict(b["history"])
    points = [(d, round((v - right[d]) * 100, 4)) for d, v in a["history"] if d in right]
    source = a["source"] if a["source"] == b["source"] else f"{a['source']} − {b['source']}"
    row = series({
        "history": points,
        "stale": "stale" in (a["freshness"], b["freshness"]),
        "checked_at": min((x["checked_at"] for x in (a, b) if x.get("checked_at")), default=None),
    }, key, source, a["url"], a["frequency"], unit="bp")
    if points:
        values = [v for _, v in points]
        row["stats"] = {
            "min": min(values), "max": max(values), "mean": round(sum(values) / len(values), 3),
            "percentile": round(100 * sum(v <= values[-1] for v in values) / len(values), 2),
            "count": len(values), "start": points[0][0],
        }
    row["urls"] = [a["url"], b["url"]]
    row["partial"] = bool(a.get("partial") or b.get("partial"))
    return row


async def spreads() -> dict:
    ca, us = await asyncio.gather(canadian(), treasury())
    items = {f"{a}-{b}": differential(ca[a], ca[b], f"{a}-{b}") for a, b in CANADA_PAIRS}
    items.update({f"CA-US-{k}": differential(ca[k], us[k], f"CA-US-{k}") for k in ("2Y", "5Y", "10Y")})
    # Explicit primary-market quotes, grouped by *both* Ontario issue and
    # Government of Canada benchmark. No substitution for secondary quotes.
    pricing = [
        ("2023-02-28", "2032-02-02", "2031-12-01", 65.5, "Mar2_23_DMTN257"),
        ("2023-12-04", "2032-02-02", "2031-12-01", 58, "Dec4_23_DMTN257"),
        ("2024-02-29", "2033-03-04", "2033-06-01", 63.5, "Feb29_24_DMTN263"),
        ("2024-06-17", "2033-03-04", "2033-06-01", 61.5, "Jun17_24_DMTN263"),
    ]
    return {"series": items, "provincial_primary": [
        {"priced": d, "maturity": m, "benchmark": b, "bps": v, "currency": "CAD",
         "source": f"https://www.ofina.on.ca/pdf/{key}_en.pdf"} for d, m, b, v, key in pricing
    ]}


def _cells(fragment: str) -> list[str]:
    cells = re.findall(r"<t[hd]\b[^>]*>(.*?)</t[hd]>", fragment, re.I | re.S)
    return [" ".join(html.unescape(re.sub("<[^>]*>", "", c)).split()) for c in cells]


def _when(value: str) -> date | None:
    try:
        return date.fromisoformat(value) if "-" in value else datetime.strptime(value, "%B %d %Y").date()
    except ValueError:
        return None


def parse_decisions(body: str, day: date) -> dict:
    """Use the decision table. Effective dates and unchanged policy closes are not announcements."""
    decisions, upcoming = {}, {}
    for table in re.findall(r"<table\b(.*?)</table>", body, re.I | re.S):
        caption = re.search(r"Schedule for (\d{4})", table)
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.I | re.S):
            fields = _cells(tr)
            match = re.search(r'data-date="(\d{4}-\d\d-\d\d)"', tr)
            if match and len(fields) == 3 and 'id="target-table"' in table:
                date_key = match[1]
                when = _when(date_key)
                raw_change = fields[2].replace("−", "-")
                if not when or when > day or not re.fullmatch(r"-?\d+(?:\.\d+)?", fields[1]):
                    continue
                if raw_change == "---":
                    raw_change = "0"
                if not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", raw_change):
                    continue
                rate, change = float(fields[1]), float(raw_change)
                if not (-10 <= rate <= 100 and -10 <= change <= 10):
                    continue
                # Use only actual Bank links in the official page, never guessed URLs.
                press = re.search(r'https://www\.bankofcanada\.ca/\d{4}/\d{2}/fad-press-release-' + date_key + "/", body)
                report = re.search(r'https://www\.bankofcanada\.ca/publications/mpr/mpr-' + date_key + "/", body)
                decisions[date_key] = {"date": date_key, "rate": rate, "change_bps": round(change * 100, 4),
                                       "url": press[0] if press else POLICY_PAGE, "report_url": report[0] if report else None}
            elif caption and len(fields) == 2 and "Interest rate announcement" in fields[1]:
                when = _when(f"{fields[0]} {caption[1]}")
                if when and when >= day - timedelta(days=2):
                    upcoming[when.isoformat()] = {"date": when.isoformat(), "url": POLICY_PAGE,
                                                  "report": "Monetary Policy Report" in fields[1]}
    if not decisions:
        raise ValueError("Missing Bank of Canada decision table")
    return {"decisions": [decisions[d] for d in sorted(decisions, reverse=True)],
            "upcoming": [upcoming[d] for d in sorted(upcoming) if d not in decisions]}


async def _policy():
    response = await shared_http_client.request("GET", POLICY_PAGE, attempts=1, timeout=6, follow_redirects=False)
    if response.status_code != 200 or len(response.content) > 1_000_000:
        raise ValueError("Unexpected Bank of Canada response")
    now = datetime.now(TORONTO)
    parsed = parse_decisions(response.text, now.date())
    prior = _schedule.peek("events", max_age_seconds=7 * 86400)
    if prior and prior["decisions"][0]["date"] > parsed["decisions"][0]["date"]:
        raise ValueError("Outdated decision table")
    return {**parsed, "checked": utc(now)}


async def _calendar() -> dict:
    now = datetime.now(TORONTO)
    prior = _schedule.peek("events", max_age_seconds=7 * 86400) or {}
    interval = ttl(now, [*prior.get("upcoming", []), *recent_events()])

    async def read():
        try:
            return await _schedule.get_or_load("events", _policy, fresh_seconds=interval, stale_seconds=7 * 86400)
        except Exception:
            return prior

    data, timed = await asyncio.gather(read(), timed_events())
    now = datetime.now(TORONTO)
    # A dated, confirmed release in the bundled archive also closes the event.
    published = {row["date"] for row in [*data.get("decisions", []), *archived_decisions()]
                 if row["date"] <= now.date().isoformat()}
    fresh = _schedule.peek("events", max_age_seconds=interval) is not None
    upcoming = reconcile(data, timed, now, published, fresh)
    return {"decisions": data.get("decisions", []), "upcoming": upcoming, "url": POLICY_PAGE,
            "checked": data.get("checked"), "next_refresh": ttl(now, upcoming),
            "freshness": "delayed" if fresh else "stale" if data else "unavailable"}


@lru_cache(maxsize=1)
def archived_decisions():
    return json.loads((Path(__file__).parents[1] / "data/boc_decision_archive.json").read_text(encoding="utf8"))


def merge_announcements(recent: list, today: str) -> list:
    # Never insert a later event into a response anchored to an earlier release.
    end = max((i["date"] for i in recent), default=today)
    rows = {i["date"]: {**i, "report_url": None} for i in archived_decisions() if i["date"] <= min(end, today)}
    for item in recent:
        old = rows.get(item["date"])
        if old and item["url"] == POLICY_PAGE:
            item = {**item, "url": old["url"]}
        rows[item["date"]] = item
    return [rows[d] for d in sorted(rows, reverse=True)]


async def ratewatch(meeting: date | None = None, details: bool = False):
    from app.services.ratewatch import build

    policy = await _calendar()
    now = datetime.now(TORONTO)
    today = now.date().isoformat()
    recent = policy["decisions"]
    archived = [r for r in archived_decisions() if r["date"] <= today]
    if recent and archived and max(x["date"] for x in archived) > recent[0]["date"]:
        recent = []
        policy["freshness"] = "stale"
    policy["decisions"] = merge_announcements(recent, today)
    return build(policy, now, meeting.isoformat() if meeting else None, details)


async def decisions() -> dict:
    policy, ca = await asyncio.gather(_calendar(), canadian())
    histories = {key: ca[key]["history"] for key in ("2Y", "5Y", "10Y")}
    rows = []
    if not policy["decisions"]:
        policy["freshness"] = "stale"
    for item in merge_announcements(policy["decisions"], datetime.now(TORONTO).date().isoformat()):
        changes, previous = {}, {}
        stamp = item["date"]
        for key, values in histories.items():
            i = bisect_right(values, stamp, key=lambda p: p[0]) - 1
            if i < 1 or values[i][0] != stamp:
                continue
            prior = values[i - 1][0]
            if (date.fromisoformat(stamp) - date.fromisoformat(prior)).days <= 7:
                changes[key] = round((values[i][1] - values[i - 1][1]) * 100, 4)
                previous[key] = prior
        rows.append({**item, "reaction_bps": changes, "previous": previous})
    return {**policy, "decisions": rows, "reaction_source": BOC, "reaction_url": ca["10Y"]["url"]}
