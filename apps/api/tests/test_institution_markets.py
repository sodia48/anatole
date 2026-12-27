"""Local, synthetic regressions for mixed-market publication and coverage."""
from datetime import date
import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event

from app.api.routes import institutions as routes
from app.main import app
from app.services import institution_collector as collector
from app.services.institution_markets import CANADA, canadian_id
from app.services.institutions import InstitutionService
from test_institution_auto_sync import SECWorker, prepared_store
from test_institution_store import fixture_data

Q3 = date(2026, 9, 30)


@pytest.mark.asyncio
async def test_staged_manager_is_not_promoted_after_an_unverified_change(tmp_path, monkeypatch):
    monkeypatch.setattr(collector, "_latest_closed_quarter", lambda _: Q3)
    store = prepared_store(tmp_path)
    worker = SECWorker()
    await collector.collect_recent_13f(store, worker=worker, min_coverage=1)
    assert store.reporting_checks(Q3)["0000000002"]["status"] == "missing"
    worker.reporting.add("0000000002")
    worker.fail_cik = "0000000001"
    failed = await collector.collect_recent_13f(store, worker=worker, min_coverage=1)
    assert failed.failed == 1 and failed.published_period is None
    assert store.reporting_checks(Q3)["0000000001"]["status"] == "unverified"
    assert store.latest_snapshot().report_period < Q3
    worker.fail_cik = None
    requests = list(worker.table_requests)
    recovered = await collector.collect_recent_13f(store, worker=worker, min_coverage=1)
    assert recovered.current_edgar and recovered.published_period == Q3
    assert worker.table_requests == requests


@pytest.mark.parametrize("failures", [0, 1])
def test_current_edgar_skips_zip_and_keeps_alert_exit_code(tmp_path, monkeypatch, failures):
    from scripts import sync_institution_store as sync

    store = prepared_store(tmp_path)

    async def collect(*args, **kwargs):
        return collector.CollectionResult(100, failures, 0, None, 0, current_edgar=True)

    monkeypatch.setattr(sys, "argv", ["sync_institution_store.py", "--if-new"])
    monkeypatch.setenv("ACCOUNT_DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setattr(sync, "create_engine", lambda *a, **kw: store.engine)
    monkeypatch.setattr(sync, "InstitutionStore", lambda _: store)
    monkeypatch.setattr(sync, "collect_recent_13f", collect)
    async def unchanged(store):
        return {"status": "no_new", "checked": 7, "failed": 0, "pending": 0}

    monkeypatch.setattr(sync, "refresh", unchanged)
    monkeypatch.setattr(sync, "discover_dataset_urls", lambda _: pytest.fail("Redundant ZIP scan"))
    assert sync.main() == failures


@pytest.mark.asyncio
@pytest.mark.parametrize("other,expected", [
    ("", "notice"),
    ("<otherManagersInfo><otherManager><cik>0002146052</cik><name>Jupiter Topco LLC</name>"
     "</otherManager></otherManagersInfo>", "third_party"),
])
async def test_notice_does_not_create_positions(tmp_path, monkeypatch, other, expected):
    monkeypatch.setattr(collector, "_latest_closed_quarter", lambda _: Q3)
    store = prepared_store(tmp_path)

    class Notice(SECWorker):
        reads = 0

        async def get_submissions(self, cik, **kwargs):
            data, stale = await super().get_submissions(cik, **kwargs)
            if cik.endswith("2"):
                data["filings"]["recent"]["form"] = ["13F-NT"]
            return data, stale

        async def _sec_request(self, url):
            self.reads += 1
            return SimpleNamespace(text=f'<root xmlns="urn:test"><coverPage><reportType>13F NOTICE</reportType>'
                                        f'{other}</coverPage></root>')

    worker = Notice()
    worker.reporting.add("0000000002")
    for _ in range(2):
        await collector.collect_recent_13f(store, worker=worker, min_coverage=0.5)
    snap = await InstitutionService(store=store).institutions_snapshot()
    assert snap.institutions_reporting == 1 and snap.institutions_expected == 2
    assert worker.reads == 1 and len(worker.table_requests) == 1
    check, = snap.reporting_exceptions
    assert check.status == expected and check.cik == "0000000002"
    assert check.form == "13F-NT" and check.accession.endswith("000003")
    if other:
        assert check.reporters[0]["cik"] == "0002146052"
    assert store.quality()["coverage_percent"] == 50
    assert store.quality()["consistency_ok"]


@pytest.mark.asyncio
async def test_no_rewrite_on_amendment_and_replay(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    worker = SECWorker()
    worker.reporting.add("0000000002")
    await collector.collect_recent_13f(store, worker=worker)
    with store.engine.begin() as conn:
        for table in ("institution_holdings", "institution_details", "institution_manager_versions"):
            conn.exec_driver_sql(f"""CREATE TRIGGER guard_{table} BEFORE DELETE ON {table}
                WHEN OLD.cik='0000000002' BEGIN SELECT RAISE(ABORT, 'unchanged manager'); END""")
    writes = []
    event.listen(store.engine, "before_cursor_execute",
                 lambda conn, cur, sql, params, ctx, many: writes.append(sql)
                 if sql.startswith("INSERT INTO institution_holdings") else None)
    worker.amended = True
    before = store.latest_snapshot()
    with monkeypatch.context() as mp:
        def reject(*args):
            raise RuntimeError("synthetic interruption")
        mp.setattr(store, "_insert_holdings", reject)
        with pytest.raises(RuntimeError, match="synthetic interruption"):
            await collector.collect_recent_13f(store, worker=worker)
    assert store.latest_snapshot() == before
    assert store.pending_manager_ciks(Q3) == {"0000000001"}
    requests = list(worker.table_requests)
    assert (await collector.collect_recent_13f(store, worker=worker)).published_period == Q3
    assert (await collector.collect_recent_13f(store, worker=worker)).published_period is None
    assert worker.table_requests == requests and len(writes) == 1
    assert store.detail("0000000001", Q3).institution.total_13f_value == 1300
    with store.engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT id FROM account_users").scalar() == "account-sentinel"


def test_interlisting_and_unmapped_are_not_duplicates(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    snapshot, details = fixture_data()
    for item, cusip in zip(details, ("780087102", "999999999"), strict=True):
        item.holdings[0] = item.holdings[0].model_copy(update={
            "issuer": "ROYAL BK CDA", "cusip": cusip, "ticker": None,
        })
    store.publish(snapshot, details)
    monkeypatch.setattr(routes, "institution_service", InstitutionService(store=store))
    client = TestClient(app)
    url = "/api/v1/discovery/institutions/markets"
    all_rows = client.get(url).json()
    assert len(all_rows["results"]) == 2 and all_rows["results"][0]["security"] is None
    # The same filing is searchable on either valid listing. Its two possible
    # venues are not evidence of which one was used to acquire the shares.
    for market, q in (("CA", "RY.TO"), ("US", "US:RY"), ("CA", "RY"), ("US", "RY")):
        data = client.get(url, params={"market": market, "q": q, "country": "CA",
                                       "status": "increased", "filed_at": "2026-08-10",
                                       "sector": "financials", "manager": "0000000001"}).json()
        position, = data["results"]
        assert position["security"]["exchanges"] == ["TSX", "NYSE"]
        assert position["cusip"] == "780087102" and not data["disclosures"]
    assert not client.get(url, params={"market": "US", "q": "RY.TO"}).json()["results"]
    assert not client.get(url + "?status=closed").json()["results"]
    assert client.get(url + "?exchange=TSXV").json()["disclosures"][0]["kind"] == "ownership"
    assert len(client.get(url + "?q=XIC").json()["disclosures"]) == 3
    assert client.get(url + "?period=2020-03-31").status_code == 404
    assert client.get(url + "?limit=1000").status_code == 422
    history = store.position_history("780087102").periods
    assert history and store.position_history("RY.TO").periods == store.position_history("RY").periods == history
    assert canadian_id("MGM") is None and canadian_id("MGM.V") == "565127602"
    assert len({s["cusip"] for s in CANADA}) == len(CANADA)
    assert all(not s["isin"] or s["isin"][2:-1] == s["cusip"] for s in CANADA)
