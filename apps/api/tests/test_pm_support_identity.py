"""Tiny SQLite regressions on disjoint public support and private event IDs."""
import sqlite3
from contextlib import closing

import pytest

from app.services.pm_index import SCHEMA
from app.services.pm_queries import Filters, Markets


@pytest.fixture
def db():
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.row_factory = sqlite3.Row
        conn.executescript(SCHEMA + """
            CREATE INDEX su1 ON support(company_id,date);
            INSERT INTO meta VALUES('{"sources":{},"earliest":"2020-01-01","sector":[],"sector_en":[],"support":2}');
            INSERT INTO c(id, name, province, info, aid) VALUES
               ('a','Example A','QC','{}',NULL),('b','Example B','QC','{}',0),('c','Example C','QC','{}',NULL);
            UPDATE c SET incorporation_year=2019;
            INSERT INTO support VALUES
               ('same','a','2020-01-01','loan','announced',NULL,NULL,NULL,'{}'),
               ('z','b','2020-01-01','grant','awarded',0,'CAD',0,'{}');
            INSERT INTO events(id,company_id,date,kind,status,info) VALUES
               ('same','c','2020-01-02','equity','closed','{}');
            INSERT INTO participants VALUES ('same','c','inv-fake',10,'CAD',10);
            INSERT INTO investors VALUES ('inv-fake','Synthetic investor','{}');
        """)
        yield conn


def test_support_presence_independent_of_pricing(db):
    def query(choice):
        m = Markets(db, Filters(aid=choice))
        return {c["id"]: c["aid"] for c in m.execute("companies")["items"]}

    assert query("yes") == {"a": None, "b": 0}
    assert query("no") == {"c": None}


def test_support_on_profile_has_no_private_event_participants(db):
    m = Markets(db, Filters())
    assert m.events_for("c")[0]["participants"][0]["id"] == "inv-fake"
    assert m.events_for("a", aid=True)[0]["participants"] == []


def test_filtered_support_has_no_private_event_participants(db):
    # Directory filters such as incorporation year use a different (joined) path.
    m = Markets(db, Filters(year=2019))
    page = m.execute("support")
    assert all(not row.get("participants") for row in page["items"])
    assert page["total"] == 2
    assert {row["id"]: row["cad"] for row in page["items"]} == {"same": None, "z": 0}
    assert {r["id"]: r["amount"] for r in page["ranking"]} == {"a": None, "b": 0}
