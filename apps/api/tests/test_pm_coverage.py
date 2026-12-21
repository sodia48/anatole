import json
from copy import deepcopy

import httpx
import pytest

from app.services import pm_culture as c, pm_rounds as rounds


def test_archives_and_conflicts():
    snapshot = json.loads(c.SEED.read_text("utf8"))
    rows = list(c.records(snapshot))
    assert len(rows) == len({r["id"] for r in rows}) >= 1000
    assert all(r["amount"] > 0 and r["source_license"] == "CC-BY-4.0" for r in rows)
    shared = ["Studio inc.", "Laval", "2024-03-31", 10000]
    bundle = {"sources": {x: {"retrieved":"2026-01-01", "rows":{"a": shared.copy()}} for x in ["a","b"]}}
    assert len(list(c.records(bundle))) == 1
    bundle["sources"]["b"]["rows"]["a"][-1] += 1
    assert not list(c.records(bundle))


def test_notice_amounts():
    rows = json.loads(c.SEED.with_name("pm_rounds.json").read_text("utf8"))
    for row in rows:
        rounds.validate(row, row["company"])
    extended = next(x for x in rows if x.get("extension") == 10_000_000)
    assert extended["amount"] == 50_000_000
    assert not any(x.get("amount") for x in extended["participants"])
    for invalid in [dict(name="A",amount=50_000_001,currency="USD"),dict(name="A",amount=1,currency="CAD"),dict(name="X")]:
        with pytest.raises(ValueError):
            rounds.validate(dict(extended,participants=[invalid]),"X")


def test_conditional_refresh_and_interruption(monkeypatch):
    monkeypatch.setattr(c.time,"sleep",lambda _:None)
    catalog = {"result":{"license_title":"Attribution (CC-BY 4.0)","resources":[dict(
        id="qc",format="CSV",url="https://www.donneesquebec.ca/public.csv",last_modified="1")]}}
    header = "BEN_TYPE;BEN_NOM;BEN_MUN;BEN_RADM;SUB_DATE;SUB_TYPE;ORG_NOM;SUB_NOM;SUB_DESCRIPTION;SUB_VALEUR"
    content = "Entreprise;Studio inc.;Laval;Laval;2022-01-02;Investissement;SODEC;Film;Production;200"
    def reply(request):
        if str(request.url)==c.CATALOG:
            if request.headers.get("if-none-match")=="same":
                return httpx.Response(304)
            return httpx.Response(200,json=catalog,headers={"etag":"same"})
        if not content:
            raise httpx.ReadTimeout("interruption")
        return httpx.Response(200,text="\n".join([header,content,content.replace("Investissement","Subvention")]))
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        first=c.refresh({},client)
        assert len(list(c.records(first)))==1 and c.refresh(first,client)==first
        before=deepcopy(first)
        catalog["result"]["resources"][0]["last_modified"]="2"
        content=content.replace(";200",";300")
        updated=c.refresh(dict(first,etag=None),client)
        assert next(c.records(updated))["amount"]==300 and first==before
        assert updated["sources"]["qc"]["changes"][0][1][-1]==20000
        content=""
        with pytest.raises(httpx.ReadTimeout):
            c.refresh(dict(first,etag=None),client)
        assert first==before



def test_reviewed_placement_and_disclosures():
    import sqlite3
    from app.services import pm_index as index

    db = sqlite3.connect(":memory:")
    db.executescript(index.SCHEMA)
    info = json.dumps({"source_license": "sec-edgar", "source_url": "https://www.sec.gov/"})
    db.execute("INSERT INTO events VALUES('sale','c','2025-01-03','equity',NULL,'sold',100,'CAD',100,1,1,?)", (info,))
    notice = dict(placement_id="sale", company_id="c", kind="equity", currency="CAD",
                  date="2025-01-06", stage="B", source_url="https://company.example/",
                  other_sources=["https://a.example/", "https://b.example/"],
                  participants=[{"name": "A"}, {"name": "B"}])
    with pytest.raises(ValueError):
        rounds.reconcile(db, dict(notice, company_id="other"), None)
    fx = index.FX({})
    rounds.reconcile(db, notice, fx)
    with pytest.raises(ValueError):
        rounds.reconcile(db, notice, fx)
    assert db.execute("SELECT count(*),sum(amount),min(date),min(stage) FROM events").fetchone() == (
        1, 100, "2025-01-03", "B")
    assert db.execute("SELECT count(*),sum(amount) FROM participants").fetchone() == (2, None)
    result = json.loads(db.execute("SELECT info FROM events").fetchone()[0])
    assert result["announcement_date"] == notice["date"] and len(result["other_sources"]) == 3
