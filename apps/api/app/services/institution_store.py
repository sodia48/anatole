"""Persistent, precomputed Form 13F reads. Collection never runs in this module."""

from __future__ import annotations

import gzip
import json
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterable

from sqlalchemy import (
    Column,
    Float,
    Index,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    String,
    Table,
    Text,
    and_,
    delete,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import DBAPIError, IntegrityError
from pydantic_core import from_json
from app.services.institution_markets import LOCAL_TICKERS, identity
from app.services.institution_lookup import PublicLookup

from app.schemas.institutions import (
    InstitutionDetail,
    InstitutionFlow,
    InstitutionHistory,
    InstitutionHistoryPoint,
    InstitutionPositionHistory,
    InstitutionPositionHistoryPoint,
    InstitutionSourceStatus,
    InstitutionsSnapshot,
)


def _with_zip_units(
    detail: InstitutionDetail, units: dict[tuple[str, str, str, str], str],
) -> InstitutionDetail:
    """Persist ZIP units in the detail too, so later exits retain their unit."""
    if not units:
        return detail
    holdings = []
    for item in detail.holdings:
        key = (detail.institution.cik, item.cusip, item.security_class, item.put_call or "")
        if key in units:
            unit = units[key].strip().upper()
            item = item.model_copy(update={"amount_type": unit if unit in {"SH", "PRN"} else "UNKNOWN"})
        holdings.append(item)
    return detail.model_copy(update={"holdings": holdings})


def snapshot_from_payload(payload: dict[str, Any]) -> InstitutionsSnapshot:
    """Keep builder provenance when converting its JSON to the API model."""
    snapshot = InstitutionsSnapshot.model_validate(payload)
    source_url = str(payload.get("source_url") or "")
    if not snapshot.sources and source_url.startswith("https://www.sec.gov/"):
        sources = [InstitutionSourceStatus(
            source="SEC EDGAR — Form 13F-HR",
            status="available",
            detail="Snapshot validé depuis le dataset structuré SEC.",
            url=source_url,
            updated_at=snapshot.validated_at or snapshot.generated_at,
        )]
        previous_url = str(payload.get("previous_source_url") or "")
        if previous_url.startswith("https://www.sec.gov/"):
            sources.append(InstitutionSourceStatus(
                source="SEC EDGAR — période comparative",
                status="available",
                detail="Dataset utilisé pour comparer les quantités déclarées au trimestre précédent.",
                url=previous_url,
                updated_at=snapshot.validated_at or snapshot.generated_at,
            ))
        snapshot = snapshot.model_copy(update={
            "sources": sources
        })
    return snapshot


class InstitutionStore:
    """Small schema on the existing account database, with atomic period publication."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.public_lookup = PublicLookup()
        self.metadata = MetaData()
        self.snapshots = Table(
            "institution_snapshots", self.metadata,
            Column("period", String(10), primary_key=True),
            Column("payload", Text, nullable=False),
            Column("published_at", String(40), nullable=False),
        )
        self.details = Table(
            "institution_details", self.metadata,
            Column("period", String(10), nullable=False),
            Column("cik", String(10), nullable=False),
            Column("payload", Text, nullable=False),
            PrimaryKeyConstraint("period", "cik"),
        )
        self.holdings = Table(
            "institution_holdings", self.metadata,
            Column("period", String(10), nullable=False),
            Column("cik", String(10), nullable=False),
            Column("cusip", String(9), nullable=False),
            Column("security_class", String(120), nullable=False),
            Column("put_call", String(8), nullable=False, default=""),
            Column("ticker", String(32), nullable=True),
            Column("issuer", String(300), nullable=False),
            Column("status", String(16), nullable=False),
            Column("shares", Float, nullable=False),
            Column("previous_shares", Float, nullable=False),
            Column("share_change", Float, nullable=False),
            Column("value", Float, nullable=False),
            Column("amount_type", String(8), nullable=False),
            PrimaryKeyConstraint("period", "cik", "cusip", "security_class", "put_call"),
        )
        Index("ix_institution_holdings_cusip_period", self.holdings.c.cusip, self.holdings.c.period)
        self.cusip_value_index = Index(
            "ix_institution_holdings_cusip_period_value",
            self.holdings.c.cusip, self.holdings.c.period,
            self.holdings.c.value.desc(), self.holdings.c.cik,
        )
        Index("ix_institution_holdings_ticker_period", self.holdings.c.ticker, self.holdings.c.period)
        Index("ix_institution_holdings_period_value", self.holdings.c.period, self.holdings.c.value)
        self.filings = Table(
            "institution_filings", self.metadata,
            Column("accession", String(24), primary_key=True),
            Column("cik", String(10), nullable=False),
            Column("period", String(10), nullable=False),
            Column("form", String(12), nullable=False),
            Column("amendment_type", String(40), nullable=False),
            Column("filed_at", String(10), nullable=False),
            Column("source_url", Text, nullable=False),
        )
        Index("ix_institution_filings_cik_period", self.filings.c.cik, self.filings.c.period)
        self.pending = Table(
            "institution_pending_filings", self.metadata,
            Column("period", String(10), nullable=False),
            Column("cik", String(10), nullable=False),
            Column("accessions", Text, nullable=False),
            Column("payload", Text, nullable=False),
            Column("updated_at", String(40), nullable=False),
            PrimaryKeyConstraint("period", "cik"),
        )
        # Separate observations never enter the holdings count or SEC HR manifest.
        self.observations = Table(
            "institution_reporting_checks", self.metadata,
            Column("period", String(10), nullable=False),
            Column("cik", String(10), nullable=False),
            Column("payload", Text, nullable=False),
            PrimaryKeyConstraint("period", "cik"),
        )
        self.manager_versions = Table(
            "institution_manager_versions", self.metadata,
            Column("period", String(10), nullable=False),
            Column("cik", String(10), nullable=False),
            Column("accessions", Text, nullable=False),
            PrimaryKeyConstraint("period", "cik"),
        )
        self.dataset_versions = Table(
            "institution_dataset_versions", self.metadata,
            Column("url", Text, primary_key=True),
            Column("signature", Text, nullable=False),
            Column("sha256", String(64), nullable=False),
            Column("checked_at", String(40), nullable=False),
        )
        self.runs = Table(
            "institution_ingestion_runs", self.metadata,
            Column("run_id", String(36), primary_key=True),
            Column("period", String(10), nullable=True),
            Column("status", String(20), nullable=False),
            Column("started_at", String(40), nullable=False),
            Column("finished_at", String(40), nullable=True),
            Column("source_url", Text, nullable=True),
            Column("error_category", String(100), nullable=True),
            Column("institutions_count", Integer, nullable=False, default=0),
        )
        self.symbols = Table(
            "institution_symbol_map", self.metadata,
            Column("cusip", String(9), primary_key=True),
            Column("ticker", String(32), nullable=False),
            Column("source_url", Text, nullable=False),
            Column("verified_at", String(40), nullable=False),
        )
        Index("ix_institution_symbol_map_ticker", self.symbols.c.ticker)
        self.nport = Table(
            "institution_fund_reports", self.metadata,
            Column("accession", String(20), primary_key=True),
            Column("payload", Text, nullable=False),
        )
        self.leases = Table(
            "institution_ingestion_leases", self.metadata,
            Column("name", String(40), primary_key=True),
            Column("owner", String(36), nullable=False),
            Column("expires_at", String(40), nullable=False),
        )

    def create_schema(self) -> None:
        self.metadata.create_all(self.engine)
        # create_all does not add a new index to an existing installation.
        self.cusip_value_index.create(self.engine, checkfirst=True)

    def drop_schema(self) -> None:
        self.metadata.drop_all(self.engine)

    def seed_symbols(self, path: Path) -> int:
        """Import only explicit SEC-supported CUSIP↔ticker pairs."""
        if not path.exists():
            return 0
        self.create_schema()
        rows = json.loads(path.read_text(encoding="utf-8"))
        with self.engine.begin() as connection:
            for row in rows:
                cusip = str(row["cusip"]).strip().upper()
                ticker = str(row["ticker"]).strip().upper()
                source_url = str(row["source_url"])
                if not re.fullmatch(r"[A-Z0-9]{9}", cusip) or not re.fullmatch(r"[A-Z0-9.\-]{1,32}", ticker):
                    raise ValueError("Invalid verified symbol mapping")
                if not source_url.startswith("https://www.sec.gov/"):
                    raise ValueError("Symbol mapping needs an official SEC source")
                existing = connection.execute(
                    select(self.symbols.c.cusip).where(self.symbols.c.cusip == cusip)
                ).scalar_one_or_none()
                if existing:
                    connection.execute(update(self.symbols).where(self.symbols.c.cusip == cusip).values(
                        ticker=ticker, source_url=source_url, verified_at=row["verified_at"],
                    ))
                else:
                    connection.execute(insert(self.symbols).values(
                        cusip=cusip, ticker=ticker, source_url=source_url,
                        verified_at=row["verified_at"],
                    ))
                connection.execute(update(self.holdings).where(self.holdings.c.cusip == cusip).values(ticker=ticker))
        return len(rows)

    def bootstrap_bundle(self, path: Path) -> bool:
        """Stage one manager at a time; expose the period only after validation."""
        if not path.exists():
            return False
        self.create_schema()
        with gzip.open(path, "rt", encoding="utf-8") as source:
            first = json.loads(source.readline())
            if first.get("kind") != "snapshot":
                raise ValueError("Invalid institution bundle")
            snapshot = snapshot_from_payload(first["payload"])
            if snapshot.report_period is None:
                raise ValueError("Bundle has no report period")
            current = self.latest_snapshot()
            if current and current.report_period and current.report_period >= snapshot.report_period:
                return False
            period = snapshot.report_period.isoformat()
            known = {item.cik for item in snapshot.institutions}
            if len(known) != len(snapshot.institutions):
                raise ValueError("Duplicate institution CIK in bundle")
            seen: set[str] = set()
            filings: list[dict[str, str]] = []
            with self.engine.begin() as connection:
                symbols = dict(connection.execute(
                    select(self.symbols.c.cusip, self.symbols.c.ticker)
                ).all())
                connection.execute(delete(self.holdings).where(self.holdings.c.period == period))
                connection.execute(delete(self.details).where(self.details.c.period == period))
                connection.execute(delete(self.filings).where(self.filings.c.period == period))
            for line in source:
                row = json.loads(line)
                if row.get("kind") == "detail":
                    detail = InstitutionDetail.model_validate(row["payload"])
                    cik = detail.institution.cik
                    if cik not in known or cik in seen or detail.institution.report_period != snapshot.report_period:
                        raise ValueError("Invalid manager detail in bundle")
                    seen.add(cik)
                    detail = _with_zip_units(detail, {
                        (cik, cusip, security_class, put_call or ""): unit
                        for cusip, security_class, put_call, unit in row["amount_types"]
                    })
                    holdings = [{
                        "period": period, "cik": cik,
                        "cusip": item.cusip, "security_class": item.security_class,
                        "put_call": item.put_call or "",
                        "ticker": symbols.get(item.cusip) or item.ticker,
                        "issuer": item.issuer, "status": item.status,
                        "shares": item.shares, "previous_shares": item.previous_shares,
                        "share_change": item.share_change, "value": item.value,
                        "amount_type": item.amount_type or "SH",
                    } for item in detail.holdings]
                    with self.engine.begin() as connection:
                        connection.execute(insert(self.details).values(
                            period=period, cik=cik, payload=detail.model_dump_json(),
                        ))
                        if holdings:
                            connection.execute(insert(self.holdings), holdings)
                elif row.get("kind") == "filing":
                    filing = row["payload"]
                    if filing["period"] != period or filing["cik"] not in known:
                        raise ValueError("Invalid filing in bundle")
                    filings.append(filing)
                else:
                    raise ValueError("Unexpected institution bundle row")
            if seen != known:
                raise ValueError("Incomplete bundled detail coverage")
            with self.engine.begin() as connection:
                if filings:
                    connection.execute(insert(self.filings), filings)
                connection.execute(insert(self.snapshots).values(
                    period=period, payload=snapshot.model_dump_json(),
                    published_at=datetime.now(UTC).isoformat(),
                ))
        return True

    def start_run(self, run_id: str, source_url: str) -> bool:
        self.create_schema()
        now = datetime.now(UTC)
        expires = (now + timedelta(hours=2)).isoformat()
        try:
            with self.engine.begin() as connection:
                existing = connection.execute(
                    select(self.leases.c.owner, self.leases.c.expires_at)
                    .where(self.leases.c.name == "13f")
                    .with_for_update()
                ).first()
                if existing and existing.expires_at > now.isoformat():
                    return False
                if existing:
                    connection.execute(update(self.runs).where(and_(
                        self.runs.c.run_id == existing.owner, self.runs.c.status == "running",
                    )).values(status="failed", finished_at=now.isoformat(), error_category="LeaseExpired"))
                    connection.execute(
                        update(self.leases).where(self.leases.c.name == "13f")
                        .values(owner=run_id, expires_at=expires)
                    )
                else:
                    connection.execute(insert(self.leases).values(
                        name="13f", owner=run_id, expires_at=expires,
                    ))
                connection.execute(insert(self.runs).values(
                    run_id=run_id, period=None, status="running",
                    started_at=now.isoformat(), finished_at=None,
                    source_url=source_url, error_category=None,
                    institutions_count=0,
                ))
        except IntegrityError:
            return False
        return True

    def renew_run(self, run_id: str) -> None:
        """An expired worker cannot resurrect its lease after takeover."""
        now = datetime.now(UTC)
        with self.engine.begin() as connection:
            changed = connection.execute(update(self.leases).where(and_(
                self.leases.c.name == "13f", self.leases.c.owner == run_id,
                self.leases.c.expires_at > now.isoformat(),
            )).values(expires_at=(now + timedelta(hours=2)).isoformat())).rowcount
            if changed != 1:
                raise RuntimeError("Institution ingestion lease lost")

    def finish_run(
        self, run_id: str, *, period: date | None,
        institutions_count: int, error_category: str | None = None,
    ) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                update(self.runs).where(self.runs.c.run_id == run_id).values(
                    period=period.isoformat() if period else None,
                    status="failed" if error_category else "succeeded",
                    finished_at=datetime.now(UTC).isoformat(),
                    institutions_count=institutions_count,
                    error_category=error_category,
                )
            )
            connection.execute(
                delete(self.leases).where(and_(
                    self.leases.c.name == "13f", self.leases.c.owner == run_id,
                ))
            )

    def record_discovered_filings(self, filings: list[dict[str, str]]) -> int:
        """Idempotently stage new SEC metadata; does not publish mixed-quarter holdings."""
        inserted = 0
        with self.engine.begin() as connection:
            for filing in filings:
                existing = connection.execute(
                    select(self.filings.c.cik, self.filings.c.period).where(
                        self.filings.c.accession == filing["accession"]
                    )
                ).first()
                if existing:
                    if existing.cik != filing["cik"] or existing.period != filing["period"]:
                        raise ValueError("SEC accession belongs to a different manager or period")
                    continue
                connection.execute(insert(self.filings).values(**filing))
                inserted += 1
        return inserted

    def stage_manager(self, period: date, cik: str, accessions: list[str], payload: dict[str, Any]) -> bool:
        """Persist a verified EDGAR table without changing the published ranking."""
        if not accessions or not payload.get("holdings"):
            raise ValueError("A staged manager needs verified filings and holdings")
        for filing in payload.get("filings", []):
            if (filing["cik"] != cik or filing["period"] != period.isoformat()
                    or filing["accession"] not in accessions):
                raise ValueError("Staged filing outside manager, period or accession manifest")
        period_text = period.isoformat()
        accession_text = json.dumps(accessions, separators=(",", ":"))
        with self.engine.begin() as connection:
            existing = connection.execute(select(self.pending.c.accessions).where(and_(
                self.pending.c.period == period_text, self.pending.c.cik == cik,
            ))).scalar_one_or_none()
            if existing == accession_text:
                return False
            values = dict(accessions=accession_text, payload=json.dumps(payload),
                          updated_at=datetime.now(UTC).isoformat())
            if existing is None:
                connection.execute(insert(self.pending).values(period=period_text, cik=cik, **values))
            else:
                connection.execute(update(self.pending).where(and_(
                    self.pending.c.period == period_text, self.pending.c.cik == cik,
                )).values(**values))
        return True

    def pending_managers(self, period: date) -> dict[str, dict[str, Any]]:
        with self.engine.connect() as connection:
            rows = connection.execute(select(self.pending.c.cik, self.pending.c.payload).where(
                self.pending.c.period == period.isoformat()
            )).all()
        return {cik: json.loads(payload) for cik, payload in rows}

    def pending_manager_ciks(self, period: date) -> set[str]:
        with self.engine.connect() as connection:
            return set(connection.execute(select(self.pending.c.cik).where(
                self.pending.c.period == period.isoformat()
            )).scalars())

    def pending_manager(self, period: date, cik: str) -> dict[str, Any] | None:
        with self.engine.connect() as connection:
            payload = connection.execute(select(self.pending.c.payload).where(and_(
                self.pending.c.period == period.isoformat(), self.pending.c.cik == cik,
            ))).scalar_one_or_none()
        return json.loads(payload) if payload else None

    def latest_pending_manager(self, cik: str, complete_period: date) -> tuple[date, dict[str, Any]] | None:
        try:
            with self.engine.connect() as connection:
                row = connection.execute(select(self.pending.c.period, self.pending.c.payload).where(and_(
                    self.pending.c.cik == cik,
                    self.pending.c.period >= complete_period.isoformat(),
                )).order_by(self.pending.c.period.desc()).limit(1)).first()
        except DBAPIError as error:
            # API and Cron deploy independently; preserve published details until
            # the Cron creates this additive table on its first new-code run.
            missing_postgres = getattr(error.orig, "sqlstate", None) == "42P01"
            missing_sqlite = (self.engine.dialect.name == "sqlite"
                              and "no such table: institution_pending_filings" in str(error.orig))
            if missing_postgres or missing_sqlite:
                return None
            raise
        return (date.fromisoformat(row.period), json.loads(row.payload)) if row else None

    def pending_accessions(self, period: date, cik: str) -> list[str]:
        with self.engine.connect() as connection:
            value = connection.execute(select(self.pending.c.accessions).where(and_(
                self.pending.c.period == period.isoformat(), self.pending.c.cik == cik,
            ))).scalar_one_or_none()
        return json.loads(value) if value else []

    def published_manager_accessions(self, period: date, cik: str) -> list[str]:
        with self.engine.connect() as connection:
            value = connection.execute(select(self.manager_versions.c.accessions).where(and_(
                self.manager_versions.c.period == period.isoformat(),
                self.manager_versions.c.cik == cik,
            ))).scalar_one_or_none()
        return json.loads(value) if value else []

    def pending_publication_periods(self, complete_period: date, validated_at: datetime) -> list[date]:
        with self.engine.connect() as connection:
            rows = connection.execute(select(self.pending.c.period).where(
                (self.pending.c.period > complete_period.isoformat())
                | ((self.pending.c.period == complete_period.isoformat())
                   & (self.pending.c.updated_at > validated_at.isoformat()))
            ).distinct().order_by(self.pending.c.period)).scalars().all()
        return [date.fromisoformat(row) for row in rows]

    def pending_periods_since(self, earliest: date) -> list[date]:
        with self.engine.connect() as connection:
            return [date.fromisoformat(row) for row in connection.execute(
                select(self.pending.c.period).where(self.pending.c.period >= earliest.isoformat())
                .distinct().order_by(self.pending.c.period)
            ).scalars()]

    def published_filings(self, period: date) -> list[dict[str, str]]:
        with self.engine.connect() as connection:
            rows = connection.execute(select(self.filings).where(
                self.filings.c.period == period.isoformat()
            )).mappings().all()
        return [dict(row) for row in rows]

    def published_accessions(self, period: date) -> set[str]:
        with self.engine.connect() as connection:
            return set(connection.execute(select(self.filings.c.accession).where(
                self.filings.c.period == period.isoformat()
            )).scalars())

    def dataset_version(self, url: str) -> dict[str, str] | None:
        with self.engine.connect() as connection:
            row = connection.execute(select(self.dataset_versions).where(
                self.dataset_versions.c.url == url
            )).mappings().first()
        return dict(row) if row else None

    def save_dataset_version(self, url: str, signature: str, sha256: str) -> None:
        with self.engine.begin() as connection:
            values = dict(signature=signature, sha256=sha256, checked_at=datetime.now(UTC).isoformat())
            if connection.execute(select(self.dataset_versions.c.url).where(
                self.dataset_versions.c.url == url
            )).scalar_one_or_none() is None:
                connection.execute(insert(self.dataset_versions).values(url=url, **values))
            else:
                connection.execute(update(self.dataset_versions).where(
                    self.dataset_versions.c.url == url
                ).values(**values))

    def partial_coverage(self, complete_period: date, validated_at: date) -> tuple[date | None, int, bool]:
        """Flag discovered amendments absent from the published accession manifest.

        Filing dates have no time of day: they cannot prove incorporation.
        Keep the date fallback only for legacy imports with no manifest.
        """
        period = complete_period.isoformat()
        with self.engine.connect() as connection:
            latest = connection.execute(
                select(func.max(self.filings.c.period)).where(self.filings.c.period > period)
            ).scalar_one_or_none()
            count = 0
            if latest:
                count = connection.execute(
                    select(func.count(func.distinct(self.filings.c.cik))).where(
                        self.filings.c.period == latest
                    )
                ).scalar_one()
            rows = connection.execute(
                select(self.filings.c.accession, self.filings.c.cik,
                       self.filings.c.filed_at).where(and_(
                    self.filings.c.period == period,
                    self.filings.c.form == "13F-HR/A",
                ))
            ).all()
            manifests = {
                cik: set(json.loads(accessions)) for cik, accessions in connection.execute(
                    select(self.manager_versions.c.cik, self.manager_versions.c.accessions)
                    .where(self.manager_versions.c.period == period)
                )
            }
            published_payload = connection.execute(select(self.snapshots.c.payload).where(
                self.snapshots.c.period == period
            )).scalar_one_or_none()
            is_edgar = bool(published_payload and
                            json.loads(published_payload).get("period_status") == "published_edgar")
            amendment = any(
                accession not in manifests[cik] if cik in manifests
                else is_edgar or filed_at >= validated_at.isoformat()
                for accession, cik, filed_at in rows
            )
        return (date.fromisoformat(latest) if latest else None, count, amendment)

    def public_collection_status(self) -> dict[str, Any]:
        """Bounded operational metadata; no connection details or raw SEC responses."""
        with self.engine.connect() as connection:
            latest = connection.execute(select(self.runs).order_by(
                self.runs.c.started_at.desc()
            ).limit(1)).mappings().first()
            success = connection.execute(select(self.runs.c.finished_at).where(
                self.runs.c.status == "succeeded"
            ).order_by(self.runs.c.started_at.desc()).limit(1)).scalar_one_or_none()
        now = datetime.now(UTC)
        next_check = now.replace(hour=9, minute=17, second=0, microsecond=0)
        if next_check <= now:
            next_check += timedelta(days=1)
        return {
            "last_sync_at": datetime.fromisoformat(success) if success else None,
            "next_check_at": next_check,
            "collection_error": (
                "La vérification SEC a échoué; le dernier trimestre validé reste disponible."
                if latest and latest["status"] == "failed" else None
            ),
        }

    def reporting_checks(self, period: date) -> dict[str, dict]:
        with self.engine.connect() as conn:
            rows = conn.execute(select(self.observations.c.cik, self.observations.c.payload)
                                .where(self.observations.c.period == period.isoformat()))
            return {cik: json.loads(payload) for cik, payload in rows}

    def record_checks(self, period: date, checks: dict[str, dict], owner: str) -> None:
        observed = self.reporting_checks(period)
        changes = {cik: data for cik, data in checks.items() if observed.get(cik) != data}
        if not changes:
            return
        with self.engine.begin() as conn:
            if not conn.scalar(select(self.leases.c.owner).where(
                self.leases.c.name == "13f", self.leases.c.owner == owner,
                self.leases.c.expires_at > datetime.now(UTC).isoformat()
            ).with_for_update()):
                raise RuntimeError("Institution ingestion lease lost")
            conn.execute(delete(self.observations).where(
                self.observations.c.period == period.isoformat(), self.observations.c.cik.in_(changes)
            ))
            conn.execute(insert(self.observations), [
                dict(period=period.isoformat(), cik=cik, payload=json.dumps(data))
                for cik, data in changes.items()
            ])

    def flow_rows(self, period: date, cik: str):
        """Stream only the columns needed to rerank the top 50 after a revision."""
        h = self.holdings.c
        with self.engine.connect() as connection:
            yield from connection.execute(
                select(h.cusip, h.issuer, h.status, h.value, h.put_call, h.share_change, h.amount_type)
                .where(h.period == period.isoformat(), h.cik == cik)
                .order_by(h.cusip, h.security_class, h.put_call)
                .execution_options(yield_per=2048)
            )

    def publish(
        self,
        snapshot: InstitutionsSnapshot,
        details: Iterable[InstitutionDetail],
        *,
        amount_types: dict[tuple[str, str, str, str], str] | None = None,
        filings: list[dict[str, str]] | None = None,
        manager_accessions: dict[str, list[str]] | None = None,
        lease_owner: str | None = None,
        revision_of: InstitutionsSnapshot | None = None,
    ) -> None:
        period = snapshot.report_period
        if period is None or not snapshot.institutions:
            raise ValueError("A validated report period and institutions are required")
        if any(item.report_period != period for item in snapshot.institutions):
            raise ValueError("Mixed report periods")
        known = {item.cik for item in snapshot.institutions}
        if len(known) != len(snapshot.institutions):
            raise ValueError("Duplicate institution CIK")
        summaries = {item.cik: item for item in snapshot.institutions}
        changed = set(manager_accessions or {}) if revision_of is not None else known
        if revision_of is not None:
            prior = {item.cik: item for item in revision_of.institutions}
            if (not changed or not changed <= known or revision_of.report_period != period
                    or not prior.keys() <= known
                    or any(prior.get(cik) != summaries[cik] for cik in known - changed)
                    or {f["cik"] for f in filings or []} != changed):
                raise ValueError("Inconsistent 13F revision scope")
        for filing in filings or []:
            if filing["cik"] not in known or filing["period"] != period.isoformat():
                raise ValueError("Published filing outside validated manager or period")
        period_text = period.isoformat()
        amount_types = amount_types or {}
        self.create_schema()
        with self.engine.begin() as connection:
            if lease_owner is not None:
                lease = connection.execute(select(self.leases).where(
                    self.leases.c.name == "13f"
                ).with_for_update()).mappings().first()
                if (not lease or lease["owner"] != lease_owner
                        or lease["expires_at"] <= datetime.now(UTC).isoformat()):
                    raise RuntimeError("Institution ingestion lease lost")
            symbols = dict(connection.execute(
                select(self.symbols.c.cusip, self.symbols.c.ticker)
            ).all())
            # Discovery metadata includes unverified amendments. Preserve those
            # when another manager is published; only manifests prove coverage.
            versions = delete(self.manager_versions).where(self.manager_versions.c.period == period_text)
            if revision_of is not None:
                current = connection.scalar(select(self.snapshots.c.payload).where(
                    self.snapshots.c.period == period_text
                ).with_for_update())
                if not current or InstitutionsSnapshot.model_validate_json(current) != revision_of:
                    raise RuntimeError("Superseded 13F snapshot")
                retained = set(connection.scalars(select(self.details.c.cik).where(
                    self.details.c.period == period_text
                )))
                if retained != set(prior):
                    raise ValueError("Incomplete retained manager details")
                versions = versions.where(self.manager_versions.c.cik.in_(changed))
            if manager_accessions and lease_owner:
                staged = {cik: json.loads(value) for cik, value in connection.execute(
                    select(self.pending.c.cik, self.pending.c.accessions).where(
                        self.pending.c.period == period_text, self.pending.c.cik.in_(changed)
                    ).with_for_update()
                )}
                if staged != manager_accessions:
                    raise RuntimeError("Superseded staged filings")
            connection.execute(versions)
            connection.execute(delete(self.snapshots).where(self.snapshots.c.period == period_text))
            seen: set[str] = set()
            for detail in details:
                cik = detail.institution.cik
                if cik not in changed or detail.institution.report_period != period:
                    raise ValueError("Detail outside the validated period")
                if cik in seen:
                    raise ValueError("Incomplete or duplicate manager detail coverage")
                if detail.institution != summaries[cik]:
                    raise ValueError("Detail differs from validated manager summary")
                seen.add(cik)
                connection.execute(delete(self.holdings).where(and_(
                    self.holdings.c.period == period_text, self.holdings.c.cik == cik,
                )))
                connection.execute(delete(self.details).where(and_(
                    self.details.c.period == period_text, self.details.c.cik == cik,
                )))
                detail = _with_zip_units(detail, amount_types)
                connection.execute(insert(self.details).values(
                    period=period_text,
                    cik=detail.institution.cik,
                    payload=detail.model_dump_json(),
                ))
                rows = []
                for holding in detail.holdings:
                    rows.append({
                        "period": period_text,
                        "cik": detail.institution.cik,
                        "cusip": holding.cusip,
                        "security_class": holding.security_class,
                        "put_call": holding.put_call or "",
                        "ticker": symbols.get(holding.cusip) or holding.ticker,
                        "issuer": holding.issuer,
                        "status": holding.status,
                        "shares": holding.shares,
                        "previous_shares": holding.previous_shares,
                        "share_change": holding.share_change,
                        "value": holding.value,
                        "amount_type": holding.amount_type or "SH",
                    })
                if rows:
                    self._insert_holdings(connection, rows)
            if seen != changed:
                raise ValueError("Incomplete or duplicate manager detail coverage")
            if revision_of is None:
                for table in (self.holdings, self.details):
                    connection.execute(delete(table).where(
                        table.c.period == period_text, table.c.cik.not_in(seen),
                    ))
            if filings:
                incoming = {filing["accession"]: filing for filing in filings}
                if len(incoming) != len(filings):
                    raise ValueError("Duplicate published accession")
                existing_rows = connection.execute(select(self.filings).where(
                    self.filings.c.accession.in_(list(incoming))
                )).mappings()
                for existing in existing_rows:
                    replacement = incoming[existing["accession"]]
                    if (replacement["cik"] != existing["cik"]
                            or replacement["period"] != existing["period"]):
                        raise ValueError("SEC accession belongs to a different manager or period")
                connection.execute(delete(self.filings).where(
                    self.filings.c.accession.in_([filing["accession"] for filing in filings])
                ))
                connection.execute(insert(self.filings), filings)
                by_cik: dict[str, list[str]] = {}
                for filing in filings:
                    by_cik.setdefault(filing["cik"], []).append(filing["accession"])
                by_cik.update(manager_accessions or {})
                if by_cik:
                    connection.execute(insert(self.manager_versions), [
                        {"period": period_text, "cik": cik,
                         "accessions": json.dumps(sorted(accessions))}
                        for cik, accessions in by_cik.items()
                    ])
            connection.execute(insert(self.snapshots).values(
                period=period_text,
                payload=snapshot.model_dump_json(),
                published_at=datetime.now(UTC).isoformat(),
            ))
            # Published details and accession fingerprints are durable; raw staging is not.
            connection.execute(delete(self.pending).where(and_(
                self.pending.c.period == period_text, self.pending.c.cik.in_(seen),
            )))

    def _insert_holdings(self, connection: Connection, rows: list[dict[str, Any]]) -> None:
        """Bulk load one manager within the existing atomic publication.

        COPY avoids one wire-level INSERT per position with psycopg. The cursor
        belongs to SQLAlchemy's transaction: it must never commit independently.
        Constraints and indexes remain enabled; any failure rolls back the entire
        publication, including its snapshot and accession manifest.
        """
        if connection.dialect.name == "postgresql" and connection.dialect.driver == "psycopg":
            from psycopg import sql

            columns = tuple(rows[0])
            statement = sql.SQL("COPY {} ({}) FROM STDIN").format(
                sql.Identifier(self.holdings.name),
                sql.SQL(", ").join(map(sql.Identifier, columns)),
            )
            with connection.connection.driver_connection.cursor() as cursor:
                with cursor.copy(statement) as copy:
                    for row in rows:
                        copy.write_row(tuple(row[column] for column in columns))
        else:
            connection.execute(insert(self.holdings), rows)

    def latest_snapshot(self) -> InstitutionsSnapshot | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                select(self.snapshots.c.payload).order_by(self.snapshots.c.period.desc()).limit(1)
            ).scalar_one_or_none()
        return InstitutionsSnapshot.model_validate_json(row) if row else None

    def published_periods(self) -> list[date]:
        """Only periods with an atomically published snapshot are visible."""
        with self.engine.connect() as connection:
            rows = connection.execute(
                select(self.snapshots.c.period).order_by(self.snapshots.c.period.desc())
            ).scalars().all()
        return [date.fromisoformat(row) for row in rows]

    def reference_manager_ciks(self, limit: int = 100) -> set[str]:
        """Keep tracking managers missing from a later partially covered quarter."""
        with self.engine.connect() as connection:
            period = connection.execute(select(self.details.c.period).group_by(
                self.details.c.period
            ).order_by(func.count().desc(), self.details.c.period.desc()).limit(1)).scalar_one_or_none()
            if period is None:
                return set()
            rows = connection.execute(select(self.details.c.cik).where(
                self.details.c.period == period
            ).limit(limit)).scalars().all()
        return set(rows)

    def snapshot_for_period(self, period: date) -> InstitutionsSnapshot | None:
        with self.engine.connect() as connection:
            payload = connection.execute(
                select(self.snapshots.c.payload).where(self.snapshots.c.period == period.isoformat())
            ).scalar_one_or_none()
        return InstitutionsSnapshot.model_validate_json(payload) if payload else None

    def manager_history(self, cik: str) -> InstitutionHistory:
        with self.engine.connect() as connection:
            payloads = connection.execute(
                select(self.snapshots.c.payload).order_by(self.snapshots.c.period)
            ).scalars().all()
        points: list[InstitutionHistoryPoint] = []
        name = cik
        for payload in payloads:
            snapshot = InstitutionsSnapshot.model_validate_json(payload)
            summary = next((item for item in snapshot.institutions if item.cik == cik), None)
            if summary is None:
                continue
            name = summary.name
            points.append(InstitutionHistoryPoint(
                report_period=summary.report_period, filed_at=summary.filed_at,
                filing_url=summary.filing_url,
                total_13f_value=summary.total_13f_value,
                top10_concentration_percent=summary.top10_concentration_percent,
                holdings_count=summary.holdings_count,
                new_positions_count=summary.new_positions_count,
                closed_positions_count=summary.closed_positions_count,
                comparison_available=summary.comparison_available,
            ))
        return InstitutionHistory(cik=cik, name=name, periods=points)

    def position_history(self, query: str, *, shares_only: bool = False) -> InstitutionPositionHistory:
        """Aggregate stored 13F values by actual published period, never interpolating."""
        periods = self.published_periods()
        if not periods:
            return InstitutionPositionHistory(query=query, periods=[])
        with self.engine.connect() as connection:
            cusip = self._cusip_for_query(connection, query, periods[0])
            if not cusip:
                return InstitutionPositionHistory(query=query, periods=[])
            rows = connection.execute(
                select(self.holdings).where(self._position(cusip, shares_only))
                .order_by(self.holdings.c.period)
            ).mappings().all()
            snapshot_rows = connection.execute(
                select(self.snapshots.c.period, self.snapshots.c.payload)
            ).all()
        published = {period.isoformat() for period in periods}
        urls = {
            period: {item.cik: item.filing_url for item in InstitutionsSnapshot.model_validate_json(payload).institutions}
            for period, payload in snapshot_rows
        }
        grouped: dict[str, list[Any]] = {}
        for row in rows:
            if row["period"] in published:
                grouped.setdefault(row["period"], []).append(row)
        points = []
        for period in sorted(grouped):
            group = grouped[period]
            active = [row for row in group if row["status"] != "closed"]
            points.append(InstitutionPositionHistoryPoint(
                report_period=date.fromisoformat(period), cusip=cusip,
                ticker=next((row["ticker"] for row in group if row["ticker"]), None),
                issuer=group[0]["issuer"],
                shares=(sum(row["shares"] for row in active)
                        if all(row["put_call"] == "" and row["amount_type"] == "SH" for row in active)
                        else None),
                value=sum(row["value"] for row in active),
                managers_holding=len({row["cik"] for row in active}),
                filing_urls=list(dict.fromkeys(
                    url for row in active if (url := urls.get(period, {}).get(row["cik"]))
                ))[:10],
            ))
        return InstitutionPositionHistory(query=query, periods=points)

    def quality(self) -> dict[str, Any]:
        """Operational facts for an authenticated administrator only."""
        self.create_schema()
        with self.engine.connect() as connection:
            latest = connection.execute(
                select(self.snapshots).order_by(self.snapshots.c.period.desc()).limit(1)
            ).mappings().first()
            run = connection.execute(
                select(self.runs).order_by(self.runs.c.started_at.desc()).limit(1)
            ).mappings().first()
            success = connection.execute(
                select(self.runs).where(self.runs.c.status == "succeeded")
                .order_by(self.runs.c.started_at.desc()).limit(1)
            ).mappings().first()
            last_failure = connection.execute(
                select(self.runs).where(self.runs.c.status == "failed")
                .order_by(self.runs.c.started_at.desc()).limit(1)
            ).mappings().first()
            if latest:
                period = latest["period"]
                details_count = connection.execute(select(func.count()).select_from(self.details).where(
                    self.details.c.period == period
                )).scalar_one()
                filings_count = connection.execute(select(func.count()).select_from(self.filings).where(
                    self.filings.c.period == period
                )).scalar_one()
                partial_period = connection.execute(select(func.max(self.filings.c.period)).where(
                    self.filings.c.period > period
                )).scalar_one_or_none()
                partial_ciks = set(connection.execute(select(self.filings.c.cik).where(
                    self.filings.c.period == partial_period
                )).scalars()) if partial_period else set()
            else:
                details_count = filings_count = 0
                partial_period = None
                partial_ciks = set()
        snapshot = InstitutionsSnapshot.model_validate_json(latest["payload"]) if latest else None
        published_count = len(snapshot.institutions) if snapshot else 0
        expected = (snapshot.institutions_expected or published_count) if snapshot else 0
        covered = min(details_count, published_count)
        duration = None
        if run and run["finished_at"]:
            duration = (datetime.fromisoformat(run["finished_at"]) - datetime.fromisoformat(run["started_at"])).total_seconds()
        return {
            "latest_period": latest["period"] if latest else None,
            "published_at": latest["published_at"] if latest else None,
            "last_success_at": success["finished_at"] if success else None,
            "last_run_status": run["status"] if run else None,
            "last_error_category": last_failure["error_category"] if last_failure else None,
            "last_error_at": last_failure["finished_at"] if last_failure else None,
            "last_run_duration_seconds": duration,
            "managers_expected": expected,
            "managers_updated": covered,
            "managers_lagging": len({item.cik for item in snapshot.institutions} - partial_ciks) if snapshot and partial_period else 0,
            "partial_period": partial_period,
            "coverage_percent": round(covered / expected * 100, 1) if expected else 0.0,
            "filings_count": filings_count,
            "sources_unavailable": [source.source for source in snapshot.sources if source.status == "unavailable"] if snapshot else [],
            "consistency_ok": published_count == details_count if snapshot else False,
        }

    def verified_ticker_exists(self, ticker: str) -> bool:
        with self.engine.connect() as connection:
            return self._cusip_for_query(connection, ticker, None) is not None

    def _cusip_for_query(self, connection: Any, query: str, period: date | None) -> str | None:
        match = identity(query)
        if match.state == "choose":
            return None
        if match.state == "unlinked":
            return None
        if match.cusip and (match.state == "identifier" or ":" in query or "." in query):
            return match.cusip
        if not re.fullmatch(r"[A-Z0-9.\-]{1,32}", query) or ":" in query:
            return match.cusip
        # A symbol from a filing alone is not a verified mapping. Retain
        # separately seeded exact pairs. Reject conflicting mappings.
        values = set(connection.scalars(
            select(self.symbols.c.cusip).where(self.symbols.c.ticker == query).limit(2)
        ))
        if match.cusip:
            values.add(match.cusip)
        if len(values) > 1:
            raise ValueError("Symbole ambigu : recherchez par CUSIP")
        return next(iter(values), None)

    def _position(self, cusip, shares_only):
        h = self.holdings.c
        predicate = h.cusip == cusip
        if shares_only:
            predicate = and_(predicate, h.put_call == "", h.amount_type == "SH")
        return predicate

    def detail(
        self, cik: str, period: date | None = None, *,
        limit: int | None = None, offset: int = 0, query: str = "",
        status: str = "all", sort: str = "weight",
    ) -> InstitutionDetail | None:
        if limit is None and (offset or query or status != "all" or sort != "weight"):
            raise ValueError("La pagination est requise pour filtrer les positions")
        with self.engine.connect() as connection:
            if period is None:
                active_period = connection.execute(
                    select(self.snapshots.c.period).order_by(self.snapshots.c.period.desc()).limit(1)
                ).scalar_one_or_none()
            else:
                active_period = period.isoformat()
            if active_period is None:
                return None
            row = connection.execute(
                select(self.details.c.payload).where(and_(
                    self.details.c.period == active_period,
                    self.details.c.cik == cik,
                ))
            ).scalar_one_or_none()
            if row is None:
                return None
            symbols = dict(connection.execute(
                select(self.symbols.c.cusip, self.symbols.c.ticker)
            ).all())
        symbols.update(LOCAL_TICKERS)
        if limit is None:
            detail = InstitutionDetail.model_validate_json(row)
            return detail.model_copy(update={
                "holdings": [
                    item.model_copy(update={"ticker": symbols.get(item.cusip) or item.ticker})
                    for item in detail.holdings
                ]
            })

        # Decode the persisted, import-validated JSON once. Validating only the
        # requested page avoids thousands of Pydantic objects and a multi-MB
        # response for every click while retaining the legacy full-detail API.
        payload = from_json(row)
        if not isinstance(payload, dict) or not isinstance(payload.get("holdings"), list):
            raise ValueError("Invalid stored institution detail")
        holdings = payload["holdings"]
        for item in holdings:
            item["ticker"] = symbols.get(item["cusip"]) or item.get("ticker")
        needle = query.strip().casefold()
        if status != "all":
            holdings = [item for item in holdings if item["status"] == status]
        if needle:
            holdings = [
                item for item in holdings
                if needle in item["issuer"].casefold()
                or needle in item["cusip"].casefold()
                or needle in (item.get("ticker") or "").casefold()
            ]
        if sort == "shares":
            holdings.sort(key=lambda item: abs(item["share_change"]), reverse=True)
        elif sort == "percent":
            holdings.sort(key=lambda item: abs(item.get("share_change_percent") or 0), reverse=True)
        elif sort == "value":
            holdings.sort(key=lambda item: item["value"], reverse=True)
        else:
            holdings.sort(key=lambda item: item["portfolio_weight_percent"], reverse=True)
        payload["holdings_total"] = len(holdings)
        payload["holdings_limit"] = limit
        payload["holdings_offset"] = offset
        payload["holdings"] = holdings[offset:offset + limit]
        return InstitutionDetail.model_validate(payload)

    def activity(self, query: str, period: date, *, shares_only: bool = False) -> InstitutionFlow | None:
        needle = query.strip().upper()
        with self.engine.connect() as connection:
            cusip = self._cusip_for_query(connection, needle, period)
            if not cusip:
                return None
            rows = connection.execute(
                select(self.holdings).where(and_(
                    self.holdings.c.period == period.isoformat(),
                    self._position(cusip, shares_only),
                )).order_by(self.holdings.c.value.desc())
            ).mappings().all()
            if not rows:
                return None
        snapshot = self.snapshot_for_period(period)
        names = {item.cik: item.name for item in snapshot.institutions} if snapshot else {}
        active = {row["cik"] for row in rows if row["status"] != "closed"}
        reliable_shares = all(row["put_call"] == "" and row["amount_type"] == "SH" for row in rows)
        return InstitutionFlow(
            ticker=LOCAL_TICKERS.get(cusip) or next((row["ticker"] for row in rows if row["ticker"]), None),
            cusip=cusip, issuer=rows[0]["issuer"],
            institutions_holding=len(active),
            shares=sum(row["shares"] for row in rows if row["status"] != "closed") if reliable_shares else None,
            institutions_increased=len({row["cik"] for row in rows if row["status"] == "increased"}),
            institutions_reduced=len({row["cik"] for row in rows if row["status"] == "reduced"}),
            institutions_new=len({row["cik"] for row in rows if row["status"] == "new"}),
            institutions_closed=len({row["cik"] for row in rows if row["status"] == "closed"}),
            aggregate_share_change=sum(row["share_change"] for row in rows) if reliable_shares else None,
            current_reported_value=sum(row["value"] for row in rows),
            institution_names=list(dict.fromkeys(names.get(row["cik"], row["cik"]) for row in rows if row["status"] != "closed"))[:10],
        )

    def holdings_page(self, query: str, period: date, *, limit: int, offset: int, shares_only: bool = False) -> tuple[list[dict[str, Any]], int]:
        needle = query.strip().upper()
        with self.engine.connect() as connection:
            cusip = self._cusip_for_query(connection, needle, period)
            if not cusip:
                return [], 0
            predicate = and_(
                self._position(cusip, shares_only),
                self.holdings.c.period == period.isoformat(),
            )
            total = connection.execute(select(func.count()).select_from(self.holdings).where(predicate)).scalar_one()
            rows = connection.execute(
                select(self.holdings).where(predicate)
                .order_by(self.holdings.c.value.desc(), self.holdings.c.cik,
                          self.holdings.c.security_class, self.holdings.c.put_call)
                .limit(limit).offset(offset)
            ).mappings().all()
        return [{**row, "ticker": LOCAL_TICKERS.get(row["cusip"], row["ticker"])} for row in rows], total
