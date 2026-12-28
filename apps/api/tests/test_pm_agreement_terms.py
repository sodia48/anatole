"""Read-only additions to existing federal awards, never to private transactions."""
import json
import sqlite3
from contextlib import closing
from datetime import date

import pytest

from app.services import pm_index, pm_queries, pm_intelligence


@pytest.fixture
def directory(monkeypatch):
    monkeypatch.setattr(pm_queries, "today", lambda: date(2026, 12, 28))
    terms = pm_intelligence.BOOK["agreement_terms"]
    source = dict(source_name="Canada", source_license=terms["license"], source_url=terms["dataset"],
                  published_at=terms["directory_publication"], license_url=terms["license_url"],
                  retrieved_at="2026-12-20")
    with closing(sqlite3.connect(":memory:")) as db:
        db.row_factory = sqlite3.Row
        db.executescript(pm_index.SCHEMA + """
            CREATE INDEX su3 ON support(cad DESC,id);
            INSERT INTO c(id,name,province,incorporation_year,aid,info)
                VALUES ('example','Test','QC',2018,123.45,'{}');
        """)
        award = dict(company_id="example", start="2026-01-01", end="2029-01-31",
                     reference="TEST1", kind="grant", amount_cents=12345)
        monkeypatch.setitem(terms, "agreements", {"collision": award})
        meta = dict(sources={"g": source}, earliest=award["start"], sector=[], sector_en=[], support=1)
        db.execute("INSERT INTO meta VALUES(?)", (json.dumps(meta),))
        for table in ("support", "events"):
            db.execute(f"INSERT INTO {table}(id,company_id,date,kind,status,amount,currency,cad,info) "
                       "VALUES('collision','example','2026-01-01','grant','committed',123.45,'CAD',123.45,?)",
                       (json.dumps(dict(source_key="g", reference="TEST1")),))
        yield db


@pytest.mark.parametrize("lang,expected", [("fr", "31 janv. 2029"), ("en", "Jan 31, 2029")])
def test_dates_on_both_lists_and_profile_only_after_review(directory, lang, expected):
    def query(**kw):
        return pm_queries.Markets(directory, pm_queries.Filters(lang=lang, **kw))

    profile, = query().events_for("example", aid=True)
    assert profile["agreement_end_date"] == "2029-01-31"
    assert profile["agreement_end_reviewed"] == "2026-12-28"
    assert expected in profile["title"]
    assert ("non confirmé" if lang == "fr" else "unconfirmed") in profile["title"]
    assert (profile["date"], profile["amount"], profile["status"]) == ("2026-01-01", 123.45, "committed")
    assert "agreement_end_date" not in query().events_for("example")[0]
    assert "agreement_end_date" not in query(until="2026-12-27").events_for("example", aid=True)[0]
    for page in [query().execute("support"), query(year=2018).execute("support")]:
        assert page["total"] == 1 and page["ranking"][0]["amount"] == 123.45
        assert page["items"][0]["title"] == profile["title"]


@pytest.mark.parametrize("change", [
    {"id": "other"}, {"company_id": "other"}, {"source_key": "other"}, {"reference": "changed"},
    {"date": "2026-01-02"}, {"amount": 123.46}, {"amount": None}, {"currency": "USD"},
    {"kind": "other"}, {"status": "cancelled"}, {"source_license": "unknown"},
    {"source_url": "https://example.org"}, {"published_at": "2026-12-29"}, {"title": "Existing"},
])
def test_unmatched_or_revised_award_is_untouched(directory, change):
    m = pm_queries.Markets(directory, pm_queries.Filters())
    row = m.events_for("example")[0]
    row.update(change)
    before = row.copy()
    m.agreement_term(row)
    assert row == before


def test_reviewed_selection_is_consistent():
    terms = pm_intelligence.BOOK["agreement_terms"]
    assert terms["license"] == "OGL-Canada-2.0"
    assert terms["field"] == "agreement_end_date"
    assert len(terms["agreements"]) == len({v["reference"] for v in terms["agreements"].values()}) == 7
    for row in terms["agreements"].values():
        assert date.fromisoformat(row["start"]) <= date.fromisoformat(row["end"])
        assert row["company_id"].startswith("cc-")
