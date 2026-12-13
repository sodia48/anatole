"""Category-specific public facts; quotes and unparsed prices remain explicit."""

from datetime import datetime
import re
from typing import Literal

from pydantic import BaseModel, Field

from app.services.bank_products import EQ_RATES, visible_text
from app.services.mortgage_offers import OfferSourceDetail, PublicOfferService

TANGERINE_CARD = "https://www.tangerine.ca/en/personal/spend/credit-cards/money-back-credit-card"
TD_CARD = "https://www.td.com/ca/en/personal-banking/products/credit-cards/cash-back/cash-back-visa-card"
SIMPLII_LINE = "https://www.simplii.com/en/rates/personal-line-of-credit-rates.html"
SIMPLII_LOAN = "https://www.simplii.com/en/rates/loan-rates.html"
ProductCategory = Literal["credit_card", "gic", "credit_line", "personal_loan"]


class PublishedProduct(BaseModel):
    id: str
    category: ProductCategory
    institution: str
    name: str
    annual_fee: float | None = Field(default=None, ge=0, le=10000)
    annual_rate: float | None = Field(default=None, ge=0, lt=60)
    term_months: int | None = Field(default=None, gt=0, le=120)
    conditions_fr: str
    conditions_en: str
    source_url: str
    fetched_at: datetime
    status: Literal["current", "stale"] = "current"
    pricing: Literal["published", "quote"] = "published"
    excluded_provinces: list[str] = Field(default_factory=list)
    eligibility_source_url: str | None = None


class PublishedProductsResponse(BaseModel):
    offers: list[PublishedProduct]
    sources: dict[str, Literal["current", "stale", "unavailable"]]
    source_details: dict[str, OfferSourceDetail] = Field(default_factory=dict)


def has_heading(html: str, label: str) -> bool:
    return any(visible_text(heading) == label for heading in re.findall(r"<h1\b[^>]*>(.*?)</h1>", html, re.I | re.S))


def parse_card(html: str, checked: datetime, *, institution: str) -> list[PublishedProduct]:
    tangerine = institution == "Tangerine"
    heading = "Money-Back Credit Card" if tangerine else "TD Cash Back Visa* Card"
    if not has_heading(html, heading):
        return []
    text = visible_text(html)
    # The complete adjacent fee/purchase/cash-advance tuple excludes navigation,
    # welcome bonuses, penalty APRs and unrelated card recommendations.
    pattern = (r"\$(\d+(?:\.\d+)?) Annual Fee (\d{1,2}(?:\.\d+)?)% Purchase Interest Rate \d{1,2}(?:\.\d+)?% Cash Advance Interest Rate"
               if tangerine else r"Annual Fee \$(\d+(?:\.\d+)?) Interest: Purchases (\d{1,2}(?:\.\d+)?)% Interest: Cash Advances \d{1,2}(?:\.\d+)?%")
    values = set(re.findall(pattern, text))
    if len(values) != 1:
        return []
    fee, rate = map(float, next(iter(values)))
    if not (0 <= fee <= 10000 and 0 <= rate < 60):
        return []
    return [PublishedProduct(
        id="tangerine-money-back" if tangerine else "td-cash-back-visa",
        category="credit_card", institution=institution, name=heading,
        annual_fee=fee, annual_rate=rate,
        conditions_fr="Taux d'achat standard et frais annuels publiés. Crédit soumis à approbation. Remises, assurances, frais spéciaux, transferts et promotions exclus du calcul ; conditions d'admissibilité à confirmer.",
        conditions_en="Published standard purchase rate and annual fee. Subject to credit approval. Rewards, insurance, special fees, transfers and promotions excluded from estimates; confirm eligibility requirements.",
        source_url=TANGERINE_CARD if tangerine else TD_CARD, fetched_at=checked,
    )]


def parse_tangerine_card(html: str, checked: datetime) -> list[PublishedProduct]:
    return parse_card(html, checked, institution="Tangerine")


def parse_td_card(html: str, checked: datetime) -> list[PublishedProduct]:
    return parse_card(html, checked, institution="TD")


def parse_eq_gics(html: str, checked: datetime) -> list[PublishedProduct]:
    text = visible_text(html)
    section = re.search(r"Most popular GIC terms \(1 to 5 years\) Non-registered Term Rate \d?\s*(.+?)Most popular GIC terms \(1 to 5 years\) Registered", text)
    if not section or "EQ Bank GICs are non-redeemable" not in text:
        return []
    result = []
    for years in range(1, 6):
        rates = set(re.findall(rf"(?<!\d){years} Year\s+(\d{{1,2}}(?:\.\d{{1,3}})?)%", section[1]))
        if len(rates) != 1:
            continue
        rate = float(next(iter(rates)))
        if not 0 <= rate < 30:
            continue
        result.append(PublishedProduct(
            id=f"eq-gic-{years * 12}", category="gic", institution="EQ Bank",
            name=f"EQ Bank GIC — {years} {'year' if years == 1 else 'years'}",
            annual_rate=rate, term_months=years * 12,
            conditions_fr="CPG non enregistré, non rachetable. Capital immobilisé pour la durée choisie. Taux annuel publié ; minimum, admissibilité, paiement ou capitalisation des intérêts et protection des dépôts à confirmer. Aucun avantage fiscal présumé.",
            conditions_en="Non-registered, non-redeemable GIC. Capital locked for the selected term. Published annual rate; confirm minimum, eligibility, interest payment/compounding and deposit protection. No assumed tax benefit.",
            source_url=EQ_RATES, fetched_at=checked,
        ))
    return result


def parse_simplii_quote(html: str, checked: datetime, *, category: ProductCategory) -> list[PublishedProduct]:
    text = visible_text(html)
    marker = ("personal line of credit rate is based on prime plus a percentage determined at the time of credit approval"
              if category == "credit_line" else "Your rate will depend on your credit position")
    product_marker = "Personal Line of Credit" if category == "credit_line" else "Fixed Rate Loans"
    if marker.lower() not in text.lower() or product_marker not in text:
        return []
    return [PublishedProduct(
        id=f"simplii-{category}", category=category, institution="Simplii Financial",
        name="Personal Line of Credit" if category == "credit_line" else "Personal Loan",
        pricing="quote", excluded_provinces=["QC"], eligibility_source_url="https://www.simplii.com/en/faq.html",
        conditions_fr="Tarif personnalisé sur soumission, selon le dossier de crédit et l'approbation. Non disponible au Québec selon la FAQ officielle vérifiée le 4 décembre 2026. Aucun taux personnel chiffré publié. Frais et modalités à confirmer ; aucun coût ni score calculé.",
        conditions_en="Personalized quote, based on credit standing and approval. Unavailable in Quebec per the official FAQ checked December 4, 2026. No published numeric personal rate. Confirm fees and terms; no estimated cost or score.",
        source_url=SIMPLII_LINE if category == "credit_line" else SIMPLII_LOAN, fetched_at=checked,
    )]


def parse_simplii_line(html: str, checked: datetime) -> list[PublishedProduct]:
    return parse_simplii_quote(html, checked, category="credit_line")


def parse_simplii_loan(html: str, checked: datetime) -> list[PublishedProduct]:
    return parse_simplii_quote(html, checked, category="personal_loan")


class PublishedProductService(PublicOfferService):
    response_model = PublishedProductsResponse
    source_labels = {"tangerine_card": "Tangerine", "td_card": "TD", "eq_gic": "EQ Bank", "simplii_line": "Simplii Financial", "simplii_loan": "Simplii Financial"}

    def __init__(self, sources):
        super().__init__()
        self.sources = sources

    def _sources(self):
        return self.sources


published_product_services = {
    "credit_card": PublishedProductService({"tangerine_card": (TANGERINE_CARD, parse_tangerine_card), "td_card": (TD_CARD, parse_td_card)}),
    "gic": PublishedProductService({"eq_gic": (EQ_RATES, parse_eq_gics)}),
    "credit_line": PublishedProductService({"simplii_line": (SIMPLII_LINE, parse_simplii_line)}),
    "personal_loan": PublishedProductService({"simplii_loan": (SIMPLII_LOAN, parse_simplii_loan)}),
}
