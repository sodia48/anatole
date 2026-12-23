"""Reconcile unique operations and participant-level flows."""

import json
import sqlite3

import pytest

from app.services import pm_history, pm_index as idx
from app.services.pm_queries import Filters, Markets


@pytest.fixture()
def sample(monkeypatch):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(idx.SCHEMA)
    meta = dict(earliest="2020-01-01", sector=[], sector_en=[], sources={})
    db.execute("INSERT INTO meta VALUES(?)", (json.dumps(meta),))

    def stake(name, price=None, currency="CAD"):
        extra = dict(amount=price, currency=currency) if price else {}
        return dict(name=name, role="participant", **extra)

    def item(n, recipient, people, **extras):
        return dict(id="pmh-fixture-" + str(n), company=recipient, date=f"2020-0{2*n}-01",
                    category="equity", status="announced", reviewed="2021-01-01", participants=people,
                    sources=["https://example.org/" + str(n)], rights="facts-links", **extras)

    for who, origin, family in [("A", "CA", "Alpha"), ("B", "CA", "Alpha"),
                                ("C", "US", None), ("D", "SG", None)]:
        monkeypatch.setitem(idx.INVESTOR_METADATA, who, dict(origin=dict(country=origin, type="VC"), family=family))
    rows = [
        item(1, "Canadian", [stake("A", 10), stake("B"), stake("C", 15), stake("D"), stake("Missing")],
             province="ON", country="CA", amount=100, currency="CAD", sector="Test", stage="A"),
        item(2, "Foreign issuer", [stake("A", 5, "USD")], country="SE", asset_province="QC"),
        item(3, "Foreign project", [stake("A")], country="FR"),
        item(4, "Canadian", [stake("A", 20), stake("B", 10)], province="ON", country="CA"),
    ]
    monkeypatch.setattr(pm_history, "records", lambda: iter(rows))
    pm_history.publish(db, idx.FX({}))
    db.executescript(idx.INDEXES)
    yield lambda **kw: Markets(db, Filters(**kw))
    db.close()


def test_presence_and_documented_flows(sample):
    result = sample(market="canada").investors()
    data = {a["area"]: a for a in result["origins"]}
    assert result["total"] == 5
    assert data["CA"] == dict(area="CA", investors=2, deals=3, amount=10, priced=1)
    assert data["US"]["amount"] == 15
    assert data["other"]["amount"] is data["unknown"]["amount"] is None
    us = sample(origin="US", investor_type="VC", province="ON", period="2020", quarter=1, stage="A", sector="Test")
    assert us.investors()["origins"] == [data["US"]]
    assert sample(country="SG").investors()["total"] == 1
    assert sample(partner=idx.slug("C")).investors()["total"] == 4
    assert sample(share="unconverted").investors()["total"] == 1


def test_unique_group_events_and_geography(sample):
    key = idx.slug("A")
    result = sample(scope="group", market="canada", sort="date", direction="asc", limit=1).investor(key)
    x = result["investor"]
    assert (x["count"], x["beneficiaries"], x["known"], x["converted"], x["amount"]) == (3, 2, 2, 1, 10)
    assert sum(a["count"] for a in x["quarters"]) == sum(a["count"] for a in x["years"]) == 3
    assert len(x["members"]) == 2
    assert len(result["partners"]) == 3
    assert sum(a["selected"] for a in result["events"][0]["participants"]) == 2
    second = sample(scope="group", market="canada", direction="asc", page=2, limit=1).investor(key)["events"][0]
    assert (second["beneficiary_country"], second["asset_province"], second["province"]) == ("SE", "QC", None)
    assert sample(asset="QC").investor(key)["investor"]["converted"] == 0
    assert sample(province="QC").investor(key)["investor"]["count"] == 0
    assert sample(market="abroad").investor(key)["events"][0]["company"] == "Foreign project"
    # The second round inherits the same Canadian recipient's documented sector.
    missing = sample(market="canada", sector="_").investor(key)["events"]
    assert [a["company"] for a in missing] == ["Foreign issuer"]
    assert sample(period="2020", quarter=3, scope="group").investor(key)["events"][0]["ambiguous"]
    assert sample(period="2020", quarter=3).investor(key)["investor"]["amount"] == 20


def test_published_origin_evidence():
    records = json.loads((idx.DATA / "pm_origins.json").read_text("utf8"))
    for name, entry in records.items():
        assert name and entry["url"].startswith("https://")
        assert len(entry["country"]) == 2 and entry["country"].isupper()
        pm_history.day(entry["checked"])
