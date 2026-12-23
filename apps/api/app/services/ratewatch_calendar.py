"""Official event clock. Timed RSS events supplement the dated policy table."""
from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.services.boc_calendar import FEEDS, TORONTO, _RELEASES, _supplement, parse_feed

_feed = shared_data_hub.cache("ratewatch-events-v1", max_entries=1)


def utc(stamp: datetime) -> str:
    return stamp.astimezone(UTC).isoformat(timespec="seconds")


def opening(day: str) -> datetime:
    return datetime.combine(date.fromisoformat(day), _RELEASES["decision"][0], TORONTO)


def ttl(now: datetime, events: list) -> int:
    """Bound request frequency even when the release is late."""
    intervals = [(datetime.fromisoformat(e["at"]) if e.get("at") else opening(e["date"])).timestamp()
                 - now.timestamp() for e in events]
    if any(-7200 < n <= 900 for n in intervals):
        return 30
    if any(-86400 < n <= 3600 for n in intervals):
        return 300
    return 1800


async def _timed():
    response = await shared_http_client.request("GET", FEEDS["en"], attempts=1, timeout=3, follow_redirects=False)
    if response.status_code != 200:
        raise ValueError("BoC feed unavailable")
    raw = parse_feed(response.content, "en")
    if not raw:
        raise ValueError("Empty event feed")
    return {"checked": utc(datetime.now(UTC)), "events": [
        {"date": e.day.isoformat(), "at": utc(e.starts_at), "url": e.url, "source": "rss",
         "report": "monetary policy report" in e.title.lower()}
        for e in raw if e.title.lower().startswith("interest rate announcement")
    ]}


def recent_events():
    return (_feed.peek("en", max_age_seconds=86400) or {}).get("events", [])


async def timed_events():
    try:
        data = await asyncio.wait_for(_feed.get_or_load("en", _timed, fresh_seconds=min(900, ttl(datetime.now(UTC), recent_events())), stale_seconds=86400), 3.5)
        return data["events"]
    except Exception:
        return recent_events()


def reconcile(table: dict, timed: list, now: datetime, confirmed: set[str], fresh: bool):
    """Replacement calendars take precedence over old schedules. Never infer a hold."""
    local = now.astimezone(TORONTO)
    today = local.date().isoformat()
    dates = {x["date"]: {**x, "source": "calendar"} for x in table.get("upcoming", [])}
    # Never fill a gap left by a withdrawn date from an older annual schedule.
    if not fresh:
        for release in _supplement("en", local.replace(hour=0, minute=0, second=0, microsecond=0), None):
            if "interest rate announcement" in release.title.lower():
                key = release.day.isoformat()
                if not any(k[:7] == key[:7] for k in dates):
                    dates[key] = {"date": key, "url": release.url, "report": "Report" in release.title,
                                  "at": utc(release.starts_at), "source": "schedule"}
    for event in timed:
        if event["date"] < today:
            continue
        if not fresh:
            for key in list(dates):
                if key != event["date"] and key[:7] == event["date"][:7] and key >= today:
                    del dates[key]
        if event["date"] in dates or not fresh or not table.get("upcoming") or not any(
                k[:7] == event["date"][:7] for k in dates):
            dates[event["date"]] = event
    result = []
    for day, item in sorted(dates.items()):
        if day in confirmed:
            continue
        instant = datetime.fromisoformat(item["at"]) if item.get("at") else opening(day)
        if instant < now - timedelta(days=2):
            continue
        result.append({**item, "at": utc(instant),
                       "phase": "pending" if now >= instant else "upcoming"})
    return result
