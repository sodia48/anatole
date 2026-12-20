from contextlib import closing

import pytest

from app.services import pm_index as idx, pm_intelligence as engine
from app.services.pm_queries import Filters, Markets
from app.services.pm_assistant import _Answer, match_private


@pytest.fixture(scope="module")
def snapshot(tmp_path_factory):
    path = tmp_path_factory.mktemp("profile") / "pm.db"
    idx.build(path)
    return path


@pytest.mark.parametrize("lang", ["fr", "en"])
def test_dossier(snapshot, lang):
    with closing(idx.connect(snapshot)) as db:
        m = Markets(db, Filters(lang=lang))
        row = m.company("sec-0001113260")
        x = row["company"]
        assert (x["ticker"], x["secondary"], x["kind"]) == ("RDU", "OTC · RDUFF", "listed")
        assert len(x["projects"]) == 4 and len(x["links"]) == 2
        assert ("gisements" if lang == "fr" else "deposits") in row["industry"]["context"]
        assert "Other" not in engine.SECTORS and "Services" not in engine.SECTORS
        assert all(c.get("fr") and c.get("en") for c in engine.SECTORS.values())
        assert x["sic"] == "1000" and x["amount"] == 2248000
        assert {p[0] for p in x["links"]} <= {p["id"] for p in row["industry"]["listed"]}
        assert [evt["placement"]["sold"] for evt in row["events"]] == [25235, 21644]
        assert row["events"][0]["placement"]["note"] != row["events"][0]["placement"]["remaining"]
        assert all(evt["currency"] == "CAD" for evt in row["events"])
        assert {"MX","PE","GT"} <= x["geography"].keys()
        assert m.company("sec-0001649752")["company"]["aliases"]
        assert m.company("ca-clio")["company"]["kind"] == "private"


def test_ambiguous_and_conflicting():
    key = "sec-0001113260"
    x = next(engine.companies([dict(id=key, name="Radius Gold Holdings")]))
    assert x["review_required"] and "projects" not in x and "website" not in x
    with pytest.raises(ValueError):
        engine.changes(x, dict(x, id="different"))
    with pytest.raises(ValueError):
        list(engine.filings([dict(id=next(iter(engine.BOOK["placements"])), company_id=key,
                                  amount=1,currency="USD")], idx.FX({})))
    assert engine.changes(dict(id=key, kind="private"),dict(id=key,kind="listed"))["kind"] == ["private","listed"]


def test_assistant_identity(snapshot):
    with closing(idx.connect(snapshot)) as db:
        for lang, q in (("fr","Que fait Radius Gold ?"), ("en","What does Radius Gold do?")):
            assert match_private(q)
            answer = _Answer(db, q, lang).answer()
            assert "Amalia" in answer["answer"] and answer["sources"]
    assert not match_private("Que fait Radius G ?")


def test_round_identity():
    import sqlite3
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript(idx.SCHEMA)
        db.execute("insert into c(id) values('ca-a')")
        event = dict(company_id="ca-a",date="2025-05-01",kind="equity",amount=42,status="closed",
                     source_name="Test",source_license="facts-links",source_url="https://example.org",
                     retrieved_at="2025-05-03")
        with pytest.raises(ValueError):
            idx.add_events(db, [dict(event,id="e")], idx.FX({}), {})
        rows = [dict(event,id="e-"+str(i),currency="CAD",round_id=r) for i,r in enumerate(["A","B","A"])]
        idx.add_events(db, rows,idx.FX({}),{})
        assert db.execute("select count(*) from events").fetchone()[0] == 2


def test_inventory_scope_and_bilingual_identity():
    fr = engine.inventory("fr", "QC")["rows"]
    en = engine.inventory("en", "QC")["rows"]
    assert len(fr) == 91
    assert [(p["id"], p["cost"]) for p in fr] == [(p["id"], p["cost"]) for p in en]
    mine = next(p for p in fr if p["id"] == "2093")
    assert mine["cost"] == 480.8 and mine["company_id"] == "sec-0001649752"
    assert engine.inventory("fr", company={"id": mine["company_id"], "name": "Other"})["rows"] == []


def test_company_facts(snapshot):
    with closing(idx.connect(snapshot)) as db:
        market = Markets(db, Filters())
        shop = market.company("ca-shopify")["company"]
        assert shop["employees_at"] == "2025-12-31" and shop["employees"] == 7600
        assert "abonnements" in shop["activities"][0] and "Vantage" in shop["links"][0][1]
        cohere = market.company("ca-cohere")["company"]
        assert cohere["founded"] == 2019 and len(cohere["people"]) == 3
        assert market.company("ca-vention")["company"]["links"][0][1] == "NVIDIA"
        assert "subscriptions" in _Answer(db, "What does Shopify do?", "en").answer()["answer"]


def test_project_geography_keeps_national_comparison(snapshot):
    with closing(idx.connect(snapshot)) as db:
        national = Markets(db, Filters()).execute("map")
        area = Markets(db, Filters(project_region="QC")).execute("map")
        assert national["regions"] == area["regions"]
        assert len(area["inventory"]["rows"]) == 91
        assert {r["region"] for r in area["inventory"]["rows"]} == {"QC"}
