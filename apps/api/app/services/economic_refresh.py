"""Low-frequency, public-only refreshes in the existing API process."""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

log = logging.getLogger("anatole.economy")
operations: dict[str, dict] = {}
TORONTO = ZoneInfo("America/Toronto")


async def _rates():
    from app.schemas.macro_alerts import MacroRule
    from app.services.macro_signals import SignalBook
    from app.services.rates_series import canadian

    observations = await canadian()
    # Public liveness check of the evaluator, independent of registrations.
    # Never creates a private rule, notification or device subscription.
    rule = MacroRule(kind="yield", tenor="5Y", dir="above", level=0)
    obs, trigger = SignalBook({"rates": observations}, datetime.now(TORONTO).date()).evaluate(rule)
    return {"condition": "5Y >= 0%", "observation": obs, "matched": bool(trigger) if obs else None}


async def _loans():
    from app.services.rates_series import canadian
    return await canadian(lending=True)


async def _economy():
    from app.services import economic_lab
    result = await economic_lab.business_cycle()
    pending = list(economic_lab._tasks.values())
    if pending:
        # The interactive endpoint serves the old batch immediately. Only the
        # scheduled probe waits for its refresh, without cancelling shared tasks.
        await asyncio.wait(pending, timeout=15)
        result = await economic_lab.business_cycle()
    return result


async def _finance():
    from app.services.public_finance import finance_service
    service = finance_service()
    result = await service.get()
    if result.stale and service.task and not service.task.done():
        await asyncio.wait([service.task], timeout=38)
        result = await service.get()
    return result


def jobs():
    from app.services.bond_registry import get_registry, get_auctions
    from app.services.publication_calendar import publication_calendar
    from app.services.rates_intelligence import _calendar
    from app.services.rates_series import treasury, zero_coupon, oecd
    from app.services.bond_fund_data import verified_data
    from app.services.sovereign import foreign_curves

    return [
        ("rates", 1800, _rates), ("decisions", 1800, _calendar), ("auctions", 1800, get_auctions),
        ("economy", 21600, _economy), ("finance", 3600, _finance),
        ("registry", 86400, get_registry), ("calendar", 21600, publication_calendar),
        ("loans", 21600, _loans), ("funds", 21600, verified_data),
        ("treasury", 14400, treasury), ("oecd", 86400, oecd),
        ("international", 86400, foreign_curves), ("zero", 86400, zero_coupon),
    ]


def _combine(states):
    flags = set(states) - {"archive"}
    if flags == {"available"}:
        return "available"
    if flags & {"available", "partial"}:
        return "partial"
    return "stale" if "stale" in flags else "unavailable"


def _series(series):
    if not series.get("history"):
        return "unavailable"
    flag = series.get("freshness")
    if flag in ("delayed", "live"):
        return "partial" if series.get("partial") else "available"
    return "stale" if flag == "stale" else "unavailable"


def _status(name, data):
    if not data:
        return "unavailable"
    if name == "rates":
        return "available" if data.get("observation") else "unavailable"
    if name == "funds":
        state = data["status"]
        return "unavailable" if state == "available" and not data.get("covered") else state
    if name == "finance":
        return _combine("stale" if data.stale or row.stale else "available"
                        for row in data.series if row.phase == "estimate" and row.observations)
    if name in ("registry", "auctions"):
        rows = data.get("issues" if name == "registry" else "auctions")
        if not rows:
            return "unavailable"
        if all(row.get("stale") for row in rows):
            return "stale"
        return _combine(s["status"] for s in data.get("sources", []))
    if name == "calendar":
        # The static budget notices survive a failed Fed/CMHC fetch.
        return _combine(data["sources"].values()) if data.get("events") else "unavailable"
    if name == "decisions":
        return _series({"history": data.get("decisions"), "freshness": data.get("freshness")})
    if name == "zero":
        return _series(data)
    if name == "international":
        return _combine(_combine(_series(row) for row in country["series"].values())
                        for country in data.values())
    if name == "economy":
        data = data["series"]
    return _combine(_series(row) for row in data.values())


async def perform(name, fetch):
    stamp = datetime.now(UTC).isoformat()
    try:
        data = await asyncio.wait_for(fetch(), 45)
        result = _status(name, data)
        status = {"at": stamp, "completed": result == "available", "status": result}
        if name == "rates":
            status["signal"] = data
        operations[name] = status
    except Exception as exc:
        log.warning("economy_refresh source=%s error=%s", name, type(exc).__name__)
        operations[name] = {"at": stamp, "completed": False, "status": "unavailable"}


async def refresh_economy():
    # Keep the initial user requests ahead of prefetches. A single job runs at
    # a time. Source caches and in-flight requests are shared with API readers.
    await asyncio.sleep(24)
    schedule = jobs()
    due = {}
    while True:
        for name, interval, fetch in schedule:
            if due.get(name, 0) > time.monotonic():
                continue
            await perform(name, fetch)
            failed = operations[name]["status"] in {"unavailable", "stale"}
            retry = min(interval, 1800) if failed else interval
            due[name] = time.monotonic() + retry
            await asyncio.sleep(4)
        await asyncio.sleep(60)
