"""Revocations use the real routes. All observations and grants below are synthetic."""
import json
import os
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import funds
from funds_fixtures import approve

URL = "/api/v1/discovery/funds"
TODAY = datetime.now(UTC).date()


@pytest.fixture
def publication(tmp_path, monkeypatch):
    feed = tmp_path / "snapshot.json"
    store = funds.SeriesStore(funds.DATA / "funds_directory.json", feed)
    monkeypatch.setattr(funds, "store", store)
    base = store.base["RBF266"].model_dump(mode="json", exclude_none=True)
    old = str(TODAY - timedelta(days=5))
    item = dict(base, nav=35.123, nav_date=old, as_of=str(TODAY),
                mer_pct=0, mer_date=str(TODAY), management_fee_pct=0, management_fee_date=old,
                risk="medium", risk_date=old, returns={"1y": 0}, returns_date=old,
                nav_history=[dict(date=str(TODAY - timedelta(days=6)), value=10)],
                calendar_returns={str(TODAY.year - 1): 0})
    feed.write_text(json.dumps([item]))
    path = approve(feed)
    return TestClient(app), feed, path, json.loads(path.read_text())["grants"], item


def results(client):
    for query, key in [("?selected=RBF266", "selected"), ("/RBF266/analysis", "fund"),
                       ("/compare?selected=RBF266", "items")]:
        response = client.get(URL + query)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"
        assert response.headers["cdn-cache-control"] == response.headers["vercel-cdn-cache-control"] == "no-store"
        value = response.json()[key]
        yield value if key == "fund" else value[0]


def ask(client, lang):
    r = client.post("/api/v1/assistant/chat", json={
        "message": "Fees" if lang == "en" else "Les frais",
        "context": {"surface": "other", "route": "/etf", "language": lang,
                    "metadata": {"view": "fund:RBF266"}},
    })
    assert r.status_code == 200
    return r.json()["answer"]


def test_partial_grant_history_and_utc_expiry(publication):
    client, feed, path, grants, item = publication
    grant = grants["RBF266"]
    grant["valid_until"] = str(TODAY)
    approve(feed, grants)
    for row in results(client):
        assert row["coverage"]["nav"]["status"] == "stale"
        assert row["coverage"]["mer_pct"]["status"] == "available" and row["mer_pct"] == 0
        assert row["coverage"]["calendar_returns"]["status"] == "historical"
    assert "35.123 CAD" in ask(client, "en") and "périmé" in ask(client, "fr")
    grant["allowed_fields"] = ["risk", "mer_pct", "assets"]
    approve(feed, grants)
    for row in results(client):
        assert not {"nav", "nav_date", "returns", "returns_date", "calendar_returns"} & row.keys()
        assert row["risk"] == "medium" and row["mer_pct"] == 0
        assert row["coverage"]["nav"]["status"] == "rights_pending"
    assert client.get(URL + "?risk=medium&max_mer=0").json()["total"] == 1
    assert client.get(URL + "/RBF266/analysis").json()["points"] == []
    assert client.get(URL + "/compare?selected=RBF266").json()["curves"] == []
    for lang in ["fr", "en"]:
        answer = ask(client, lang)
        assert "35.123" not in answer and "35,123" not in answer
        assert item["mer_date"] in answer and item["risk_date"] in answer
        assert ("droits non établis" if lang == "fr" else "rights not established") in answer
    grant["valid_until"] = str(TODAY - timedelta(days=1))
    approve(feed, grants)
    assert all("risk" not in row and "mer_pct" not in row for row in results(client))
    assert client.get(URL + "?risk=medium&max_mer=0").json()["total"] == 0


@pytest.mark.parametrize("failure", ["removed", "malformed", "feed", "digest", "unsupported", "currency", "series"])
def test_no_last_known_figures_when_access_cannot_be_proven(publication, failure):
    client, feed, path, grants, item = publication
    assert all("nav" in row for row in results(client))
    if failure == "removed":
        path.unlink()
    elif failure == "malformed":
        path.write_text("{")
    elif failure == "feed":
        feed.unlink()
    elif failure == "digest":
        stamp = feed.stat().st_mtime_ns
        feed.write_text(json.dumps([dict(item, nav=99)]))
        os.utime(feed, ns=(stamp, stamp))
    elif failure == "unsupported":
        feed.write_text(json.dumps([dict(item, code="TST00000")]))
        approve(feed)
    else:
        grants["RBF266"][failure] = "USD" if failure == "currency" else "INVALID"
        approve(feed, grants)
    for row in results(client):
        assert "mer_pct" not in row and "risk" not in row and "nav" not in row
        assert row["coverage"]["nav"]["status"] == ("rights_pending" if failure == "removed" else "unavailable")
    assert "35.123" not in ask(client, "en")
    feed.write_text(json.dumps([item]))
    approve(feed)
    assert all(row["nav"] == 35.123 for row in results(client))


def test_coverage_by_currency_and_field_withdrawal(publication):
    client, feed, path, grants, item = publication
    report = client.get(URL + "/coverage").json()
    assert {k: v["series"] for k, v in report["by_currency"].items()} == {"CAD": 119, "USD": 3}
    assert all(sum(counts.values()) == 122 for counts in report["fields"].values())
    assert report["by_currency"]["CAD"]["fields"]["mer_pct"]["available"] == 1
    assert report["by_currency"]["USD"]["fields"]["mer_pct"]["rights_pending"] == 3
    assert report["fields"]["nav_history"]["historical"] == 1
    item.pop("nav")
    item.pop("nav_date")
    feed.write_text(json.dumps([item]))
    approve(feed, grants)
    for row in results(client):
        assert row["coverage"]["nav"]["status"] == "not_supplied"
        assert "nav" not in row and row["coverage"]["nav_history"]["status"] == "historical"
    approve(feed, {})
    assert all("mer_pct" not in row for row in results(client))
