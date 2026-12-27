from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


IpoInstrumentType = Literal["company", "etf", "cdr", "fund", "other"]
IpoPriceStatus = Literal[
    "final", "range", "reference", "not_published", "pending", "unavailable", "not_checked",
]


class IpoItem(BaseModel):
    id: str
    event_date: datetime | None = None
    company: str
    symbol: str = ""
    symbols: list[str] = Field(default_factory=list)
    exchange: str = ""
    country: Literal["Canada", "États-Unis"]
    event_type: str
    status: Literal[
        "Cotée", "Dossier déposé", "À venir",
        "Reportée", "Retirée", "À confirmer",
    ]
    instrument_type: IpoInstrumentType
    instrument_label: str
    source_name: str
    source_url: str
    official: bool = True
    confidence_score: int = Field(ge=0, le=100)
    focus_available: bool = False
    offer_price: float | None = None
    offer_price_low: float | None = None
    offer_price_high: float | None = None
    offer_currency: str = ""
    offer_price_status: IpoPriceStatus = "not_published"
    offer_price_label: str = "Prix non publié"
    price_source_url: str | None = None
    price_verified_at: datetime | None = None


class IpoSourceStatus(BaseModel):
    verified_at: datetime | None = None
    stale: bool = False
    pending: int = 0
    priced: int = 0
    price_errors: int = 0
    source: str
    status: Literal["available", "partial", "unavailable"]
    count: int = Field(ge=0)
    detail: str | None = None
    url: str


class IpoSummary(BaseModel):
    total: int = Field(ge=0)
    canada: int = Field(ge=0)
    united_states: int = Field(ge=0)
    companies: int = Field(ge=0)
    newly_listed: int = Field(ge=0)
    regulatory_filings: int = Field(ge=0)


class IpoSnapshot(BaseModel):
    prices_pending: int = 0
    items: list[IpoItem] = Field(default_factory=list)
    total_available: int | None = None
    summary: IpoSummary
    sources: list[IpoSourceStatus] = Field(default_factory=list)
    generated_at: datetime
    refresh_after_seconds: int = 1800
    message: str | None = None


InsiderTransactionType = Literal[
    "buy", "sell", "grant", "exercise", "tax", "other",
]
InsiderCurrencySource = Literal[
    "source", "verified", "inferred", "unknown",
]
InsiderPriceType = Literal[
    "market", "exercise", "grant", "conversion", "private", "unknown",
]
InsiderClassificationSource = Literal[
    "regulatory_code", "provider_code", "inferred_change", "unknown",
]
InsiderPriceValidation = Literal[
    "verified", "plausible", "outside_market_range", "not_applicable", "unavailable",
]


class InsiderMarketPriceRange(BaseModel):
    listing: str
    currency: str
    low: float
    high: float


class InsiderTrade(BaseModel):
    id: str
    ticker: str
    company: str
    market: Literal["Canada", "États-Unis"]
    insider_name: str
    role: str = ""
    transaction_type: InsiderTransactionType
    transaction_label: str
    transaction_code: str = ""
    trade_date: date | None = None
    filing_date: date | None = None
    shares: float | None = None
    price: float | None = None
    price_currency: str | None = None
    value_currency: str | None = None
    currency_source: InsiderCurrencySource = "unknown"
    price_type: InsiderPriceType = "unknown"
    classification_source: InsiderClassificationSource = "unknown"
    price_validation: InsiderPriceValidation = "unavailable"
    price_validation_detail: str | None = None
    market_price_ranges: list[InsiderMarketPriceRange] = Field(default_factory=list)
    value: float | None = None
    holdings_after: float | None = None
    ownership: str = ""
    unusual: bool = False
    source_name: str
    source_url: str
    official_verification_url: str
    official_source: bool = False
    regulatory_source_name: str | None = None


class InsiderSummary(BaseModel):
    transactions: int = Field(ge=0)
    companies: int = Field(ge=0)
    buys: int = Field(ge=0)
    sells: int = Field(ge=0)
    grants_and_exercises: int = Field(ge=0)
    buy_value: float | None = 0
    sell_value: float | None = 0
    net_value: float | None = 0
    buy_value_currency: str | None = None
    sell_value_currency: str | None = None
    net_value_currency: str | None = None
    buy_ratio_percent: float = Field(ge=0, le=100)
    unusual_transactions: int = Field(ge=0)


class InsiderSourceStatus(BaseModel):
    source: str
    status: Literal["available", "partial", "unavailable"]
    count: int = Field(ge=0)
    detail: str | None = None
    url: str


class InsiderSnapshot(BaseModel):
    trades: list[InsiderTrade] = Field(default_factory=list)
    summary: InsiderSummary
    sources: list[InsiderSourceStatus] = Field(default_factory=list)
    market: Literal["Canada", "États-Unis"]
    requested_ticker: str | None = None
    scanned_symbols: int = Field(ge=0)
    generated_at: datetime
    refresh_after_seconds: int = 900
    message: str | None = None
