"""A completed HTTP request alone is not proof of a refreshed public data set."""
import asyncio
from types import SimpleNamespace

import pytest

from app.services import economic_refresh as refresh

POINT = {"history": [["2026-01-01", 0]], "freshness": "delayed"}
OLD = {**POINT, "freshness": "stale"}
EMPTY = {"history": [], "freshness": "unavailable"}


@pytest.mark.parametrize("name,payload,expected", [
    ("rates", {"observation": {"x": -1}, "matched": False}, "available"),
    ("decisions", {"decisions": [], "upcoming": [{}], "freshness": "unavailable"}, "unavailable"),
    ("funds", {"status": "unconfigured", "covered": 0}, "unconfigured"),
    ("zero", EMPTY, "unavailable"),
    ("economy", {"series": {"Prices": OLD, "Housing": POINT}}, "partial"),
    ("international", {"JP": {"series": {}}, "DE": {"series": {"5Y": OLD}}}, "stale"),
    ("treasury", {"2Y": POINT, "10Y": {**POINT, "partial": True}}, "partial"),
    ("loans", {"Prime": POINT}, "available"),
    ("oecd", {"US": EMPTY}, "unavailable"),
    ("finance", SimpleNamespace(stale=True, series=[SimpleNamespace(
        phase="estimate", observations=[[2024, 5]], stale=False)]), "stale"),
    ("registry", {"issues": [], "total": 0}, "unavailable"),
    ("registry", {"issues": [{"stale": False}], "sources": [
        {"status": "available"}, {"status": "archive"}]}, "available"),
    ("auctions", {"auctions": [{"stale": True}], "sources": [{"status": "stale"}]}, "stale"),
    ("calendar", {"events": [{"kind": "budget"}], "sources": {"Fed": "unavailable"}}, "unavailable"),
])
async def test_actual_update_status(name, payload, expected, monkeypatch):
    monkeypatch.setattr(refresh, "operations", {})
    await refresh.perform(name, lambda: asyncio.sleep(0, result=payload))
    assert refresh.operations[name]["status"] == expected
    assert refresh.operations[name]["completed"] is (expected == "available")


async def test_finance_probe_waits_for_new_snapshot(monkeypatch):
    from app.services import public_finance

    task = asyncio.create_task(asyncio.sleep(0))
    snapshots = iter([SimpleNamespace(stale=True), SimpleNamespace(stale=False)])
    service = SimpleNamespace(task=task, get=lambda: asyncio.sleep(0, result=next(snapshots)))
    monkeypatch.setattr(public_finance, "finance_service", lambda: service)
    assert not (await refresh._finance()).stale
    assert task.done() and not task.cancelled()
