"""Public product connectors. Facts are parsed from named official products only."""
from datetime import datetime
from html.parser import HTMLParser
from typing import Literal
import re
from pydantic import BaseModel, Field
from app.services.mortgage_offers import OfferSourceDetail, PublicOfferService

EQ_RATES = "https://www.eqbank.ca/rates"
SIMPLII_CHEQUING = "https://www.simplii.com/en/bank-accounts/no-fee-chequing.html"

TANGERINE_CHEQUING = "https://www.tangerine.ca/en/personal/spend/chequing-account"

class BankProduct(BaseModel):
    id: str
    institution: str
    name: str
    categories: list[Literal["chequing", "savings"]]
    monthly_fee: float | None = Field(default=None, ge=0, le=1000)
    annual_rate: float | None = Field(default=None, ge=0, lt=30)
    transactions: int | None = None
    unlimited_transactions: bool | None = None
    branch_service: bool | None = None
    conditions_fr: str
    conditions_en: str
    source_url: str
    fetched_at: datetime
    status: Literal["current", "stale"] = "current"
    pricing: Literal["published", "quote"] = "published"
    excluded_provinces: list[str] = Field(default_factory=list)
    eligibility_source_url: str | None = None

class BankProductsResponse(BaseModel):
    offers: list[BankProduct]
    sources: dict[str, Literal["current", "stale", "unavailable"]]
    source_details: dict[str, OfferSourceDetail] = Field(default_factory=dict)

class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = 0
        self.parts = []
    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}: self.hidden += 1
    def handle_endtag(self, tag):
        if tag in {"script", "style"}: self.hidden = max(0, self.hidden - 1)
    def handle_data(self, value):
        if not self.hidden: self.parts.append(value)

def visible_text(html: str) -> str:
    parser = VisibleText()
    parser.feed(html)
    return " ".join(" ".join(parser.parts).split())

def parse_eq(html: str, checked: datetime) -> list[BankProduct]:
    text = visible_text(html)
    match = re.search(r"Personal Account Base rate:\s*(\d{1,2}(?:\.\d{1,3})?)\s*%", text)
    if not match or not 0 <= float(match[1]) < 30: return []
    return [BankProduct(id="eq-personal", institution="EQ Bank", name="Personal Account",
        categories=["chequing", "savings"], annual_rate=float(match[1]), branch_service=False,
        conditions_fr="Taux de base seulement, variable. Bonus de dépôt direct exclu. Frais, transactions et admissibilité à confirmer.",
        conditions_en="Variable base rate only. Direct-deposit bonus excluded. Fees, transactions and eligibility require confirmation.",
        source_url=EQ_RATES, fetched_at=checked)]

def parse_tangerine_chequing(html: str, checked: datetime) -> list[BankProduct]:
    text = visible_text(html)
    if "Chequing Account" not in text or not re.search(r"(?:With no monthly fees|no monthly fee for your Tangerine Chequing Account)", text, re.I): return []
    return [BankProduct(id="tangerine-chequing", institution="Tangerine", name="Chequing Account",
        categories=["chequing"], monthly_fee=0, branch_service=False,
        conditions_fr="Frais mensuels nuls. Opérations spéciales, change, découvert et admissibilité à vérifier. Promotion de bienvenue exclue.",
        conditions_en="No monthly fee. Check special transactions, FX, overdraft and eligibility. Welcome promotion excluded.",
        source_url=TANGERINE_CHEQUING, fetched_at=checked)]

def parse_simplii_chequing(html: str, checked: datetime) -> list[BankProduct]:
    text = visible_text(html)
    # Require the named product and its fee section, never a welcome bonus.
    if not re.search(r"With a no-fee chequing account, you get free daily banking", text, re.I):
        return []
    if not re.search(r"Benefits and features Free daily banking Skip the monthly fees", text):
        return []
    return [BankProduct(id="simplii-chequing", institution="Simplii Financial", name="No Fee Chequing Account",
        categories=["chequing"], monthly_fee=0,
        unlimited_transactions=True if "Enjoy unlimited debit purchases, bill payments and withdrawals" in text else None,
        branch_service=False, excluded_provinces=["QC"], eligibility_source_url="https://www.simplii.com/en/faq.html",
        conditions_fr="Sans frais mensuels. Service en ligne, non offert aux résidents du Québec. Frais spéciaux et découvert exclus ; taux créditeur non récupérable. Prime de bienvenue exclue.",
        conditions_en="No monthly fee. Online banking, unavailable to Quebec residents. Special fees and overdraft excluded; credit interest rate not retrievable. Welcome bonus excluded.",
        source_url=SIMPLII_CHEQUING, fetched_at=checked)]


class BankProductService(PublicOfferService):
    response_model = BankProductsResponse
    source_labels = {"eq_savings": "EQ Bank", "tangerine_chequing": "Tangerine", "simplii_chequing": "Simplii Financial"}
    @staticmethod
    def _sources():
        return {"eq_savings": (EQ_RATES, parse_eq), "tangerine_chequing": (TANGERINE_CHEQUING, parse_tangerine_chequing), "simplii_chequing": (SIMPLII_CHEQUING, parse_simplii_chequing)}

bank_product_service = BankProductService()
