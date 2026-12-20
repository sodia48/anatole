"""Public, source-aware output from the shared fundamental analysis engine."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field
from app.schemas.fundamentals import FinancialSource


class ResearchInput(BaseModel):
    label_fr: str
    label_en: str
    value: float
    period_end: datetime
    unit: str | None
    native_currency: str | None
    source: FinancialSource | None
    calculated: bool = False
    revised: bool = False


class ResearchChange(BaseModel):
    key: str
    label_fr: str
    label_en: str
    kind: Literal["strength", "vulnerability", "observation"]
    value: float
    unit: str
    equation: str
    terms: list[ResearchInput]


class ValuationRank(BaseModel):
    key: str
    value: float
    start: str
    end: str
    count: int
    percentile: float | None = None


class FundamentalObservation(BaseModel):
    value: float
    period_end: datetime
    period_type: Literal["annual", "quarterly"]
    unit: Literal["money", "percent", "ratio"]
    currency: str | None = None
    nature: Literal["published", "calculated"]
    formula: str | None = None
    inputs: list[str] = Field(default_factory=list)
    source_name: str
    source_url: str | None = None
    source_type: str | None = None
    source_confidence: Literal["official", "secondary", "unclassified"] = "unclassified"
    filed_at: datetime | None = None
    terms: list[ResearchInput] = Field(default_factory=list)
    equation: str | None = None


class FundamentalMeasure(BaseModel):
    key: str
    label_fr: str
    label_en: str
    dimension: str
    unit: Literal["money", "percent", "ratio"]
    observations: list[FundamentalObservation] = Field(default_factory=list)
    status: Literal["available", "insufficient", "not_applicable"]
    reason_fr: str | None = None
    reason_en: str | None = None
    method_fr: str
    method_en: str
    averages: dict[int, float] = Field(default_factory=dict)


class FundamentalScoreContribution(BaseModel):
    measure_key: str
    previous: float
    current: float
    direction: Literal["improving", "stable", "deteriorating"]
    points: int


class FundamentalDimension(BaseModel):
    key: str
    label_fr: str
    label_en: str
    measure_keys: list[str]
    available_count: int
    score: float | None = None
    score_status: Literal["directional", "insufficient", "not_applicable"]
    contributions: list[FundamentalScoreContribution] = Field(default_factory=list)
    explanation_fr: str
    explanation_en: str


class FundamentalFinding(BaseModel):
    kind: Literal["strength", "vulnerability", "observation"]
    text_fr: str
    text_en: str
    measure_keys: list[str]


class SectorInsight(BaseModel):
    key: str
    label_fr: str
    label_en: str
    value: float | None = None
    unit: str
    status: Literal["available", "unavailable"]
    period_end: datetime | None = None
    source_name: str | None = None
    source_url: str | None = None
    source_confidence: Literal["official", "secondary", "unclassified"] = "unclassified"
    filed_at: datetime | None = None
    history: list[ResearchInput] = Field(default_factory=list)
    period_type: Literal["annual", "quarterly"] | None = None
    change: float | None = None


class FundamentalDiagnostic(BaseModel):
    ticker: str
    name: str
    sector: str | None = None
    industry: str | None = None
    sector_family: str
    generated_at: datetime
    source_generated_at: datetime
    stale: bool
    refresh_in_progress: bool = False
    source_message: str | None = None
    coverage_status: str | None = None
    coverage_message: str | None = None
    financial_currency: str | None = None
    status: Literal["available", "partial", "unavailable"]
    measures: list[FundamentalMeasure]
    dimensions: list[FundamentalDimension]
    findings: list[FundamentalFinding]
    sector_metrics: list[SectorInsight] = Field(default_factory=list)
    methodology_fr: str
    methodology_en: str
    missing_data: list[str] = Field(default_factory=list)
    global_score: None = None
    changes: list[ResearchChange] = Field(default_factory=list)
    valuations: list[ValuationRank] = Field(default_factory=list)
    annual_count: int = 0
    quarter_count: int = 0
    official_count: int = 0


class PeerCandidate(BaseModel):
    ticker: str
    name: str
    sector: str
    selection_basis: str
    comparability: Literal["direct", "related", "sector"] = "sector"
    industry: str | None = None
    reason: str | None = None


class PeerMeasureValue(BaseModel):
    ticker: str
    value: float
    period_end: datetime
    source_name: str
    source_url: str | None = None
    source_confidence: Literal["official", "secondary", "unclassified"]


class PeerMeasureComparison(BaseModel):
    key: str
    label_fr: str
    label_en: str
    basis: Literal["annual", "current_snapshot"]
    unit: Literal["percent", "ratio"]
    values: list[PeerMeasureValue]
    median: float | None = None
    rank: int | None = None
    sample_size: int
    minimum_sample_size: int = 6
    explanation_fr: str
    explanation_en: str


class PeerComparison(BaseModel):
    target: str
    sector: str | None = None
    sector_family: str
    universe_source: str
    universe_as_of: str | None = None
    candidates: list[PeerCandidate]
    selected: list[str]
    excluded: dict[str, str] = Field(default_factory=dict)
    measures: list[PeerMeasureComparison]
    method_fr: str
    method_en: str
