"""Synthetic disclosures never leave the temporary directory."""
import asyncio
import hashlib
import json
from datetime import UTC, datetime, timedelta

import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from app.api.routes import bond_funds, etf_holdings
from app.core.public_snapshots import DurablePublicBatches, metadata
from app.core.resilience import AsyncStaleCache
from app.services import bond_fund_data as data, etf_history


def day(offset=0):
    return (datetime.now(data.TORONTO).date() + timedelta(days=offset)).isoformat()


def metric(unit, value, when=0):
    return {"as_of": day(when), "unit": unit, "value": value}


def sample():
    return {"XBB": {"manager": "iShares", "currency": "CAD", "metrics": {
        "nav": metric("CAD", 21.35),
        "mer": metric("%", .29, -60),
        "duration": metric("yr", 3.7, -90),
        "quality": metric("%", {"AAA": 25.1, "A": 3}),
        "performance": metric("%", {"basis": "cumulative_net_total", "periods": {"1y": 3}}),
        "distributions": metric("CAD/unit", {
            "basis": "cash_per_split_adjusted_unit", "complete_from": day(-731),
            "payments": [{"ex_date": day(-30), "pay_date": day(-24), "cash": .25, "reinvest_price": 21}],
        }),
    }}}


@pytest.fixture
def files(monkeypatch, tmp_path):
    approval, source = tmp_path / "operator.json", tmp_path / "feed.json"
    policy = {
        "agreement_ref": "synthetic-fixture", "automated_collection": True,
        "derived_analytics": True, "public_redistribution": True, "durable_retention": True,
        "valid_from": day(-30), "valid_until": day(1), "feed": str(source),
        "scope": {"XBB": list(data.FIELDS)},
    }
    approval.write_text(json.dumps(policy), encoding="utf-8")
    source.write_text(json.dumps(sample()), encoding="utf-8")
    monkeypatch.setenv("BOND_ETF_APPROVAL_FILE", str(approval))
    monkeypatch.setattr(data, "CACHE", AsyncStaleCache())
    return approval, source, policy


async def test_no_grant_never_reads_an_issuer(monkeypatch):
    monkeypatch.delenv("BOND_ETF_APPROVAL_FILE", raising=False)
    monkeypatch.setattr(data, "_fetch", lambda _: pytest.fail("No unlicensed request"))
    result = await data.verified_data()
    assert result["status"] == "unconfigured" and result["total"] == 10
    assert result["covered"] == 0 and not any(result["coverage"].values())
    for row in result["funds"].values():
        assert row["source_url"].startswith("https://")
        assert all(m["value"] is None and m["status"] == "rights_required" for m in row["metrics"].values())


def test_http_per_metric_status_dates_and_no_private_metadata(files):
    app = FastAPI()
    app.include_router(bond_funds.router, prefix="/api/v1")
    with TestClient(app) as client:
        resp = client.get("/api/v1/fixed-income/bond-funds")
    assert resp.status_code == 200 and resp.headers["cache-control"] == "no-store"
    assert "synthetic-fixture" not in resp.text and "feed.json" not in resp.text
    snapshot = resp.json()
    assert snapshot["status"] == "available" and snapshot["covered"] == 1
    assert snapshot["coverage"]["nav"] == 1 and snapshot["coverage"]["duration"] == 0
    values = snapshot["funds"]["XBB"]["metrics"]
    assert values["nav"]["value"] == 21.35 and values["nav"]["as_of"] == day()
    assert values["mer"]["status"] == "available"
    assert values["duration"]["status"] == "stale"
    assert values["ytm"]["status"] == "unavailable"
    assert snapshot["funds"]["VAB"]["metrics"]["nav"]["status"] == "rights_required"


@pytest.mark.parametrize("field,bad", [
    ("valid_until", -1), ("valid_from", 1), ("automated_collection", False),
    ("derived_analytics", False), ("public_redistribution", False), ("durable_retention", False),
])
async def test_expired_revoked_or_incomplete_grant_bypasses_previously_valid_cache(files, field, bad):
    approval, _, policy = files
    assert (await data.verified_data())["covered"] == 1
    policy[field] = day(bad) if field.startswith("valid_") else bad
    approval.write_text(json.dumps(policy), encoding="utf-8")
    result = await data.verified_data()
    assert not result["covered"]
    assert not result["funds"]["XBB"]["metrics"]["nav"]["value"]


@pytest.mark.parametrize("field,invalid", [
    ("mer", lambda: metric("CAD", .6)), ("mer", lambda: metric("%", True)),
    ("quality", lambda: metric("%", {"AAA": 95, "A": 6})),
    ("performance", lambda: metric("%", {"basis": "price", "periods": {"1y": 3}})),
    ("nav", lambda: metric("CAD", 35, 1)), ("holdings", lambda: metric("#", 3.14)),
    ("nav", lambda: metric("CAD", float("nan"))),
])
async def test_atomic_rejection_of_bad_dates_weights_units_and_return_bases(files, field, invalid):
    _, source, _ = files
    rows = sample()
    rows["XBB"]["metrics"][field] = invalid()
    source.write_text(json.dumps(rows), encoding="utf-8")
    assert (await data.verified_data())["status"] == "unavailable"


async def test_duplicate_distribution_wrong_series_currency_and_scope(files):
    _, _, policy = files
    grant = data.Grant.model_validate(policy)
    today = datetime.now(data.TORONTO).date()
    for key, value in (("manager", "Other"), ("currency", "USD")):
        with pytest.raises(ValueError):
            data._validate({"XBB": {**sample()["XBB"], key: value}}, grant, today)
    with pytest.raises(ValueError):
        data._validate({"XLB": sample()["XBB"]}, grant, today)
    rows = sample()
    rows["XBB"]["metrics"]["distributions"]["value"]["payments"] *= 2
    with pytest.raises(ValueError):
        data._validate(rows, grant, today)
    with pytest.raises(ValueError):
        data._validate(sample(), grant.model_copy(update={"scope": {"XBB": ["nav"]}}), today)


async def test_late_reader_sees_published_coverage(files, monkeypatch):
    approval, _, _ = files
    key = hashlib.sha256(approval.read_bytes()).hexdigest()
    cache = data.CACHE
    load = cache._load_with_remote
    ready = asyncio.Event()
    reads = 0

    async def finishing(*args, **kwargs):
        nonlocal reads
        reads += 1
        result = await load(*args, **kwargs)
        ready.set()  # Queue the second reader ahead of the task's done callback.
        return result

    monkeypatch.setattr(cache, "_load_with_remote", finishing)
    to_thread = asyncio.to_thread

    async def inline_approval(func, *args, **kwargs):
        if func is data._read and args[0] == str(approval):
            return func(*args, **kwargs)
        return await to_thread(func, *args, **kwargs)

    monkeypatch.setattr(asyncio, "to_thread", inline_approval)

    async def late_reader():
        await ready.wait()
        assert cache._inflight[key].done() and cache.peek(key) is None
        return await data.verified_data()

    async with asyncio.timeout(5):
        first, late = await asyncio.gather(data.verified_data(), late_reader())
    assert reads == 1 and not cache._inflight
    for result in (first, late):
        assert result["covered"] == 1 and result["status"] == "available"
        assert result["funds"]["XBB"]["metrics"]["nav"]["value"] == 21.35


async def test_singleflight_and_regressive_source_preserve_last_good_as_stale(files, monkeypatch):
    approval, source, _ = files
    key = hashlib.sha256(approval.read_bytes()).hexdigest()
    fetch = data._fetch
    calls = []

    async def get(url):
        calls.append(url)
        return await fetch(url)

    monkeypatch.setattr(data, "_fetch", get)
    snapshots = await asyncio.gather(*(data.verified_data() for _ in range(10)))
    assert len(calls) == 1 and all(s["covered"] == 1 for s in snapshots)
    data.CACHE.store(key, data.CACHE.peek(key), age_seconds=data.REFRESH + 60)
    old = sample()
    old["XBB"]["metrics"]["nav"] = metric("CAD", 1.01, -1)
    source.write_text(json.dumps(old), encoding="utf-8")
    state = await data.verified_data()
    nav = state["funds"]["XBB"]["metrics"]["nav"]
    assert state["status"] == nav["status"] == "stale" and nav["value"] == 21.35
    assert state["covered"] == 0


async def test_restart_restores_approved_public_batch_without_fetch(files, tmp_path, monkeypatch):
    approval, source, _ = files
    engine = create_engine(f"sqlite:///{tmp_path / 'public.db'}")
    metadata.create_all(engine)
    remote = DurablePublicBatches(engine, "bond-etf-approved-v1")
    key = hashlib.sha256(approval.read_bytes()).hexdigest()
    try:
        monkeypatch.setattr(data, "CACHE", AsyncStaleCache(remote_backend=remote))
        first = await data.verified_data()
        async with asyncio.timeout(3):
            while not await remote.read(key):
                await asyncio.sleep(.01)
        monkeypatch.setattr(data, "CACHE", AsyncStaleCache(remote_backend=remote))
        source.unlink()
        assert (await data.verified_data()) == first
        approval.unlink()
        assert (await data.verified_data())["covered"] == 0
    finally:
        engine.dispose()


@pytest.mark.parametrize("source", [
    "http://www.blackrock.com/data.json", "https://localhost/data.json", "https://www.vanguard.ca@localhost/data.json",
    "https://www.blackrock.com/data.json?key=hidden", "https://www.vanguard.ca/../data.json", "file:///tmp/feed",
])
async def test_invalid_remote_source_is_not_fetched(source):
    with pytest.raises(ValueError):
        await data._fetch(source)


def test_three_year_cash_comparison_uses_daily_native_not_weekly_stamps(monkeypatch):
    app = FastAPI()
    app.include_router(etf_holdings.router, prefix="/etfs")
    seen = []

    def history(ticker, spec):
        seen.append((ticker, spec.interval))
        return pd.DataFrame({"Open": [20], "High": [21], "Low": [19], "Close": [20], "Volume": [4]},
                            index=pd.to_datetime([day(-1)])), "CAD", "TOR"

    monkeypatch.setattr(etf_history, "_fetch_history_sync", history)
    monkeypatch.setattr(etf_holdings, "etf_history_service", etf_history.EtfHistoryService())
    with TestClient(app) as client:
        for suffix, interval in (("", "1wk"), ("&native_currency=true", "1d")):
            r = client.get("/etfs/XBB/history?range=3y" + suffix)
            assert r.status_code == 200
            assert r.json()["interval"] == interval and r.json()["status"] == "available"
    assert seen == [("XBB.TO", "1wk"), ("XBB.TO", "1d")]
