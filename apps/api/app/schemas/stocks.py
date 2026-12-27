from datetime import date, datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field


class FxObservation(BaseModel, frozen=True):
    """Evidence for a CAD valuation, preserving a date-only reference as a date.

    rate_to_cad is normalized to one major unit even for an inverse pair.
    The quote multiplier is rate_to_cad * unit_scale (0.01 for GBp).
    checked_at is the original lookup, not the last read from the cache.
    """

    source: Literal["Yahoo", "BoC"]
    kind: Literal["spot", "close", "reference"]
    pair: str = Field(max_length=12)
    inverse: bool = False
    rate_to_cad: float = Field(gt=0, allow_inf_nan=False)
    unit: str = Field(max_length=4)
    unit_scale: float = Field(default=1, gt=0, allow_inf_nan=False)
    as_of: date | datetime
    checked_at: AwareDatetime
    fallback: bool = False
    freshness: Literal["fresh", "delayed", "stale", "unknown"] = "unknown"
    eligible: bool = False


class Observation(BaseModel):
    fx: FxObservation | None = None
    availability: Literal["unknown", "unavailable", "available"]
    freshness: Literal["fresh", "delayed", "stale", "unknown"] = "unknown"
    as_of: datetime | None = None
    checked_at: datetime
    provenance: Literal["official", "provider", "derived", "estimate", "demo"]
    currency: str | None = Field(default=None, max_length=16)
    fallback: bool = False
    session: Literal["open", "closed", "unknown"] = "unknown"
    reason: Literal[
        "missing_currency", "missing_exchange", "market_conflict", "fx_unavailable",
        "fx_indicative", "cache_fallback", "demo", "history", "missing_volume", "source_unavailable",
    ] | None = None


class Quote(BaseModel):
    # Internal session guard only. Never change the public quote payload.
    instrument_type: str | None = Field(default=None, exclude=True)
    ticker: str
    symbol: str
    name: str
    exchange: str
    currency: str
    native_currency: str | None = None
    fx_rate_to_cad: float | None = None
    price: float
    previous_close: float
    change: float
    change_percent: float
    day_high: float
    day_low: float
    volume: int | None
    native_price: float | None = None
    quality: Observation | None = None
    timestamp: datetime
    source: str
    delayed: bool = True


class Candle(BaseModel):
    fallback: bool = Field(default=False, exclude=True)
    time: int = Field(description="Unix timestamp in seconds")
    open: float
    high: float
    low: float
    close: float
    volume: int


class HistoryResponse(BaseModel):
    ticker: str
    range: str
    interval: str
    candles: list[Candle]


class Technicals(BaseModel):
    rsi_14: float | None = None
    macd: float | None = None
    macd_signal: float | None = None
    sma_20: float | None = None
    sma_50: float | None = None
    sma_200: float | None = None
    support: float | None = None
    resistance: float | None = None
    trend: str = "Indéterminée"


class StockProfile(BaseModel):
    ticker: str
    name: str
    exchange: str
    currency: str
    sector: str | None = None
    industry: str | None = None
    market_cap: int | None = None
    website: str | None = None
    description: str | None = None


class FocusSnapshot(BaseModel):
    stale: bool = False
    quote: Quote
    history: list[Candle]
    technicals: Technicals
    profile: StockProfile
    generated_at: datetime


class StockNewsSource(BaseModel):
    title: str
    url: str
    publisher: str
    published_at: datetime
    origin: Literal["publisher", "company_release"] = "publisher"


class StockNewsItem(BaseModel):
    id: str
    title: str
    summary: str
    url: str
    publisher: str
    published_at: datetime
    related_tickers: list[str] = Field(default_factory=list)
    image_url: str | None = None
    relevance: Literal["direct", "sector", "market"] = "direct"
    origin: Literal["publisher", "company_release"] = "publisher"
    event_type: Literal["results", "dividend", "acquisition", "financing", "leadership", "operations", "other"] = "other"
    event_published_at: datetime | None = None
    related_sources: list[StockNewsSource] = Field(default_factory=list)


class StockNewsSnapshot(BaseModel):
    ticker: str
    symbol: str
    company: str
    items: list[StockNewsItem]
    status: str = "ok"
    detail: str | None = None
    coverage_note: str | None = None
    stale: bool = False
    generated_at: datetime
    refresh_after_seconds: int = 900
    total_items: int | None = None
    page: int | None = None
    page_size: int | None = None
    has_more: bool = False
