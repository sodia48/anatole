from __future__ import annotations

import asyncio
import json
import math
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from time import monotonic
from typing import Any, Awaitable, Callable, Generic, Iterable, TypeVar
from xml.etree import ElementTree

import httpx

from app.core.config import settings
from app.core.resilience import shared_http_client
from app.services.accounts import account_service
from app.services.institution_store import InstitutionStore
from app.services.institution_identity import REVIEW
from app.services.institution_markets import identity
from app.services.institution_metrics import institution_runtime_metrics
from app.schemas.institutions import (
    InstitutionDetail,
    InstitutionFlow,
    InstitutionHolding,
    InstitutionHistory,
    InstitutionPositionHistory,
    InstitutionSecurityPosition,
    SecurityListing,
    SecurityLookup,
    InstitutionSecuritySearch,
    InstitutionSourceStatus,
    InstitutionSummary,
    InstitutionsSnapshot,
)


SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik}.json"
SEC_ARCHIVES_URL = "https://www.sec.gov/Archives/edgar/data"
SEC_13F_DATASETS_URL = (
    "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets"
)
FINNHUB_SEARCH_URL = "https://finnhub.io/api/v1/search"
UNIVERSE_PATH = (
    Path(__file__).resolve().parents[1]
    / "data"
    / "institution_universe.json"
)

SUBMISSIONS_TTL_SECONDS = 6 * 60 * 60
FILING_TTL_SECONDS = 24 * 60 * 60
DETAIL_TTL_SECONDS = 6 * 60 * 60
SNAPSHOT_TTL_SECONDS = 6 * 60 * 60
TICKER_TTL_SECONDS = 30 * 24 * 60 * 60
STALE_TTL_SECONDS = 30 * 24 * 60 * 60
SEC_REQUEST_INTERVAL_SECONDS = 0.2
SEC_MAX_CONCURRENCY = 5
TICKER_RESOLVE_LIMIT = 25
LEGACY_VALUE_CHANGE_DATE = date(2023, 1, 3)

T = TypeVar("T")


class InstitutionsUnavailable(RuntimeError):
    pass


class MissingInformationTable(ValueError):
    pass


@dataclass(frozen=True)
class FilingMetadata:
    cik: str
    accession: str
    form: str
    filed_at: date
    report_period: date
    primary_document: str

    @property
    def accession_compact(self) -> str:
        return self.accession.replace("-", "")

    @property
    def directory_url(self) -> str:
        return (
            f"{SEC_ARCHIVES_URL}/{int(self.cik)}/"
            f"{self.accession_compact}"
        )

    @property
    def filing_url(self) -> str:
        return f"{self.directory_url}/{self.accession}-index.html"

    @property
    def primary_url(self) -> str:
        return f"{self.directory_url}/{self.primary_document}"

    @property
    def value_multiplier(self) -> float:
        return 1000.0 if self.filed_at < LEGACY_VALUE_CHANGE_DATE else 1.0


@dataclass
class CacheEntry(Generic[T]):
    value: T
    stored_at: float


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def _text(node: ElementTree.Element, name: str) -> str:
    expected = name.lower()
    for child in node.iter():
        if _local_name(child.tag) == expected and child.text:
            return child.text.strip()
    return ""


def _number(value: Any) -> float:
    try:
        parsed = float(str(value or "0").replace(",", "").strip())
    except (TypeError, ValueError):
        return 0.0
    return parsed if math.isfinite(parsed) else 0.0


def _date(value: Any) -> date | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def latest_due_13f_period(as_of: date) -> date | None:
    """Dernier trimestre dont l'échéance 13F est passée, sans présumer du dépôt."""
    candidates = [
        date(year, month, day)
        for year in (as_of.year - 1, as_of.year)
        for month, day in ((3, 31), (6, 30), (9, 30), (12, 31))
    ]
    due: list[date] = []
    for period in candidates:
        deadline = period + timedelta(days=45)
        # L'échéance est reportée au jour ouvrable suivant. Le report de
        # février peut également tomber le Presidents' Day (3e lundi).
        february_first = date(deadline.year, 2, 1)
        presidents_day = february_first + timedelta(
            days=(0 - february_first.weekday()) % 7 + 14
        )
        while deadline.weekday() >= 5 or deadline == presidents_day:
            deadline += timedelta(days=1)
        if deadline <= as_of:
            due.append(period)
    return max(due) if due else None


def parse_13f_information_table(
    xml_document: str,
    *,
    value_multiplier: float = 1.0,
) -> list[InstitutionHolding]:
    try:
        root = ElementTree.fromstring(xml_document)
    except ElementTree.ParseError as exc:
        raise ValueError("Invalid 13F information table XML") from exc

    tables = [
        node for node in root.iter()
        if _local_name(node.tag) == "informationtable"
    ]
    if _local_name(root.tag) == "informationtable":
        table = root
    elif tables:
        table = tables[0]
    else:
        raise MissingInformationTable("Missing 13F information table")

    output: list[InstitutionHolding] = []
    for row in table.iter():
        if _local_name(row.tag) != "infotable":
            continue
        cusip = _text(row, "cusip").upper()
        issuer = _text(row, "nameofissuer")
        if not cusip or not issuer:
            continue
        shares = max(0.0, _number(_text(row, "sshprnamt")))
        unit = _text(row, "sshprnamttype").upper()
        value = max(
            0.0,
            _number(_text(row, "value")) * value_multiplier,
        )
        put_call = _text(row, "putcall").upper() or None
        output.append(
            InstitutionHolding(
                cusip=cusip,
                ticker=None,
                issuer=issuer,
                security_class=_text(row, "titleofclass"),
                amount_type=unit if unit in {"SH", "PRN"} else "UNKNOWN",
                shares=shares,
                previous_shares=0,
                share_change=0,
                share_change_percent=None,
                value=value,
                portfolio_weight_percent=0,
                previous_value=0,
                put_call=put_call,
                status="unchanged",
            )
        )

    total_value = sum(item.value for item in output)
    if total_value:
        output = [
            item.model_copy(update={
                "portfolio_weight_percent": min(
                    100.0,
                    item.value / total_value * 100,
                )
            })
            for item in output
        ]
    return output


def _aggregate_holdings(
    holdings: list[InstitutionHolding],
) -> dict[tuple[str, str, str], InstitutionHolding]:
    output: dict[tuple[str, str, str], InstitutionHolding] = {}
    for holding in holdings:
        key = (
            holding.cusip,
            holding.security_class,
            holding.put_call or "",
        )
        previous = output.get(key)
        if previous is None:
            output[key] = holding
            continue
        output[key] = previous.model_copy(update={
            # A repeated key can span multiple discretion rows. Preserve
            # market value but never report mixed units as a share count.
            "amount_type": (previous.amount_type if previous.amount_type == holding.amount_type
                            else "UNKNOWN"),
            "shares": previous.shares + holding.shares,
            "value": previous.value + holding.value,
        })
    return output


def compare_holdings(
    current: list[InstitutionHolding],
    previous: list[InstitutionHolding],
) -> list[InstitutionHolding]:
    current_map = _aggregate_holdings(current)
    previous_map = _aggregate_holdings(previous)
    total_value = sum(item.value for item in current_map.values())
    output: list[InstitutionHolding] = []
    for key in set(current_map) | set(previous_map):
        current_item = current_map.get(key)
        previous_item = previous_map.get(key)
        reference = current_item or previous_item
        assert reference is not None
        shares = current_item.shares if current_item else 0.0
        previous_shares = previous_item.shares if previous_item else 0.0
        value = current_item.value if current_item else 0.0
        previous_value = previous_item.value if previous_item else 0.0
        change = shares - previous_shares
        if current_item is not None and previous_item is None:
            holding_status = "new"
        elif current_item is None and previous_item is not None:
            holding_status = "closed"
        elif change > 0:
            holding_status = "increased"
        elif change < 0:
            holding_status = "reduced"
        else:
            holding_status = "unchanged"
        change_percent = (
            change / previous_shares * 100
            if previous_shares else None
        )
        output.append(
            reference.model_copy(update={
                "shares": shares,
                "previous_shares": previous_shares,
                "share_change": change,
                "share_change_percent": change_percent,
                "value": value,
                "previous_value": previous_value,
                "portfolio_weight_percent": (
                    value / total_value * 100 if total_value else 0
                ),
                "status": holding_status,
                "ticker": (
                    current_item.ticker if current_item else previous_item.ticker
                ),
            })
        )
    return sorted(
        output,
        key=lambda item: max(item.value, item.previous_value),
        reverse=True,
    )


def _country_from_submissions(payload: dict[str, Any]) -> str:
    addresses = payload.get("addresses")
    if not isinstance(addresses, dict):
        return "Non déterminé"
    business = addresses.get("business")
    if not isinstance(business, dict):
        return "Non déterminé"
    code = str(business.get("stateOrCountry") or "").upper()
    description = str(
        business.get("stateOrCountryDescription") or ""
    ).lower()
    if code in {
        "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9",
        "B0", "Z4",
    } or "canada" in description:
        return "Canada"
    if code in {
        "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
        "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
        "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
        "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
        "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI",
        "WY", "PR", "VI",
    } or "united states" in description:
        return "États-Unis"
    return str(
        business.get("stateOrCountryDescription") or "Non déterminé"
    ).strip() or "Non déterminé"


def _filings(payload: dict[str, Any], *, notices: bool = False) -> list[FilingMetadata]:
    recent = payload.get("filings", {}).get("recent", {})
    if not isinstance(recent, dict):
        return []
    output: list[FilingMetadata] = []
    forms = recent.get("form") or []
    accessions = recent.get("accessionNumber") or []
    filed_dates = recent.get("filingDate") or []
    report_dates = recent.get("reportDate") or []
    documents = recent.get("primaryDocument") or []
    cik = str(payload.get("cik") or "").zfill(10)
    for form, accession, filed_at, report_period, document in zip(
        forms,
        accessions,
        filed_dates,
        report_dates,
        documents,
        strict=False,
    ):
        normalized_form = str(form).upper()
        filed = _date(filed_at)
        report = _date(report_period)
        if (
            normalized_form not in ({"13F-NT", "13F-NT/A"} if notices else {"13F-HR", "13F-HR/A"})
            or filed is None
            or report is None
            or not accession
            or not document
        ):
            continue
        output.append(FilingMetadata(
            cik=cik,
            accession=str(accession),
            form=normalized_form,
            filed_at=filed,
            report_period=report,
            primary_document=str(document),
        ))
    return sorted(
        output,
        key=lambda filing: (
            filing.report_period,
            filing.filed_at,
            filing.accession,
        ),
        reverse=True,
    )


def find_latest_13f(payload: dict[str, Any]) -> FilingMetadata | None:
    filings = _filings(payload)
    return filings[0] if filings else None


def find_previous_13f(payload: dict[str, Any]) -> FilingMetadata | None:
    filings = _filings(payload)
    if not filings:
        return None
    current_period = filings[0].report_period
    return next(
        (filing for filing in filings if filing.report_period < current_period),
        None,
    )


def _summary_counts(
    holdings: list[InstitutionHolding],
) -> dict[str, int]:
    return {
        name: sum(item.status == name for item in holdings)
        for name in ("new", "increased", "reduced", "closed")
    }


class InstitutionService:
    def __init__(
        self,
        *,
        sec_transport: httpx.AsyncBaseTransport | None = None,
        finnhub_transport: httpx.AsyncBaseTransport | None = None,
        universe_path: Path = UNIVERSE_PATH,
        store: InstitutionStore | None = None,
        cache_submissions: bool = True,
    ) -> None:
        self._sec_transport = sec_transport
        self._finnhub_transport = finnhub_transport
        self._universe_path = universe_path
        self._store = store
        self._sec_semaphore = asyncio.Semaphore(SEC_MAX_CONCURRENCY)
        self._finnhub_semaphore = asyncio.Semaphore(5)
        self._rate_lock = asyncio.Lock()
        self._last_sec_request_at: float | None = None
        self._locks: dict[str, asyncio.Lock] = {}
        self._cache_submissions = cache_submissions
        self._submissions_cache: dict[str, CacheEntry[dict[str, Any]]] = {}
        self._filing_cache: dict[str, CacheEntry[list[InstitutionHolding]]] = {}
        self._detail_cache: dict[str, CacheEntry[InstitutionDetail]] = {}
        self._snapshot_cache: CacheEntry[InstitutionsSnapshot] | None = None
        self._ticker_cache: dict[str, CacheEntry[str | None]] = {}
        self._snapshot_refresh_task: asyncio.Task[InstitutionsSnapshot] | None = None

    @property
    def sec_headers(self) -> dict[str, str]:
        return {
            "User-Agent": settings.sec_user_agent,
            "Accept-Encoding": "gzip, deflate",
            "Accept": "application/json,application/xml,text/xml,*/*",
        }

    def _lock_for(self, key: str) -> asyncio.Lock:
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock

    async def _respect_fair_access(self) -> None:
        async with self._rate_lock:
            now = monotonic()
            if self._last_sec_request_at is not None:
                delay = (
                    SEC_REQUEST_INTERVAL_SECONDS
                    - (now - self._last_sec_request_at)
                )
                if delay > 0:
                    await asyncio.sleep(delay)
            self._last_sec_request_at = monotonic()

    async def _sec_request(self, url: str) -> httpx.Response:
        await self._respect_fair_access()
        async with self._sec_semaphore:
            institution_runtime_metrics.sec_request()
            if self._sec_transport is not None:
                async with httpx.AsyncClient(
                    transport=self._sec_transport,
                    timeout=15,
                    follow_redirects=True,
                ) as client:
                    response = await client.get(url, headers=self.sec_headers)
                    response.raise_for_status()
                    return response
            return await shared_http_client.request(
                "GET",
                url,
                headers=self.sec_headers,
                attempts=1,
            )

    async def _cached(
        self,
        cache: dict[str, CacheEntry[T]],
        key: str,
        *,
        ttl: float,
        loader: Callable[[], Awaitable[T]],
        force_refresh: bool,
    ) -> tuple[T, bool]:
        cached = cache.get(key)
        if (
            cached is not None
            and not force_refresh
            and monotonic() - cached.stored_at <= ttl
        ):
            institution_runtime_metrics.cache(hit=True)
            return cached.value, False
        async with self._lock_for(key):
            cached = cache.get(key)
            if (
                cached is not None
                and not force_refresh
                and monotonic() - cached.stored_at <= ttl
            ):
                institution_runtime_metrics.cache(hit=True)
                return cached.value, False
            institution_runtime_metrics.cache(hit=False)
            try:
                value = await loader()
            except asyncio.CancelledError:
                raise
            except Exception:
                if (
                    cached is not None
                    and monotonic() - cached.stored_at <= STALE_TTL_SECONDS
                ):
                    institution_runtime_metrics.stale_served()
                    return cached.value, True
                raise
            cache[key] = CacheEntry(value=value, stored_at=monotonic())
            return value, False

    async def get_submissions(
        self,
        cik: str,
        *,
        force_refresh: bool = False,
    ) -> tuple[dict[str, Any], bool]:
        normalized = str(cik).strip().zfill(10)

        async def load() -> dict[str, Any]:
            response = await self._sec_request(
                SEC_SUBMISSIONS_URL.format(cik=normalized)
            )
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("Invalid SEC submissions response")
            return payload

        return await self._cached(
            self._submissions_cache if self._cache_submissions else {},
            f"submissions:{normalized}",
            ttl=SUBMISSIONS_TTL_SECONDS,
            loader=load,
            force_refresh=force_refresh,
        )

    async def fetch_13f_information_table(
        self,
        filing: FilingMetadata,
        *,
        force_refresh: bool = False,
    ) -> tuple[list[InstitutionHolding], bool]:
        async def load() -> list[InstitutionHolding]:
            index_response = await self._sec_request(
                f"{filing.directory_url}/index.json"
            )
            payload = index_response.json()
            items = payload.get("directory", {}).get("item", [])
            if not isinstance(items, list):
                raise MissingInformationTable("Missing EDGAR filing directory")
            candidates: list[str] = []
            primary_name = Path(filing.primary_document).name.lower()
            for item in items:
                if not isinstance(item, dict):
                    continue
                name = str(item.get("name") or "")
                lowered = name.lower()
                if (
                    lowered.endswith(".xml")
                    and Path(name).name.lower() != primary_name
                ):
                    candidates.append(name)
            candidates.sort(key=lambda name: (
                not bool(re.search(r"info(?:rmation)?table|13f", name, re.I)),
                name,
            ))
            if not candidates:
                raise MissingInformationTable("Missing 13F information table")
            last_error: Exception | None = None
            for name in candidates[:4]:
                response = await self._sec_request(
                    f"{filing.directory_url}/{name}"
                )
                try:
                    return parse_13f_information_table(
                        response.text,
                        value_multiplier=filing.value_multiplier,
                    )
                except MissingInformationTable as exc:
                    last_error = exc
            raise last_error or MissingInformationTable(
                "Missing 13F information table"
            )

        return await self._cached(
            self._filing_cache,
            f"filing:{filing.accession}",
            ttl=FILING_TTL_SECONDS,
            loader=load,
            force_refresh=force_refresh,
        )

    async def resolve_ticker(self, cusip: str) -> str | None:
        normalized = cusip.strip().upper()
        cached = self._ticker_cache.get(normalized)
        if cached and monotonic() - cached.stored_at <= TICKER_TTL_SECONDS:
            return cached.value
        if not settings.finnhub_api_key:
            self._ticker_cache[normalized] = CacheEntry(None, monotonic())
            return None
        try:
            async with self._finnhub_semaphore:
                if self._finnhub_transport is not None:
                    async with httpx.AsyncClient(
                        transport=self._finnhub_transport,
                        timeout=12,
                        follow_redirects=True,
                    ) as client:
                        response = await client.get(
                            FINNHUB_SEARCH_URL,
                            params={"q": normalized},
                            headers={
                                "X-Finnhub-Token": settings.finnhub_api_key
                            },
                        )
                        response.raise_for_status()
                else:
                    response = await shared_http_client.request(
                        "GET",
                        FINNHUB_SEARCH_URL,
                        params={"q": normalized},
                        headers={
                            "X-Finnhub-Token": settings.finnhub_api_key
                        },
                        attempts=1,
                    )
            payload = response.json()
            rows = payload.get("result", []) if isinstance(payload, dict) else []
            symbols = {
                str(row.get("symbol") or "").strip().upper()
                for row in rows
                if isinstance(row, dict)
                and str(row.get("symbol") or "").strip()
                and str(row.get("description") or "").strip()
            }
            ticker = next(iter(symbols)) if len(symbols) == 1 else None
        except Exception:
            ticker = None
        self._ticker_cache[normalized] = CacheEntry(ticker, monotonic())
        return ticker

    async def _resolve_top_tickers(
        self,
        holdings: list[InstitutionHolding],
    ) -> list[InstitutionHolding]:
        if not settings.finnhub_api_key:
            return holdings
        semaphore = asyncio.Semaphore(5)

        async def resolve(index: int, holding: InstitutionHolding) -> None:
            async with semaphore:
                ticker = await self.resolve_ticker(holding.cusip)
            if ticker:
                holdings[index] = holding.model_copy(update={"ticker": ticker})

        await asyncio.gather(*[
            resolve(index, holding)
            for index, holding in enumerate(holdings[:TICKER_RESOLVE_LIMIT])
        ])
        return holdings

    def _seed_payload(self) -> dict[str, Any]:
        try:
            payload = json.loads(self._universe_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise InstitutionsUnavailable(
                "L’univers institutionnel officiel est indisponible."
            ) from exc
        if not isinstance(payload, dict):
            raise InstitutionsUnavailable(
                "L’univers institutionnel officiel est invalide."
            )
        return payload

    def _seed_snapshot(self, limit: int) -> InstitutionsSnapshot:
        payload = self._seed_payload()
        institutions = [
            InstitutionSummary.model_validate(item)
            for item in payload.get("institutions", [])
        ]
        institutions.sort(key=lambda item: item.total_13f_value, reverse=True)
        generated = datetime.fromisoformat(
            str(payload.get("generated_at") or datetime.now(UTC).isoformat())
        )
        report_period = _date(payload.get("report_period"))
        expected_period = latest_due_13f_period(datetime.now(UTC).date())
        stale = (
            self._universe_path == UNIVERSE_PATH
            and (report_period is None or (
                expected_period is not None and report_period < expected_period
            ))
        )
        return InstitutionsSnapshot(
            institutions=institutions[:limit],
            top_increased=[
                InstitutionFlow.model_validate(item)
                for item in payload.get("top_increased", [])
            ],
            top_new=[
                InstitutionFlow.model_validate(item)
                for item in payload.get("top_new", [])
            ],
            top_reduced=[
                InstitutionFlow.model_validate(item)
                for item in payload.get("top_reduced", [])
            ],
            top_closed=[
                InstitutionFlow.model_validate(item)
                for item in payload.get("top_closed", [])
            ],
            report_period=report_period,
            previous_report_period=_date(payload.get("previous_report_period")),
            generated_at=generated,
            extracted_at=(
                datetime.fromisoformat(str(payload["extracted_at"]))
                if payload.get("extracted_at") else None
            ),
            validated_at=(
                datetime.fromisoformat(str(payload["validated_at"]))
                if payload.get("validated_at") else None
            ),
            period_status=payload.get("period_status", "legacy"),
            institutions_reporting=payload.get("institutions_reporting"),
            institutions_comparable=payload.get("institutions_comparable"),
            partial_report_period=_date(payload.get("partial_report_period")),
            partial_institutions_reporting=int(
                payload.get("partial_institutions_reporting") or 0
            ),
            sources=[InstitutionSourceStatus(
                source="SEC EDGAR — Form 13F-HR",
                status="stale" if stale else "available",
                detail=(
                    "Classement calculé depuis les datasets structurés SEC; "
                    "les positions détaillées sont chargées à la demande."
                ),
                url=str(payload.get("source_url") or SEC_13F_DATASETS_URL),
                updated_at=(
                    datetime.fromisoformat(str(payload["validated_at"]))
                    if payload.get("validated_at") else generated
                ),
            )],
            stale=stale,
            message=(
                "Le dernier trimestre 13F exigible n'est pas encore validé dans cet instantané."
                if stale else None
            ),
        )

    async def _live_summary(
        self,
        cik: str,
        *,
        force_refresh: bool,
    ) -> tuple[InstitutionSummary, list[InstitutionHolding], bool]:
        submissions, submissions_stale = await self.get_submissions(
            cik,
            force_refresh=force_refresh,
        )
        latest = find_latest_13f(submissions)
        previous = find_previous_13f(submissions)
        if latest is None:
            raise MissingInformationTable(
                "Aucun dépôt 13F-HR officiel trouvé."
            )
        current_holdings, current_stale = (
            await self.fetch_13f_information_table(
                latest,
                force_refresh=force_refresh,
            )
        )
        previous_holdings: list[InstitutionHolding] = []
        previous_stale = False
        if previous is not None:
            previous_holdings, previous_stale = (
                await self.fetch_13f_information_table(
                    previous,
                    force_refresh=force_refresh,
                )
            )
            compared = compare_holdings(current_holdings, previous_holdings)
            comparison_available = True
        else:
            compared = current_holdings
            comparison_available = False
        total_value = sum(item.value for item in current_holdings)
        previous_value = sum(item.value for item in previous_holdings)
        top10_value = sum(sorted(
            (item.value for item in current_holdings),
            reverse=True,
        )[:10])
        counts = _summary_counts(compared) if comparison_available else {
            "new": 0,
            "increased": 0,
            "reduced": 0,
            "closed": 0,
        }
        return (
            InstitutionSummary(
                cik=str(cik).strip().zfill(10),
                name=str(submissions.get("name") or cik),
                country=_country_from_submissions(submissions),
                report_period=latest.report_period,
                filed_at=latest.filed_at,
                filing_url=latest.filing_url,
                total_13f_value=total_value,
                holdings_count=len(current_holdings),
                previous_total_13f_value=previous_value,
                top10_concentration_percent=(
                    top10_value / total_value * 100 if total_value else 0
                ),
                new_positions_count=counts["new"],
                increased_positions_count=counts["increased"],
                reduced_positions_count=counts["reduced"],
                closed_positions_count=counts["closed"],
                comparison_available=comparison_available,
            ),
            compared,
            submissions_stale or current_stale or previous_stale,
        )

    @staticmethod
    def _live_flows(
        details: list[tuple[InstitutionSummary, list[InstitutionHolding], bool]],
        status: str,
    ) -> list[InstitutionFlow]:
        return InstitutionService._live_flows_grouped(details)[status]

    @staticmethod
    def _live_flows_grouped(
        details: Iterable[tuple[InstitutionSummary, list[InstitutionHolding], bool]],
    ) -> dict[str, list[InstitutionFlow]]:
        """Aggregate one manager at a time and materialize only the top flows."""
        aggregated: dict[str, dict[str, Any]] = {}
        for institution, holdings, _ in details:
            for holding in holdings:
                item = aggregated.setdefault(holding.cusip, {
                    "issuer": holding.issuer,
                    "holding": set(),
                    "increased": set(),
                    "reduced": set(),
                    "new": set(),
                    "closed": set(),
                    "share_change": 0.0,
                    "share_change_reliable": True,
                    "value": 0.0,
                    "names": [],
                })
                if holding.status != "closed":
                    item["holding"].add(institution.cik)
                    item["value"] += holding.value
                if holding.status in {"increased", "reduced", "new", "closed"}:
                    item[holding.status].add(institution.cik)
                if holding.put_call or holding.amount_type not in {None, "SH"}:
                    item["share_change_reliable"] = False
                else:
                    item["share_change"] += holding.share_change
                if institution.name not in item["names"]:
                    item["names"].append(institution.name)

        counters = {
            "increased": "institutions_increased",
            "new": "institutions_new",
            "reduced": "institutions_reduced",
            "closed": "institutions_closed",
        }
        result: dict[str, list[InstitutionFlow]] = {}
        for status, counter in counters.items():
            key = counter.removeprefix("institutions_")
            ranked = sorted(
                aggregated.items(),
                key=lambda row: (len(row[1][key]), row[1]["value"]),
                reverse=True,
            )[:20]
            result[status] = [InstitutionFlow(
                ticker=None, cusip=cusip, issuer=str(item["issuer"]),
                institutions_holding=len(item["holding"]),
                institutions_increased=len(item["increased"]),
                institutions_reduced=len(item["reduced"]),
                institutions_new=len(item["new"]),
                institutions_closed=len(item["closed"]),
                aggregate_share_change=(float(item["share_change"])
                                        if item["share_change_reliable"] else None),
                current_reported_value=float(item["value"]),
                institution_names=item["names"][:10],
            ) for cusip, item in ranked]
        return result

    async def _refresh_live_snapshot(
        self,
        seed: InstitutionsSnapshot,
        *,
        force_refresh: bool,
    ) -> InstitutionsSnapshot:
        async with self._lock_for("snapshot:live"):
            payload = self._seed_payload()
            candidates = [
                InstitutionSummary.model_validate(item)
                for item in payload.get("institutions", [])
            ][:100]
            results = await asyncio.gather(*[
                self._live_summary(
                    institution.cik,
                    force_refresh=force_refresh,
                )
                for institution in candidates
            ], return_exceptions=True)
            live = [
                result for result in results
                if isinstance(result, tuple)
                and len(result) == 3
                and isinstance(result[0], InstitutionSummary)
            ]
            minimum = max(5, math.ceil(len(candidates) * 0.6))
            if len(live) < minimum:
                raise InstitutionsUnavailable(
                    "La réactualisation SEC live est trop partielle; "
                    "le dernier classement fiable est conservé."
                )
            live_ciks = {item[0].cik for item in live}
            combined = [item[0] for item in live]
            combined.extend(
                item for item in candidates
                if item.cik not in live_ciks
            )
            combined.sort(
                key=lambda item: item.total_13f_value,
                reverse=True,
            )
            periods = [item[0].report_period for item in live]
            previous_periods = [
                item[0].report_period
                for item in candidates
                if item.report_period < max(periods)
            ]
            stale = any(item[2] for item in live)
            partial = len(live) < len(candidates)
            source_status = "stale" if stale else (
                "partial" if partial else "available"
            )
            refreshed = InstitutionsSnapshot(
                institutions=combined[:50],
                top_increased=self._live_flows(live, "increased"),
                top_new=self._live_flows(live, "new"),
                top_reduced=self._live_flows(live, "reduced"),
                top_closed=self._live_flows(live, "closed"),
                report_period=max(periods),
                previous_report_period=(
                    max(previous_periods) if previous_periods
                    else seed.previous_report_period
                ),
                generated_at=datetime.now(UTC),
                sources=[InstitutionSourceStatus(
                    source="SEC EDGAR — Form 13F-HR",
                    status=source_status,
                    detail=(
                        f"{len(live)}/{len(candidates)} gestionnaires "
                        "réactualisés depuis leurs dépôts EDGAR live; "
                        "les derniers résumés officiels sont conservés "
                        "pour les autres."
                    ),
                    url=SEC_13F_DATASETS_URL,
                    updated_at=datetime.now(UTC),
                )],
                stale=stale,
                message=(
                    "Certaines réponses SEC proviennent du dernier cache fiable."
                    if stale else None
                ),
            )
            self._snapshot_cache = CacheEntry(refreshed, monotonic())
            return refreshed

    def _start_background_refresh(
        self,
        seed: InstitutionsSnapshot,
    ) -> None:
        if self._snapshot_refresh_task is not None:
            return
        task = asyncio.create_task(self._refresh_live_snapshot(
            seed,
            force_refresh=False,
        ))
        self._snapshot_refresh_task = task

        def finished(completed: asyncio.Task[InstitutionsSnapshot]) -> None:
            self._snapshot_refresh_task = None
            try:
                completed.result()
            except (asyncio.CancelledError, Exception):
                # Le snapshot officiel de départ reste le dernier bon état.
                pass

        task.add_done_callback(finished)

    async def institutions_snapshot(
        self,
        *,
        limit: int = 50,
        force_refresh: bool = False,
        period: date | None = None,
    ) -> InstitutionsSnapshot:
        bounded_limit = max(1, min(limit, 100))
        if period and self._store is None:
            raise ValueError("Historique 13F non configuré")
        if self._store is not None:
            try:
                prepared = await asyncio.to_thread(
                    self._store.snapshot_for_period, period
                ) if period else await asyncio.to_thread(self._store.latest_snapshot)
            except Exception as exc:
                if period:
                    raise InstitutionsUnavailable("L'historique institutionnel est indisponible.") from exc
                prepared = None
            if period and prepared is None:
                raise ValueError("Période 13F non publiée")
            snapshot = prepared or self._seed_snapshot(100)
            if prepared is not None and prepared.report_period is not None:
                try:
                    partial_period, partial_count, amendment = await asyncio.to_thread(
                        self._store.partial_coverage,
                        prepared.report_period,
                        (prepared.validated_at or prepared.generated_at).date(),
                    )
                    collection = await asyncio.to_thread(self._store.public_collection_status)
                    snapshot = snapshot.model_copy(update={
                        "partial_report_period": partial_period,
                        "partial_institutions_reporting": partial_count,
                        "stale": snapshot.stale or amendment,
                        **collection,
                        "message": (
                            "Un amendement plus récent requiert une nouvelle validation du classement."
                            if amendment else snapshot.message
                        ),
                    })
                except Exception:
                    snapshot = snapshot.model_copy(update={
                        "stale": True,
                        "message": "Le statut des dépôts récents est temporairement indisponible.",
                    })
            if snapshot.report_period:
                from app.schemas.institutions import ReportingException
                from sqlalchemy.exc import SQLAlchemyError
                try:
                    checks = await asyncio.to_thread(self._store.reporting_checks, snapshot.report_period)
                    reported = {s.cik for s in snapshot.institutions}
                    snapshot = snapshot.model_copy(update={"reporting_exceptions": [
                        ReportingException(cik=cik, **item) for cik, item in sorted(checks.items())
                        if cik not in reported
                    ]})
                except SQLAlchemyError:
                    # API can precede creation of the additive table by the Cron.
                    pass
            if period:
                return snapshot.model_copy(update={"institutions": snapshot.institutions[:bounded_limit]})
            expected_period = latest_due_13f_period(datetime.now(UTC).date())
            if expected_period is not None and (
                snapshot.report_period is None or snapshot.report_period < expected_period
            ):
                snapshot = snapshot.model_copy(update={
                    "stale": True,
                    "message": "Le dernier trimestre 13F exigible n'est pas encore validé dans cet instantané.",
                    "sources": [source.model_copy(update={"status": "stale"}) for source in snapshot.sources],
                })
            return snapshot.model_copy(update={"institutions": snapshot.institutions[:bounded_limit]})
        if (
            self._snapshot_cache is not None
            and not force_refresh
            and monotonic() - self._snapshot_cache.stored_at
            <= SNAPSHOT_TTL_SECONDS
        ):
            return self._snapshot_cache.value.model_copy(update={
                "institutions": self._snapshot_cache.value.institutions[
                    :bounded_limit
                ]
            })
        try:
            snapshot = self._seed_snapshot(100)
        except Exception:
            if self._snapshot_cache is not None:
                stale = self._snapshot_cache.value.model_copy(update={
                    "stale": True,
                    "message": (
                        "Les données institutionnelles sont temporairement "
                        "indisponibles. Le dernier instantané fiable est affiché."
                    ),
                    "sources": [
                        source.model_copy(update={"status": "stale"})
                        for source in self._snapshot_cache.value.sources
                    ],
                })
                return stale
            raise
        self._snapshot_cache = CacheEntry(snapshot, monotonic())
        if force_refresh:
            try:
                if self._snapshot_refresh_task is not None:
                    snapshot = await self._snapshot_refresh_task
                else:
                    snapshot = await self._refresh_live_snapshot(
                        snapshot,
                        force_refresh=True,
                    )
            except Exception:
                snapshot = snapshot.model_copy(update={
                    "stale": True,
                    "message": (
                        "La réactualisation SEC live est indisponible; "
                        "le dernier classement officiel est affiché."
                    ),
                    "sources": [
                        source.model_copy(update={"status": "stale"})
                        for source in snapshot.sources
                    ],
                })
                self._snapshot_cache = CacheEntry(snapshot, monotonic())
        elif (
            self._sec_transport is None
            and self._universe_path == UNIVERSE_PATH
            and settings.market_data_provider.lower() != "demo"
        ):
            self._start_background_refresh(snapshot)
        return snapshot.model_copy(update={
            "institutions": snapshot.institutions[:bounded_limit]
        })

    async def institution_detail(
        self,
        cik: str,
        *,
        force_refresh: bool = False,
        period: date | None = None,
        limit: int | None = None,
        offset: int = 0,
        query: str = "",
        status: str = "all",
        sort: str = "weight",
    ) -> InstitutionDetail:
        normalized = str(cik).strip().zfill(10)
        if not re.fullmatch(r"\d{10}", normalized):
            raise ValueError("CIK invalide")
        if period and self._store is None:
            raise ValueError("Historique 13F non configuré")
        if self._store is not None:
            try:
                if period and await asyncio.to_thread(self._store.snapshot_for_period, period) is None:
                    raise ValueError("Période 13F non publiée")
                if period is None:
                    published = await asyncio.to_thread(self._store.latest_snapshot)
                    if published and published.report_period:
                        pending = await asyncio.to_thread(
                            self._store.latest_pending_manager, normalized, published.report_period,
                        )
                        if pending:
                            if limit is None and (offset or query or status != "all" or sort != "weight"):
                                raise ValueError("La pagination est requise pour filtrer les positions")
                            from app.services.institution_collector import _direct_detail

                            detail = await asyncio.to_thread(
                                _direct_detail, self._store, pending[0], normalized, pending[1],
                            )
                            holdings = detail.holdings
                            needle = query.strip().casefold()
                            if status != "all":
                                holdings = [item for item in holdings if item.status == status]
                            if needle:
                                holdings = [item for item in holdings if (
                                    needle in item.issuer.casefold()
                                    or needle in item.cusip.casefold()
                                    or needle in (item.ticker or "").casefold()
                                )]
                            key = {
                                "shares": lambda item: abs(item.share_change),
                                "percent": lambda item: abs(item.share_change_percent or 0),
                                "value": lambda item: item.value,
                                "weight": lambda item: item.portfolio_weight_percent,
                            }[sort]
                            holdings = sorted(holdings, key=key, reverse=True)
                            total = len(holdings)
                            return detail.model_copy(update={
                                "holdings": holdings[offset:offset + limit] if limit else holdings,
                                "holdings_total": total if limit else None,
                                "holdings_limit": limit,
                                "holdings_offset": offset if limit else None,
                                "message": "Trimestre en cours de collecte : déclaration vérifiée, hors classement consolidé.",
                            })
                detail = await asyncio.to_thread(
                    self._store.detail, normalized, period,
                    limit=limit, offset=offset, query=query, status=status, sort=sort,
                )
            except ValueError:
                raise
            except Exception as exc:
                raise InstitutionsUnavailable("Le stockage institutionnel est indisponible.") from exc
            if detail is None:
                raise InstitutionsUnavailable(
                    "Les positions de ce gestionnaire ne sont pas encore préparées."
                )
            return detail
        cached = self._detail_cache.get(normalized)
        if (
            cached is not None
            and not force_refresh
            and monotonic() - cached.stored_at <= DETAIL_TTL_SECONDS
        ):
            return cached.value
        async with self._lock_for(f"detail:{normalized}"):
            cached = self._detail_cache.get(normalized)
            try:
                submissions, submissions_stale = await self.get_submissions(
                    normalized,
                    force_refresh=force_refresh,
                )
                latest = find_latest_13f(submissions)
                previous = find_previous_13f(submissions)
                if latest is None:
                    raise MissingInformationTable(
                        "Aucun dépôt 13F-HR officiel trouvé."
                    )
                current_holdings, current_stale = (
                    await self.fetch_13f_information_table(
                        latest,
                        force_refresh=force_refresh,
                    )
                )
                previous_holdings: list[InstitutionHolding] = []
                previous_stale = False
                if previous is not None:
                    previous_holdings, previous_stale = (
                        await self.fetch_13f_information_table(
                            previous,
                            force_refresh=force_refresh,
                        )
                    )
                    holdings = compare_holdings(
                        current_holdings,
                        previous_holdings,
                    )
                    comparison_available = True
                else:
                    holdings = current_holdings
                    comparison_available = False
                holdings = await self._resolve_top_tickers(holdings)
                total_value = sum(item.value for item in current_holdings)
                previous_value = sum(item.value for item in previous_holdings)
                top10_value = sum(
                    sorted((item.value for item in current_holdings), reverse=True)[:10]
                )
                counts = _summary_counts(holdings) if comparison_available else {
                    "new": 0,
                    "increased": 0,
                    "reduced": 0,
                    "closed": 0,
                }
                stale = submissions_stale or current_stale or previous_stale
                source_status = "stale" if stale else (
                    "partial" if latest.form.endswith("/A") else "available"
                )
                summary = InstitutionSummary(
                    cik=normalized,
                    name=str(submissions.get("name") or normalized),
                    country=_country_from_submissions(submissions),
                    report_period=latest.report_period,
                    filed_at=latest.filed_at,
                    filing_url=latest.filing_url,
                    total_13f_value=total_value,
                    holdings_count=len(current_holdings),
                    previous_total_13f_value=previous_value,
                    top10_concentration_percent=(
                        top10_value / total_value * 100 if total_value else 0
                    ),
                    new_positions_count=counts["new"],
                    increased_positions_count=counts["increased"],
                    reduced_positions_count=counts["reduced"],
                    closed_positions_count=counts["closed"],
                    comparison_available=comparison_available,
                )
                detail = InstitutionDetail(
                    institution=summary,
                    holdings=holdings,
                    previous_report_period=(
                        previous.report_period if previous else None
                    ),
                    source_statuses=[InstitutionSourceStatus(
                        source="SEC EDGAR — Form 13F-HR",
                        status=source_status,
                        detail=(
                            "Dépôt amendé; la table publiée par la SEC est "
                            "présentée comme telle."
                            if latest.form.endswith("/A")
                            else "Dépôt et table d’information officiels SEC."
                        ),
                        url=latest.filing_url,
                        updated_at=datetime.now(UTC),
                    )],
                    generated_at=datetime.now(UTC),
                    stale=stale,
                    message=(
                        "Dernière mise à jour fiable conservée."
                        if stale else None
                    ),
                )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if cached is not None:
                    return cached.value.model_copy(update={
                        "stale": True,
                        "message": (
                            "Les données institutionnelles sont temporairement "
                            "indisponibles. Le dernier instantané fiable est affiché."
                        ),
                        "source_statuses": [
                            source.model_copy(update={"status": "stale"})
                            for source in cached.value.source_statuses
                        ],
                    })
                raise InstitutionsUnavailable(str(exc)) from exc
            self._detail_cache[normalized] = CacheEntry(detail, monotonic())
            return detail

    async def lookup_shares(self, query: str) -> SecurityLookup:
        """Explicit equity contract. Missing identity, unavailable and empty are disjoint."""
        needle = query.strip().upper()
        match = identity(needle)
        choices = [SecurityListing.model_validate(item, from_attributes=True) for item in match.listings]
        if match.state in {"choose", "unlinked"}:
            return SecurityLookup(state=match.state, choices=choices, reviewed=REVIEW)
        if self._store is None:
            raise InstitutionsUnavailable("Index indisponible")
        try:
            if not await asyncio.to_thread(self._store.verified_ticker_exists, needle):
                return SecurityLookup(state="unknown", choices=[], reviewed=REVIEW)
        except ValueError:
            return SecurityLookup(state="unknown", choices=[], reviewed=REVIEW)
        except Exception as exc:
            raise InstitutionsUnavailable("Index indisponible") from exc
        try:
            snapshot = await asyncio.to_thread(self._store.latest_snapshot)
            if not snapshot or not snapshot.report_period:
                raise InstitutionsUnavailable("Index indisponible")
            period = snapshot.report_period
            flow = await asyncio.to_thread(self._store.activity, needle, period, shares_only=True)
        except Exception as exc:
            raise InstitutionsUnavailable("Index indisponible") from exc
        # A structurally valid identifier without a confirmed security or
        # observation is not evidence that nobody holds that security.
        due = latest_due_13f_period(datetime.now(UTC).date())
        return SecurityLookup(
            state="linked" if flow else "empty" if choices else "unknown",
            choices=choices, reviewed=REVIEW, flow=flow, report_period=period,
            stale=snapshot.stale or bool(due and period < due) or bool(snapshot.collection_error),
        )

    async def ticker_institution_activity(
        self,
        query: str,
    ) -> InstitutionFlow:
        needle = query.strip().upper()
        if not needle:
            raise ValueError("Titre ou CUSIP requis")
        if self._store is not None:
            try:
                prepared = await asyncio.to_thread(self._store.latest_snapshot)
            except Exception as exc:
                raise InstitutionsUnavailable("L'index institutionnel est indisponible.") from exc
            if prepared is None or prepared.report_period is None:
                raise InstitutionsUnavailable("L'index institutionnel n'est pas encore préparé.")
            if not identity(needle).cusip:
                try:
                    verified = await asyncio.to_thread(self._store.verified_ticker_exists, needle)
                except Exception as exc:
                    raise InstitutionsUnavailable("L'index institutionnel est indisponible.") from exc
                if not verified:
                    raise ValueError("Symbole non vérifié dans l'index 13F ; recherchez par CUSIP.")
            try:
                activity = await asyncio.to_thread(
                    self._store.activity, needle, prepared.report_period, shares_only=":" in needle
                )
            except ValueError:
                raise
            except Exception as exc:
                raise InstitutionsUnavailable("L'index des titres institutionnels est indisponible.") from exc
            if activity is None:
                return InstitutionFlow(
                    ticker=None, cusip=identity(needle).cusip or "",
                    issuer="", institutions_holding=0, institutions_increased=0,
                    institutions_reduced=0, institutions_new=0, institutions_closed=0,
                    aggregate_share_change=0, current_reported_value=0,
                    institution_names=[],
                )
            return activity
        snapshot = await self.institutions_snapshot(limit=50)
        tasks = [
            self.institution_detail(institution.cik)
            for institution in snapshot.institutions
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        successful = [
            result for result in results
            if isinstance(result, InstitutionDetail)
        ]
        if not successful:
            raise InstitutionsUnavailable(
                "Les données institutionnelles sont temporairement indisponibles."
            )
        matches: list[tuple[InstitutionDetail, InstitutionHolding]] = []
        for detail in successful:
            for holding in detail.holdings:
                if holding.cusip == needle or holding.ticker == needle:
                    matches.append((detail, holding))
        matches.sort(key=lambda item: item[1].value, reverse=True)
        if not matches:
            return InstitutionFlow(
                ticker=None,
                cusip=needle if re.fullmatch(r"[A-Z0-9]{9}", needle) else "",
                issuer="",
                institutions_holding=0,
                institutions_increased=0,
                institutions_reduced=0,
                institutions_new=0,
                institutions_closed=0,
                aggregate_share_change=0,
                current_reported_value=0,
                institution_names=[],
            )
        holdings = [holding for _, holding in matches]
        reference = holdings[0]
        holding_ciks = {
            detail.institution.cik
            for detail, holding in matches
            if holding.status != "closed"
        }
        increased_ciks = {
            detail.institution.cik
            for detail, holding in matches
            if holding.status == "increased"
        }
        reduced_ciks = {
            detail.institution.cik
            for detail, holding in matches
            if holding.status == "reduced"
        }
        new_ciks = {
            detail.institution.cik
            for detail, holding in matches
            if holding.status == "new"
        }
        closed_ciks = {
            detail.institution.cik
            for detail, holding in matches
            if holding.status == "closed"
        }
        return InstitutionFlow(
            ticker=reference.ticker,
            cusip=reference.cusip,
            issuer=reference.issuer,
            institutions_holding=len(holding_ciks),
            institutions_increased=len(increased_ciks),
            institutions_reduced=len(reduced_ciks),
            institutions_new=len(new_ciks),
            institutions_closed=len(closed_ciks),
            aggregate_share_change=(
                None
                if any(item.put_call or item.amount_type not in {None, "SH"} for item in holdings)
                else sum(item.share_change for item in holdings)
            ),
            current_reported_value=sum(item.value for item in holdings),
            institution_names=list(dict.fromkeys(
                detail.institution.name for detail, _ in matches
            ))[:10],
        )

    def market_positions(self, **filters):
        from app.services.institution_markets import market_positions
        from sqlalchemy.exc import SQLAlchemyError

        if self._store is None:
            raise InstitutionsUnavailable("Index indisponible")
        try:
            return market_positions(self._store, **filters)
        except SQLAlchemyError as exc:
            raise InstitutionsUnavailable("Index indisponible") from exc

    async def search_holdings(
        self, query: str, *, limit: int = 20, offset: int = 0, shares_only: bool = False,
    ) -> InstitutionSecuritySearch:
        if self._store is None:
            raise InstitutionsUnavailable("L'index institutionnel n'est pas configuré.")
        needle = query.strip().upper()
        if not needle:
            raise ValueError("Titre ou CUSIP requis")
        try:
            snapshot = await asyncio.to_thread(self._store.latest_snapshot)
        except Exception as exc:
            raise InstitutionsUnavailable("L'index institutionnel est indisponible.") from exc
        if snapshot is None or snapshot.report_period is None:
            raise InstitutionsUnavailable("Aucune période institutionnelle validée.")
        if not identity(needle).cusip:
            try:
                verified = await asyncio.to_thread(self._store.verified_ticker_exists, needle)
            except Exception as exc:
                raise InstitutionsUnavailable("L'index institutionnel est indisponible.") from exc
            if not verified:
                raise ValueError("Symbole non vérifié dans l'index 13F ; recherchez par CUSIP.")
        try:
            rows, total = await asyncio.to_thread(
                self._store.holdings_page, needle, snapshot.report_period,
                shares_only=shares_only or ":" in needle,
                limit=limit, offset=offset,
            )
        except Exception as exc:
            raise InstitutionsUnavailable("L'index des titres institutionnels est indisponible.") from exc
        names = {item.cik: item for item in snapshot.institutions}
        return InstitutionSecuritySearch(
            query=needle, report_period=snapshot.report_period,
            total=total, limit=limit, offset=offset,
            results=[InstitutionSecurityPosition(
                cik=row["cik"],
                institution_name=names[row["cik"]].name if row["cik"] in names else row["cik"],
                filing_url=names[row["cik"]].filing_url if row["cik"] in names else "",
                cusip=row["cusip"], ticker=row["ticker"], issuer=row["issuer"],
                security_class=row["security_class"], put_call=row["put_call"] or None,
                shares=row["shares"], previous_shares=row["previous_shares"],
                share_change=row["share_change"], value=row["value"], status=row["status"],
            ) for row in rows],
        )


    async def published_periods(self) -> list[date]:
        if self._store is None:
            return []
        try:
            return await asyncio.to_thread(self._store.published_periods)
        except Exception as exc:
            raise InstitutionsUnavailable("L'historique institutionnel est indisponible.") from exc

    async def manager_history(self, cik: str) -> InstitutionHistory:
        normalized = str(cik).strip().zfill(10)
        if not re.fullmatch(r"\d{10}", normalized):
            raise ValueError("CIK invalide")
        if self._store is None:
            raise InstitutionsUnavailable("L'historique institutionnel n'est pas configuré.")
        try:
            return await asyncio.to_thread(self._store.manager_history, normalized)
        except Exception as exc:
            raise InstitutionsUnavailable("L'historique institutionnel est indisponible.") from exc

    async def position_history(self, query: str, *, shares_only: bool = False) -> InstitutionPositionHistory:
        needle = query.strip().upper()
        if not needle or len(needle) > 80:
            raise ValueError("Titre ou CUSIP invalide")
        if self._store is None:
            raise InstitutionsUnavailable("L'historique institutionnel n'est pas configuré.")
        try:
            if not identity(needle).cusip:
                if not await asyncio.to_thread(self._store.verified_ticker_exists, needle):
                    raise ValueError("Symbole non vérifié dans l'index 13F ; recherchez par CUSIP.")
            history = await asyncio.to_thread(self._store.position_history, needle, shares_only=shares_only or ":" in needle)
            history.shares_only = shares_only or ":" in needle
            return history
        except ValueError:
            raise
        except Exception as exc:
            raise InstitutionsUnavailable("L'historique des titres est indisponible.") from exc


institution_service = InstitutionService(store=InstitutionStore(account_service.engine))
