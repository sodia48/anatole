from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, Field


class ScreenerRow(BaseModel):
    ticker: str
    symbol: str
    name: str
    sector: str
    price: float
    change_percent: float
    volume: int
    average_volume_20d: int | None = None
    relative_volume: float | None = None
    momentum_20d: float | None = None
    rsi_14: float | None = None
    sma_20: float | None = None
    sma_50: float | None = None
    trend: str | None = None
    score: float | None = Field(default=None, ge=0, le=100)
    signal: str | None = None
    source: str
    delayed: bool
    quote_as_of: datetime | None = None
    closes: list[float] = Field(default_factory=list, max_length=64)
    market_cap: float | None = None
    cap_currency: str | None = None
    trailing_pe: float | None = None
    roe: float | None = None
    revenue_growth: float | None = None
    earnings_growth: float | None = None
    ratios_at: datetime | None = None
    ratios_source: str | None = None
    prior_high_20d: float | None = None
    breakout_20d: bool | None = None
    breakout_percent: float | None = None


class ScreenerSnapshot(BaseModel):
    universe: str
    items: list[ScreenerRow]
    sectors: list[str]
    generated_at: datetime
    refresh_after_seconds: int = 45
    live_items: int = 0
    fallback_items: int = 0
    excluded_missing_volume: int | None = Field(default=None, ge=0)


class FeedStatus(BaseModel):
    source: str
    status: str
    detail: str | None = None
    last_success_at: datetime | None = None
    checked_at: datetime | None = None
    source_url: str | None = None


class NewsItem(BaseModel):
    id: str
    title: str
    summary: str
    url: str
    source: str
    category: str
    published_at: datetime
    sentiment: str
    sentiment_score: float = Field(ge=-100, le=100)
    regions: list[str] = Field(default_factory=lambda: ["CA"])
    image_url: str | None = None


class NewsSnapshot(BaseModel):
    items: list[NewsItem]
    source_statuses: list[FeedStatus]
    generated_at: datetime
    refresh_after_seconds: int = 900


class NewsBriefRequest(BaseModel):
    title: str
    summary: str = ""
    url: str
    source: str
    category: str
    region: str = "Canada"
    language: Literal["fr", "en"] = "fr"
    context: Literal["macro", "stock"] = "macro"
    ticker: str | None = None
    company: str | None = None
    published_at: datetime | None = None
    related_tickers: list[str] = Field(default_factory=list)
    candidate_sources: list["NewsArticleSource"] = Field(default_factory=list)


class NewsBriefFigure(BaseModel):
    value: str
    unit: str | None = None
    context: str
    kind: Literal["actual", "forecast", "opinion", "date", "other"] = "other"
    label: str = ""
    period: str | None = None


class NewsBriefFigureSeries(BaseModel):
    label: str
    figures: list[NewsBriefFigure]


class NewsArticleSource(BaseModel):
    title: str
    url: str
    publisher: str = ""
    published_at: datetime | None = None
    origin: str = ""


class NewsArticleEvent(BaseModel):
    kind: Literal["results_scheduled", "results_published", "conference", "dividend", "acquisition", "other"]
    label: str
    starts_at: datetime | None = None
    timing: str = ""
    timezone: str | None = None
    webcast_url: str | None = None
    phone_numbers: list[str] = Field(default_factory=list)
    access_code: str | None = None
    replay_until: datetime | None = None


class NewsArticle(BaseModel):
    kind: Literal["results_schedule", "results_report", "dividend", "acquisition", "operations", "other"] = "other"
    coverage: Literal["licensed_full", "structured", "excerpt", "title_only", "inaccessible"] = "title_only"
    coverage_note: str = ""
    title: str
    published_at: datetime | None = None
    facts: list[str] = Field(default_factory=list)
    events: list[NewsArticleEvent] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    source_url: str
    original_url: str
    alternate_sources: list[NewsArticleSource] = Field(default_factory=list)
    language: Literal["fr", "en", "unknown"] = "unknown"


class NewsBriefResponse(BaseModel):
    title: str
    summary: str
    key_figures: list[NewsBriefFigure] = Field(default_factory=list)
    figure_series: list[NewsBriefFigureSeries] = Field(default_factory=list)
    changes: list[str] = Field(default_factory=list)
    why_it_matters: str
    watch: list[str] = Field(default_factory=list)
    source_url: str
    source_name: str
    source_mode: Literal["official_page", "article_page", "feed_summary", "title_only"]
    source_note: str
    generated_at: datetime
    availability: Literal["article", "publisher_excerpt", "limited"] = "publisher_excerpt"
    source_language: Literal["fr", "en", "unknown"] = "unknown"
    translation_status: Literal["original", "automatic", "unavailable"] = "original"
    relevance: Literal["direct", "related", "unclear", "not_applicable"] = "not_applicable"
    detail_available: bool = False
    article: NewsArticle | None = None


class EconomicEvent(BaseModel):
    id: str
    title: str
    country: str = "Canada"
    currency: str = "CAD"
    category: str
    importance: str
    starts_at: datetime
    source: str
    url: str | None = None
    description: str | None = None
    regions: list[str] = Field(default_factory=lambda: ["CA"])


class CalendarSnapshot(BaseModel):
    events: list[EconomicEvent]
    source_statuses: list[FeedStatus]
    generated_at: datetime
    refresh_after_seconds: int = 1800


class EarningsCalendarEvent(BaseModel):
    ticker: str
    symbol: str
    company: str
    sector: str | None = None
    weight: float | None = None
    exchange: str | None = None
    starts_at: datetime
    window_start: datetime
    window_end: datetime
    time_is_estimated: bool = True
    eps_estimate: float | None = None
    revenue_estimate: float | None = None
    estimate_currency: str | None = None
    eps_analyst_count: int | None = None
    revenue_analyst_count: int | None = None
    source: str
    url: str


class EarningsCalendarSnapshot(BaseModel):
    universe: str
    universe_as_of: str | None = None
    constituent_count: int
    companies_with_dates: int
    events: list[EarningsCalendarEvent]
    source_statuses: list[FeedStatus]
    generated_at: datetime
    refresh_after_seconds: int = 10_800
    status: Literal["available", "partial", "loading", "unavailable"] = "available"
    refresh_in_progress: bool = False
    stale: bool = False


class EtfDirectoryItem(BaseModel):
    ticker: str
    symbol: str
    name: str
    provider: str
    category: str
    exposure: str
    currency: str = "CAD"
    price: float
    change_percent: float
    volume: int
    source: str
    delayed: bool


class EtfDirectorySnapshot(BaseModel):
    items: list[EtfDirectoryItem]
    categories: list[str]
    generated_at: datetime
    refresh_after_seconds: int = 45


class PsychologyComponent(BaseModel):
    key: str
    label: str
    score: float = Field(ge=0, le=100)
    description: str


class PsychologySnapshot(BaseModel):
    score: float = Field(ge=0, le=100)
    label: str
    change_20d: float
    change_50d: float
    volatility_20d: float
    advance_ratio: float
    components: list[PsychologyComponent]
    generated_at: datetime
    refresh_after_seconds: int = 45
    source: str
    stale: bool = False
    stale_reason: Literal["refreshing", "unavailable"] | None = None
    index_session: date | None = None
    breadth_session: date | None = None
