"""No external requests. Exercise NSFF checkpoints and reviewed, multi-source events."""
from copy import deepcopy
import json

import httpx
import pytest
from sqlalchemy import create_engine

from app.services import pm_nsff as ns, pm_runtime as job, pm_rounds as rounds


def test_fiscal_disclosures_are_not_dated_deals():
    doc = ns.snapshot({})
    years = ns.portfolio(doc)["years"]
    assert len(years) == 5
    assert sum(len(y["items"]) for y in years) == 83
    assert sum(y["total"] for y in years) == 29_452_751
    assert all("date" not in y for y in years)
    row = dict(fiscal_year="2022-2023", company="Studio", investment_amount="125.01")
    assert ns.normalize([row])["2022-2023"]["Studio"] == 12501
    for bad in [[], [row, row], [dict(row, investment_amount="nan")],
                [dict(row, fiscal_year="2022-2024")], [dict(row, investment_amount="0")]]:
        with pytest.raises(ValueError):
            ns.normalize(bad)


def test_revision_and_conditional_get():
    meta = dict(id="qbpb-7r4c", license=dict(name=ns.LICENSE), rowsUpdatedAt=3)
    rows = [dict(fiscal_year="2022-2023", company="Studio", investment_amount="500")]

    def serve(request):
        if str(request.url) == ns.META:
            return httpx.Response(200, json=meta)
        if request.headers.get("if-none-match") == "v1":
            return httpx.Response(304)
        return httpx.Response(200, json=rows, headers={"etag": "v1"})

    with httpx.Client(transport=httpx.MockTransport(serve)) as client:
        original = ns.refresh({}, client)
        assert ns.refresh(original, client) is original
        meta["rowsUpdatedAt"] += 1
        rows[0]["investment_amount"] = "510"
        fresh = ns.refresh(original, client)
        assert fresh["changes"] == [["2022-2023", "Studio", 50000, 4]]
        assert original["years"]["2022-2023"]["Studio"] == 50000
        meta["rowsUpdatedAt"] += 1
        rows[0]["company"] = "Other"
        with pytest.raises(ValueError, match="Incomplete"):
            ns.refresh(fresh, client)
        meta["license"]["name"] = "restricted"
        with pytest.raises(ValueError, match="licence"):
            ns.refresh(fresh, client)


def test_weekly_cache_and_failed_refresh(monkeypatch):
    engine = create_engine("sqlite://")
    cache = job.read(engine)
    cache["runs"] = [{"feed": "previous"}]
    job.save(engine, cache)
    monkeypatch.setattr(ns, "collect", lambda doc: doc)
    job.check_portfolio(engine)
    known = job.read(engine)
    assert known["runs"][0]["entries"] == 83
    assert known["runs"][1] == {"feed": "previous"}

    def unavailable(doc):
        raise httpx.ReadTimeout("offline")

    monkeypatch.setattr(ns, "collect", unavailable)
    job.check_portfolio(engine)
    assert job.read(engine) == known
    known.pop("portfolio_next")
    job.save(engine, known)
    job.check_portfolio(engine)
    final = job.read(engine)
    assert final["nsff"] == known["nsff"] and final["runs"][0]["status"] == "partial"


def test_four_sources_one_operation_and_no_equal_split():
    base = dict(common_id="reviewed", company="issuer", stage="B", date="2025-01-04", amount=300,
                currency="CAD", status="closed", retrieved_at="2025-01-10")
    data = [dict(base, participants=[{"name": name}], source_url="https://example.org/"+str(i))
            for i, name in enumerate(["Alpha", "Beta", "Alpha", "Gamma"])]
    data[2]["participants"][0].update(amount=10, currency="CAD")
    merged, = rounds.combine_disclosures(deepcopy(data))
    rounds.validate(merged, "issuer")
    assert len(merged["other_sources"]) == 3
    assert [p.get("amount") for p in merged["participants"]] == [10, None, None]
    for change in ({"company": "other"}, {"amount": 310}, {"stage": "C"}, {"currency": "USD"}):
        with pytest.raises(ValueError):
            list(rounds.combine_disclosures([deepcopy(data[0]), dict(data[1], **change)]))


def test_sales_and_options():
    rows = json.loads(ns.SEED.with_name("pm_rounds.json").read_text("utf8"))
    sale = next(row for row in rows if row.get("seller"))
    with pytest.raises(ValueError):
        rounds.validate(dict(sale, exit_published="2018-01-01"), sale["company"])
    with pytest.raises(ValueError):
        rounds.validate(dict(sale, participants=[dict(name=sale["seller"])]), sale["company"])
    deal = next(row for row in rows if row.get("tranches"))
    rounds.validate(deal, deal["company"])
    assert deal["amount"] == 46_750_000
    deal["participants"][0]["amount"] -= 1
    with pytest.raises(ValueError, match="tranches"):
        rounds.validate(deal, deal["company"])


def test_audit_guards_funding_and_separates_projects():
    import sqlite3
    from app.services import pm_index as index

    db = sqlite3.connect(":memory:")
    db.executescript(index.SCHEMA)
    db.execute("INSERT INTO c(id) VALUES('a')")
    db.execute("INSERT INTO investors(id) VALUES('b')")
    for eid, kind in [("one", "production"), ("two", "equity")]:
        db.execute("INSERT INTO events(id,company_id,kind,deal,cad) VALUES(?,'a',?,1,100)", (eid, kind))
        db.execute("INSERT INTO participants VALUES(?,'a','b',100,'CAD',100)", (eid,))
    assert index.audit(db)["priced"] == 1
    db.execute("UPDATE participants SET cad=101 WHERE event_id='two'")
    with pytest.raises(ValueError):
        index.audit(db)
    db.execute("UPDATE participants SET cad=100,company_id='wrong'")
    with pytest.raises(ValueError):
        index.audit(db)


def test_search_aliases_and_listing_chronology():
    assert rounds.investor_name("softtech vc") == "Uncork Capital"
    assert rounds.investor_name("cdpq") == "La Caisse"
    assert rounds.investor_name("CDPQ Infra") == "CDPQ Infra"
    rows = json.loads(ns.SEED.with_name("pm_rounds.json").read_text("utf8"))
    item = next(row for row in rows if row.get("ipo_closed"))
    rounds.validate(item, item["company"])
    with pytest.raises(ValueError, match="pre-IPO"):
        rounds.validate(dict(item, ipo_closed=item["date"]), item["company"])
