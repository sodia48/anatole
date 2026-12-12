"""Profile synthetic publication on the disconnected local validation cluster.

Uses the validator's fixed URL, credential purge and network guard. Never
accepts a database URL or changes extensions or server configuration.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
import threading
import time

from validate_institutions_postgres import URL, baseline, InstitutionStore
import psutil
from sqlalchemy import create_engine, event, insert, text


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--positions", type=int, default=4000)
    parser.add_argument("--managers", type=int, default=100)
    parser.add_argument("--method", choices=("insert", "copy"), default="copy")
    parser.add_argument("--reset-synthetic", action="store_true")
    args = parser.parse_args()
    engine = create_engine(URL, connect_args={"application_name": "synthetic-publication"})
    probe = create_engine(URL, connect_args={"application_name": "synthetic-probe"})
    store = InstitutionStore(engine)
    if args.reset_synthetic:
        store.metadata.drop_all(engine)
    store.create_schema()
    sql = defaultdict(lambda: {"calls": 0, "seconds": 0.0})
    tx = []
    load_holdings = store._insert_holdings if args.method == "copy" else (
        lambda connection, rows: connection.execute(insert(store.holdings), rows))

    def timed_holdings(connection, rows):
        started = time.perf_counter()
        try:
            return load_holdings(connection, rows)
        finally:
            row = sql["holdings_bulk_load_including_driver"]
            row["calls"] += 1
            row["seconds"] += time.perf_counter() - started

    store._insert_holdings = timed_holdings

    @event.listens_for(engine, "before_cursor_execute")
    def before(conn, cursor, statement, parameters, context, executemany):
        context.profile_start = time.perf_counter()

    @event.listens_for(engine, "after_cursor_execute")
    def after(conn, cursor, statement, parameters, context, executemany):
        key = " ".join(statement.split()[:3])
        row = sql[key]
        row["calls"] += 1
        row["seconds"] += time.perf_counter() - context.profile_start

    @event.listens_for(engine, "begin")
    def begin(conn):
        conn.info["profile_tx"] = time.perf_counter()

    @event.listens_for(engine, "commit")
    def commit(conn):
        tx.append(time.perf_counter() - conn.info.pop("profile_tx"))

    with probe.connect() as conn:
        settings = dict(conn.execute(text("SELECT name, setting FROM pg_settings WHERE name IN "
            "('statement_timeout','lock_timeout','idle_in_transaction_session_timeout','max_connections')")).all())
        version = conn.execute(text("SELECT version()")).scalar_one()
    print(json.dumps({"postgres": version, "settings": settings, "method": args.method}), flush=True)
    process = psutil.Process()
    for iteration in range(2):
        sql.clear()
        tx.clear()
        samples = []
        stop = threading.Event()

        def sample():
            with probe.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                while not stop.wait(.25):
                    rows = conn.execute(text("SELECT state, wait_event_type, wait_event, "
                        "extract(epoch from clock_timestamp()-xact_start) AS tx_age "
                        "FROM pg_stat_activity WHERE application_name='synthetic-publication'")).mappings().all()
                    locks = conn.execute(text("SELECT mode, granted, count(*) AS count FROM pg_locks "
                        "WHERE pid IN (SELECT pid FROM pg_stat_activity "
                        "WHERE application_name='synthetic-publication') GROUP BY mode, granted")).mappings().all()
                    samples.append({"rss_mib": process.memory_info().rss / 1024**2,
                        "activity": [dict(r) for r in rows], "locks": [dict(r) for r in locks]})

        snapshot, details = baseline(args.managers, args.positions)
        with probe.connect() as conn:
            lsn = conn.execute(text("SELECT pg_current_wal_lsn()::text")).scalar_one()
        thread = threading.Thread(target=sample, daemon=True)
        thread.start()
        cpu = process.cpu_times()
        started = time.perf_counter()
        try:
            store.publish(snapshot, details())
        finally:
            seconds = time.perf_counter() - started
            stop.set()
            thread.join(10)
        after_cpu = process.cpu_times()
        with probe.connect() as conn:
            wal = conn.execute(text("SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), CAST(:lsn AS pg_lsn))"), {"lsn": lsn}).scalar_one()
            count = conn.execute(text("SELECT count(*) FROM institution_holdings")).scalar_one()
            size = conn.execute(text("SELECT pg_database_size(current_database())")).scalar_one()
        assert count == args.managers * args.positions
        waits = defaultdict(int)
        lock_modes = set()
        blocked = 0
        for sample_row in samples:
            for row in sample_row["activity"]:
                waits[str((row["state"], row["wait_event_type"], row["wait_event"]))] += 1
            for lock in sample_row["locks"]:
                lock_modes.add(lock["mode"])
                blocked += int(not lock["granted"])
        print(json.dumps({"iteration": iteration, "positions": count, "seconds": seconds,
            "python_cpu_seconds": after_cpu.user + after_cpu.system - cpu.user - cpu.system,
            "rss_mib_max": max((s["rss_mib"] for s in samples), default=0),
            "transaction_seconds": tx, "wal_bytes": int(wal), "database_bytes": size,
            "samples": len(samples), "wait_samples": dict(waits), "lock_modes": sorted(lock_modes),
            "ungranted_lock_samples": blocked,
            "sql": dict(sorted(sql.items(), key=lambda pair: -pair[1]["seconds"]))}, default=str), flush=True)


if __name__ == "__main__":
    main()
