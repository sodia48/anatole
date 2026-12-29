"""Offline product route, scoped documentary rights and protection of transaction counters."""
from contextlib import closing
from datetime import date
import json
import sqlite3

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import private_markets as route
from app.services import pm_archives as archive, pm_index as idx

BASE = "/api/v1/private-markets/"
URL = BASE + "archives"


@pytest.fixture
def review(tmp_path, monkeypatch):
    for key in ("RIGHTS", "NOTICES"):
        path = getattr(archive, key)
        target = tmp_path / path.name
        target.write_bytes(path.read_bytes())
        monkeypatch.setattr(archive, key, target)
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 28))
    monkeypatch.delenv("PM_DOCUMENTED_ARCHIVES", raising=False)
    app = FastAPI()
    app.include_router(route.router, prefix="/api/v1")
    with TestClient(app) as client:
        yield client


def read(path):
    return json.loads(path.read_bytes())


def replace(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


@pytest.mark.parametrize("setting", ["0", "false", "", "yes"])
def test_archive_disabled_before_read(review, monkeypatch, setting):
    monkeypatch.setenv("PM_DOCUMENTED_ARCHIVES", setting)
    monkeypatch.setattr(archive, "read_notices", lambda _: pytest.fail("read while disabled"))
    result = review.get(URL)
    assert result.status_code == 404 and "no-store" in result.headers["cache-control"]


def test_announcement_and_economic_day_are_separate(review):
    res = review.get(URL, params={"q": "st amant", "year": "2005", "kind": "asset_agreement"})
    assert res.status_code == 200 and "no-store" in res.headers["cache-control"]
    data = res.json()
    assert data["license_url"] == archive.LICENSE and data["attribution"] == archive.CREDIT
    row, = data["items"]
    assert row["keys"] == ["source:openmb:27654:hydra-house-facilities"]
    assert row["published_on"] == "2005-04-21" and row["effective_on"] is None
    assert row["facilities"] == 14 and row["scope"] == 15
    assert not ({"amount", "currency", "closing", "stake_percent", "seller_id", "company_id"} & row.keys())
    assert review.get(URL, params={"year": "1996"}).json()["total"] == 0
    assert review.get(URL, params={"year": "2002", "q": "Hydra House"}).json()["total"] == 0


def test_context_is_not_a_sale_or_four_rounds(review):
    x, = review.get(URL, params={"q": "contrimmune"}).json()["items"]
    assert x["published_on"] == "2002-10-22" and len(x["keys"]) == len(x["parties"]) == 4
    assert x["effective_on"] is None and "participants" not in x
    y, = review.get(URL, params={"kind": "bond_offer"}).json()["items"]
    assert (y["symbol"], y["nominal"]) == ("$", 400000)
    assert not ({"amount", "currency", "funding", "cad"} & y.keys())


@pytest.mark.parametrize("query", ["year=1995", "year=2027", "year=2005&year=2000", "kind=debt",
                                   "q=%20", "page=0", "page=abc", "sort=funding", "q=" + "a"*81])
def test_invalid_scope_fails_closed(review, query):
    response = review.get(URL + "?" + query)
    assert response.status_code == 422 and "no-store" in response.headers["cache-control"]
    assert "Hydra" not in response.text


def test_paging_replay_and_revocation(review):
    data = review.get(URL).json()
    assert data["total"] == 6 and data["more"]
    assert [x["item"] for x in data["items"]] == ["1238", "27654"]
    p2 = {"page": "2", "version": data["version"]}
    middle = review.get(URL, params=p2).json()
    assert [x["item"] for x in middle["items"]] == ["26164", "24642"] and middle["more"]
    last = review.get(URL, params=dict(p2, page=3)).json()
    assert [x["item"] for x in last["items"]] == ["24159", "23442"] and not last["more"]
    assert review.get(URL, params={"page": "2"}).status_code == 409
    assert review.get(URL, params=dict(p2, q="bond")).status_code == 409
    assert review.get(URL, params=dict(p2, page=4)).status_code == 404
    rows = read(archive.NOTICES)
    replace(archive.NOTICES, rows + rows[::-1])
    assert review.get(URL).json() == data
    policy = read(archive.RIGHTS)
    policy["27654"]["withdrawn_through"] = 1
    replace(archive.RIGHTS, policy)
    assert review.get(URL, params=p2).status_code == 409
    blocked = review.get(URL)
    assert "Hydra" not in blocked.text and blocked.json()["total"] == 5


def test_conflicting_copy_and_unapproved_revision(review, monkeypatch):
    rows = read(archive.NOTICES)
    replace(archive.NOTICES, rows + [dict(rows[0], facilities=1)])
    assert review.get(URL).status_code == 503
    revised = dict(rows[0], revision=2)
    replace(archive.NOTICES, [revised] + rows)
    assert "Hydra" not in review.get(URL).text
    policy = read(archive.RIGHTS)
    policy["27654"].update(withdrawn_through=1, revision=2, sha256=archive.digest(revised))
    replace(archive.RIGHTS, policy)
    assert review.get(URL).status_code == 503
    monkeypatch.setitem(archive.APPROVED, ("27654", 2), archive.digest(revised))
    assert review.get(URL, params={"year": "2005"}).json()["items"][0]["revision"] == 2
    replace(archive.NOTICES, rows)
    assert "Hydra" not in review.get(URL).text


def test_missing_expired_and_unavailable_rights(review):
    policy = read(archive.RIGHTS)
    del policy["27654"]
    policy["26164"]["expires_on"] = "2026-12-28"
    replace(archive.RIGHTS, policy)
    remaining = review.get(URL).json()
    second = review.get(URL, params={"page": 2, "version": remaining["version"]}).json()
    assert [r["item"] for r in remaining["items"] + second["items"]] == ["1238", "24642", "24159", "23442"]
    archive.RIGHTS.unlink()
    response = review.get(URL)
    assert response.status_code == 503 and "no-store" in response.headers["cache-control"]
    assert "Phiber" not in response.text


@pytest.mark.parametrize("bad", [dict(expires_on=""), dict(license="unknown"), dict(source="https://example.org/"),
                                 dict(use="republication"), dict(sha256="0"*64), dict(revision=True)])
def test_wrong_rights_or_fingerprint(review, bad):
    policy = read(archive.RIGHTS)
    policy["27654"].update(bad)
    replace(archive.RIGHTS, policy)
    r = review.get(URL)
    assert r.status_code == 503 and "Hydra" not in r.text


def test_unreviewed_extra_field_and_unavailable_future(review, monkeypatch):
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 27))
    assert review.get(URL).json()["total"] == 0
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 28))
    rows = read(archive.NOTICES)
    rows[0]["amount"] = 0
    replace(archive.NOTICES, rows)
    policy = read(archive.RIGHTS)
    policy["27654"]["sha256"] = archive.digest(rows[0])
    replace(archive.RIGHTS, policy)
    assert review.get(URL).status_code == 503


@pytest.mark.parametrize("patch", [{"facilities": True}, {"buyer": ["unknown"]}, {"effective_on": "2005-04-21"}])
def test_even_matching_hash_cannot_expand_fact_scope(review, patch):
    rows, policy = read(archive.NOTICES), read(archive.RIGHTS)
    rows[0].update(patch)
    policy["27654"]["sha256"] = archive.digest(rows[0])
    replace(archive.NOTICES, rows)
    replace(archive.RIGHTS, policy)
    assert review.get(URL).status_code == 503


def test_unchanged_product_totals_and_exports(review, tmp_path, monkeypatch):
    path = tmp_path / "index.sqlite"
    source = dict(source_name="Fixture", source_url="https://example.org", source_license="OGL-Canada-2.0",
                  published_at="2026-03-01", retrieved_at="2026-03-05")
    company = dict(source, id="org", name="Fiction", province="MB", country="CA", kind="private")
    event = dict(source, id="round-a", company_id="org", date="2026-03-01", amount=450,
                 currency="CAD", status="closed", kind="equity", participants=["Test capital"])
    aid = dict(source, id="round-a", company_id="org", date="2026-03-01",
               amount=100, currency="CAD", status="committed", kind="grant")
    with closing(sqlite3.connect(path)) as db:
        idx.load_index(db, [company], [event], [aid], {}, {})
        db.commit()
    monkeypatch.setattr(idx, "INDEX", path)
    monkeypatch.setattr(idx, "_pending", False)
    route._aggregate.cache_clear()

    def snapshot():
        result = {}
        for view in ("overview", "deals", "support", "investors", "companies.csv"):
            response = review.get(BASE + view)
            assert response.status_code == 200
            result[view] = response.content
        return result

    try:
        before = snapshot()
        assert json.loads(before["overview"])["amount"] == 450
        assert json.loads(before["deals"])["total"] == 1
        assert json.loads(before["support"])["items"][0].get("participants", []) == []
        assert review.get(URL).json()["total"] == 6
        route._aggregate.cache_clear()
        assert before == snapshot()
        with closing(idx.connect()) as db:
            assert tuple(db.execute("select count(*),sum(cad),sum(funding) from events").fetchone()) == (1, 450, 1)
            assert idx.audit(db)["participations"] == 1
    finally:
        route._aggregate.cache_clear()


@pytest.mark.parametrize("mutation", ["renamed", "new_source", "access_date"])
def test_rights_file_alone_cannot_authorize_another_projection(review, mutation):
    rows, policy = read(archive.NOTICES), read(archive.RIGHTS)
    if mutation == "access_date":
        policy["27654"]["accessed_on"] = "2026-12-27"
    else:
        rows[0]["buyer"] = "Other organization"
        if mutation == "new_source":
            rows[0]["item"] = "999"
            rows[0]["keys"] = ["source:openmb:999:other"]
            policy["999"] = policy.pop("27654")
            policy["999"]["source"] = policy["999"]["source"].replace("27654", "999")
        policy[rows[0]["item"]]["sha256"] = archive.digest(rows[0])
    replace(archive.NOTICES, rows)
    replace(archive.RIGHTS, policy)
    result = review.get(URL)
    assert result.status_code == 503 and "Other organization" not in result.text


@pytest.mark.parametrize("term,year,key", [
    ("Leiner", "1999", "24159"), ("Potamine", "2007", "1238"), ("Linnet", "1998", "23442"),
])
def test_reported_transfers_are_dated_only_by_publication(review, term, year, key):
    res = review.get(URL, params={"kind": "reported_transfer", "year": year, "q": term})
    assert res.status_code == 200 and "no-store" in res.headers["cache-control"]
    data = res.json()
    assert data["attribution"] == archive.CREDIT and data["license_url"] == archive.LICENSE
    x, = data["items"]
    assert x["item"] == key and x["effective_on"] is None and x["published_on"].startswith(year)
    assert not ({"currency", "amount", "company_id", "cad", "funding", "closed_at", "seller_id"} & x.keys())
    if key == "24159":
        assert x["event_year"] == 1997 and x["buyer"] == "Leiner Health Products Inc."
        assert "price_units" not in x and not review.get(URL, params={"year": "1997"}).json()["items"]
    if key == "1238":
        assert x["buyer"] == "BHP Billiton" and x["seller"] == "Potamine Corporation of Canada"
        assert not ({"stake_percent", "event_year", "price_units"} & x.keys())
    if key == "23442":
        assert (x["stake_percent"], x["price_units"], x["symbol"]) == (24, 432000, "$")
        assert "buyer" not in x and "event_year" not in x
    rights = read(archive.RIGHTS)
    rights[key]["withdrawn_through"] = 1
    replace(archive.RIGHTS, rights)
    assert review.get(URL, params={"q": term}).json()["items"] == []


def test_transfer_unknown_unit_and_day_cannot_be_filled_by_policy(review):
    rows = read(archive.NOTICES)
    row = next(x for x in rows if x["item"] == "23442")
    row.update(currency="CAD", effective_on=row["published_on"])
    rights = read(archive.RIGHTS)
    rights["23442"]["sha256"] = archive.digest(row)
    replace(archive.RIGHTS, rights)
    replace(archive.NOTICES, rows)
    assert review.get(URL).status_code == 503
