"""Small, extensible adapters for sector facts with explicit provenance."""

from __future__ import annotations

import re
from datetime import UTC, datetime

from app.schemas.fundamentals import FinancialSource, FundamentalSnapshot, SectorMetric


BANK_KEYS = {
    "cet1": ("CET1", "%"),
    "pcl": ("Provisions pour pertes sur créances (PCL)", "millions, devise du rapport"),
    "roe": ("ROE publié", "%"),
    "efficiency_ratio": ("Ratio d'efficience", "%"),
    "impaired_loans": ("Prêts douteux bruts", "millions, devise du rapport"),
    "nim": ("Marge nette d'intérêts", "%"),
    "loans_to_deposits": ("Prêts / dépôts", "%"),
    "dividend_payout": ("Taux de distribution publié", "%"),
    "loans": ("Prêts bruts", "millions, devise du rapport"),
}

# A sector fact is extracted only from an explicit label and unit on one short
# document line. The publication date is retained as filed_at, not misstated as
# the financial period end. The registry can grow without changing clients.
SECTOR_KEYS: dict[str, dict[str, tuple[str, str, str]]] = {
    "mining": {
        "gold_production": ("Production d'or", "Gold production", "oz"),
        "gold_aisc": ("Coût de maintien tout compris", "Gold AISC", "USD/oz"),
        "gold_reserves": ("Réserves d'or prouvées et probables", "Proven and probable gold reserves", "million oz"),
    },
    "real_estate": {
        "ffo_per_unit": ("FFO par part", "FFO per unit", "report currency/unit"),
        "affo_per_unit": ("AFFO par part", "AFFO per unit", "report currency/unit"),
        "occupancy": ("Taux d'occupation", "Occupancy", "%"),
        "lease_term": ("Durée résiduelle moyenne pondérée des baux", "Weighted average remaining lease term", "years"),
    },
    "insurance": {
        "premiums": ("Primes brutes souscrites", "Gross written premiums", "million, report currency"),
        "solvency_ratio": ("Ratio de solvabilité", "Solvency ratio", "%"),
        "combined_ratio": ("Ratio combiné", "Combined ratio", "%"),
        "loss_ratio": ("Ratio de sinistralité", "Loss ratio", "%"),
    },
    "technology": {
        "monthly_recurring_revenue": ("Revenus mensuels récurrents", "Monthly recurring revenue", "million, report currency"),
        "annual_recurring_revenue": ("Revenus annuels récurrents", "Annual recurring revenue", "million, report currency"),
        "net_revenue_retention": ("Rétention nette des revenus", "Net revenue retention", "%"),
    },
    "industrial": {
        "order_backlog": ("Carnet de commandes", "Order backlog", "million, report currency"),
    },
    "oil_gas": {
        "production_boe": ("Production moyenne d’hydrocarbures", "Average oil and gas production", "boe/d"),
        "reserves_boe": ("Réserves prouvées et probables", "Proven and probable reserves", "million boe"),
        "cost_per_boe": ("Coût d’exploitation par baril équivalent", "Operating cost per barrel of oil equivalent", "report currency/boe"),
    },
    "telecom": {
        "arpu": ("Revenu moyen par utilisateur", "Average revenue per user", "report currency/user"),
        "churn": ("Taux de désabonnement", "Subscriber churn", "%"),
        "subscribers": ("Nombre d’abonnés", "Subscriber count", "subscribers"),
    },
    "airline": {
        "load_factor": ("Coefficient d’occupation des sièges", "Passenger load factor", "%"),
        "rasm": ("Revenu par siège-mille offert", "Revenue per available seat mile", "cents/ASM"),
        "casm": ("Coût par siège-mille offert", "Cost per available seat mile", "cents/ASM"),
    },
    "retail": {
        "same_store": ("Variation des ventes comparables", "Comparable sales change", "%"),
        "stores": ("Nombre de magasins", "Number of stores", "stores"),
        "inventory_turnover": ("Rotation des stocks", "Inventory turnover", "×"),
    },
    "utility": {
        "rate_base": ("Base tarifaire réglementée", "Regulated rate base", "million, report currency"),
        "capital_investment": ("Investissements en immobilisations", "Capital investments", "million, report currency"),
        "debt_to_capital": ("Dette sur capital total", "Debt to total capital", "%"),
    },
}

_SECTOR_PATTERNS = {
    "gold_production": r"(?:Gold production)\s*[:|–-]?\s*([\d,]+)\s*(?:ounces|oz)\b",
    "gold_aisc": r"(?:All.in sustaining costs?|AISC)\s*[:|–-]?\s*(?:US\$|USD\s*)\s*([\d,]+(?:\.\d+)?)\s*(?:per|/)\s*(?:ounce|oz)\b",
    "gold_reserves": r"(?:Proven and probable gold reserves)\s*[:|–-]?\s*([\d,]+(?:\.\d+)?)\s*million\s*(?:ounces|oz)\b",
    "ffo_per_unit": r"^\s*(?:Funds from operations|FFO)\s+per\s+(?:unit|share)\s*[:|–-]?\s*\$([\d,]+(?:\.\d+)?)\b",
    "affo_per_unit": r"^\s*(?:Adjusted funds from operations|AFFO)\s+per\s+(?:unit|share)\s*[:|–-]?\s*\$([\d,]+(?:\.\d+)?)\b",
    "occupancy": r"(?:Occupancy|Occupancy rate)\s*[:|–-]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    "solvency_ratio": r"(?:Solvency ratio|LICAT ratio)\s*[:|–-]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    "combined_ratio": r"(?:Combined ratio)\s*[:|–-]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    "loss_ratio": r"(?:Loss ratio)\s*[:|–-]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    "annual_recurring_revenue": r"(?:Annual recurring revenue|ARR)\s*[:|–-]?\s*\$([\d,]+(?:\.\d+)?)\s*million\b",
    "net_revenue_retention": r"(?:Net revenue retention|NRR)\s*[:|–-]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    "order_backlog": r"(?:Order backlog|Backlog of orders)\s*[:|–-]?\s*\$([\d,]+(?:\.\d+)?)\s*million\b",
    "premiums": r"(?:Gross (?:written premiums|premiums written)|Primes brutes souscrites)\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*millions?\b",
    "lease_term": r"(?:Weighted average remaining lease term|WALE)\s*[:|]?\s*(\d+(?:\.\d+)?)\s*(?:years?|ans)\b",
    "monthly_recurring_revenue": r"(?:Monthly recurring revenue|MRR)\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*million\b",
    "production_boe": r"(?:Average (?:daily )?(?:oil and gas )?production|Production moyenne)\s*[:|]?\s*([\d,]+)\s*(?:boe/d(?:ay)?|bep/j)\b",
    "reserves_boe": r"Proven and probable reserves\s*[:|]?\s*([\d,]+(?:\.\d+)?)\s*(?:million boe|MMboe)\b",
    "cost_per_boe": r"Operating costs?\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*(?:per |/)boe\b",
    "arpu": r"\b(?:ARPU|Average revenue per user)\s*[:|]?\s*\$(\d+(?:\.\d+)?)\b",
    "churn": r"(?:Subscriber churn|Churn rate|Taux de désabonnement)\s*[:|]?\s*(\d+(?:\.\d+)?)\s*%",
    "subscribers": r"(?:Total subscribers|Nombre d’abonnés)\s*[:|]?\s*([\d,]+)(?![\d,.]|\s*(?:million|thousand|M\b))",
    "load_factor": r"(?:Passenger load factor|Load factor|Coefficient d’occupation)\s*[:|]?\s*(\d+(?:\.\d+)?)\s*%",
    "rasm": r"\b(?:RASM|Revenue per available seat mile)\s*[:|]?\s*(\d+(?:\.\d+)?)\s*(?:cents\b|¢)",
    "casm": r"\b(?:CASM|Cost per available seat mile)\s*[:|]?\s*(\d+(?:\.\d+)?)\s*(?:cents\b|¢)",
    "same_store": r"(?:Same[- ]store|Comparable) sales (?:growth|change)\s*[:|]?\s*([+\-−]?\d+(?:\.\d+)?)\s*%",
    "stores": r"(?:Number of stores|Total stores|Nombre de magasins)\s*[:|]?\s*([\d,]+)(?![\d,.])",
    "inventory_turnover": r"Inventory turnover\s*[:|]?\s*(\d+(?:\.\d+)?)\s*(?:times\b|x\b|×)",
    "rate_base": r"(?:Regulated )?rate base\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*million\b",
    "capital_investment": r"Capital investments?\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*million\b",
    "debt_to_capital": r"Debt[- ]to[- ]total[- ]capital(?: ratio)?\s*[:|]?\s*(\d+(?:\.\d+)?)\s*%",
}

# Match only an explicit label and a value on the same short line. A document's
# own date and URL accompany each extracted value. Ambiguous tables are omitted.
_BANK_PATTERNS = {
    "cet1": r"(?:Common Equity Tier 1|CET1)(?:\s+(?:capital\s+)?ratio)?\s*[:|–-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%",
    "roe": r"(?:Return on (?:common )?equity|ROE)\s*[:|–-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%",
    "efficiency_ratio": r"(?:Efficiency ratio)\s*[:|–-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%",
    "nim": r"(?:Net interest margin|NIM)\s*[:|–-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%",
    "loans_to_deposits": r"(?:Loans.to.deposits? ratio)\s*[:|–-]?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%",
    "dividend_payout": r"(?:Dividend payout ratio)\s*[:|–-]?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%",
    "pcl": r"(?:Provision for credit losses|PCL)\s*[:|–-]?\s*\$?([\d,]+(?:\.\d{1,2})?)\s*(?:million|millions|M)\b",
    "impaired_loans": r"(?:Gross impaired loans)\s*[:|–-]?\s*\$?([\d,]+(?:\.\d{1,2})?)\s*(?:million|millions|M)\b",
    "loans": r"(?:Gross loans|Prêts bruts)\s*[:|]?\s*\$([\d,]+(?:\.\d+)?)\s*millions?\b",
}


def is_bank(snapshot: FundamentalSnapshot) -> bool:
    context = f"{snapshot.sector or ''} {snapshot.industry or ''}".casefold()
    return any(word in context for word in ("bank", "banque"))


def select_sector_metrics(snapshot: FundamentalSnapshot) -> list[SectorMetric]:
    if not is_bank(snapshot):
        return []
    return [metric for metric in snapshot.sector_metrics
            if metric.key in BANK_KEYS and metric.source.confidence == "official"
            and metric.source.source_type in {"sec_edgar_xbrl", "issuer_official_normalized", "issuer_official_document"}]


def extract_official_bank_metrics(text: str, *, source_url: str, source_name: str,
                                  filed_at: datetime | None) -> list[SectorMetric]:
    """Conservative extraction of labelled bank ratios from issuer text."""
    if not source_url.startswith("https://"):
        return []
    source = FinancialSource(source_type="issuer_official_document", source_name=source_name,
                             source_url=source_url, filed_at=filed_at, confidence="official")
    return _extract(text, source, _BANK_PATTERNS, BANK_KEYS)


_PERIOD = re.compile(
    r"\b(quarter|year|trimestre|exercice) (?:ended|clos le|terminé le) (\d{4}-\d{2}-\d{2})\b", re.I
)


def _extract(text: str, source: FinancialSource, patterns: dict[str, str],
             registry: dict[str, tuple[str, str]]) -> list[SectorMetric]:
    """Accept one unambiguous number and unit. Never substitute the filing date."""
    lines = [line for line in text.splitlines()[:10000] if len(line) <= 220]
    found: list[SectorMetric] = []
    for key, (label, unit) in registry.items():
        pattern = re.compile(patterns[key], re.I)
        matches = [(line, match) for line in lines for match in pattern.finditer(line)]
        if len(matches) != 1:
            continue
        line, match = matches[0]
        raw = match.group(1).replace("−", "-")
        if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", raw):
            continue
        if re.search(r"\d", _PERIOD.sub("", line[match.end():])):
            continue  # Adjacent table columns or a comparative figure.
        if re.search(r"\b(?:forecast|target|guidance|expected|projected|prévision|objectif)\b", line, re.I):
            continue
        value = float(raw.replace(",", ""))
        upper = (100 if key in {"load_factor", "occupancy", "churn", "debt_to_capital"} else
                 1_000 if unit == "%" else 1_000_000_000)
        if not (-100 if key == "same_store" else 0) <= value <= upper:
            continue
        dates = _PERIOD.findall(line)
        end = frequency = None
        if len(dates) == 1:
            try:
                end = datetime.fromisoformat(dates[0][1]).replace(tzinfo=UTC)
            except ValueError:
                continue
            if source.filed_at and end.date() > source.filed_at.date():
                continue
            frequency = "quarterly" if dates[0][0].lower() in {"quarter", "trimestre"} else "annual"
        found.append(SectorMetric(key=key, label=label, value=value, unit=unit,
                                  source=source, period_end=end, period_type=frequency))
    return found


def extract_official_sector_metrics(text: str, *, family: str, source_url: str,
                                    source_name: str, filed_at: datetime | None) -> list[SectorMetric]:
    if family == "bank":
        return extract_official_bank_metrics(text, source_url=source_url, source_name=source_name, filed_at=filed_at)
    if family not in SECTOR_KEYS or not source_url.startswith("https://"):
        return []
    source = FinancialSource(source_type="issuer_official_document", source_name=source_name,
                             source_url=source_url, filed_at=filed_at, confidence="official")
    return _extract(text, source, _SECTOR_PATTERNS, {
        key: (fr, unit) for key, (fr, _, unit) in SECTOR_KEYS[family].items()
    })
