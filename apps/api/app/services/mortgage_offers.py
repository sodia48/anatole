"""Small, conservative reader for public Canadian mortgage-rate pages.

Only explicitly identified product rows are accepted. A page-layout change must
remove an offer from the response, never turn an unrelated percentage into a rate.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import UTC, datetime, timedelta
from html import unescape
from html.parser import HTMLParser
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field

from app.core.resilience import shared_http_client

logger = logging.getLogger(__name__)

RBC_URL = "https://www.rbcroyalbank.com/mortgages/mortgage-rates.html"
DESJARDINS_URL = "https://www.desjardins.com/fr/hypotheque/taux-hypothecaires.html"
BMO_URL = "https://www.bmo.com/en-ca/main/personal/mortgages/mortgage-rates/"
BMO_PREPAYMENT_URL = "https://www.bmo.com/en-ca/main/personal/mortgages/pay-mortgage-faster/"
RBC_PREPAYMENT_URL = "https://www.rbcroyalbank.com/mortgages/product-advice/what-is-a-mortgage-and-how-it-works.html"
REFRESH_AFTER = timedelta(hours=6)
EXPIRE_AFTER = timedelta(hours=24)
FAILURE_RETRY_AFTER = timedelta(minutes=15)


class MortgageOffer(BaseModel):
    id: str
    institution: str
    name_fr: str
    name_en: str
    nominal_rate: float = Field(gt=0, lt=30)
    apr: float | None = Field(default=None, gt=0, lt=30)
    rate_type: Literal["fixed", "variable"]
    term_months: int
    max_amortization_years: int | None
    insured_only: bool
    max_property_value: float | None = Field(default=None, gt=0)
    provinces: list[str] | None
    stages: list[Literal["purchase", "renewal"]]
    eligibility_fr: str
    eligibility_en: str
    fees_fr: str | None = None
    fees_en: str | None = None
    prepayment_fr: str | None = None
    prepayment_en: str | None = None
    prepayment_percent: float | None = Field(default=None, ge=0, le=100)
    prepayment_source_url: str | None = None
    source_url: str
    fetched_at: datetime
    status: Literal["current", "stale"] = "current"


class OfferSourceDetail(BaseModel):
    institution: str
    source_url: str
    checked_at: datetime | None = None
    verified_at: datetime | None = None
    refresh_in_progress: bool = False


class MortgageOffersResponse(BaseModel):
    offers: list[MortgageOffer]
    sources: dict[str, Literal["current", "stale", "unavailable"]]
    source_details: dict[str, OfferSourceDetail] = Field(default_factory=dict)


def _percent(text: str) -> float | None:
    match = re.search(r"(?<!\d)(\d{1,2}(?:[.,]\d{1,3})?)\s*%", text)
    if not match:
        return None
    value = float(match.group(1).replace(",", "."))
    return value if 0 < value < 30 else None


class _RbcPopularTables(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.depth = 0
        self.row: list[str] | None = None
        self.cell: list[str] | None = None
        self.rows: list[list[str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        classes = dict(attrs).get("class") or ""
        if tag == "table" and "mortgage-rates-popular-table" in classes:
            self.depth = 1
        elif tag == "table" and self.depth:
            self.depth += 1
        elif tag == "tr" and self.depth:
            self.row = []
        elif tag in {"td", "th"} and self.row is not None:
            self.cell = []

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag in {"td", "th"} and self.cell is not None and self.row is not None:
            self.row.append(" ".join(" ".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if len(self.row) == 3:
                self.rows.append(self.row)
            self.row = None
        elif tag == "table" and self.depth:
            self.depth -= 1


def parse_rbc(html: str, fetched_at: datetime) -> list[MortgageOffer]:
    parser = _RbcPopularTables()
    parser.feed(html)
    offers: list[MortgageOffer] = []
    seen: set[str] = set()
    for label, rate_text, apr_text in parser.rows:
        normalized = " ".join(label.lower().split())
        if not re.fullmatch(r"[35] year (?:fixed|variable) (?:high ratio )?closed", normalized):
            continue
        insured = "high ratio" in normalized
        rate_type: Literal["fixed", "variable"] = "variable" if "variable" in normalized else "fixed"
        term = int(normalized[0]) * 12
        key = f"rbc-{term}-{rate_type}-{'insured' if insured else 'standard'}"
        if key in seen:
            continue
        # Variable rows show the prime-rate spread first; the effective nominal
        # rate is the parenthesized percentage, never the spread itself.
        nominal = _percent(rate_text.rsplit("(", 1)[-1]) if rate_type == "variable" else _percent(rate_text)
        apr = _percent(apr_text)
        if nominal is None or apr is None:
            continue
        seen.add(key)
        years = term // 12
        offers.append(MortgageOffer(
            id=key, institution="RBC", name_fr=f"RBC {years} ans {'variable' if rate_type == 'variable' else 'fixe'} fermé{' assuré' if insured else ''}",
            name_en=f"RBC {years}-year {'variable' if rate_type == 'variable' else 'fixed'} closed{' high-ratio' if insured else ''}",
            nominal_rate=nominal, apr=apr, rate_type=rate_type, term_months=term,
            max_amortization_years=25, insured_only=insured,
            max_property_value=1_000_000 if insured else None, provinces=None,
            stages=["purchase"] if insured else ["purchase", "renewal"],
            eligibility_fr=("Mise de fonds inférieure à 20 %, logement de moins de 1 M$ et assurance défaut requise; approbation RBC." if insured else "Offre achat ou transfert; taux offert et admissibilité à confirmer auprès de RBC."),
            eligibility_en=("Down payment below 20%, home below $1M and default insurance required; RBC approval." if insured else "Purchase or switch offer; offered rate and eligibility require RBC confirmation."),
            fees_fr="TAEG publié fondé sur 250 000 $ et 300 $ de frais; frais réels à confirmer.",
            fees_en="Published APR assumes $250,000 and a $300 fee; actual fees require confirmation.",
            prepayment_fr="Remboursement forfaitaire sans frais jusqu'à 10 % du capital initial par an; pénalités éventuelles au-delà.",
            prepayment_en="Penalty-free lump sum up to 10% of original principal per year; charges may apply above this limit.",
            prepayment_percent=10, prepayment_source_url=RBC_PREPAYMENT_URL,
            source_url=RBC_URL, fetched_at=fetched_at,
        ))
    return offers


class _PageText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self.hidden += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"} and self.hidden:
            self.hidden -= 1

    def handle_data(self, data: str) -> None:
        if not self.hidden:
            self.parts.append(data)


def parse_bmo(html: str, fetched_at: datetime) -> list[MortgageOffer]:
    """Only the named special-rate table for <=25-year amortization is used."""
    reader = _PageText()
    reader.feed(html)
    text = " ".join(" ".join(reader.parts).split())
    section = re.search(
        r"Special Rates for Amortization (?:under|of) 25 years(.+?)Special Rates for Amortization over 25 years",
        text, re.IGNORECASE,
    )
    if not section:
        return []
    offers: list[MortgageOffer] = []
    products = (
        ("3 year fixed (closed)", 36, "fixed", False),
        ("5 year Smart Fixed (closed)", 60, "fixed", False),
        ("5 year Smart Fixed (default insured)", 60, "fixed", True),
        ("5 year variable (closed)", 60, "variable", False),
    )
    for label, term, rate_type, insured in products:
        match = re.search(rf"(?<!\w){re.escape(label)}\s+(\d{{1,2}}[.,]\d{{1,3}}\s*%)\s+(\d{{1,2}}[.,]\d{{1,3}}\s*%)", section.group(1), re.IGNORECASE)
        if not match:
            continue
        nominal, apr = _percent(match.group(1)), _percent(match.group(2))
        if nominal is None or apr is None:
            continue
        years = term // 12
        offers.append(MortgageOffer(
            id=f"bmo-{term}-{rate_type}-{'insured' if insured else 'standard'}",
            institution="BMO", name_fr=f"BMO {years} ans {'variable' if rate_type == 'variable' else 'fixe'} fermé{' assuré' if insured else ''}",
            name_en=f"BMO {years}-year {'variable' if rate_type == 'variable' else 'fixed'} closed{' default-insured' if insured else ''}",
            nominal_rate=nominal, apr=apr, rate_type=rate_type, term_months=term,
            max_amortization_years=25, insured_only=insured, max_property_value=None,
            provinces=None, stages=["purchase"],
            eligibility_fr="Taux spécial pour amortissement de 25 ans ou moins; assurance défaut requise pour le produit assuré. Renouvellement et admissibilité à confirmer auprès de BMO.",
            eligibility_en="Special rate for amortization of 25 years or less; default insurance required for the insured product. Renewal and eligibility require BMO confirmation.",
            fees_fr="TAEG publié selon les hypothèses BMO; frais réels à confirmer.",
            fees_en="Published APR uses BMO assumptions; actual fees require confirmation.",
            prepayment_fr="Versement forfaitaire annuel sans pénalité jusqu'à 10 % pour Smart Fixed, 20 % pour les autres prêts fermés; pénalités au-delà à confirmer.",
            prepayment_en="Annual penalty-free lump sum up to 10% for Smart Fixed, 20% for other closed mortgages; charges above this require confirmation.",
            prepayment_percent=10 if "Smart Fixed" in label else 20,
            prepayment_source_url=BMO_PREPAYMENT_URL,
            source_url=BMO_URL, fetched_at=fetched_at,
        ))
    return offers


def parse_desjardins(html: str, fetched_at: datetime) -> list[MortgageOffer]:
    # Product token uniquely names the promotional five-year closed fixed loan.
    # Never parse the struck-through former rate or an unrelated page percentage.
    match = re.search(
        r'data-token="[^"]*taux-hypothecaires-promotionnels/6000_5A\.rate[^"]*"[^>]*>([^<]+)<',
        html,
    )
    rate = _percent(unescape(match.group(1))) if match else None
    if rate is None:
        return []
    return [MortgageOffer(
        id="desjardins-60-fixed-standard", institution="Desjardins",
        name_fr="Desjardins prêt fermé à taux fixe sur 5 ans",
        name_en="Desjardins 5-year fixed closed mortgage",
        nominal_rate=rate, apr=None, rate_type="fixed", term_months=60,
        # The published promotional rate may differ above 25 years.
        max_amortization_years=25, insured_only=False, provinces=["QC"],
        stages=["purchase", "renewal"],
        eligibility_fr="Taux promotionnel pour amortissement de 25 ans ou moins; conditions, disponibilité locale et admissibilité à confirmer auprès de Desjardins.",
        eligibility_en="Promotional rate for amortization of 25 years or less; conditions, local availability and eligibility require Desjardins confirmation.",
        source_url=DESJARDINS_URL, fetched_at=fetched_at,
    )]


class PublicOfferService:
    response_model = MortgageOffersResponse
    source_labels = {"rbc": "RBC", "desjardins": "Desjardins", "bmo": "BMO"}
    def __init__(self) -> None:
        self._offers: dict[str, list[MortgageOffer]] = {}
        self._checked: dict[str, datetime] = {}
        self._failed: set[str] = set()
        self._tasks: dict[str, asyncio.Task[None]] = {}

    @staticmethod
    def _sources() -> dict[str, tuple[str, object]]:
        raise NotImplementedError

    def _start_due_refreshes(self, now: datetime) -> list[asyncio.Task[None]]:
        started: list[asyncio.Task[None]] = []
        for name, (url, parser) in self._sources().items():
            task = self._tasks.get(name)
            if task is not None and not task.done():
                continue
            retry_after = FAILURE_RETRY_AFTER if name in self._failed else REFRESH_AFTER
            if name in self._checked and now - self._checked[name] < retry_after:
                continue
            # One bounded in-flight request per source, with no lock around I/O.
            task = asyncio.create_task(self._fetch(name, url, parser), name=f"public-offer-refresh-{name}")
            self._tasks[name] = task
            started.append(task)
        return started

    async def _fetch(self, source: str, url: str, parser: object) -> None:
        try:
            response = await shared_http_client.request("GET", url, attempts=1, timeout=6.0,
                                                        headers={"Accept": "text/html"})
            response.raise_for_status()
            if len(response.content) > 2_000_000:
                raise ValueError("source_too_large")
            now = datetime.now(UTC)
            offers = parser(response.content.decode("utf-8", errors="replace"), now)
            if not offers:
                raise ValueError("no_valid_product_rows")
            self._offers[source] = offers
            self._failed.discard(source)
            logger.info("public_offer_source_refresh source=%s status=ok offers=%d", source, len(offers))
        except Exception as exc:
            self._failed.add(source)
            logger.warning("public_offer_source_refresh source=%s status=failed category=%s", source, type(exc).__name__)
        finally:
            self._checked[source] = datetime.now(UTC)

    async def offers(self) -> MortgageOffersResponse:
        started = self._start_due_refreshes(datetime.now(UTC))
        # A cold instance has no usable last-good data. Wait once for its first
        # bounded fetch; all concurrent callers share the same per-source tasks.
        if not self._offers:
            await asyncio.gather(*(task for task in self._tasks.values() if not task.done()))
        elif started:
            logger.info("public_offer_refresh_scheduled sources=%s", ",".join(task.get_name() for task in started))
        now = datetime.now(UTC)
        states: dict[str, Literal["current", "stale", "unavailable"]] = {}
        result: list[MortgageOffer] = []
        for name in self._sources():
            rows = self._offers.get(name, [])
            age = now - rows[0].fetched_at if rows else None
            status: Literal["current", "stale", "unavailable"] = (
                "unavailable" if age is None or age > EXPIRE_AFTER else
                "stale" if age > REFRESH_AFTER or name in self._failed else "current"
            )
            states[name] = status
            if status != "unavailable":
                result.extend(row.model_copy(update={"status": status}) for row in rows)
        details = {}
        for name, (url, _) in self._sources().items():
            rows = self._offers.get(name, [])
            task = self._tasks.get(name)
            details[name] = OfferSourceDetail(
                institution=rows[0].institution if rows else self.source_labels.get(name, urlsplit(url).hostname or "Source"),
                source_url=url, checked_at=self._checked.get(name),
                verified_at=rows[0].fetched_at if rows else None,
                refresh_in_progress=task is not None and not task.done(),
            )
        return self.response_model(offers=result, sources=states, source_details=details)


class MortgageOfferService(PublicOfferService):
    @staticmethod
    def _sources() -> dict[str, tuple[str, object]]:
        return {
            "rbc": (RBC_URL, parse_rbc),
            "desjardins": (DESJARDINS_URL, parse_desjardins),
            "bmo": (BMO_URL, parse_bmo),
        }


mortgage_offer_service = MortgageOfferService()
