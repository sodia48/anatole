from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


InstitutionHoldingStatus = Literal[
    "new",
    "increased",
    "reduced",
    "closed",
    "unchanged",
]
InstitutionSourceState = Literal[
    "available",
    "partial",
    "unavailable",
    "stale",
]


class InstitutionSourceStatus(BaseModel):
    source: str
    status: InstitutionSourceState
    detail: str
    url: str
    updated_at: datetime | None = None


class InstitutionSummary(BaseModel):
    cik: str
    name: str
    country: str
    report_period: date
    filed_at: date
    filing_url: str
    total_13f_value: float = Field(ge=0)
    holdings_count: int = Field(ge=0)
    previous_total_13f_value: float = Field(ge=0)
    top10_concentration_percent: float = Field(ge=0, le=100)
    new_positions_count: int = Field(ge=0)
    increased_positions_count: int = Field(ge=0)
    reduced_positions_count: int = Field(ge=0)
    closed_positions_count: int = Field(ge=0)
    comparison_available: bool = True


class InstitutionHolding(BaseModel):
    cusip: str
    ticker: str | None = None
    issuer: str
    security_class: str
    # None denotes a legacy detail without an embedded unit. New XML always
    # carries an explicit value, including UNKNOWN for a missing/invalid unit.
    amount_type: Literal["SH", "PRN", "UNKNOWN"] | None = None
    shares: float = Field(ge=0)
    previous_shares: float = Field(ge=0)
    share_change: float
    share_change_percent: float | None = None
    value: float = Field(ge=0)
    portfolio_weight_percent: float = Field(ge=0, le=100)
    previous_value: float = Field(ge=0)
    put_call: str | None = None
    status: InstitutionHoldingStatus


class InstitutionDetail(BaseModel):
    institution: InstitutionSummary
    holdings: list[InstitutionHolding] = Field(default_factory=list)
    holdings_total: int | None = Field(default=None, ge=0)
    holdings_limit: int | None = Field(default=None, ge=1)
    holdings_offset: int | None = Field(default=None, ge=0)
    previous_report_period: date | None = None
    source_statuses: list[InstitutionSourceStatus] = Field(default_factory=list)
    generated_at: datetime
    stale: bool = False
    message: str | None = None


class InstitutionFlow(BaseModel):
    shares: float | None = None
    ticker: str | None = None
    cusip: str
    issuer: str
    institutions_holding: int = Field(ge=0)
    institutions_increased: int = Field(ge=0)
    institutions_reduced: int = Field(ge=0)
    institutions_new: int = Field(ge=0)
    institutions_closed: int = Field(ge=0)
    aggregate_share_change: float | None = None
    current_reported_value: float = Field(ge=0)
    institution_names: list[str] = Field(default_factory=list)


class SecurityListing(BaseModel):
    code: str
    venue: str
    currency: str
    issuer: str
    kind: str
    cusip: str | None
    source: str
    underlying: str | None
    since: str | None
    until: str | None


class SecurityLookup(BaseModel):
    state: Literal["linked", "empty", "choose", "unknown", "unlinked"]
    choices: list[SecurityListing]
    reviewed: date
    flow: InstitutionFlow | None = None
    report_period: date | None = None
    stale: bool = False


class InstitutionSecurityPosition(BaseModel):
    cik: str
    institution_name: str
    filing_url: str
    cusip: str
    ticker: str | None = None
    issuer: str
    security_class: str
    put_call: str | None = None
    shares: float
    previous_shares: float
    share_change: float
    value: float
    status: InstitutionHoldingStatus


class InstitutionSecuritySearch(BaseModel):
    query: str
    report_period: date
    total: int = Field(ge=0)
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    results: list[InstitutionSecurityPosition] = Field(default_factory=list)


class ReportingException(BaseModel):
    cik: str
    name: str
    status: Literal["notice", "third_party", "missing", "unverified", "pending"]
    reporters: list[dict[str, str | None]] = Field(default_factory=list)
    form: str | None = None
    accession: str | None = None
    source: str | None = None
    filed_at: date | None = None


class InstitutionsSnapshot(BaseModel):
    reporting_exceptions: list[ReportingException] = Field(default_factory=list)
    institutions: list[InstitutionSummary] = Field(default_factory=list)
    top_increased: list[InstitutionFlow] = Field(default_factory=list)
    top_new: list[InstitutionFlow] = Field(default_factory=list)
    top_reduced: list[InstitutionFlow] = Field(default_factory=list)
    top_closed: list[InstitutionFlow] = Field(default_factory=list)
    report_period: date | None = None
    previous_report_period: date | None = None
    generated_at: datetime
    extracted_at: datetime | None = None
    validated_at: datetime | None = None
    period_status: Literal["published_dataset", "published_edgar", "partial", "legacy"] = "legacy"
    institutions_reporting: int | None = Field(default=None, ge=0)
    institutions_expected: int | None = Field(default=None, ge=0)
    institutions_comparable: int | None = Field(default=None, ge=0)
    partial_report_period: date | None = None
    partial_institutions_reporting: int = Field(default=0, ge=0)
    last_sync_at: datetime | None = None
    next_check_at: datetime | None = None
    collection_error: str | None = None
    sources: list[InstitutionSourceStatus] = Field(default_factory=list)
    stale: bool = False
    message: str | None = None


class InstitutionHistoryPoint(BaseModel):
    report_period: date
    filed_at: date
    filing_url: str
    total_13f_value: float = Field(ge=0)
    top10_concentration_percent: float = Field(ge=0, le=100)
    holdings_count: int = Field(ge=0)
    new_positions_count: int = Field(ge=0)
    closed_positions_count: int = Field(ge=0)
    comparison_available: bool


class InstitutionHistory(BaseModel):
    cik: str
    name: str
    periods: list[InstitutionHistoryPoint] = Field(default_factory=list)


class InstitutionPositionHistoryPoint(BaseModel):
    report_period: date
    cusip: str
    ticker: str | None = None
    issuer: str
    shares: float | None = Field(default=None, ge=0)
    value: float = Field(ge=0)
    managers_holding: int = Field(ge=0)
    filing_urls: list[str] = Field(default_factory=list)


class InstitutionPositionHistory(BaseModel):
    shares_only: bool = False
    query: str
    periods: list[InstitutionPositionHistoryPoint] = Field(default_factory=list)
