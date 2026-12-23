"""All amounts are synthetic and deliberately detached from any licensed source."""
import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes.funds import router
from app.services import fund_storage, funds

URL = "/api/v1/discovery/funds"
TODAY = datetime.now(UTC).date()


@pytest.fixture
def catalogue(monkeypatch):
    data = funds.SeriesStore(funds.DATA / "funds_directory.json", database="mocked")
    monkeypatch.setattr(funds, "store", data)
    app = FastAPI()
    app.include_router(router, prefix=URL)
    with TestClient(app) as client:
        yield client, data


def sample(data, **extra):
    return {**data.base["RBF270"].model_dump(mode="json", exclude_none=True),
            "as_of": str(TODAY), **extra}


def test_empty_catalogue_is_not_ready(monkeypatch, catalogue):
    client, _ = catalogue
    monkeypatch.setattr(fund_storage, "load_publication", lambda _: [])
    report = client.get(URL + "/coverage").json()
    assert not report["complete"] and report["status"] == "empty"
    assert all(f["rights_pending"] == report["series"] == 122 for f in report["fields"].values())


def test_same_dated_source_in_every_view_and_expiry_during_outage(monkeypatch, catalogue):
    client, data = catalogue
    old = str(TODAY - timedelta(days=6))
    link = "https://www.rbcgam.com/en/ca/products/mutual-funds/RBF270/detail/"
    item = sample(data, nav=12.3456, nav_date=old, mer_pct=0, mer_date=old,
                  risk="low", risk_date=old, field_sources={"nav": link})
    permitted = ["nav", "nav_history", "mer_pct", "risk", "management_fee_pct"]
    monkeypatch.setattr(fund_storage, "load_publication", lambda _: [(item, TODAY, permitted)])
    for route, key in [("?selected=RBF270", "selected"), ("/RBF270/analysis", "fund"),
                       ("/compare?selected=RBF270", "items")]:
        response = client.get(URL + route)
        assert response.headers["Cache-Control"] == "private, no-store"
        value = response.json()[key]
        row = value if key == "fund" else value[0]
        assert row["nav"] == item["nav"] and row["mer_pct"] == 0
        assert row["coverage"]["nav"] == {"status": "stale", "as_of": old, "source_url": link}
        assert row["coverage"]["mer_pct"]["as_of"] == old
        assert row["coverage"]["risk"]["status"] == "available"
        assert row["coverage"]["management_fee_pct"] == {"status": "not_supplied"}
        assert row["coverage"]["returns"] == {"status": "rights_pending"}
    report = client.get(URL + "/coverage").json()
    assert report["status"] == "partial" and not report["complete"]
    assert report["fields"]["nav"]["stale"] == report["fields"]["mer_pct"]["available"] == 1
    def outage(_):
        raise TimeoutError
    monkeypatch.setattr(fund_storage, "load_publication", outage)
    saved = client.get(URL + "/RBF270/analysis").json()["fund"]
    assert "nav" not in saved and saved["coverage"]["risk"]["status"] == "unavailable"
    monkeypatch.setattr(fund_storage, "load_publication", lambda _: [(item, TODAY - timedelta(days=1), permitted)])
    assert "nav" not in client.get(URL + "/RBF270/analysis").json()["fund"]


def test_nav_delta_does_not_rejuvenate_expenses(catalogue):
    _, data = catalogue
    old = TODAY - timedelta(days=30)
    start = funds.Series.model_validate(sample(data, mer_pct=1, mer_date=str(old), as_of=str(old)))
    delta = funds.Series.model_validate(sample(data, nav=10, nav_date=str(TODAY)))
    result = funds.merge_series(start, delta)
    assert result.mer_date == old and result.nav_date == TODAY
    with pytest.raises(ValueError):
        funds.merge_series(result, funds.Series.model_validate(sample(data, mer_pct=1.4, mer_date=str(old-timedelta(days=1)))))


@pytest.mark.parametrize("changes", [
    {"risk_date": str(TODAY)}, {"risk": "high", "risk_date": "2099-01-01"},
    {"field_sources": {"risk": "https://funds.rbcgam.com/risk"}},
    {"risk": "low", "field_sources": {"risk": "https://wrong.example/risk"}},
    {"risk": "low", "field_sources": {"risk": "https://funds.rbcgam.com/doc?private=123"}},
    {"returns": {}, "returns_date": str(TODAY)},
])
def test_bad_field_metadata(catalogue, changes):
    with pytest.raises(ValueError):
        funds.Series.model_validate(sample(catalogue[1], **changes))


def test_no_implicit_database_or_feed_redirects(monkeypatch):
    monkeypatch.setenv("ACCOUNT_DATABASE_URL", "forbidden")
    for dsn in ("", "forbidden"):
        with pytest.raises(ValueError):
            fund_storage._connect(dsn)
    for url in ("http://example.org", "https://abc@example.org/data", "https://example.org/?key=1"):
        with pytest.raises(ValueError):
            fund_storage.download(url, "private")
    def deny(method, url, **options):
        assert method == "GET" and options["follow_redirects"] is False
        raise TimeoutError
    monkeypatch.setattr(fund_storage.httpx, "stream", deny)
    with pytest.raises(TimeoutError):
        fund_storage.download("https://feed.example/approved", None)


def test_blank_missing_and_rejected_sources_are_distinct(monkeypatch, tmp_path):
    identities = funds.DATA / "funds_directory.json"
    monkeypatch.setattr(funds, "store", funds.SeriesStore(identities))
    assert funds.coverage_summary()["source_status"] == "not_configured"
    feed = tmp_path / "funds.private.example.json"
    monkeypatch.setattr(funds, "store", funds.SeriesStore(identities, feed))
    assert funds.coverage_summary()["source_status"] == "missing"
    feed.write_text("[]", encoding="utf8")
    assert funds.coverage_summary()["source_status"] == "invalid"


def test_refresh_alert_without_secrets(monkeypatch, caplog):
    def fail():
        raise TimeoutError("provider credentials or restricted response")

    async def once(delay):
        assert delay == 6 * 3600
        raise asyncio.CancelledError

    monkeypatch.setattr(fund_storage, "refresh", fail)
    monkeypatch.setattr(fund_storage.asyncio, "sleep", once)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(fund_storage.maintain())
    assert "funds_sync_failed error=TimeoutError" in caplog.text
    assert "provider credentials" not in caplog.text


def test_catalogue_only_fails_external_release_check(monkeypatch):
    from scripts.check_funds_coverage import measure

    monkeypatch.setattr(funds, "store", funds.SeriesStore(funds.DATA / "funds_directory.json"))
    app = FastAPI()
    app.include_router(router, prefix=URL)
    with TestClient(app, base_url="http://testserver" + URL + "/") as client:
        result = measure(client)
    assert not result["complete"] and result["consistent"]
    assert result["series"] == 122 and result["etfs"] == 175
    assert not any(result["populated"].values())
