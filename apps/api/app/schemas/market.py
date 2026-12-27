from datetime import datetime

from pydantic import BaseModel

from app.schemas.stocks import Observation


class MarketTile(BaseModel):
    ticker: str
    symbol: str
    name: str
    sector: str
    weight: float
    price: float
    change: float
    change_percent: float
    volume: int
    timestamp: datetime
    source: str
    delayed: bool
    currency: str | None = None
    weight_status: str = "reported"
    carried: bool = False
    fallback: bool = False


class BasketCoverage(BaseModel):
    requested: int
    completed: int | None
    valid: int
    carried: int
    missing: int
    zero_weights: int
    unknown_weights: int
    used_weight: float
    known_weight: float
    first_session: str
    last_session: str
    latest_weight: float
    latest_change_percent: float | None
    method: str


class SectorSnapshot(BaseModel):
    contribution_pp: float | None = None
    carried: int = 0
    sector: str
    weight: float
    change_percent: float
    advancers: int
    decliners: int
    unchanged: int


class MarketBreadth(BaseModel):
    advancers: int
    decliners: int
    unchanged: int
    advance_ratio: float


class CockpitSnapshot(BaseModel):
    coverage: BasketCoverage | None = None
    quality: Observation | None = None
    universe: str
    universe_as_of: str
    universe_source: str
    weighted_change_percent: float
    breadth: MarketBreadth
    sectors: list[SectorSnapshot]
    constituents: list[MarketTile]
    top_gainers: list[MarketTile]
    top_losers: list[MarketTile]
    generated_at: datetime
    refresh_after_seconds: int = 15
