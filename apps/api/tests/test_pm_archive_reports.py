"""Month-only editions, scoped public facts, withdrawals and versioned pagination."""
from datetime import date
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import private_markets as route
from app.services import pm_archives as archive, pm_archive_reports as reports

URL = "/api/v1/private-markets/archives?collection=reports"


@pytest.fixture
def reader(monkeypatch, tmp_path):
    for name in ("REPORTS", "RIGHTS"):
        source = getattr(reports, name)
        path = tmp_path / source.name
        path.write_bytes(source.read_bytes())
        monkeypatch.setattr(reports, name, path)
    monkeypatch.setattr(archive, "today", lambda: date(2026, 12, 28))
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
