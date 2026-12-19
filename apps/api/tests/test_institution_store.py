from __future__ import annotations

from datetime import UTC, date, datetime
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys

import httpx
import pytest
from sqlalchemy import create_engine
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.schemas.institutions import (
    InstitutionDetail, InstitutionHolding, InstitutionSourceStatus,
    InstitutionSummary, InstitutionsSnapshot,
)
from app.services.institution_store import InstitutionStore
from app.services.institution_collector import discover_recent_13f
from app.services.institutions import InstitutionService
from app.api.routes import institutions as routes
from app.main import app, _prepare_institutions_on_startup, institution_service, settings


@pytest.mark.asyncio
async def test_startup_waits_for_manual_institution_migration(monkeypatch: pytest.MonkeyPatch) -> None:
    class UnpreparedStore:
        def create_schema(self) -> None:
            raise AssertionError("Startup must not migrate Institutions")

    monkeypatch.setattr(institution_service, "_store", UnpreparedStore())
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "institutions_startup_initialization_enabled", False)
    assert await _prepare_institutions_on_startup() is None


def test_migration_up_preserves_existing_account_rows(tmp_path: Path) -> None:
    database = tmp_path / "accounts.db"
    database_url = f"sqlite:///{database.as_posix()}"
    engine = create_engine(database_url)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE account_users (id TEXT PRIMARY KEY, password_hash TEXT NOT NULL)"
        )
        connection.exec_driver_sql(
            "INSERT INTO account_users (id, password_hash) VALUES (?, ?)",
            ("account-sentinel", "unchanged-hash"),
        )
    with engine.connect() as connection:
        before_schema = list(connection.exec_driver_sql("PRAGMA table_info(account_users)"))
    root = Path(__file__).resolve().parents[3]
    environment = os.environ.copy()
    environment["ACCOUNT_DATABASE_URL"] = database_url
    environment.pop("DATABASE_URL", None)
    for _ in range(2):
        subprocess.run(
            [sys.executable, str(root / "scripts" / "migrate_institutions.py"), "up"],
            cwd=root, env=environment, check=True, capture_output=True, text=True,
            timeout=30,
        )
    with engine.connect() as connection:
        after_schema = list(connection.exec_driver_sql("PRAGMA table_info(account_users)"))
        rows = list(connection.exec_driver_sql("SELECT id, password_hash FROM account_users"))
        institution_tables = {
            row[0] for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'institution_%'"
            )
        }
    assert before_schema == after_schema
    assert rows == [("account-sentinel", "unchanged-hash")]
    assert institution_tables == set(InstitutionStore(engine).metadata.tables)


def fixture_data() -> tuple[InstitutionsSnapshot, list[InstitutionDetail]]:
    period = date(2026, 6, 30)
    summaries = [
        InstitutionSummary(
            cik=str(index).zfill(10), name=f"Manager {index}", country="États-Unis",
            report_period=period, filed_at=date(2026, 8, 10),
            filing_url=f"https://www.sec.gov/Archives/{index}",
            total_13f_value=1000 * index, holdings_count=1,
            previous_total_13f_value=500 * index,
            top10_concentration_percent=100, new_positions_count=0,
            increased_positions_count=1, reduced_positions_count=0,
            closed_positions_count=0,
        ) for index in (1, 2)
    ]
    details = [
        InstitutionDetail(
            institution=summary,
            holdings=[InstitutionHolding(
                cusip="67066G104", ticker="NVDA", issuer="NVIDIA CORP",
                security_class="COM", shares=100 * index,
                previous_shares=50 * index, share_change=50 * index,
                share_change_percent=100, value=1000 * index,
                portfolio_weight_percent=100, previous_value=500 * index,
                status="increased",
            )],
            previous_report_period=date(2026, 3, 31),
            source_statuses=[InstitutionSourceStatus(
                source="SEC", status="available", detail="official",
                url=summary.filing_url,
            )],
            generated_at=datetime.now(UTC),
        ) for index, summary in enumerate(summaries, start=1)
    ]
    snapshot = InstitutionsSnapshot(
        institutions=summaries, report_period=period,
        previous_report_period=date(2026, 3, 31),
        generated_at=datetime.now(UTC), period_status="published_dataset",
    )
    return snapshot, details


def seed_nvda(store: InstitutionStore, tmp_path: Path) -> None:
    symbols = tmp_path / "symbols.json"
    symbols.write_text(json.dumps([{
        "cusip": "67066G104", "ticker": "NVDA",
        "source_url": "https://www.sec.gov/Archives/example.xml",
        "verified_at": "2026-11-09T00:00:00+00:00",
    }]), encoding="utf-8")
    store.seed_symbols(symbols)


def test_store_persists_across_instances_and_indexes_search(tmp_path: Path) -> None:
    engine = create_engine(f"sqlite:///{tmp_path / 'institutions.db'}")
    store = InstitutionStore(engine)
    snapshot, details = fixture_data()
    store.publish(snapshot, details)
    restarted = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))

    assert restarted.latest_snapshot().report_period == date(2026, 6, 30)
    assert restarted.detail("0000000001").holdings[0].cusip == "67066G104"
    by_ticker = restarted.activity("NVDA", date(2026, 6, 30))
    by_cusip = restarted.activity("67066G104", date(2026, 6, 30))
    assert by_ticker == by_cusip
    assert by_ticker.institutions_holding == 2
    assert by_ticker.institutions_increased == 2
    assert by_ticker.aggregate_share_change == 150
    page, total = restarted.holdings_page("NVDA", date(2026, 6, 30), limit=1, offset=0)
    assert total == 2
    assert len(page) == 1
    assert page[0]["cik"] == "0000000002"


def test_store_rejects_mixed_period_without_replacing_last_good(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, details)
    mixed = snapshot.model_copy(update={
        "institutions": [
            snapshot.institutions[0],
            snapshot.institutions[1].model_copy(update={"report_period": date(2026, 3, 31)}),
        ]
    })
    with pytest.raises(ValueError, match="Mixed"):
        store.publish(mixed, details)
    assert store.latest_snapshot().institutions == snapshot.institutions


def test_store_rejects_incomplete_manager_detail_coverage(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    with pytest.raises(ValueError, match="Incomplete"):
        store.publish(snapshot, details[:1])
    store.create_schema()
    assert store.latest_snapshot() is None


def test_streamed_publish_rolls_back_incomplete_revision(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, iter(details))
    original = store.detail("0000000002").model_dump_json()

    with pytest.raises(ValueError, match="Incomplete"):
        store.publish(snapshot, (detail for detail in details[:1]))

    assert store.detail("0000000002").model_dump_json() == original
    assert store.latest_snapshot().institutions == snapshot.institutions


@pytest.mark.asyncio
async def test_reads_never_call_sec_even_when_refresh_requested(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, details)
    seed_nvda(store, tmp_path)
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        raise AssertionError(f"SEC request from read route: {request.url}")

    service = InstitutionService(
        store=store, sec_transport=httpx.MockTransport(handler),
        universe_path=tmp_path / "does-not-exist.json",
    )
    assert (await service.institutions_snapshot(force_refresh=True)).report_period == date(2026, 6, 30)
    assert (await service.institution_detail("1", force_refresh=True)).institution.cik == "0000000001"
    assert (await service.ticker_institution_activity("NVDA")).institutions_holding == 2
    assert (await service.search_holdings("RY")).total == 0
    with pytest.raises(ValueError, match="non vérifié"):
        await service.ticker_institution_activity("ZZTEST")
    assert calls == 0


@pytest.mark.parametrize("unit,zip_override,expected", [
    ("PRN", None, "PRN"), ("UNKNOWN", None, "UNKNOWN"), ("SH", "PRN", "PRN"),
])
def test_published_detail_and_index_agree_on_non_share_units(tmp_path, unit, zip_override, expected):
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'units.db'}"))
    snapshot, details = fixture_data()
    cik = details[0].institution.cik
    details[0].holdings[0].amount_type = unit
    units = {(cik, "67066G104", "COM", ""): zip_override} if zip_override else None
    store.publish(snapshot, details, amount_types=units)
    period = snapshot.report_period
    assert store.detail(cik, period).holdings[0].amount_type == expected
    assert store.detail(cik, period, limit=1).holdings[0].amount_type == expected
    row, = store.flow_rows(period, cik)
    assert row.amount_type == expected
    assert store.activity("67066G104", period).aggregate_share_change is None
    assert store.position_history("67066G104").periods[0].shares is None
    flow, = InstitutionService._live_flows([(details[0].institution, [row], False)], "increased")
    assert flow.aggregate_share_change is None


def test_run_lease_excludes_concurrent_collectors(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    assert store.start_run("first", "https://www.sec.gov/first.zip")
    assert not store.start_run("second", "https://www.sec.gov/second.zip")
    store.finish_run("first", period=date(2026, 6, 30), institutions_count=2)
    assert store.start_run("second", "https://www.sec.gov/second.zip")


def test_streamed_bootstrap_preserves_newer_period_and_verifies_symbols(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    bundle = tmp_path / "bundle.json.gz"
    with gzip.open(bundle, "wt", encoding="utf-8") as output:
        for row in [
            {"kind": "snapshot", "payload": snapshot.model_dump(mode="json")},
            *({"kind": "detail", "payload": detail.model_dump(mode="json"),
               "amount_types": [["67066G104", "COM", "", unit]]}
              for detail, unit in zip(details, ("PRN", "SH"), strict=True)),
        ]:
            output.write(json.dumps(row) + "\n")
    seed_nvda(store, tmp_path)
    assert store.bootstrap_bundle(bundle)
    assert not store.bootstrap_bundle(bundle)
    assert store.activity("NVDA", snapshot.report_period).institutions_holding == 2
    assert store.activity("NVDA", snapshot.report_period).aggregate_share_change is None
    assert store.detail("0000000001").holdings[0].amount_type == "PRN"
    assert store.detail("0000000002").holdings[0].amount_type == "SH"


def test_controlled_bundle_cli_import_and_restart_verification(tmp_path: Path) -> None:
    database = tmp_path / "stage.db"
    database_url = f"sqlite:///{database.as_posix()}"
    engine = create_engine(database_url)
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE account_users (id TEXT PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO account_users (id) VALUES (?)", ("account-sentinel",))
    store = InstitutionStore(engine)
    store.create_schema()
    snapshot, details = fixture_data()
    bundle = tmp_path / "bundle.json.gz"
    with gzip.open(bundle, "wt", encoding="utf-8") as output:
        output.write(json.dumps({"kind": "snapshot", "payload": snapshot.model_dump(mode="json")}) + "\n")
        for detail in details:
            output.write(json.dumps({
                "kind": "detail", "payload": detail.model_dump(mode="json"), "amount_types": [],
            }) + "\n")
    symbols = tmp_path / "symbols.json"
    symbols.write_text(json.dumps([{
        "cusip": "67066G104", "ticker": "NVDA",
        "source_url": "https://www.sec.gov/Archives/example.xml",
        "verified_at": "2026-11-09T00:00:00+00:00",
    }]), encoding="utf-8")
    root = Path(__file__).resolve().parents[3]
    environment = os.environ.copy()
    environment["ACCOUNT_DATABASE_URL"] = database_url
    environment["APP_ENV"] = "staging"
    args = [
        sys.executable, str(root / "scripts" / "import_institution_bundle.py"),
        "--expected-database", engine.url.database,
        "--bundle", str(bundle), "--symbols", str(symbols),
        "--managers", "2", "--positions", "2", "--allow-sqlite-tests",
    ]
    for command in ("import", "verify"):
        result = subprocess.run(
            [*args[:2], command, *args[2:]], cwd=root, env=environment,
            check=True, capture_output=True, text=True, timeout=30,
        )
        assert json.loads(result.stdout)["positions"] == 2
        assert database_url not in result.stdout
    with engine.connect() as connection:
        assert list(connection.exec_driver_sql("SELECT id FROM account_users")) == [("account-sentinel",)]

    environment["APP_ENV"] = "production"
    blocked = subprocess.run(
        [*args[:2], "import", *args[2:]], cwd=root, env=environment,
        capture_output=True, text=True, timeout=30,
    )
    assert blocked.returncode != 0
    assert "--allow-production" in blocked.stderr


def test_controlled_migration_detects_incompatible_existing_table(tmp_path: Path) -> None:
    database = tmp_path / "incompatible.db"
    database_url = f"sqlite:///{database.as_posix()}"
    engine = create_engine(database_url)
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE account_users (id TEXT PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO account_users (id) VALUES (?)", ("account-sentinel",))
        connection.exec_driver_sql("CREATE TABLE institution_snapshots (wrong_column TEXT PRIMARY KEY)")
    root = Path(__file__).resolve().parents[3]
    environment = os.environ.copy()
    environment["ACCOUNT_DATABASE_URL"] = database_url
    environment["APP_ENV"] = "staging"
    result = subprocess.run(
        [
            sys.executable, str(root / "scripts" / "import_institution_bundle.py"),
            "migrate-up", "--expected-database", engine.url.database, "--allow-sqlite-tests",
        ],
        cwd=root, env=environment, capture_output=True, text=True, timeout=30,
    )
    assert result.returncode != 0
    assert "Institution columns are missing" in result.stderr
    with engine.connect() as connection:
        assert list(connection.exec_driver_sql("SELECT id FROM account_users")) == [("account-sentinel",)]


def test_incomplete_bootstrap_never_exposes_staged_details(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    bundle = tmp_path / "incomplete.json.gz"
    with gzip.open(bundle, "wt", encoding="utf-8") as output:
        output.write(json.dumps({"kind": "snapshot", "payload": snapshot.model_dump(mode="json")}) + "\n")
        output.write(json.dumps({
            "kind": "detail", "payload": details[0].model_dump(mode="json"),
            "amount_types": [],
        }) + "\n")
    with pytest.raises(ValueError, match="Incomplete"):
        store.bootstrap_bundle(bundle)
    assert store.latest_snapshot() is None
    assert store.detail("0000000001") is None


def test_http_index_search_is_paginated_without_sec(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, details)
    seed_nvda(store, tmp_path)
    service = InstitutionService(store=store, universe_path=tmp_path / "missing.json")
    monkeypatch.setattr(routes, "institution_service", service)
    response = TestClient(app).get(
        "/api/v1/discovery/institutions/security/holdings?q=NVDA&limit=1&offset=1"
    )
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    assert len(body["results"]) == 1
    assert body["results"][0]["cik"] == "0000000001"


def test_manager_detail_pagination_preserves_global_filters_and_legacy_response(
    tmp_path: Path,
) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'detail-pages.db'}"))
    snapshot, details = fixture_data()
    original = details[0].holdings[0].model_copy(update={
        "portfolio_weight_percent": 50,
    })
    new = original.model_copy(update={
        "cusip": "594918104", "ticker": "MSFT", "issuer": "MICROSOFT CORP",
        "value": 2000, "portfolio_weight_percent": 40, "status": "new",
    })
    reduced = original.model_copy(update={
        "cusip": "02079K305", "ticker": "GOOG", "issuer": "ALPHABET INC",
        "value": 500, "portfolio_weight_percent": 10, "status": "reduced",
    })
    summary = details[0].institution.model_copy(update={"holdings_count": 3})
    snapshot = snapshot.model_copy(update={
        "institutions": [summary, snapshot.institutions[1]],
    })
    details[0] = details[0].model_copy(update={
        "institution": summary, "holdings": [original, new, reduced],
    })
    store.publish(snapshot, details)
    seed_nvda(store, tmp_path)

    full = store.detail(summary.cik)
    assert full is not None and len(full.holdings) == 3
    assert full.holdings_total is None
    first = store.detail(summary.cik, limit=1)
    assert first is not None and first.holdings_total == 3
    assert [item.cusip for item in first.holdings] == ["67066G104"]
    second = store.detail(summary.cik, limit=1, offset=1)
    assert second is not None and [item.cusip for item in second.holdings] == ["594918104"]
    filtered = store.detail(summary.cik, limit=1, query="msft", status="new", sort="value")
    assert filtered is not None and filtered.holdings_total == 1
    assert [item.cusip for item in filtered.holdings] == ["594918104"]
    assert store.detail(summary.cik, limit=1, query="absent").holdings_total == 0


def test_http_manager_detail_accepts_page_params(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'http-detail-pages.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, details)
    service = InstitutionService(store=store, universe_path=tmp_path / "missing.json")
    monkeypatch.setattr(routes, "institution_service", service)
    route_app = FastAPI()
    route_app.include_router(routes.router, prefix="/api/v1/discovery")
    client = TestClient(route_app)
    response = client.get("/api/v1/discovery/institutions/1?limit=1&offset=0&sort=value")
    assert response.status_code == 200
    assert response.json()["holdings_total"] == 1
    assert response.json()["holdings"][0]["cusip"] == "67066G104"
    assert client.get("/api/v1/discovery/institutions/1?limit=201").status_code == 422
    assert client.get("/api/v1/discovery/institutions/1?offset=1").status_code == 400
    assert client.get("/api/v1/discovery/institutions/1?limit=1&status=invalid").status_code == 422


def test_history_uses_only_published_periods_and_survives_restart(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db = tmp_path / "history.db"
    store = InstitutionStore(create_engine(f"sqlite:///{db}"))
    q2, q2_details = fixture_data()
    q1_date = date(2026, 3, 31)
    q1_summaries = [item.model_copy(update={
        "report_period": q1_date, "filed_at": date(2026, 5, 12),
        "total_13f_value": item.total_13f_value / 2,
        "holdings_count": 1, "new_positions_count": 1,
        "increased_positions_count": 0, "comparison_available": False,
    }) for item in q2.institutions]
    q1 = q2.model_copy(update={
        "report_period": q1_date, "previous_report_period": None,
        "institutions": q1_summaries,
    })
    q1_details = [detail.model_copy(update={
        "institution": summary, "previous_report_period": None,
        "holdings": [detail.holdings[0].model_copy(update={
            "shares": detail.holdings[0].shares / 2,
            "value": detail.holdings[0].value / 2,
            "status": "new",
        })],
    }) for detail, summary in zip(q2_details, q1_summaries, strict=True)]
    store.publish(q1, q1_details)
    store.publish(q2, q2_details)
    seed_nvda(store, tmp_path)
    restarted = InstitutionStore(create_engine(f"sqlite:///{db}"))
    assert restarted.published_periods() == [date(2026, 6, 30), q1_date]
    history = restarted.manager_history("0000000001")
    assert [point.report_period for point in history.periods] == [q1_date, date(2026, 6, 30)]
    assert [point.total_13f_value for point in history.periods] == [500, 1000]
    position = restarted.position_history("NVDA")
    assert [point.report_period for point in position.periods] == [q1_date, date(2026, 6, 30)]
    assert [point.managers_holding for point in position.periods] == [2, 2]
    assert [point.value for point in position.periods] == [1500, 3000]
    assert position.periods[0].filing_urls[0].startswith("https://www.sec.gov/")
    assert restarted.quality()["consistency_ok"] is True

    service = InstitutionService(store=restarted, universe_path=tmp_path / "missing.json")
    monkeypatch.setattr(routes, "institution_service", service)
    client = TestClient(app)
    assert client.get("/api/v1/discovery/institutions/periods").json() == ["2026-06-30", "2026-03-31"]
    assert len(client.get("/api/v1/discovery/institutions/history/1").json()["periods"]) == 2
    assert len(client.get("/api/v1/discovery/institutions/security/history?q=NVDA").json()["periods"]) == 2
    assert client.get("/api/v1/discovery/institutions?period=2026-03-31").json()["institutions"][0]["total_13f_value"] == 500
    assert client.get("/api/v1/discovery/institutions/1?period=2026-03-31").json()["institution"]["total_13f_value"] == 500
    assert client.get("/api/v1/discovery/institutions?period=2025-12-31").status_code == 404
    assert client.get("/api/v1/discovery/institutions/1?period=2025-12-31").status_code == 400


@pytest.mark.asyncio
async def test_daily_discovery_keeps_partial_quarter_separate(tmp_path: Path) -> None:
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'institutions.db'}"))
    snapshot, details = fixture_data()
    store.publish(snapshot, details)

    class FakeWorker:
        async def get_submissions(self, cik: str, *, force_refresh: bool):
            assert force_refresh
            return ({
                "filings": {"recent": {
                    "form": ["13F-HR"],
                    "accessionNumber": [f"{cik}-26-000003"],
                    "filingDate": ["2026-11-02"],
                    "reportDate": ["2026-09-30"],
                    "primaryDocument": ["primary.xml"],
                }}
            }, False)

    result = await discover_recent_13f(store, worker=FakeWorker())
    assert result.checked == 2
    assert result.failed == 0
    assert result.new_filings == 2
    assert result.latest_partial_period == date(2026, 9, 30)
    assert store.latest_snapshot().report_period == date(2026, 6, 30)
    assert (await discover_recent_13f(store, worker=FakeWorker())).new_filings == 0
