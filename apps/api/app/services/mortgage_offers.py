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

from pydantic import BaseModel, Field

from app.core.resilience import shared_http_client

logger = logging.getLogger(__name__)

RBC_URL = "https://www.rbcroyalbank.com/mortgages/mortgage-rates.html"
DESJARDINS_URL = "https://www.desjardins.com/fr/hypotheque/taux-hypothecaires.html"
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
    source_url: str
    fetched_at: datetime
    status: Literal["current", "stale"] = "current"


class MortgageOffersResponse(BaseModel):
    offers: list[MortgageOffer]
    sources: dict[str, Literal["current", "stale", "unavailable"]]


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
            source_url=RBC_URL, fetched_at=fetched_at,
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


class MortgageOfferService:
    def __init__(self) -> None:
        self._offers: dict[str, list[MortgageOffer]] = {}
        self._checked: dict[str, datetime] = {}
        self._failed: set[str] = set()
        self._lock = asyncio.Lock()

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
            logger.info("mortgage_source_refresh source=%s status=ok offers=%d", source, len(offers))
        except Exception as exc:
            self._failed.add(source)
            logger.warning("mortgage_source_refresh source=%s status=failed category=%s", source, type(exc).__name__)
        finally:
            self._checked[source] = datetime.now(UTC)

    async def offers(self) -> MortgageOffersResponse:
        async with self._lock:
            now = datetime.now(UTC)
            sources = {"rbc": (RBC_URL, parse_rbc), "desjardins": (DESJARDINS_URL, parse_desjardins)}
            due = [(name, url, parser) for name, (url, parser) in sources.items()
                   if name not in self._checked or now - self._checked[name] >= (FAILURE_RETRY_AFTER if name in self._failed else REFRESH_AFTER)]
            if due:
                await asyncio.gather(*(self._fetch(name, url, parser) for name, url, parser in due))
            now = datetime.now(UTC)
            states: dict[str, Literal["current", "stale", "unavailable"]] = {}
            result: list[MortgageOffer] = []
            for name in sources:
                rows = self._offers.get(name, [])
                age = now - rows[0].fetched_at if rows else None
                status: Literal["current", "stale", "unavailable"] = (
                    "unavailable" if age is None or age > EXPIRE_AFTER else
                    "stale" if age > REFRESH_AFTER or name in self._failed else "current"
                )
                states[name] = status
                if status != "unavailable":
                    result.extend(row.model_copy(update={"status": status}) for row in rows)
            return MortgageOffersResponse(offers=result, sources=states)


mortgage_offer_service = MortgageOfferService()
