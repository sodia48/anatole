"""Offline reproductions of the December 2026 production diagnosis."""
from datetime import date
from types import SimpleNamespace
import sys

import pytest

from app.services.institution_collector import _amendment_type, _publish_pending, collect_recent_13f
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
