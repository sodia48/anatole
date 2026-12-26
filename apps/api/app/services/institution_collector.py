"""Bounded, request-independent discovery of recent SEC Form 13F filings."""

from __future__ import annotations

import asyncio
import logging
import math
import re
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from xml.etree import ElementTree

import httpx

from app.schemas.institutions import (
    InstitutionDetail, InstitutionHolding, InstitutionSourceStatus,
    InstitutionSummary, InstitutionsSnapshot,
)

from app.services.institution_store import InstitutionStore
from app.services.institution_funds import sec_block


logger = logging.getLogger("anatole.api.institutions.collector")
SUBMISSIONS_SOURCE = "https://data.sec.gov/submissions/"


@dataclass(frozen=True)
class DiscoveryResult:
    checked: int
    failed: int
    new_filings: int
    latest_partial_period: date | None


@dataclass(frozen=True)
class CollectionResult:
    checked: int
    failed: int
    staged: int
    published_period: date | None
    reporting: int
    current_edgar: bool = False
    blocked: str | None = None
    pending: int = 0


def _latest_closed_quarter(today: date) -> date:
    ends = [date(today.year, 3, 31), date(today.year, 6, 30),
            date(today.year, 9, 30), date(today.year, 12, 31)]
    return max((end for end in ends if end <= today),
               default=date(today.year - 1, 12, 31))


def _previous_quarter_end(period: date) -> date:
    if (period.month, period.day) not in {(3, 31), (6, 30), (9, 30), (12, 31)}:
        raise ValueError("Invalid 13F quarter")
    if period.month == 3:
        return date(period.year - 1, 12, 31)
    return {6: date(period.year, 3, 31),
            9: date(period.year, 6, 30),
            12: date(period.year, 9, 30)}[period.month]


async def _notice(worker: object, filing: object) -> dict:
    """A notice identifies reporting managers, never a portfolio to duplicate."""
    if not re.fullmatch(r"(?:xslForm13F_[A-Za-z0-9]+/)?[\w.-]+\.xml", filing.primary_document):
        raise ValueError("Unexpected notice document")
    url = re.sub(r"/xslForm13F_[A-Za-z0-9]+/", "/", filing.primary_url)
    root = ElementTree.fromstring((await worker._sec_request(url)).text)
    cover = root.find(".//{*}coverPage")
    if cover is None or cover.findtext("{*}reportType", "").strip() != "13F NOTICE":
        raise ValueError("Unverified 13F notice")
    others = []
    for node in cover.findall("{*}otherManagersInfo/{*}otherManager"):
        name = node.findtext("{*}name", "").strip()
        identifier = node.findtext("{*}cik", "").strip()
        if name and identifier.zfill(10) != filing.cik:
            others.append(dict(name=name, cik=identifier or None))
    return dict(status="third_party" if others else "notice", reporters=others,
                accession=filing.accession, form=filing.form, source=filing.filing_url,
                filed_at=filing.filed_at.isoformat())


async def _amendment_type(worker: object, filing: object) -> str:
    """SEC cover page distinguishes a replacement from additional holdings."""
    # EDGAR's xslForm13F route returns HTML even when the filename ends in
    # .xml. Remove only this known presentation segment, within the same filing.
    primary_url = re.sub(r"/xslForm13F_[A-Za-z0-9]+/", "/", filing.primary_url)
    response = await worker._sec_request(primary_url)
    root = ElementTree.fromstring(response.text)
    values = [str(node.text or "").strip().upper() for node in root.iter()
              if node.tag.rsplit("}", 1)[-1].lower() == "amendmenttype"]
    value = values[0] if values else ""
    if value == "RESTATEMENT":
        return "RESTATEMENT"
    if value == "NEW HOLDINGS":
        return "NEW HOLDINGS"
    raise ValueError("Unclassified SEC 13F amendment")


def _previous_holdings(store: InstitutionStore, cik: str, period: date) -> list[InstitutionHolding]:
    """Use the previous published quarter; retain original comparisons on a revision."""
    previous = store.detail(cik, _previous_quarter_end(period))
    if previous is not None:
        return [item for item in previous.holdings if item.shares > 0]
    existing = store.detail(cik, period)
    if existing is None:
        return []
    return [item.model_copy(update={
        "shares": item.previous_shares, "value": item.previous_value,
    }) for item in existing.holdings if item.previous_shares > 0]


def _direct_detail(store: InstitutionStore, period: date, cik: str,
                   pending: dict[str, object]) -> InstitutionDetail:
    from app.services.institutions import compare_holdings, _summary_counts

    current = [InstitutionHolding.model_validate(row) for row in pending["holdings"]]
    previous = _previous_holdings(store, cik, period)
    compared = compare_holdings(current, previous) if previous else current
    total = sum(item.value for item in current)
    prior_total = sum(item.value for item in previous)
    counts = _summary_counts(compared) if previous else dict.fromkeys(
        ("new", "increased", "reduced", "closed"), 0,
    )
    top10 = sum(sorted((item.value for item in current), reverse=True)[:10])
    summary = InstitutionSummary(
        cik=cik, name=str(pending["name"]), country=str(pending["country"]),
        report_period=period, filed_at=date.fromisoformat(str(pending["filed_at"])),
        filing_url=str(pending["filing_url"]), total_13f_value=total,
        holdings_count=len(current), previous_total_13f_value=prior_total,
        top10_concentration_percent=min(100, top10 / total * 100) if total else 0,
        new_positions_count=counts["new"], increased_positions_count=counts["increased"],
        reduced_positions_count=counts["reduced"], closed_positions_count=counts["closed"],
        comparison_available=bool(previous),
    )
    return InstitutionDetail(
        institution=summary, holdings=compared,
        previous_report_period=_previous_quarter_end(period) if previous else None,
        source_statuses=[InstitutionSourceStatus(
            source="SEC EDGAR — Form 13F-HR", status="available",
            detail="Table XML officielle vérifiée hors requête.",
            url=summary.filing_url, updated_at=datetime.now(UTC),
        )], generated_at=datetime.now(UTC),
    )


def _publish_pending(store: InstitutionStore, period: date,
                     complete: InstitutionsSnapshot, tracked: set[str],
                     *, min_coverage: float, source_partial: bool = False,
                     confirmed: set[str] | None = None,
                     lease_owner: str | None = None) -> int:
    from app.services.institutions import InstitutionService

    eligible = store.pending_manager_ciks(period) & tracked
    if confirmed is not None:
        eligible &= confirmed
    if period > complete.report_period and len(eligible) < math.ceil(len(tracked) * min_coverage):
        return 0
    revision = complete if period == complete.report_period else None
    if not eligible:
        return 0

    # Keep small deltas in memory outside the publication lock. Large quarters
    # stream one manager at a time from the durable staging area.
    cache: dict[str, InstitutionDetail] = {}
    manifests = {cik: store.pending_accessions(period, cik) for cik in eligible}
    filings = []

    def detail_for(cik: str) -> InstitutionDetail:
        if cik in cache:
            return cache[cik]
        row = store.pending_manager(period, cik)
        if not row or not row.get("filings"):
            raise ValueError("Missing staged 13F manager or filings")
        detail = _direct_detail(store, period, cik, row)
        if len(eligible) <= 3 and len(detail.holdings) <= 12000:
            cache[cik] = detail
        return detail

    summaries = [s for s in revision.institutions if s.cik not in eligible] if revision else []
    summaries.extend(detail_for(cik).institution for cik in sorted(eligible))
    summaries.sort(key=lambda item: (-item.total_13f_value, item.cik))
    if revision and summaries[:50] == revision.institutions[:50] and not any(
        s.cik in eligible for s in summaries[:50]
    ):
        flows = {key: getattr(revision, "top_" + key) for key in ("increased", "new", "reduced", "closed")}
    else:
        flows = InstitutionService._live_flows_grouped(
            (item, detail_for(item.cik).holdings if item.cik in eligible
             else store.flow_rows(period, item.cik), False)
            for item in summaries[:50]
        )
    previous_period = (complete.previous_report_period if period == complete.report_period
                       else complete.report_period)
    now = datetime.now(UTC)
    snapshot = InstitutionsSnapshot(
        institutions=summaries, report_period=period,
        previous_report_period=previous_period, generated_at=now, validated_at=now,
        period_status="published_edgar", institutions_reporting=len(summaries),
        institutions_expected=len(tracked),
        institutions_comparable=sum(item.comparison_available for item in summaries),
        top_increased=flows["increased"], top_new=flows["new"],
        top_reduced=flows["reduced"], top_closed=flows["closed"],
        sources=[InstitutionSourceStatus(
            source="SEC EDGAR — Form 13F-HR",
            status="partial" if source_partial or len(summaries) < len(tracked) else "available",
            detail=f"{len(summaries)}/{len(tracked)} gestionnaires suivis vérifiés.",
            url=SUBMISSIONS_SOURCE, updated_at=now,
        )],
    )
    for cik in eligible:
        row = store.pending_manager(period, cik)
        if row is None:
            raise ValueError("Missing staged 13F manager")
        filings.extend(row["filings"])
    store.publish(snapshot, (detail_for(cik) for cik in sorted(eligible)),
                  filings=filings, revision_of=revision,
                  manager_accessions=manifests, lease_owner=lease_owner)
    return len(summaries)


_FILING_COLUMNS = ("form", "accessionNumber", "filingDate", "reportDate", "primaryDocument")


def _append_submission_page(recent: dict[str, list], page: dict, earliest: date) -> None:
    """Validate each SEC page before joining parallel arrays across archives."""
    from app.services.institutions import _date

    if not isinstance(page, dict):
        raise ValueError("Invalid SEC submissions page")
    columns = [page.get(key) for key in _FILING_COLUMNS]
    if not all(isinstance(col, list) for col in columns) or len({len(col) for col in columns}) != 1:
        raise ValueError("Misaligned SEC submissions metadata")
    for row in zip(*columns, strict=True):
        form, _, filed_at, report_period, _ = row
        if str(form).upper() not in {"13F-HR", "13F-HR/A", "13F-NT", "13F-NT/A"}:
            continue
        # Pre-EDGAR XML filings often lack primaryDocument. Only a proven
        # filing date before our first quarter can rule out a late amendment.
        filed = _date(filed_at)
        if filed is None or filed.isoformat() != filed_at:
            raise ValueError("Invalid SEC filing date")
        if filed < earliest:
            report = _date(report_period)
            if report is not None and report >= earliest:
                raise ValueError("Inconsistent SEC filing and report dates")
            continue
        for key, value in zip(_FILING_COLUMNS, row, strict=True):
            recent[key].append(value)


async def _collection_submissions(service: object, cik: str, earliest: date) -> dict:
    """Read recent filings plus a bounded set of official archive pages."""
    submissions, stale = await service.get_submissions(cik, force_refresh=True)
    if stale:
        raise RuntimeError("Stale SEC submissions")
    pages = [page for page in submissions.get("filings", {}).get("files", [])
             if str(page.get("filingTo", "")) >= earliest.isoformat()]
    if len(pages) > 8:
        raise ValueError("SEC submission archive window exceeds bounded scan")
    recent = {key: [] for key in _FILING_COLUMNS}
    current = submissions["filings"]["recent"]
    if current != {} or not pages:
        _append_submission_page(recent, current, earliest)
    for page in pages:
        name = str(page.get("name", ""))
        if not re.fullmatch(rf"CIK{re.escape(cik)}-submissions-\d+\.json", name):
            raise ValueError("Unexpected SEC archive filename")
        response = await service._sec_request(SUBMISSIONS_SOURCE + name)
        _append_submission_page(recent, response.json(), earliest)
    return {**submissions, "filings": {**submissions.get("filings", {}), "recent": recent}}


async def collect_recent_13f(store: InstitutionStore, *, worker: object | None = None,
                             limit: int = 100, min_coverage: float = 0.95) -> CollectionResult:
    """Stage verified EDGAR holdings daily; publish one period only at coverage threshold."""
    from app.services.institutions import (
        InstitutionService, _aggregate_holdings, _country_from_submissions, _filings,
    )

    complete = await asyncio.to_thread(store.latest_snapshot)
    if complete is None or complete.report_period is None:
        return CollectionResult(0, 0, 0, None, 0)
    run_id = str(uuid.uuid4())
    if not await asyncio.to_thread(store.start_run, run_id, SUBMISSIONS_SOURCE):
        raise RuntimeError("An institution ingestion is already running")
    checked = failed = staged = 0
    blocked = None
    published: date | None = None
    reporting = 0
    try:
        service = worker or InstitutionService()
        complete = await asyncio.to_thread(store.latest_snapshot)
        tracked = await asyncio.to_thread(store.reference_manager_ciks, limit)
        tracked.update(item.cik for item in complete.institutions[:limit])
        maximum = _latest_closed_quarter(datetime.now(UTC).date())
        historical_periods = set(await asyncio.to_thread(store.published_periods))
        earliest = min(historical_periods or {complete.report_period})
        baselines = {}
        previous_checks = await asyncio.to_thread(store.reporting_checks, maximum)
        checks = {}
        confirmed: dict[date, set[str]] = {}
        window = (datetime.now(UTC).date() - maximum).days <= 45

        def priority(cik: str):
            status = previous_checks.get(cik, {}).get("status")
            return (0 if status == "unverified" else 1 if window and status == "missing" else 2, cik)

        # A bounded sequential scan uses the existing five-requests/second SEC limiter.
        for cik in sorted(tracked, key=priority):
            await asyncio.to_thread(store.renew_run, run_id)
            checked += 1
            phase = "submissions"
            try:
                try:
                    submissions = await _collection_submissions(service, cik, earliest)
                except (httpx.TimeoutException, TimeoutError):
                    # A single extra attempt for transient timeouts only, never
                    # override throttling (429/403) or retry a whole quarter.
                    if not window:
                        raise
                    await asyncio.sleep(1)
                    submissions = await _collection_submissions(service, cik, earliest)
                if str(submissions.get("cik", "")).zfill(10) != cik:
                    raise ValueError("SEC submissions CIK mismatch")
                parsed = _filings(submissions)
                notices = _filings(submissions, notices=True)
                forms = submissions["filings"]["recent"].get("form")
                if not isinstance(forms, list) or sum(
                    form in {"13F-HR", "13F-HR/A", "13F-NT", "13F-NT/A"} for form in forms
                ) != len(parsed) + len(notices):
                    raise ValueError("Incomplete SEC submissions metadata")
                filings = list({item.accession: item for item in parsed
                                if item.report_period <= maximum and (
                                    item.report_period in historical_periods
                                    or item.report_period >= complete.report_period
                                )}.values())
                await asyncio.to_thread(store.renew_run, run_id)
                discovered = [dict(
                    accession=item.accession, cik=cik,
                    period=item.report_period.isoformat(), form=item.form,
                    amendment_type="unclassified" if item.form.endswith("/A") else "",
                    filed_at=item.filed_at.isoformat(), source_url=item.filing_url,
                ) for item in filings]
                phase = "discovery"
                await asyncio.to_thread(store.record_discovered_filings, discovered)
                periods = sorted({item.report_period for item in filings})
                name = str(submissions.get("name") or cik)
                checks[cik] = dict(name=name, status="pending" if maximum in periods else "missing")
                if maximum not in periods:
                    notice = next((item for item in notices
                                   if item.report_period == maximum), None)
                    if notice:
                        phase = "notice"
                        old = previous_checks.get(cik, {})
                        if old.get("accession") == notice.accession:
                            checks[cik] = old
                        else:
                            checks[cik] = dict(name=name, **await _notice(service, notice))
                for period in periods:
                    phase = "accessions"
                    ordered = sorted((item for item in filings if item.report_period == period),
                                     key=lambda item: (item.filed_at, item.accession))
                    accessions = sorted(item.accession for item in ordered)
                    pending_accessions = await asyncio.to_thread(store.pending_accessions, period, cik)
                    published_accessions = await asyncio.to_thread(
                        store.published_manager_accessions, period, cik,
                    )
                    if not set(published_accessions + pending_accessions).issubset(accessions):
                        raise ValueError("Incomplete SEC accession history")
                    if accessions == published_accessions:
                        continue
                    if accessions == pending_accessions:
                        confirmed.setdefault(period, set()).add(cik)
                        continue
                    if period in historical_periods and period not in baselines:
                        baselines[period] = await asyncio.to_thread(store.snapshot_for_period, period)
                    baseline = baselines.get(period)
                    if (baseline is not None
                        and baseline.period_status != "published_edgar"
                        and any(item.cik == cik for item in baseline.institutions)
                        and not pending_accessions
                        and not published_accessions
                        and all(item.filed_at < (baseline.validated_at or baseline.generated_at).date()
                                for item in ordered)):
                        continue
                    phase = "amendments"
                    effective: list[object] = []
                    classified: dict[str, str] = {}
                    for filing in ordered:
                        if filing.form == "13F-HR":
                            effective = [filing]
                            classified[filing.accession] = ""
                        else:
                            amendment = await _amendment_type(service, filing)
                            classified[filing.accession] = amendment
                            if amendment == "RESTATEMENT":
                                effective = [filing]
                            elif effective:
                                effective.append(filing)
                    if not effective:
                        raise ValueError("Additional holdings without original report")
                    phase = "holdings"
                    tables = []
                    for filing in effective:
                        holdings, table_stale = await service.fetch_13f_information_table(
                            filing, force_refresh=True,
                        )
                        if table_stale or not holdings:
                            raise RuntimeError("Unverified SEC information table")
                        tables.extend(holdings)
                    merged = list(_aggregate_holdings(tables).values())
                    latest = effective[-1]
                    filing_rows = [dict(
                        accession=item.accession, cik=cik, period=period.isoformat(),
                        form=item.form, amendment_type=classified[item.accession],
                        filed_at=item.filed_at.isoformat(), source_url=item.filing_url,
                    ) for item in effective]
                    payload = dict(
                        name=str(submissions.get("name") or cik),
                        country=_country_from_submissions(submissions),
                        filed_at=latest.filed_at.isoformat(), filing_url=latest.filing_url,
                        holdings=[item.model_dump(mode="json") for item in merged],
                        filings=filing_rows,
                    )
                    await asyncio.to_thread(store.renew_run, run_id)
                    phase = "staging"
                    if await asyncio.to_thread(store.stage_manager, period, cik, accessions, payload):
                        staged += 1
                    confirmed.setdefault(period, set()).add(cik)
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001
                failed += 1
                # A verified notice for the latest quarter remains valid if
                # processing an older holdings report subsequently fails.
                check = checks.get(cik, {})
                if check.get("status") not in {"notice", "third_party"}:
                    checks[cik] = dict(status="unverified", name=check.get("name", cik))
                logger.warning("institution_collection_cik_failed cik=%s category=%s phase=%s",
                               cik, type(error).__name__, phase)
                if blocked := sec_block(error):
                    break
        await asyncio.to_thread(store.record_checks, maximum, checks, run_id)
        candidates = await asyncio.to_thread(
            store.pending_periods_since, earliest,
        )
        for period in candidates:
            if period > maximum:
                continue
            baseline = await asyncio.to_thread(store.snapshot_for_period, period)
            if period < complete.report_period and baseline is None:
                continue
            await asyncio.to_thread(store.renew_run, run_id)
            count = await asyncio.to_thread(
                _publish_pending, store, period, baseline or complete, tracked,
                confirmed=confirmed.get(period, set()),
                min_coverage=min_coverage, source_partial=failed > 0, lease_owner=run_id,
            )
            if count:
                published, reporting = period, count
                complete = await asyncio.to_thread(store.latest_snapshot)
        await asyncio.to_thread(store.finish_run, run_id, period=published,
                                institutions_count=reporting or staged,
                                error_category="PartialSEC" if failed else None)
        return CollectionResult(checked, failed, staged, published, reporting,
                                complete.report_period == maximum and complete.period_status == "published_edgar",
                                blocked, len(tracked) - checked)
    except BaseException as error:
        await asyncio.to_thread(store.finish_run, run_id, period=None,
                                institutions_count=staged,
                                error_category=type(error).__name__)
        raise


async def discover_recent_13f(
    store: InstitutionStore,
    *,
    worker: object | None = None,
    limit: int = 100,
) -> DiscoveryResult:
    """Read submissions metadata only; full holdings come from the dataset job."""
    from app.services.institutions import InstitutionService, _filings

    snapshot = await asyncio.to_thread(store.latest_snapshot)
    if snapshot is None or snapshot.report_period is None:
        return DiscoveryResult(0, 0, 0, None)
    run_id = str(uuid.uuid4())
    if not await asyncio.to_thread(store.start_run, run_id, SUBMISSIONS_SOURCE):
        return DiscoveryResult(0, 0, 0, snapshot.partial_report_period)
    # One forced read per CIK. Only retain the selected filing metadata.
    service = worker or InstitutionService(cache_submissions=False)
    semaphore = asyncio.Semaphore(2)
    failures = 0
    staged: list[dict[str, str]] = []

    async def check(cik: str) -> None:
        nonlocal failures
        async with semaphore:
            try:
                submissions, _ = await service.get_submissions(cik, force_refresh=True)
                for filing in _filings(submissions):
                    if filing.report_period < snapshot.report_period:
                        continue
                    staged.append({
                        "accession": filing.accession,
                        "cik": cik,
                        "period": filing.report_period.isoformat(),
                        "form": filing.form,
                        "amendment_type": "unclassified" if filing.form.endswith("/A") else "",
                        "filed_at": filing.filed_at.isoformat(),
                        "source_url": filing.filing_url,
                    })
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001
                failures += 1
                logger.warning("institution_discovery_cik_failed cik=%s category=%s", cik, type(error).__name__)

    ciks = [item.cik for item in snapshot.institutions[:limit]]
    try:
        await asyncio.gather(*(check(cik) for cik in ciks))
        inserted = await asyncio.to_thread(store.record_discovered_filings, staged)
        partial, _, _ = await asyncio.to_thread(
            store.partial_coverage,
            snapshot.report_period,
            (snapshot.validated_at or snapshot.generated_at).date(),
        )
        await asyncio.to_thread(
            store.finish_run, run_id, period=snapshot.report_period,
            institutions_count=len(ciks) - failures,
            error_category="PartialSEC" if failures else None,
        )
        logger.info(
            "institution_discovery checked=%s failed=%s new_filings=%s partial_period=%s",
            len(ciks), failures, inserted, partial,
        )
        return DiscoveryResult(len(ciks), failures, inserted, partial)
    except BaseException as error:
        await asyncio.to_thread(
            store.finish_run, run_id, period=snapshot.report_period,
            institutions_count=0, error_category=type(error).__name__,
        )
        raise


async def maintain_recent_13f(store: InstitutionStore) -> None:
    """Daily checks, every six hours during the 45-day filing window."""
    await asyncio.sleep(300)
    while True:
        try:
            await discover_recent_13f(store)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001
            logger.warning("institution_discovery_failed category=%s", type(error).__name__)
        today = datetime.now(UTC).date()
        quarter_ends = [
            date(today.year, month, day)
            for month, day in ((3, 31), (6, 30), (9, 30), (12, 31))
            if date(today.year, month, day) <= today
        ]
        if not quarter_ends:
            quarter_ends = [date(today.year - 1, 12, 31)]
        days_since = (today - max(quarter_ends)).days
        await asyncio.sleep(6 * 3600 if days_since <= 45 else 24 * 3600)
