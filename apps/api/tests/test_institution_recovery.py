"""Offline reproductions of the December 2026 production diagnosis."""
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
import sys

import pytest
from sqlalchemy import select, update

from app.services.institution_collector import _amendment_type, _publish_pending, collect_recent_13f
from app.services.institution_collector import _collection_submissions
from app.services.institutions import FilingMetadata, InstitutionService
from test_institution_auto_sync import SECWorker, prepared_store


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["RESTATEMENT", "NEW HOLDINGS"])
async def test_amendment_reads_raw_xml_not_sec_xsl_html(kind):
    filing = FilingMetadata("0000720005", "0000720005-26-000089", "13F-HR/A",
                            date(2026, 12, 1), date(2026, 9, 30),
                            "xslForm13F_X02/primary_doc.xml")
    calls = []

    class Worker:
        async def _sec_request(self, url):
            calls.append(url)
            if "/xslForm13F_" in url:
                return SimpleNamespace(text="<html><br></html>")
            return SimpleNamespace(text=f"<cover><amendmentType>{kind}</amendmentType></cover>")

    assert await _amendment_type(Worker(), filing) == kind
    assert calls == [filing.directory_url + "/primary_doc.xml"]


@pytest.mark.asyncio
async def test_missing_manager_filed_before_validation_is_retried(tmp_path):
    store = prepared_store(tmp_path)
    worker = SECWorker()
    # One manager meets the explicit fixture threshold; the other files later,
    # with a filing date older than the snapshot validation timestamp.
    await collect_recent_13f(store, worker=worker, min_coverage=.5)
    assert len(store.latest_snapshot().institutions) == 1
    worker.reporting.add("0000000002")
    result = await collect_recent_13f(store, worker=worker, min_coverage=.5)
    assert result.reporting == 2
    assert store.detail("0000000002", date(2026, 9, 30)) is not None


@pytest.mark.asyncio
async def test_same_day_unincorporated_amendment_stays_visible_until_published(tmp_path):
    store = prepared_store(tmp_path)
    worker = SECWorker()
    worker.reporting.add("0000000002")
    await collect_recent_13f(store, worker=worker, min_coverage=1)
    snapshot = store.latest_snapshot()
    period = snapshot.report_period
    amendment = dict(accession="0000000001-26-000099", cik="0000000001",
                     period=period.isoformat(), form="13F-HR/A", amendment_type="unclassified",
                     filed_at=snapshot.validated_at.date().isoformat(),
                     source_url="https://www.sec.gov/Archives/test")
    store.record_discovered_filings([amendment])
    assert store.partial_coverage(period, snapshot.validated_at.date())[2]
    assert (await InstitutionService(store=store).institutions_snapshot()).stale
    # Publishing another manager must not erase the failed amendment's metadata.
    second = store.detail("0000000002", period)
    accession = "0000000002-26-000099"
    store.stage_manager(period, "0000000002", [accession], dict(
        name=second.institution.name, country=second.institution.country,
        filed_at=amendment["filed_at"], filing_url=second.institution.filing_url,
        holdings=[h.model_dump(mode="json") for h in second.holdings],
        filings=[{**amendment, "accession": accession, "cik": "0000000002",
                  "amendment_type": "RESTATEMENT"}],
    ))
    _publish_pending(store, period, snapshot, {"0000000001", "0000000002"}, min_coverage=1)
    assert store.partial_coverage(period, snapshot.validated_at.date())[2]
    assert amendment["accession"] not in store.published_manager_accessions(period, "0000000001")
    assert any(f["accession"] == amendment["accession"] for f in store.published_filings(period))


@pytest.mark.asyncio
async def test_revision_recognized_by_accession_not_filing_date(tmp_path):
    store = prepared_store(tmp_path)
    worker = SECWorker()
    worker.reporting.add("0000000002")
    worker.amended = True
    await collect_recent_13f(store, worker=worker, min_coverage=1)
    # Even with an earlier date cutoff, incorporated amendments are not stale.
    assert not store.partial_coverage(date(2026, 9, 30), date(2026, 11, 1))[2]


@pytest.mark.parametrize("failed", [0, 3])
@pytest.mark.parametrize("discovery_fails", [False, True])
def test_cron_reports_partial_sec_when_zip_cannot_repair_it(monkeypatch, failed, discovery_fails):
    from scripts import sync_institution_store as sync
    from app.services.institution_collector import CollectionResult

    class Engine:
        disposed = False

        def dispose(self):
            self.disposed = True

    class Store:
        def create_schema(self):
            pass

        def dataset_version(self, url):
            return {"signature": "same", "checked_at": "2026-12-10T09:17:00+00:00"}

    engine = Engine()

    async def collect(*args, **kwargs):
        return CollectionResult(100, failed, 0, None, 0)

    def discover(_):
        if discovery_fails:
            raise ConnectionError("synthetic SEC failure")
        return ["https://www.sec.gov/current.zip", "https://www.sec.gov/previous.zip"]

    monkeypatch.setattr(sys, "argv", ["sync_institution_store.py", "--if-new"])
    monkeypatch.setenv("ACCOUNT_DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setattr(sync, "create_engine", lambda *a, **kw: engine)
    monkeypatch.setattr(sync, "InstitutionStore", lambda _: Store())
    from unittest.mock import AsyncMock
    monkeypatch.setattr(sync, "refresh", AsyncMock(return_value={"status": "no_new", "checked": 7, "failed": 0, "pending": 0}))
    monkeypatch.setattr(sync, "collect_recent_13f", collect)
    monkeypatch.setattr(sync, "discover_dataset_urls", discover)
    monkeypatch.setattr(sync, "dataset_signature", lambda *a: "same")
    monkeypatch.setattr(sync, "dataset_requires_download", lambda *a: False)
    assert sync.main() == (1 if failed else 0)
    assert engine.disposed


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["", "UNKNOWN", "NOT RESTATEMENT"])
async def test_unknown_amendment_type_is_never_assumed(kind):
    filing = FilingMetadata("0000720005", "0000720005-26-000089", "13F-HR/A",
                            date(2026, 12, 1), date(2026, 9, 30), "primary_doc.xml")

    class Worker:
        async def _sec_request(self, url):
            return SimpleNamespace(text=f"<cover><amendmentType>{kind}</amendmentType></cover>")

    with pytest.raises(ValueError, match="Unclassified"):
        await _amendment_type(Worker(), filing)


@pytest.mark.asyncio
async def test_historical_amendment_does_not_rewrite_latest_quarter(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    worker = SECWorker()
    worker.reporting.add("0000000002")
    worker.include_q4 = True
    monkeypatch.setattr("app.services.institution_collector._latest_closed_quarter", lambda _: date(2026,12,31))
    await collect_recent_13f(store, worker=worker, min_coverage=1)
    before = store.latest_snapshot().model_dump_json()
    detail_before = store.detail("0000000001", date(2026,12,31)).model_dump_json()
    worker.amended = True
    await collect_recent_13f(store, worker=worker, min_coverage=1)
    assert store.detail("0000000001", date(2026,9,30)).institution.total_13f_value == 1300
    assert store.latest_snapshot().model_dump_json() == before
    assert store.detail("0000000001", date(2026,12,31)).model_dump_json() == detail_before
    assert not (await InstitutionService(store=store).institutions_snapshot(period=date(2026,9,30))).stale


def test_expired_owner_is_fenced_and_history_records_interruption(tmp_path):
    store = prepared_store(tmp_path)
    assert store.start_run("old", "synthetic")
    assert not store.start_run("other", "synthetic")
    store.renew_run("old")
    with store.engine.begin() as c:
        c.execute(update(store.leases).values(expires_at=(datetime.now(UTC)-timedelta(seconds=1)).isoformat()))
    assert store.start_run("new", "synthetic")
    with pytest.raises(RuntimeError, match="lease lost"):
        store.renew_run("old")
    with pytest.raises(RuntimeError, match="lease lost"):
        store.publish(store.latest_snapshot(), [], lease_owner="old")
    store.finish_run("old", period=None, institutions_count=0, error_category="LeaseLost")
    assert not store.start_run("third", "synthetic")
    with store.engine.connect() as c:
        assert c.execute(select(store.runs.c.status).where(store.runs.c.run_id=="old")).scalar_one()=="failed"
    store.finish_run("new", period=None, institutions_count=0)


def test_discovered_accession_cannot_move_between_manager_or_period(tmp_path):
    store=prepared_store(tmp_path)
    row=dict(accession="0000000001-26-000099",cik="0000000001",period="2026-09-30",
             form="13F-HR/A",amendment_type="unclassified",filed_at="2026-12-01",
             source_url="https://www.sec.gov/Archives/synthetic")
    store.record_discovered_filings([row])
    for changed in ({"cik":"0000000002"},{"period":"2026-06-30"}):
        with pytest.raises(ValueError,match="different manager or period"):
            store.record_discovered_filings([{**row,**changed}])


@pytest.mark.asyncio
async def test_legacy_sec_document_gap_does_not_block_q2_recovery_or_q3(tmp_path, monkeypatch):
    from test_institution_store import fixture_data

    q2, q3 = date(2026, 6, 30), date(2026, 9, 30)
    monkeypatch.setattr("app.services.institution_collector._latest_closed_quarter", lambda _: q3)
    store = prepared_store(tmp_path)
    snapshot, details = fixture_data()
    store.publish(snapshot.model_copy(update={"period_status": "published_edgar"}), details)

    class LegacyWorker(SECWorker):
        async def get_submissions(self, cik, **kwargs):
            data, stale = await super().get_submissions(cik, **kwargs)
            if cik == "0000000001":
                recent = data["filings"]["recent"]
                recent["form"].extend(["13F-HR", "13F-HR"])
                recent["accessionNumber"].extend([f"{cik}-26-000002", f"{cik}-00-000001"])
                recent["filingDate"].extend(["2026-08-10", "2000-05-16"])
                recent["reportDate"].extend(["2026-06-30", "2000-03-31"])
                recent["primaryDocument"].extend(["q2.xml", ""])
            return data, stale

    worker = LegacyWorker()
    worker.reporting.add("0000000002")
    result = await collect_recent_13f(store, worker=worker, min_coverage=1)
    assert result.failed == 0 and result.published_period == q3
    assert store.published_manager_accessions(q2, "0000000001") == ["0000000001-26-000002"]
    assert store.published_manager_accessions(q3, "0000000001") == ["0000000001-26-000003"]
    assert len(worker.table_requests) == 3


@pytest.mark.asyncio
async def test_verified_notice_survives_failed_historical_amendment(tmp_path, monkeypatch, caplog):
    from test_institution_store import fixture_data

    q3 = date(2026, 9, 30)
    monkeypatch.setattr("app.services.institution_collector._latest_closed_quarter", lambda _: q3)
    store = prepared_store(tmp_path)
    snapshot, details = fixture_data()
    store.publish(snapshot.model_copy(update={"period_status": "published_edgar"}), details)

    class NoticeWorker(SECWorker):
        async def get_submissions(self, cik, **kwargs):
            data, stale = await super().get_submissions(cik, **kwargs)
            if cik == "0000000002":
                data["filings"]["recent"] = {
                    "form": ["13F-NT", "13F-HR/A"],
                    "accessionNumber": [f"{cik}-26-000005", f"{cik}-26-000004"],
                    "filingDate": ["2026-11-16", "2026-09-09"],
                    "reportDate": ["2026-09-30", "2026-06-30"],
                    "primaryDocument": ["notice.xml", "amendment.xml"],
                }
            return data, stale

        async def _sec_request(self, url):
            if url.endswith("notice.xml"):
                return SimpleNamespace(text="<root><coverPage><reportType>13F NOTICE</reportType>"
                                            "</coverPage></root>")
            raise TimeoutError("Private diagnostic")

    result = await collect_recent_13f(store, worker=NoticeWorker(), min_coverage=.5)
    assert result.failed == 1 and result.published_period == q3
    assert "phase=amendments" in caplog.text and "Private diagnostic" not in caplog.text
    check = store.reporting_checks(q3)["0000000002"]
    assert check["status"] == "notice" and check["accession"] == "0000000002-26-000005"
    assert store.detail("0000000002", q3) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("form,missing,filed_at", [
    ("13F-HR", "filingDate", "2026-11-20"),
    ("13F-HR/A", "primaryDocument", "2026-11-20"),
    ("13F-HR/A", "reportDate", "2026-11-20"),
    ("13F-NT", "primaryDocument", "2026-11-20"),
    ("13F-NT", "reportDate", "2026-11-20"),
    # An old filing date cannot justify ignoring a contradictory recent quarter.
    ("13F-HR/A", "primaryDocument", "2000-05-16"),
])
async def test_incomplete_recent_sec_row_blocks_publication(tmp_path, monkeypatch, form, missing, filed_at):
    q3 = date(2026, 9, 30)
    monkeypatch.setattr("app.services.institution_collector._latest_closed_quarter", lambda _: q3)
    store = prepared_store(tmp_path)
    before = store.latest_snapshot().model_dump_json()

    class IncompleteWorker(SECWorker):
        async def get_submissions(self, cik, **kwargs):
            data, stale = await super().get_submissions(cik, **kwargs)
            if cik == "0000000001":
                recent = data["filings"]["recent"]
                recent["form"][-1] = form
                recent["filingDate"][-1] = filed_at
                recent[missing][-1] = ""
            return data, stale

    worker = IncompleteWorker()
    worker.amended = form == "13F-HR/A"
    result = await collect_recent_13f(store, worker=worker, min_coverage=.5)
    assert result.failed == 1 and result.published_period is None
    assert store.reporting_checks(q3)["0000000001"]["status"] == "unverified"
    assert store.latest_snapshot().model_dump_json() == before
    assert not worker.table_requests


@pytest.mark.asyncio
@pytest.mark.parametrize("broken_recent", [False, True])
async def test_sec_column_lengths_checked_per_page_before_concatenation(broken_recent):
    def page(accession):
        return {"form": ["13F-HR"], "accessionNumber": [accession],
                "filingDate": ["2026-11-01"], "reportDate": ["2026-09-30"],
                "primaryDocument": ["primary.xml"]}

    recent, archive = page("recent"), page("archived")
    if broken_recent:
        # Concatenation alone would silently pair the recent filing with an archived document.
        recent["primaryDocument"].clear()
        archive["primaryDocument"].append("other.xml")
    else:
        archive["reportDate"].clear()

    class ArchiveWorker:
        async def get_submissions(self, cik, **kwargs):
            return {"cik": 1, "filings": {"recent": recent, "files": [
                {"name": "CIK0000000001-submissions-001.json", "filingTo": "2026-11-30"},
            ]}}, False

        async def _sec_request(self, url):
            return SimpleNamespace(json=lambda: archive)

    with pytest.raises(ValueError):
        await _collection_submissions(ArchiveWorker(), "0000000001", date(2026, 6, 30))


@pytest.mark.asyncio
async def test_collection_reads_bounded_official_archive_without_external_url():
    calls=[]
    class Worker:
        async def get_submissions(self,cik,**kwargs):
            return {"cik":1,"filings":{"recent":{},"files":[
                {"name":"CIK0000000001-submissions-001.json","filingTo":"2026-11-30"}]}},False
        async def _sec_request(self,url):
            calls.append(url)
            return SimpleNamespace(json=lambda:{"form":["13F-HR"],"accessionNumber":["one"],
                "filingDate":["2026-11-01"],"reportDate":["2026-09-30"],"primaryDocument":["primary.xml"]})
    result=await _collection_submissions(Worker(),"0000000001",date(2026,6,30))
    assert result["filings"]["recent"]["accessionNumber"]==["one"]
    assert calls==["https://data.sec.gov/submissions/CIK0000000001-submissions-001.json"]


def test_zip_publication_does_not_hide_failed_historical_sec_check(tmp_path, monkeypatch):
    from scripts import sync_institution_store as sync
    from app.services.institution_collector import CollectionResult
    from test_institution_store import fixture_data

    store = prepared_store(tmp_path)
    snapshot, details = fixture_data()
    async def collect(*args, **kwargs):
        return CollectionResult(100, 1, 0, None, 0)
    def build(*args, **kwargs):
        kwargs["details_out"].update({d.institution.cik: d.model_dump(mode="json") for d in details})
        return {}
    monkeypatch.setattr(sys, "argv", ["sync_institution_store.py", "--if-new"])
    monkeypatch.setenv("ACCOUNT_DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setattr(sync, "create_engine", lambda *a, **kw: store.engine)
    monkeypatch.setattr(sync, "InstitutionStore", lambda _: store)
    from unittest.mock import AsyncMock
    monkeypatch.setattr(sync, "refresh", AsyncMock(return_value={"status": "no_new", "checked": 7, "failed": 0, "pending": 0}))
    monkeypatch.setattr(sync, "collect_recent_13f", collect)
    monkeypatch.setattr(sync, "discover_dataset_urls", lambda _: ["https://www.sec.gov/current.zip", "https://www.sec.gov/previous.zip"])
    monkeypatch.setattr(sync, "dataset_signature", lambda *a: "new")
    monkeypatch.setattr(sync, "download", lambda url, path, agent: path.write_bytes(b"synthetic"))
    monkeypatch.setattr(sync, "build_payload", build)
    monkeypatch.setattr(sync, "snapshot_from_payload", lambda _: snapshot)
    assert sync.main() == 1
    assert store.latest_snapshot().report_period == snapshot.report_period
    assert store.public_collection_status()["collection_error"]
