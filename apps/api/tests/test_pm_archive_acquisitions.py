"""Product route, isolated current index and strict historical admission."""
from contextlib import closing
from datetime import date
import json
import sqlite3

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import private_markets as route
from app.services import pm_archives as archive, pm_archive_acquisitions as history, pm_index as idx

BASE = "/api/v1/private-markets/"
DOCS = BASE + "archives"
URL = DOCS + "?collection=acquisitions"
ITEM = "ca-ma-ccs-complete-20110107"
DAY = date(2026, 12, 28)


def load(path):
    return json.loads(path.read_bytes())


def write(path, obj):
    path.write_text(json.dumps(obj), encoding="utf8")


@pytest.fixture
def reader(tmp_path, monkeypatch):
    monkeypatch.delenv("PM_DOCUMENTED_ARCHIVES", raising=False)
    monkeypatch.delenv("PM_HISTORICAL_TRANSFERS", raising=False)
    monkeypatch.setattr(archive, "today", lambda: DAY)
    monkeypatch.setattr(idx, "today", lambda: DAY)
    for name in ("TRANSFERS", "GRANTS"):
        src = getattr(history, name)
        path = tmp_path / src.name
        path.write_bytes(src.read_bytes())
        monkeypatch.setattr(history, name, path)
    path = tmp_path / "current.sqlite"
    manifest = dict(day=DAY.isoformat(), revision="fixture")
    with closing(sqlite3.connect(path)) as db:
        db.executescript(idx.SCHEMA)
        db.execute("INSERT INTO meta VALUES(?)", (json.dumps(dict(initializing=False, manifest=manifest)),))
        db.execute("INSERT INTO events(id,date,info,deal,funding,cad) VALUES('existing','2020-01-01','{}',1,1,500)")
        db.commit()
    monkeypatch.setattr(idx, "INDEX", path)
    monkeypatch.setattr(idx, "_pending", False)
    monkeypatch.setattr(idx, "verified", manifest)
    monkeypatch.setattr(idx, "blocked", None)
    app = FastAPI()
    app.include_router(route.router, prefix="/api/v1")
    with TestClient(app) as client:
        yield client


def test_closed_share_transfer_independent_of_disclosures_and_funding(reader):
    before = idx.INDEX.read_bytes()
    result = reader.get(URL)
    assert result.status_code == 200 and "no-store" in result.headers["cache-control"]
    page = result.json()
    assert page["total"] == 1 and page["collection"] == "acquisitions"
    row, = page["items"]
    assert row["buyer"] == "CCS Corp." and row["target"] == "Complete Environmental Inc."
    assert row["included"] == "Babkirk" and row["asset_province"] == "BC"
    assert row["status"] == "closed" and row["kind"] == "share_acquisition" and row["funding"] is False
    assert row["effective_on"] == "2011-01-07" and row["published_on"] == "2015-01-22"
    assert row["evidence_paragraph"] == 7 and row["discrepancy_paragraph"] == 1
    assert all(row[k] is None for k in ("price", "currency", "headquarters", "listing_status", "financing_amount"))
    assert row["source"].endswith("14603/1/document.do#page=16") and page["license_url"] == history.ORDER
    for q in ("CCS", "Babkirk", "Complete"):
        assert reader.get(URL + "&year=2011&q=" + q).json()["items"] == [row]
    assert reader.get(URL + "&year=2015").json()["total"] == 0
    assert reader.get(URL + "&year=2010").json()["total"] == 0
    assert reader.get(URL + "&year=2017").status_code == 422
    assert reader.get(URL + "&kind=bond_offer").status_code == 422
    assert reader.get(DOCS + "?version=" + page["version"]).status_code == 409
    assert reader.get(DOCS).json()["total"] == 6
    assert idx.INDEX.read_bytes() == before


def test_idempotent_replay_withdrawal_and_no_fallback(reader, monkeypatch):
    rows, policy = load(history.TRANSFERS), load(history.GRANTS)
    version = reader.get(URL).json()["version"]
    write(history.TRANSFERS, rows * 2)
    assert reader.get(URL).json()["version"] == version
    policy[ITEM]["withdrawn_through"] = 1
    write(history.GRANTS, policy)
    assert reader.get(URL + "&version=" + version).status_code == 409
    assert reader.get(URL).json()["items"] == []
    updated = dict(rows[0], revision=2)
    write(history.TRANSFERS, rows + [updated])
    assert reader.get(URL).json()["items"] == []
    policy[ITEM].update(revision=2, sha256=archive.digest(updated))
    write(history.GRANTS, policy)
    assert reader.get(URL).status_code == 503
    monkeypatch.setitem(archive.APPROVED, (ITEM, 2), archive.digest(updated))
    assert reader.get(URL).json()["items"][0]["revision"] == 2
    policy[ITEM]["expires_on"] = DAY.isoformat()
    write(history.GRANTS, policy)
    assert reader.get(URL).json()["items"] == []


@pytest.mark.parametrize("change", [
    dict(price=0), dict(currency="CAD"), dict(listing_status="private"), dict(target="Babkirk"),
    dict(effective_on="2015-01-22"), dict(effective_on="2010-02-01"), dict(status="announced"),
    dict(discrepancy_paragraph=None), dict(evidence_paragraph=1), dict(person="fiction"), dict(funding=True),
])
def test_cannot_expand_review_even_with_changed_digest(reader, change):
    rows, policy = load(history.TRANSFERS), load(history.GRANTS)
    rows[0].update(change)
    policy[ITEM].update(sha256=archive.digest(rows[0]))
    write(history.TRANSFERS, rows)
    write(history.GRANTS, policy)
    response = reader.get(URL)
    assert response.status_code == 503 and "Complete" not in response.text


@pytest.mark.parametrize("change", [dict(authority="OpenMB"), dict(use="redistribution"),
                                   dict(sha256="a"*64), dict(source="https://example.org/")])
def test_unverified_authority(reader, change):
    policy = load(history.GRANTS)
    policy[ITEM].update(change)
    write(history.GRANTS, policy)
    assert reader.get(URL).status_code == 503


@pytest.mark.parametrize("event", [
    ("new", "2011-01-07", "{}"), ("renamed", "2015-01-22", '{"name":"Complete Environmental"}'),
    ("child", "2019-01-01", '{"old":"Babkirk"}'), (ITEM, "2020-03-20", "{}"),
])
def test_dynamic_index_collisions_block_only_new_projection(reader, event):
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("INSERT INTO events(id,date,info) VALUES(?,?,?)", event)
        db.commit()
    assert reader.get(URL).status_code == 503
    assert reader.get(DOCS).json()["total"] == 6


@pytest.mark.parametrize("aliases, expected", [
    (["Other", "Complete Environmental Inc."], 503),
    (["BABKIRK"], 503),
    (["Complete Ltd", "Environmental Ltd"], 200),
    (["Other"], 200),
    ([], 200),
])
def test_only_aliases_of_the_linked_company_can_block_transfers(reader, aliases, expected):
    # Use the indexer's serialized shape. An unrelated company or source is not a match.
    with closing(sqlite3.connect(idx.INDEX)) as db:
        for key, names in (("linked", aliases), ("unlinked", ["Babkirk"])):
            values = idx.company_values(dict(
                id=key, name="Fixture " + key, aliases=names, source_name="Babkirk",
                source_license="fixture", source_url="https://example.org/", retrieved_at="2026-12-01",
            ), None)
            db.execute("INSERT INTO c(id,name,info) VALUES(?,?,?)", (values[0], values[1], values[-2]))
        db.execute("UPDATE events SET company_id='linked' WHERE id='existing'")
        db.commit()

    before = idx.INDEX.read_bytes()
    result = reader.get(URL)
    assert result.status_code == expected and "no-store" in result.headers["cache-control"]
    if expected == 503:
        assert result.json() == {"detail": "Archive unavailable"}
    else:
        assert result.json()["total"] == 1
        assert result.json()["items"][0]["funding"] is False
    assert reader.get(DOCS).json()["total"] == 6
    assert idx.INDEX.read_bytes() == before


def test_default_no_rights_future_review_and_index_unavailability(reader, monkeypatch):
    monkeypatch.setenv("PM_HISTORICAL_TRANSFERS", "0")
    assert reader.get(URL).status_code == 404
    monkeypatch.delenv("PM_HISTORICAL_TRANSFERS", raising=False)
    monkeypatch.setattr(idx, "verified", None)
    assert reader.get(URL).status_code == 503
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 27))
    assert reader.get(URL).json()["total"] == 0
    history.GRANTS.unlink()
    assert reader.get(URL).status_code == 503

@pytest.mark.parametrize("reason", ["stale", "pending", "blocked", "midnight", "rebuild"])
def test_index_cannot_change_under_read(reader, monkeypatch, reason):
    if reason == "stale":
        monkeypatch.setattr(idx, "verified", {"day": "2026-12-27"})
    elif reason == "pending":
        monkeypatch.setattr(idx, "_pending", True)
    elif reason == "blocked":
        monkeypatch.setattr(idx, "blocked", "changed")
    elif reason == "midnight":
        monkeypatch.setattr(idx, "today", lambda: date(2026, 12, 29))
    else:
        status = idx.describe

        def changed(meta, day):
            monkeypatch.setattr(idx, "generation", idx.generation + 1)
            return status(meta, day)
        monkeypatch.setattr(idx, "describe", changed)
    result = reader.get(URL)
    assert result.status_code == 503 and "Complete" not in result.text
    assert reader.get(DOCS).status_code == 200


def test_warm_collision_decision_rechecks_version_and_grants(reader, monkeypatch):
    before = reader.get(URL).json()
    hits = history.disjoint.cache_info().hits
    assert reader.get(URL).json() == before
    assert history.disjoint.cache_info().hits > hits
    monkeypatch.setenv("PM_HISTORICAL_TRANSFERS", "")
    assert reader.get(URL).status_code == 404
    monkeypatch.delenv("PM_HISTORICAL_TRANSFERS")
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("UPDATE meta SET value=?", (json.dumps(dict(initializing=False, manifest={
            "day": DAY.isoformat(), "revision": "replacement"})),))
        db.commit()
    monkeypatch.setattr(idx, "generation", idx.generation + 1)
    monkeypatch.setattr(idx, "verified", {"day": DAY.isoformat(), "revision": "replacement"})
    assert reader.get(URL + "&version=" + before["version"]).status_code == 409
    assert reader.get(URL).json()["total"] == 1
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("INSERT INTO events(id,date,info) VALUES ('old','2018-04-02',?)",
                   (json.dumps({"old_name": "Babkirk"}),))
        db.commit()
    monkeypatch.setattr(idx, "generation", idx.generation + 1)
    assert reader.get(URL).status_code == 503
    assert reader.get(DOCS).json()["total"] == 6
