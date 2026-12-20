"""Closed-page evaluation with synthetic public data and a disposable, isolated account store."""
from __future__ import annotations

import asyncio
import base64
import json
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import func, select

from app.api.routes import accounts, macro_alerts, notifications
from app.core.config import settings
from app.schemas.macro_alerts import MacroRule, RuleBatch
from app.schemas.notifications import NotificationPreferences
from app.services import macro_push, rates_series
from app.services.accounts import AccountService
from app.services.macro_alerts import LEASE_SECONDS, TORONTO, MacroAlertService, devices, metadata, rules
from app.services.macro_signals import SCORE_KEYS, SignalBook, collect_inputs
from app.services.notifications import NotificationService

BASE = "/api/v1/notifications/macro"
YIELD = {"kind": "yield", "tenor": "5Y", "dir": "above", "level": 3}
ENDPOINT = "https://fcm.googleapis.com/fcm/send/TEST-ONLY-0123456789"
PASSWORD = "SyntheticTest2026!"


@pytest.fixture
def lab(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "macro_vapid_private_key", SecretStr(""))
    db = AccountService(f"sqlite:///{tmp_path / 'alerts.db'}")
    service = NotificationService(db)
    engine = MacroAlertService(service)
    monkeypatch.setattr(accounts, "account_service", db)
    monkeypatch.setattr(accounts, "notification_service", service)
    monkeypatch.setattr(notifications, "notification_service", service)
    monkeypatch.setattr(macro_alerts, "macro_alert_service", engine)
    api = FastAPI()
    api.include_router(accounts.router, prefix="/api/v1/account")
    api.include_router(notifications.router, prefix="/api/v1/notifications")
    api.include_router(macro_alerts.router, prefix="/api/v1")
    session = asyncio.run(db.register(email="test@example.com", password=PASSWORD, display_name=None))
    yield SimpleNamespace(api=api, db=db, engine=engine, service=service, uid=session.user.id,
                          headers=headers(session))
    db.engine.dispose()


def headers(session):
    return {"Authorization": "Bearer " + session.token, "X-Anatole-Account": session.user.id}


def observation(day, x=3.05, stale=False):
    return {"5Y": {"history": [(day.isoformat(), x)], "freshness": "stale" if stale else "delayed"}}


async def test_browser_closed_and_signed_out_worker_restart_and_persistence(lab, monkeypatch):
    with TestClient(lab.api, headers=lab.headers) as client:
        assert client.post(BASE + "/rules", json={"rules": [YIELD]}).status_code == 200
        assert client.post("/api/v1/account/logout").status_code == 204
        assert client.get(BASE).status_code == 401
    # No TestClient or session is open from here until the worker finishes.
    lab.db.engine.dispose()
    reopened = AccountService(lab.db.database_url)
    worker = MacroAlertService(NotificationService(reopened))

    async def rates():
        return observation(datetime.now(TORONTO).date())

    monkeypatch.setattr(rates_series, "canadian", rates)
    job = asyncio.create_task(worker.run_forever())
    try:
        async with asyncio.timeout(6):
            while worker.health()["last_checked_at"] is None:
                await asyncio.sleep(.02)
        assert worker.health()["running"]
    finally:
        job.cancel()
        await asyncio.gather(job, return_exceptions=True)
        await reopened.close()
    assert not worker.health()["running"]
    with TestClient(lab.api) as client:
        login = client.post("/api/v1/account/login", json={"email": "test@example.com", "password": PASSWORD}).json()
        auth = {**lab.headers, "Authorization": "Bearer " + login["token"]}
        response = client.get(BASE, headers=auth)
        assert response.headers["cache-control"] == "private, no-store"
        state = response.json()
        assert state["unread_count"] == state["history_count"] == 1
        rule = state["rules"][0]
        assert rule["state"] == "triggered" and rule["observation"]["x"] == 3.05
        assert rule["created_at"] <= rule["last_checked_at"] == rule["last_notified_at"]
        feed = client.get("/api/v1/notifications/feed", headers=auth).json()
        assert feed["items"][0]["id"] == state["history"][0]["id"]
        assert client.get("/api/v1/account/export", headers=auth).json()["macro_alerts"]["history"] == state["history"]
        assert client.post(BASE + "/read-all", headers=auth).json()["unread_count"] == 0
        assert client.get("/api/v1/notifications/feed", headers=auth).json()["unread_count"] == 0


def test_account_switch_retries_isolation_preferences_and_cleanup(lab):
    other = asyncio.run(lab.db.register(email="other@example.com", password=PASSWORD, display_name=None))
    auth = headers(other)
    with TestClient(lab.api) as client:
        assert client.get(BASE).status_code == 401
        assert client.get(BASE, headers={**lab.headers, "X-Anatole-Account": other.user.id}).status_code == 409
        payload = {"rules": [YIELD, YIELD]}
        first = client.post(BASE + "/rules", json=payload, headers=lab.headers).json()
        assert len(first["rules"]) == 1
        assert client.post(BASE + "/rules", json=payload, headers=lab.headers).json() == first
        endpoint = BASE + "/rules/" + first["rules"][0]["id"]
        assert client.patch(endpoint, headers=auth, json={"active": False}).status_code == 404
        assert client.delete(endpoint, headers=auth).status_code == 404
        assert not client.get(BASE, headers=auth).json()["rules"]
        assert client.patch(endpoint, headers=lab.headers, json={"active": False}).json()["rules"][0]["state"] == "suspended"
        client.put(BASE + "/preferences", headers=lab.headers, json={"muted": ["yield"]})
        assert client.patch(endpoint, headers=lab.headers, json={"active": True}).json()["rules"][0]["state"] == "muted"
        assert asyncio.run(lab.engine.tick()) == 0
        client.put(BASE + "/preferences", headers=lab.headers, json={"muted": []})
        asyncio.run(lab.engine.tick(loader=loader()))
        assert client.post(BASE + "/read-all", headers=auth).json()["unread_count"] == 0
        assert client.get(BASE, headers=lab.headers).json()["unread_count"] == 1
        assert client.delete(endpoint, headers=lab.headers).json()["history_count"] == 1
        assert client.post(BASE + "/rules", json=payload, headers=lab.headers).status_code == 200
        deleted = client.request("DELETE", "/api/v1/account/delete", headers=lab.headers,
                                 json={"password": PASSWORD, "confirmation": "SUPPRIMER"})
        assert deleted.status_code == 204
        assert client.get(BASE, headers=lab.headers).status_code == 401
        assert client.get(BASE, headers=auth).status_code == 200
    with lab.db.engine.connect() as conn:
        for table in metadata.tables.values():
            assert conn.scalar(select(func.count()).select_from(table).where(table.c.user_id == lab.uid)) == 0


def loader(x=3, stale=False):
    async def fetch(kinds):
        assert kinds == {"yield"}
        return {"rates": observation(datetime.now(TORONTO).date(), x, stale)}
    return fetch


async def test_concurrent_workers_retry_expired_lease_and_rearm_after_exit(lab):
    await lab.engine.change(lab.uid, "add", RuleBatch(rules=[YIELD]))
    now = datetime.now(UTC)
    claimed = await asyncio.to_thread(lab.engine._claim, now)
    assert len(claimed) == 1
    assert await lab.engine.tick(now=now, loader=loader()) == 0
    now += timedelta(seconds=LEASE_SECONDS + 1)
    workers = [MacroAlertService(lab.service) for _ in range(4)]
    counts = await asyncio.gather(*(w.tick(now=now, loader=loader()) for w in workers))
    assert sum(counts) == 1
    for i, (x, stale, expected) in enumerate(((4, False, 1), (2, True, 1), (3, False, 1),
                                                (2.99, False, 1), (3, False, 2)), 1):
        await lab.engine.tick(now=now + timedelta(minutes=i * 6), loader=loader(x, stale))
        state = await lab.engine.snapshot(lab.uid)
        assert state["history_count"] == expected
        if stale:
            assert state["rules"][0]["state"] == "unavailable"
    assert len((await lab.engine.snapshot(lab.uid, offset=1))["history"]) == 1


async def test_pause_during_fetch_and_global_opt_out_cannot_publish(lab):
    state = await lab.engine.change(lab.uid, "add", RuleBatch(rules=[YIELD]))
    rule_id = state["rules"][0]["id"]

    async def delayed(kinds):
        await lab.engine.change(lab.uid, "switch", (rule_id, False))
        return await loader()(kinds)

    await lab.engine.tick(loader=delayed)
    assert (await lab.engine.snapshot(lab.uid))["rules"][0]["state"] == "suspended"
    await lab.engine.change(lab.uid, "switch", (rule_id, True))
    await lab.service.save_preferences(lab.uid, NotificationPreferences(include_alerts=False))
    await lab.engine.tick(loader=loader())
    assert not (await lab.engine.snapshot(lab.uid))["history"]


async def test_failed_event_insert_rolls_back_alert_state(lab):
    await lab.engine.change(lab.uid, "add", RuleBatch(rules=[YIELD]))

    with lab.db.engine.begin() as db:
        db.exec_driver_sql("CREATE TRIGGER test_failure BEFORE INSERT ON notification_events "
                           "BEGIN SELECT RAISE(FAIL,'simulation'); END")
    from sqlalchemy.exc import IntegrityError
    with pytest.raises(IntegrityError):
        await lab.engine.tick(loader=loader())
    with lab.db.engine.begin() as db:
        db.exec_driver_sql("DROP TRIGGER test_failure")
        assert db.scalar(select(rules.c.last_notified_at)) is None
    assert (await lab.engine.snapshot(lab.uid))["history_count"] == 0
    await lab.engine.tick(now=datetime.now(UTC) + timedelta(seconds=LEASE_SECONDS + 1), loader=loader())
    assert (await lab.engine.snapshot(lab.uid))["history_count"] == 1


@pytest.mark.parametrize("bad", [
    {"kind": "decision", "level": -1}, {"kind": "change", "level": 1},
    {"kind": "issue", "region": "unknown", "level": 1}, {"kind": "price", "level": 2},
    {**YIELD, "level": True}, {**YIELD, "level": float("nan")}, {**YIELD, "tenor": "30Y"},
    {**YIELD, "region": "CA"}, {**YIELD, "user_id": "other"},
])
def test_invalid_selectors(bad):
    with pytest.raises(ValidationError):
        MacroRule.model_validate(bad)


def test_rate_events_use_common_dates_correct_units_and_stable_tokens():
    now = date(2026, 1, 5)
    data = {"rates": {
        "2Y": {"history": [("2026-01-02", 3), ("2026-01-05", 3.1)]},
        "10Y": {"history": [("2026-01-02", 3.2), ("2026-01-04", 9), ("2026-01-05", 3.05)]},
        "5Y": {"history": [("2026-01-02", 3), ("2026-01-05", 3.05)]},
        "Policy": {"history": [("2026-01-05", 3)]},
    }, "events": {"upcoming": [{"date": "2026-01-07"}],
                   "decisions": [{"date": "2026-01-01", "change_bps": -25}]}}
    book = SignalBook(data, now)
    obs, key = book.evaluate(MacroRule(kind="inverse"))
    assert key and obs["x"] == -5
    assert book.evaluate(MacroRule(kind="normal"))[1] == ""
    assert book.evaluate(MacroRule(kind="spread", dir="below", level=-5))[1]
    assert book.evaluate(MacroRule(kind="bps", tenor="5Y", dir="above", level=5))[1]
    assert book.evaluate(MacroRule(kind="policy", dir="above", level=3))[1]
    assert book.evaluate(MacroRule(kind="change"))[1]
    decision = MacroRule(kind="decision", level=3)
    a = book.evaluate(decision)
    b = SignalBook(data, now + timedelta(days=1)).evaluate(decision)
    assert a[0]["x"] == 2 and b[0]["x"] == 1 and a[1] == b[1]
    data["rates"]["2Y"]["freshness"] = "stale"
    assert SignalBook(data, now).evaluate(MacroRule(kind="inverse"))[0] is None


def test_housing_prices_calendar_registry_and_finance_signals():
    now = date(2026, 1, 5)
    data = {
        "business": {"series": {"Housing": {"history": [("2025-12-01", 205000)]},
                                "Prices": {"history": [("2025-12-01", 115)]}}},
        "registry": {"issues": [
            {"jurisdiction": "ON", "issue_date": "2026-01-05", "isin": "other"},
            {"jurisdiction": "QC", "issue_date": "2026-01-05", "stale": True, "isin": "stale"},
            {"jurisdiction": "QC", "issue_date": "2026-01-02", "maturity_date": "2026-01-10", "isin": "verified"},
        ]},
        "auction": {"auctions": [{"auction_date": "2026-01-06", "term": "3Y"}]},
        "calendar": {"events": [{"region": "QC", "kind": "budget", "day": "2026-01-03"}]},
        "finance": {"series": [
            {"region": r, "key": k, "observations": [[2023, 1], [2024, 2], [2025, i + 1]]}
            for k in SCORE_KEYS for i, r in enumerate(["QC", "ON", "BC", "AB", "MB", "NB"])
        ]},
    }
    book = SignalBook(data, now)
    for k in ("issue", "maturity", "budget", "auction"):
        obs, active = book.evaluate(MacroRule(kind=k, region="" if k == "auction" else "QC", level=7))
        assert active and obs["x"] == {"issue": 3, "maturity": 5, "budget": 2, "auction": 1}[k]
        if k == "issue":
            assert obs["tag"] == "verified"
    for k in ("inflation", "unemployment", "net_debt_gdp", "real_gdp_growth"):
        assert book.evaluate(MacroRule(kind=k, region="QC", dir="above", level=1))[1]
    score = MacroRule(kind="score", region="QC", dir="below", level=100)
    assert book.evaluate(score)[1]
    assert book.evaluate(MacroRule(kind="housing", dir="above", level=200000))[1]
    assert book.evaluate(MacroRule(kind="prices", dir="above", level=115))[1]
    data["finance"]["territorial_index"] = [{"region": "NT", "year": 2024, "score": -0.2},
                                           {"region": "NT", "year": 2025, "score": 0.2}]
    territory = MacroRule(kind="score", region="NT", dir="above", level=0.4)
    assert book.evaluate(territory)[0]["x"] == 0.4
    data["finance"]["stale"] = True
    assert SignalBook(data, now).evaluate(score)[0] is None


async def test_loaders_isolate_independent_source_failures(monkeypatch):
    from app.services import bond_registry

    async def unavailable():
        raise TimeoutError

    async def rates():
        return {"Policy": {"history": [("2026-01-01", 2)]}}

    monkeypatch.setattr(bond_registry, "get_registry", unavailable)
    monkeypatch.setattr(rates_series, "canadian", rates)
    result = await collect_inputs({"policy", "maturity"})
    assert set(result) == {"rates", "registry"}
    assert not result["registry"] and result["rates"]["Policy"]


@pytest.mark.parametrize("endpoint", [
    "http://fcm.googleapis.com/fcm/send/TEST-ONLY-0123456789",
    "https://example.org/fcm/send/TEST-ONLY-0123456789",
    "https://fcm.googleapis.com@localhost/fcm/send/TEST-ONLY-0123456789",
    ENDPOINT + "?redirect=https://example.org", ENDPOINT + "/../a",
])
def test_push_rejects_untrusted_targets(endpoint):
    assert not macro_push.supported(endpoint)


def test_push_opt_in_encrypted_at_rest_signed_empty_body_and_gone_device(lab, monkeypatch):
    from cryptography.fernet import Fernet
    from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
    from py_vapid import Vapid
    from app.schemas.macro_alerts import PushOptIn

    with pytest.raises(ValueError):
        asyncio.run(lab.engine.change(lab.uid, "subscribe", PushOptIn(endpoint=ENDPOINT, consent=True)))

    vapid = Vapid()
    vapid.generate_keys()
    private = vapid.private_key.private_bytes(Encoding.DER, PrivateFormat.PKCS8, NoEncryption())
    monkeypatch.setattr(settings, "macro_vapid_private_key",
                        SecretStr(base64.urlsafe_b64encode(private).decode()))
    monkeypatch.setattr(settings, "macro_push_storage_key", SecretStr(Fernet.generate_key().decode()))
    monkeypatch.setattr(settings, "macro_vapid_subject", "mailto:test@example.com")
    lab.engine.push = macro_push.MacroPush()
    calls = []

    class LocalConnection:
        def __init__(self, host, timeout):
            assert timeout == 5
            self.host = host

        def request(self, method, path, body, headers):
            calls.append((self.host, method, path, body, headers))

        def getresponse(self):
            return SimpleNamespace(status=410)

        def close(self):
            pass

    monkeypatch.setattr(macro_push, "HTTPSConnection", LocalConnection)
    with TestClient(lab.api, headers=lab.headers) as client:
        assert client.put(BASE + "/push", json={"endpoint": ENDPOINT, "consent": False}).status_code == 422
        state = client.put(BASE + "/push", json={"endpoint": ENDPOINT, "consent": True}).json()
        assert state["push_public_key"] and ENDPOINT not in json.dumps(state)
        with lab.db.engine.connect() as conn:
            sealed = conn.scalar(select(devices.c.sealed))
            assert sealed and "TEST-ONLY" not in sealed
        client.post(BASE + "/rules", json={"rules": [YIELD]})
        asyncio.run(lab.engine.tick(loader=loader()))
        assert client.get(BASE).json()["push_devices"] == 0
    assert len(calls) == 1
    assert calls[0][:4] == ("fcm.googleapis.com", "POST", "/fcm/send/TEST-ONLY-0123456789", b"")
    assert calls[0][4]["Authorization"].startswith("vapid ")
