"""Public annual series. Years are period labels, never forecast dates."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class FinanceSeries(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    key: str
    region: str
    label_fr: str
    label_en: str
    unit: Literal["CAD", "CAD2017", "CAD/person", "CAD2017/person", "CAD/family", "%", "persons"]
    basis: Literal["fiscal", "calendar", "demographic", "maturity"]
    scope: Literal["federal", "provincial", "economy", "capital"]
    phase: Literal["estimate", "schedule"] = "estimate"
    source_url: str
    source_urls: list[str]
    vectors: list[int] = Field(default_factory=list)
    published_at: date | None
    as_of: date | None = None
    observations: list[tuple[int, int | float]] = Field(min_length=1)
    stale: bool = False


class TerritorialIndex(BaseModel):
    region: Literal["NT", "NU", "YT"]
    year: int
    components: list[float] = Field(min_length=6, max_length=6)
    score: float = Field(ge=-1, le=1)


class PublicFinance(BaseModel):
    checked_at: datetime
    stale: bool
    budget_urls: dict[str, str]
    territorial_index: list[TerritorialIndex] = Field(default_factory=list)
    series: list[FinanceSeries]
