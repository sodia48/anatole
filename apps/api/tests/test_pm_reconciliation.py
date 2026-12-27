"""Exercise the production projection on a disposable in-memory SQLite database."""
import json
import sqlite3
import unittest
from unittest.mock import patch
from datetime import date
from app.services.pm_queries import Markets, Filters


class Reconciliation(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        CREATE TABLE meta(value);
        CREATE TABLE c(id,name,province,sector,sector_en,info);
        CREATE TABLE events(id,company_id,date,kind,status,cad,funding,deal,info);
        CREATE TABLE investors(id,name,info);
        CREATE TABLE participants(event_id,company_id,investor_id,amount,currency,cad);
        INSERT INTO c VALUES('a','A','QC','Autre','Other','{}'),('b','B',NULL,NULL,NULL,'{}');
        INSERT INTO events VALUES
        ('1','a','2026-02-01','debt','announced',10,1,1,'{}'),
        ('2','b','2026-04-03','equity','closed',20,1,1,'{"country":"US"}'),
        ('3','b','2026-06-21','equity','sold',NULL,1,1,'{}'),
        ('4','a','2026-07-30','equity','cancelled',100,0,0,'{}'),
        ('5','a','2026-10-01','equity','closed',300,1,1,'{}'),
        ('pmh-d1ffa633ac6fbfd942','a','2026-08-14','acquisition','closed',NULL,0,1,'{}'),
        ('pmh-c48e730f721567dabe','a','2026-03-23','acquisition','closed',NULL,0,1,'{}');
        """)
        self.db.execute("ALTER TABLE events ADD COLUMN amount REAL")
        self.db.execute("INSERT INTO meta VALUES(?)", (json.dumps(dict(
            earliest="2026-01-01", sources={}, sector=[], sector_en=[])),))

    def query(self, view="overview", **kwargs):
        with patch("app.services.pm_queries.today", return_value=date(2026, 12, 21)):
            return Markets(self.db, Filters(period="YTD", until="2026-09-30", **kwargs)).execute(view)

    def test_scope(self):
        r = self.query()
        self.assertEqual([r[x] for x in ("amount", "average", "median", "count", "priced")], [30,15,15,3,2])
        for key in ("funding_status", "funding_market", "sectors", "regions", "history"):
            self.assertEqual(sum(x["count"] for x in r[key]), 3)
            self.assertEqual(sum(x["amount"] or 0 for x in r[key]), 30)
        self.assertEqual(r["combinations"], [dict(name="acquisition", count=2)])

    def test_filters(self):
        for market, expected in (("canada",10), ("abroad",20), ("unknown",None)):
            self.assertEqual(self.query(market=market)["amount"], expected)
        self.assertEqual(self.query("deals", universe="funding", sector="_")["total"], 2)
        self.assertEqual(self.query("deals", universe="funding", status="sold")["total"], 1)
        self.assertEqual(self.query("deals", universe="funding", sector="Autre")["total"], 1)

    def test_no_reclassification(self):
        rows = self.query("deals", universe="ma")["items"]
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["transaction_value"]["basis"], "enterprise")
        self.assertEqual(rows[1]["transaction_value"]["basis"], "equity")
        self.assertTrue(all(row["cad"] is None and not row["funding"] for row in rows))

    def test_past_cutoff_anchors_the_entire_period(self):
        with patch("app.services.pm_queries.today", return_value=date(2027, 2, 1)):
            for period, start in (("YTD","2026-01-01"),("3M","2026-06-30")):
                r = Markets(self.db, Filters(period=period, until="2026-09-30")).execute("overview")
                self.assertEqual(r["meta"]["start"], start)
                self.assertEqual(r["meta"]["end"], "2026-09-30")

    def test_bridge_preserves_historical_universe(self):
        self.db.execute("""UPDATE events SET info='{"country":"US","asset_province":"QC"}' WHERE id='2'""")
        r = self.query(market="target")
        self.assertEqual(r["count"], 1)
        self.assertEqual({x["name"]: x["count"] for x in r["bridge"]}, {"target":1,"unknown":1,"asset":1})
        self.assertEqual(self.query(market="all")["count"], 3)
        self.assertEqual(self.query(market="asset")["amount"], 20)
        self.assertEqual(self.query(market="canada")["amount"], 30)
        self.assertEqual(self.query(status="closed", market="target")["count"], 0)
        self.assertEqual(self.query("deals", universe="funding", province="_")["total"], 2)

    def test_blank_bilingual_sectors(self):
        self.db.execute("UPDATE c SET sector='  ',sector_en='' WHERE id='b'")
        self.db.execute("""UPDATE events SET info='{"sector":" ","sector_en":" "}' WHERE id='2'""")
        for lang in ["fr","en"]:
            r = self.query(lang=lang)
            self.assertEqual([x["count"] for x in r["sectors"] if x["name"] is None], [2])
            self.assertEqual(self.query("deals", lang=lang, sector="_", universe="funding")["total"], 2)

    def test_references_are_versioned_and_restricted(self):
        from app.services import pm_reference as ref
        rows = json.loads(ref.SNAPSHOT.read_text())
        now = date(2026,12,21)
        active = list(ref.registry(rows, now))
        self.assertEqual(len(active), 22)
        self.assertFalse(any("amount" in r or "count" in r for r in active))
        first = rows[0]
        revised = dict(first, edition="R2", revision=2)
        self.assertEqual(list(ref.registry([revised,first], now))[0]["edition"], "R2")
        self.assertTrue(list(ref.registry([first], date(2028,1,1)))[0]["expired"])
        for invalid in ([first,first], [dict(first, amount=1)], [dict(first, rights="public")],
                        [dict(first, start="2016-02-01")], [dict(first,url="http://example.org")]):
            with self.assertRaises(ValueError):
                list(ref.registry(invalid, now))

    def test_full_snapshot_funding(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from app.services import pm_index as idx, private_directory
        from app.services.pm_transaction_values import _VALUES, disclosed_value
        with TemporaryDirectory() as folder:
            path = Path(folder) / "large.sqlite"
            idx.build(path,directory=private_directory)
            with self.assertRaises(ValueError):
                idx.build(path)
            db = idx.connect(path)
            try:
                for key in _VALUES:
                    row = dict(db.execute("SELECT * FROM events WHERE id=?", (key,)).fetchone())
                    self.assertFalse(row["funding"])
                    self.assertTrue(disclosed_value(row)["source"].startswith("https://"))
                jobs = Markets(db,Filters(q="Jobber", universe="funding")).execute("deals")
                self.assertTrue(any(r.get("announced_name") == "Jobber" for r in jobs["items"]))
                for market in ("all", "target"):
                    q = Markets(db,Filters(period="YTD",until="2026-12-21",market=market))
                    snapshot = q.execute("overview")
                    self.assertFalse(snapshot["meta"]["initializing"])
                    for dimension in ["funding_status","funding_market","regions","sectors","history"]:
                        parts = snapshot[dimension]
                        self.assertEqual(sum(r["count"] for r in parts),snapshot["count"],dimension)
                        self.assertAlmostEqual(sum(r["amount"] or 0 for r in parts),snapshot["amount"],places=2)
                    self.assertEqual(sum(r["count"] for r in snapshot["funding_gaps"]),
                                     snapshot["count"]-snapshot["priced"])
                    for r in snapshot["sectors"]:
                        f = q.f.model_copy(update=dict(sector=r["name"] or "_",universe="funding"))
                        self.assertEqual(Markets(db,f).execute("deals")["total"],r["count"],r["name"])
            finally:
                db.close()


    def test_overview_rechecks_reference_permission_even_on_cache_hit(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from app.api.routes import private_markets as route
        from app.services import pm_reference as ref
        from starlette.requests import Request

        row = dict(provider="Fixture", indicator="capital", area="QC", sector="test", segment="test",
                   start="2026-01-01", end="2026-09-30", period="ytd", unit="CAD",
                   url="https://example.invalid/series", edition="1", revision=1, published="2026-10-01",
                   checked="2026-10-02", rights="synthetic", precision="dollar", exclusion="",
                   amount=123, count=1)
        grant = {tuple(row[k] for k in ref.KEY[:5]): "synthetic"}
        request = Request({"type": "http", "query_string": b"period=YTD&until=2026-09-30"})

        def read():
            return json.loads(route.public("overview", request).body)

        self.addCleanup(route._aggregate.cache_clear)
        with TemporaryDirectory() as root:
            target = Path(root) / "index.sqlite"
            with sqlite3.connect(target) as disk:
                self.db.commit()
                self.db.backup(disk)
            disk.close()
            path = Path(root) / "references.json"
            path.write_text(json.dumps([row]), encoding="utf8")
            day = date(2026, 12, 21)
            with (patch.object(route.idx, "INDEX", target), patch.object(route.idx, "_pending", False),
                  patch.object(ref, "SNAPSHOT", path), patch.object(ref, "GRANTS", grant),
                  patch.object(ref, "today", return_value=day), patch.object(route.idx, "today", return_value=day),
                  patch("app.services.pm_queries.today", return_value=day)):
                valid = read()
                self.assertEqual(valid["references"][0]["amount"], 123)
                hits = route._aggregate.cache_info().hits
                self.assertEqual(read(), valid)
                self.assertEqual(route._aggregate.cache_info().hits, hits + 1)
                grant.clear()
                withdrawn = read()
                self.assertEqual(withdrawn["references"], [])
                self.assertEqual(withdrawn["count"], 3)
                self.assertEqual(withdrawn["amount"], 30)
                self.assertNotIn("manifest", withdrawn["meta"])
