"""Synthetic PostgreSQL validation. Never accepts a production database URL.

Default: 100 managers, 4000 positions each, three quarters. Runs only against
localhost / institutions_synthetic, with explicit --synthetic-only consent.
The Docker recipe uses --network none and publishes no host ports.
"""
from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import resource
import socket
import sys
import time
from types import SimpleNamespace

from sqlalchemy import create_engine, delete, select, text, update
from sqlalchemy.exc import DBAPIError, IntegrityError

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "apps/api"), str(ROOT)]
# No inherited application credentials; the only database used by this script
# is the fixed, explicitly synthetic endpoint below.
for key in list(os.environ):
    if any(word in key.upper() for word in ("DATABASE", "API_KEY", "TOKEN", "SECRET", "REDIS")):
        del os.environ[key]
os.environ["ACCOUNT_DATABASE_URL"] = "sqlite:///:memory:"
os.environ["APP_ENV"] = "test"
if (Path.cwd() / ".env").exists():
    raise RuntimeError("Use a checkout without .env")
_connect = socket.socket.connect


def _local_connect(sock, address):
    if not isinstance(address, tuple) or address[0] not in {"127.0.0.1", "::1"}:
        raise RuntimeError("Synthetic validation forbids external network access")
    return _connect(sock, address)


socket.socket.connect = _local_connect

from app.schemas.institutions import InstitutionDetail, InstitutionHolding, InstitutionSummary, InstitutionsSnapshot
from app.services.institution_collector import collect_recent_13f
from app.services.institution_store import InstitutionStore
from app.services.institutions import InstitutionService

Q1, Q2, Q3 = date(2026, 3, 31), date(2026, 6, 30), date(2026, 9, 30)
URL = "postgresql+psycopg://postgres:synthetic-local-only@127.0.0.1:5432/institutions_synthetic"


def holding(manager: int, index: int, positions: int, multiplier: float = 1) -> InstitutionHolding:
    # Shared securities plus manager-specific holdings exercise flow aggregation.
    cusip = f"{(0 if index < positions * .75 else manager):03}{index:06}"
    return InstitutionHolding(cusip=cusip, issuer=f"SYNTHETIC {cusip}", security_class="COM",
        shares=100 * multiplier, previous_shares=0, share_change=0,
        value=1000 * multiplier, previous_value=0, portfolio_weight_percent=100 / positions,
        status="unchanged")


def baseline(managers: int, positions: int):
    summaries = [InstitutionSummary(cik=f"{i:010}", name=f"SYNTHETIC MANAGER {i}",
        country="Synthetic", report_period=Q1, filed_at=date(2026, 5, 10),
        filing_url=f"https://www.sec.gov/Archives/synthetic/{i}", total_13f_value=1000 * positions,
        holdings_count=positions, previous_total_13f_value=0, top10_concentration_percent=min(100,1000/positions),
        new_positions_count=0, increased_positions_count=0, reduced_positions_count=0,
        closed_positions_count=0, comparison_available=False) for i in range(1, managers + 1)]
    snapshot = InstitutionsSnapshot(institutions=summaries, report_period=Q1,
        generated_at=datetime.now(UTC), validated_at=datetime.now(UTC), period_status="published_dataset")
    def details():
        for i, summary in enumerate(summaries, 1):
            yield InstitutionDetail(institution=summary,
                holdings=[holding(i,j,positions) for j in range(positions)], generated_at=datetime.now(UTC))
    return snapshot, details


class Worker:
    def __init__(self, managers: int, positions: int):
        self.managers, self.positions = managers, positions
        self.missing = set(range(managers - 2, managers + 1))
        self.fail = None
        self.stop_after = None
        self.tables = 0
        self.amend = False
        self.additional = False

    async def get_submissions(self, cik, **kwargs):
        i = int(cik)
        if i == self.fail:
            raise ConnectionError("Synthetic SEC failure")
        items = [(Q2, "13F-HR", 2)]
        if i not in self.missing:
            items.append((Q3, "13F-HR", 3))
        if i == 1 and self.amend:
            items.append((Q2, "13F-HR/A", 22))
        if i == 1 and self.additional:
            items.append((Q2, "13F-HR/A", 23))
        return {"cik":i,"name":f"SYNTHETIC MANAGER {i}","filings":{"recent":{
            "form":[f for p,f,n in items],
            "accessionNumber":[f"{i:010}-26-{n:06}" for p,f,n in items],
            "filingDate":["2026-12-01" if n>=22 else "2026-11-10" for p,f,n in items],
            "reportDate":[p.isoformat() for p,f,n in items],
            "primaryDocument":["xslForm13F_X02/primary_doc.xml" for _ in items],
        }}}, False

    async def _sec_request(self, url):
        assert "xslForm" not in url
        kind = "NEW HOLDINGS" if "26000023/" in url else "RESTATEMENT"
        return SimpleNamespace(text=f"<cover><amendmentType>{kind}</amendmentType></cover>")

    async def fetch_13f_information_table(self, filing, **kwargs):
        self.tables += 1
        if self.stop_after and self.tables == self.stop_after:
            raise asyncio.CancelledError("Synthetic collection interruption")
        m = 2 if filing.form.endswith("/A") else (1.1 if filing.report_period == Q2 else 1.2)
        if filing.accession.endswith("000023"):
            m = .1
        return [holding(int(filing.cik),j,self.positions,m) for j in range(self.positions)], False


def fingerprint(store, period):
    with store.engine.connect() as c:
        rows = c.execute(select(store.details.c.payload).where(store.details.c.period==period.isoformat())
                         .order_by(store.details.c.cik)).scalars()
        digest = hashlib.sha256()
        for row in rows:
            digest.update(row.encode())
        return digest.hexdigest()


def _interrupted_writer(ready):
    """Separate process, separate connection, deliberately killed before commit."""
    store = InstitutionStore(create_engine(URL))
    snapshot = store.latest_snapshot()
    def interrupted_details():
        yield store.detail(snapshot.institutions[0].cik, snapshot.report_period)
        ready.send("uncommitted")
        time.sleep(120)
        raise AssertionError("Parent did not terminate synthetic writer")
    store.publish(snapshot, interrupted_details())


def verify_process_interruption(store):
    before = fingerprint(store, Q3)
    context = multiprocessing.get_context("spawn")
    reader, writer = context.Pipe(duplex=False)
    process = context.Process(target=_interrupted_writer, args=(writer,))
    process.start()
    writer.close()
    try:
        assert reader.poll(60), "Synthetic writer did not reach uncommitted transaction"
        assert reader.recv() == "uncommitted"
        assert fingerprint(store, Q3) == before, "Reader observed uncommitted publication"
    finally:
        process.terminate()
        process.join(10)
        reader.close()
    assert not process.is_alive()
    assert fingerprint(store, Q3) == before, "Killed writer changed published quarter"
    print(json.dumps({"killed_writer_rollback": True, "concurrent_reader_isolation": True}), flush=True)


def verify_additional_holdings(store, managers, positions):
    before = fingerprint(store, Q3)
    worker = Worker(managers, positions)
    worker.missing = set()
    worker.amend = worker.additional = True
    result = asyncio.run(collect_recent_13f(store, worker=worker))
    assert result.failed == 0
    assert store.detail("0000000001", Q2).institution.total_13f_value == positions * 2100
    assert fingerprint(store, Q3) == before
    assert not store.partial_coverage(Q2, date(2026,1,1))[2]
    print(json.dumps({"new_holdings_after_restatement": True, "later_quarter_unchanged": True}), flush=True)


def verify_bulk_failure_rollback(store):
    """COPY constraints and lock timeouts must not expose a partial revision."""
    current = store.latest_snapshot()
    before = fingerprint(store, Q3)
    first = store.detail(current.institutions[0].cik, Q3)
    duplicate = first.model_copy(update={"holdings": [*first.holdings, first.holdings[0]]})
    try:
        store.publish(current, [duplicate])
        raise AssertionError("Duplicate COPY row was accepted")
    except IntegrityError:
        # SQLAlchemy wraps its own INSERTs. Raw psycopg COPY raises directly.
        pass
    except Exception as exc:
        if getattr(exc, "sqlstate", None) != "23505":
            raise
    assert fingerprint(store, Q3) == before
    assert store.latest_snapshot() == current
    with store.engine.begin() as blocker:
        blocker.execute(select(store.snapshots).where(
            store.snapshots.c.period == Q3.isoformat()).with_for_update()).all()
        timeout_engine = create_engine(URL, connect_args={"options": "-c lock_timeout=100ms"})
        try:
            InstitutionStore(timeout_engine).publish(current, [first])
            raise AssertionError("Blocked writer ignored lock timeout")
        except DBAPIError as exc:
            assert getattr(exc.orig, "sqlstate", None) == "55P03"
        finally:
            timeout_engine.dispose()
    assert fingerprint(store, Q3) == before
    assert store.latest_snapshot() == current
    print(json.dumps({"bulk_constraint_rollback": True, "lock_timeout_rollback": True}), flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--synthetic-only', action='store_true', required=True)
    parser.add_argument('--managers', type=int, default=100)
    parser.add_argument('--positions', type=int, default=4000)
    parser.add_argument('--verify-only', action='store_true')
    args=parser.parse_args()
    engine=create_engine(URL,pool_size=5,max_overflow=5)
    store=InstitutionStore(engine)
    with engine.connect() as c:
        assert c.scalar(text('SELECT current_database()'))=='institutions_synthetic'
        version=c.scalar(text('SHOW server_version'))
    if args.verify_only:
        with engine.connect() as c:
            counts=c.execute(text('SELECT period,count(*) FROM institution_holdings GROUP BY period ORDER BY period')).all()
            assert c.scalar(text('SELECT id FROM synthetic_account_sentinel'))=='unchanged'
        assert len(counts) == 3
        assert all(count == args.managers * args.positions for _, count in counts)
        verify_process_interruption(store)
        start = time.perf_counter()
        verify_additional_holdings(store, args.managers, args.positions)
        print(json.dumps({"additional_holdings_seconds": round(time.perf_counter()-start, 3),
                          "process_peak_rss_mib": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,2)}))
        print(json.dumps({'restart_persistence':True,'postgres_version':version,'counts':[list(r) for r in counts]}))
        return
    with engine.begin() as c:
        assert not c.scalar(text("SELECT to_regclass('institution_snapshots')")), 'Use a fresh synthetic database'
        c.execute(text('CREATE TABLE synthetic_account_sentinel (id text primary key)'))
        c.execute(text("INSERT INTO synthetic_account_sentinel VALUES ('unchanged')"))
    measurements=[]
    def measure(name, fn):
        start=time.perf_counter(); cpu=time.process_time()
        try:
            return fn()
        finally:
            result={'phase':name,'seconds':round(time.perf_counter()-start,3),
                    'cpu_seconds':round(time.process_time()-cpu,3),
                    'process_peak_rss_mib':round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,2)}
            measurements.append(result); print(json.dumps(result),flush=True)
    original_publish=store.publish
    def timed_publish(snapshot, details, **kwargs):
        return measure('transaction_'+str(snapshot.report_period),
                       lambda: original_publish(snapshot,details,**kwargs))
    store.publish=timed_publish
    snapshot,details=baseline(args.managers,args.positions)
    measure('publish_q1',lambda:store.publish(snapshot,details()))
    worker=Worker(args.managers,args.positions)
    worker.fail=args.managers
    worker.stop_after=20
    try:
        measure('interrupt_collection_with_durable_staging',
                lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
        raise AssertionError('Collection interruption did not occur')
    except asyncio.CancelledError:
        pass
    assert store.latest_snapshot().report_period==Q1
    assert store.pending_manager_ciks(Q2)
    worker.stop_after=None
    result=measure('collect_q2_q3_partial',lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
    assert result.failed==1
    assert store.latest_snapshot().report_period==Q3
    assert len(store.latest_snapshot().institutions)==args.managers-3
    assert store.public_collection_status()['collection_error']
    worker.fail=None;worker.missing={args.managers}
    result=measure('recover_two_managers',lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
    assert len(store.latest_snapshot().institutions)==args.managers-1
    worker.missing=set()
    measure('recover_last_with_verified_filing',lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
    assert len(store.latest_snapshot().institutions)==args.managers
    latest_before=fingerprint(store,Q3)
    worker.amend=True
    measure('historical_restatement_q2',lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
    assert fingerprint(store,Q3)==latest_before
    assert store.latest_snapshot().report_period==Q3
    assert store.detail('0000000001',Q2).institution.total_13f_value==args.positions*2000
    assert not store.partial_coverage(Q2,date(2026,1,1))[2]
    old_tables=worker.tables
    measure('idempotent_repeat',lambda:asyncio.run(collect_recent_13f(store,worker=worker)))
    assert worker.tables==old_tables
    measure('additional_holdings_q2', lambda: verify_additional_holdings(store, args.managers, args.positions))
    before=fingerprint(store,Q3)
    current=store.latest_snapshot()
    measure('bulk_failure_rollback', lambda: verify_bulk_failure_rollback(store))
    def incomplete():
        yield store.detail(current.institutions[0].cik,Q3)
        raise RuntimeError('Synthetic interrupted publication')
    try:
        measure('rollback_mid_publication',lambda:store.publish(current,incomplete()))
        raise AssertionError('Failure injection did not run')
    except RuntimeError as exc:
        assert 'Synthetic interrupted' in str(exc)
    assert fingerprint(store,Q3)==before
    measure('killed_writer_rollback', lambda: verify_process_interruption(store))
    assert store.start_run('lease-old','synthetic')
    with ThreadPoolExecutor(max_workers=5) as pool:
        assert not any(pool.map(lambda n:store.start_run(f'contender-{n}','synthetic'),range(5)))
    with engine.begin() as c:
        c.execute(update(store.leases).values(expires_at=(datetime.now(UTC)-timedelta(seconds=1)).isoformat()))
    assert store.start_run('lease-new','synthetic')
    try:
        store.publish(current,[],lease_owner='lease-old')
        raise AssertionError('Expired worker published')
    except RuntimeError as exc:
        assert 'lease lost' in str(exc)
    store.finish_run('lease-new',period=None,institutions_count=0)
    with engine.connect() as c:
        counts=c.execute(text('SELECT period,count(*) FROM institution_holdings GROUP BY period ORDER BY period')).all()
        assert all(count==args.managers*args.positions for _,count in counts)
        assert len(counts)==3
        assert c.scalar(text('SELECT id FROM synthetic_account_sentinel'))=='unchanged'
        size=c.scalar(text('SELECT pg_database_size(current_database())'))
        runs=c.execute(text('SELECT status,error_category,count(*) FROM institution_ingestion_runs GROUP BY status,error_category')).all()
        invalid=c.scalar(text("SELECT count(*) FROM pg_index WHERE NOT indisvalid OR NOT indisready"))
        assert invalid==0
    print(json.dumps({'result':'passed','postgres_version':version,'synthetic':True,
        'managers':args.managers,'positions_per_manager':args.positions,'counts':[list(r) for r in counts],
        'database_bytes':size,'invalid_indexes':invalid,'runs':[list(r) for r in runs],
        'measurements':measurements}),flush=True)
    engine.dispose()


if __name__=='__main__':
    main()
