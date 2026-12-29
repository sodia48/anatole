"""Month-only editions, scoped public facts, withdrawals and versioned pagination."""
from contextlib import closing
from datetime import date
import json
import sqlite3

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import private_markets as route
from app.services import pm_archives as archive, pm_archive_reports as reports, pm_index as idx

DAY = date(2026, 12, 28)
URL = "/api/v1/private-markets/archives?collection=reports"


@pytest.fixture
def reader(monkeypatch, tmp_path):
    for name in ("REPORTS", "RIGHTS"):
        source = getattr(reports, name)
        path = tmp_path / source.name
        path.write_bytes(source.read_bytes())
        monkeypatch.setattr(reports, name, path)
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
    monkeypatch.setattr(archive, "today", lambda: DAY)
    monkeypatch.setattr(idx, "today", lambda: DAY)
    monkeypatch.delenv("PM_DOCUMENTED_ARCHIVES", raising=False)
    app = FastAPI()
    app.include_router(route.router, prefix="/api/v1")
    with TestClient(app) as client:
        yield client


def load(path):
    return json.loads(path.read_bytes())


def replace(path, data):
    path.write_text(json.dumps(data), encoding="utf8")


def test_reports_distinguish_sites_entities_and_dates(reader):
    result = reader.get(URL)
    assert result.status_code == 200 and "no-store" in result.headers["cache-control"]
    page = result.json()
    assert page["license_url"] == reports.LICENSE and page["attribution"] == reports.CREDIT
    assert page["total"] == 2 and page["collection"] == "reports"
    company, mine = page["items"]
    assert company["kind"] == "entity_report" and company["parties"] == ["Alexco Resource Corporation"]
    assert company["buyer"] == "Hecla Mining Company" and company["site"] == "Keno Hill mine"
    assert company["announced_month"] == "2022-07" and company["effective_month"] == "2022-09"
    assert company["edition_month"] == "2022-10" and company["resources"]["en"]["page"] == 14
    assert mine["kind"] == "asset_report" and mine["parties"] == ["Minto mine"]
    assert mine["edition_month"] == "2019-10" and mine["announced_month"] == "2019-06"
    assert mine["buyer"] == "Pembridge Resources" and mine["seller"] == "Capstone Mining Corp."
    assert mine["effective_month"] is None and set(mine["resources"]) == {"en", "fr"}
    for item in page["items"]:
        assert item["site_region"] == "YT" and len(item["keys"]) == 1
        for field in ("published_on", "effective_on", "price", "currency", "nonlisted", "entity_jurisdiction"):
            assert item[field] is None
    assert reader.get(URL + "&year=2019&q=capstone").json()["items"] == [mine]
    assert reader.get(URL + "&year=2022&q=keno").json()["items"] == [company]
    for year in ("1996", "2023", "2026"):
        assert reader.get(URL + "&year=" + year).json()["total"] == 0
    for query in ("year=1995", "year=2027", "kind=reported_transfer", "collection=documents"):
        assert reader.get(URL + "&" + query).status_code == 422


@pytest.mark.parametrize("edit", ["expiry", "withdraw", "unmatched", "missing"])
def test_reports_replay_withdrawal_and_version(reader, monkeypatch, edit):
    rows = load(reports.REPORTS)
    monkeypatch.setattr(archive, "PAGE_SIZE", 1)
    page = reader.get(URL).json()
    url = URL + "&page=2&version=" + page["version"]
    assert reader.get(url).json()["items"][0]["edition_month"] == "2019-10"
    replace(reports.REPORTS, rows * 2)
    assert reader.get(URL).json() == page
    rights = load(reports.RIGHTS)
    key = page["items"][0]["item"]
    if edit == "expiry":
        rights[key]["expires_on"] = "2026-12-28"
    elif edit == "withdraw":
        rights[key]["withdrawn_through"] = 1
    elif edit == "unmatched":
        replace(reports.REPORTS, rows + [dict(next(r for r in rows if r["item"] == key), revision=2)])
    else:
        del rights[key]
    replace(reports.RIGHTS, rights)
    assert reader.get(URL).json()["total"] == 1
    assert reader.get(URL + "&q=hecla").json()["total"] == 0
    assert reader.get(url).status_code == 409


@pytest.mark.parametrize("damage", ["url", "edition", "license", "scope", "conflict", "new_revision",
                                     "day", "month", "new_field", "key", "attribution", "link"])
def test_reports_reject_unreviewed_rehash(reader, damage):
    rows, rights = load(reports.REPORTS), load(reports.RIGHTS)
    record = rows[0]
    grant = rights[record["item"]]
    if damage == "url":
        grant["source"] = "https://other.invalid"
    elif damage == "license":
        grant["license"] = "OpenMB-1.0"
    elif damage == "scope":
        grant["use"] = "prices"
    elif damage == "conflict":
        rows.append(dict(record, price=1))
    elif damage == "new_revision":
        grant["revision"] = record["revision"] = 2
    elif damage == "link":
        record["resources"]["en"]["url"] = "https://other.invalid"
    else:
        changes = {"day": ("published_on", "2019-10-01"), "month": ("edition_month", "2019-11"),
                   "edition": ("effective_on", "2019-06-01"), "new_field": ("unreviewed", True),
                   "key": ("keys", ["new"]), "attribution": ("buyer", "Other")}
        field, value = changes[damage]
        record[field] = value
    grant["sha256"] = archive.digest(record)
    replace(reports.REPORTS, rows)
    replace(reports.RIGHTS, rights)
    result = reader.get(URL)
    assert result.status_code == 503 and "no-store" in result.headers["cache-control"]
    assert "Minto" not in result.text


def test_reports_review_gate_and_master_switch(reader, monkeypatch):
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 27))
    assert reader.get(URL).json()["total"] == 0
    monkeypatch.setenv("PM_DOCUMENTED_ARCHIVES", "0")
    monkeypatch.setattr(reports, "read_reports", lambda _: pytest.fail("read while disabled"))
    assert reader.get(URL).status_code == 404


@pytest.mark.parametrize("invalid", ["2019", "2019-00", "2019-13", "2019-1", "1995-12", "2019-06-01", None])
def test_month_precision(invalid):
    with pytest.raises(ValueError):
        reports.month(invalid)


def test_reports_exact_subjects_are_never_legal_matches(reader):
    # A similar name in a different place and an unrelated investor name
    # on another event are not a match. No automatic link, even on a name hit.
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("INSERT INTO c(id,name,province) VALUES('a','Alexco Resource Corporation','QC')")
        db.execute("INSERT INTO events(id,company_id,kind,info) VALUES('a1','a','debt','{}')")
        db.execute("INSERT INTO events(id,kind,info) VALUES('other','acquisition',?)",
                   (json.dumps({"target": "Alexcorp Ltd", "buyer": "Hecla"}),))
        db.execute("INSERT INTO investors(id,name) VALUES('i','Hecla Mining Company')")
        db.execute("INSERT INTO participants(event_id,company_id,investor_id) VALUES('a1','different','i')")
        db.commit()
    before = idx.INDEX.read_bytes()
    page = reader.get(URL).json()
    assert page["total"] == 2
    for item in page["items"]:
        assert item["entity_jurisdiction"] is None
        assert not {"company_id", "issuer_id", "funding", "deal", "headquarters"} & item.keys()
    assert idx.INDEX.read_bytes() == before


@pytest.mark.parametrize("collision", ["catalogue", "pdf", "key", "id", "parties", "name", "alias", "investor",
                                        "unresolved_target"])
def test_reports_check_sources_and_linked_names_on_one_event_before_filtering(reader, collision):
    row = load(reports.REPORTS)[0]
    with closing(sqlite3.connect(idx.INDEX)) as db:
        # No event-year filter. Effective year and publication year need not coincide.
        db.execute("INSERT INTO c(id,name,info) VALUES('x','Example','{}')")
        db.execute("UPDATE events SET company_id='x',kind='equity'")
        info = dict(catalogue=row["catalogue"], pdf=row["resources"]["fr"]["url"],
                    key=row["keys"][0], id=row["item"], parties="Pembridge and Capstone",
                    name="HECLA", alias="Hecla", investor="Mine de Minto",
                    unresolved_target="Alexco Resource Corporation")[collision]
        db.execute("UPDATE events SET info=?", (json.dumps({"reference": info}),))
        if collision == "name":
            db.execute("UPDATE c SET info=?", (json.dumps({"aliases": ["Alexco"]}),))
        if collision == "alias":
            db.execute("INSERT INTO alias VALUES('keno-hill','x')")
        if collision == "investor":
            db.execute("INSERT INTO investors(id,name) VALUES('i','Pembridge Resources')")
            db.execute("INSERT INTO participants(event_id,company_id,investor_id) VALUES('existing','x','i')")
        if collision == "unresolved_target":
            db.execute("UPDATE events SET kind='acquisition'")
        db.commit()
    failure = reader.get(URL + "&year=2001")
    assert failure.status_code == 503 and "no-store" in failure.headers["cache-control"]
    assert "Alexco" not in failure.text and "Pembridge" not in failure.text


@pytest.mark.parametrize("condition", ["blocked", "missing", "stale", "pending", "invalid", "swapped"])
def test_reports_never_reuse_approval_on_invalid_index(reader, monkeypatch, condition):
    assert reader.get(URL).status_code == 200
    if condition == "blocked":
        monkeypatch.setattr(idx, "blocked", "review")
    elif condition == "missing":
        monkeypatch.setattr(idx, "INDEX", idx.INDEX.with_name("absent.sqlite"))
    elif condition == "stale":
        monkeypatch.setattr(idx, "verified", dict(idx.verified, revision="wrong"))
    elif condition == "pending":
        monkeypatch.setattr(idx, "_pending", True)
    elif condition == "invalid":
        idx.INDEX.write_bytes(b"fixture")
    else:
        old = reports.snapshot_key()
        sequence = iter([old, (old[0] + 1, *old[1:])])
        monkeypatch.setattr(reports, "snapshot_key", lambda: next(sequence))
    assert reader.get(URL).status_code == 503


def test_reports_version_changes_after_verified_index_replacement(reader, monkeypatch):
    version = reader.get(URL).json()["version"]
    new = dict(idx.verified, revision="revision2")
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("UPDATE meta SET value=?", (json.dumps(dict(initializing=False, manifest=new)),))
        db.commit()
    monkeypatch.setattr(idx, "verified", new)
    assert reader.get(URL + "&version=" + version).status_code == 409
    assert reader.get(URL).json()["version"] != version


def test_reports_per_resource_approval_even_when_snapshot_unchanged(reader):
    first = reader.get(URL).json()
    mine = first["items"][1]
    rights = load(reports.RIGHTS)
    fr = mine["resources"]["fr"]["url"].split("/resource/")[1].split("/")[0]
    del rights[mine["item"]]["approved_resources"][fr]
    replace(reports.RIGHTS, rights)
    assert reader.get(URL).json()["total"] == 1
    assert reader.get(URL + "&q=Pembridge").json()["total"] == 0
    assert reader.get(URL + "&version=" + first["version"]).status_code == 409


@pytest.mark.parametrize(("values", "expected"), [
    ({"target": "Minto", "buyer": "Pembridge Resources"}, 503),
    ({"target": "Minto", "seller": "Capstone Mining Corp."}, 503),
    ({"target": "mine de cuivre de Minto"}, 503),
    ({"target": "Minto", "buyer": "Other"}, 200),
    ({"buyer": "Hecla", "aliases": ["Keno", "Hill"]}, 200),
    ({"buyer": "Hecla", "aliases": ["Keno Hill"]}, 503),
])
def test_reports_require_same_event_and_intact_aliases(reader, values, expected):
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("UPDATE events SET kind='acquisition',info=?", (json.dumps(values),))
        db.commit()
    assert reader.get(URL).status_code == expected


@pytest.mark.parametrize(("reference", "expected"), [("used", 503), ("unrelated", 200), ("missing", 503)])
def test_reports_indirect_source_checked_only_if_used(reader, reference, expected):
    with closing(sqlite3.connect(idx.INDEX)) as db:
        meta = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])
        meta["sources"] = {"used": {"source_url": load(reports.REPORTS)[1]["catalogue"]},
                           "unrelated": {"source_url": "https://example.invalid/other"}}
        db.execute("UPDATE meta SET value=?", (json.dumps(meta),))
        db.execute("UPDATE events SET info=?", (json.dumps({"source_key": reference}),))
        db.commit()
    assert reader.get(URL).status_code == expected


def test_reports_malformed_event_blocks_screening(reader):
    with closing(sqlite3.connect(idx.INDEX)) as db:
        db.execute("UPDATE events SET info='not JSON'")
        db.commit()
    assert reader.get(URL).status_code == 503
