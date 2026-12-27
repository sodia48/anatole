from __future__ import annotations

from datetime import datetime
from typing import Literal

from app.schemas.stocks import Observation
from pydantic import BaseModel, Field, PrivateAttr, ValidationInfo, field_validator, model_validator


PortfolioMarket = Literal["CA", "US", "INTL"]


class StatementLine(BaseModel):
    """Optional statement metadata, never used as a current quote."""
    broker: str = Field(default="", max_length=32)
    date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    price: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    fx: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    fx_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    sector: str = Field(default="", max_length=60)
    kind: Literal["stock", "fund", "cash", "bond"] = "stock"
    cost_known: bool = False


class _Listing(BaseModel):
    market: PortfolioMarket = "CA"
    symbol: str

    @field_validator("symbol")
    @classmethod
    def normalize_symbol(cls, value: str, info: ValidationInfo) -> str:
        market = info.data.get("market")
        symbol = value.strip().upper().removeprefix(f"{market}:")
        venues = (".TO", ".V", ".CN", ".NE")
        if (":" in symbol or (symbol.endswith(venues) and symbol.rsplit(".", 1)[0].endswith(venues))
                or (market != "INTL" and symbol.endswith((".DE", ".SW", ".T", ".L", ".HK", ".PA", ".AX")))):
            raise ValueError("Place de cotation incompatible avec le symbole.")
        if market != "CA" and symbol.endswith(venues):
            raise ValueError("Place de cotation incompatible avec le symbole.")
        symbol = symbol.removesuffix(".TO")
        if not symbol or len(symbol) > 24:
            raise ValueError("Le symbole doit contenir de 1 à 24 caractères.")
        return symbol


class PortfolioPositionInput(_Listing):
    account: str = Field(default="", max_length=48)
    statement: StatementLine | None = None
    quantity: float = Field(gt=0, le=1_000_000_000)
    average_cost: float = Field(ge=0, le=10_000_000)


class PortfolioAnalyzeRequest(BaseModel):
    positions: list[PortfolioPositionInput] = Field(min_length=1, max_length=100)
    base_currency: Literal["CAD", "USD"] = "CAD"
    benchmark: str = "^GSPTSE"

    _risk_exclusions: int = PrivateAttr(default=0)

    @model_validator(mode="wrap")
    @classmethod
    def check_lab_scope(cls, data, handler):
        # Keep the existing valuation contract, including its statement filtering.
        request = handler(data)
        if isinstance(data, dict):
            for raw in data.get("positions", []):
                row = raw.model_dump() if isinstance(raw, PortfolioPositionInput) else raw
                statement = row.get("statement") or {}
                kind = statement.kind if isinstance(statement, StatementLine) else statement.get("kind", "stock")
                symbol = row["symbol"].strip().upper()
                if kind not in {"stock", "fund"} or (
                    row.get("market", "CA") != "CA" and symbol.endswith((".TO", ".V", ".CN", ".NE"))
                ):
                    request._risk_exclusions += 1
        return request

    @field_validator("positions")
    @classmethod
    def unique_positions(
        cls,
        values: list[PortfolioPositionInput],
    ) -> list[PortfolioPositionInput]:
        seen = set()
        grouped: dict[tuple[str, str], PortfolioPositionInput] = {}
        for item in values:
            # Cash and fixed income in a statement have no equity quote identity.
            if item.statement and item.statement.kind not in {"stock", "fund"}:
                continue
            key = item.market, item.symbol
            if (item.account, key) in seen:
                raise ValueError(
                    f"Le symbole {item.symbol} apparaît plusieurs fois."
                )
            seen.add((item.account, key))
            previous = grouped.get(key)
            if previous:
                qty = previous.quantity + item.quantity
                cost = (previous.quantity * previous.average_cost + item.quantity * item.average_cost) / qty
                statements = [s for s in (previous.statement, item.statement) if s]
                statement = None
                if statements:
                    known = all(s.cost_known and s.currency == statements[0].currency for s in statements)
                    statement = statements[0].model_copy(update={"cost_known": known})
                item = previous.model_copy(update={
                    "quantity": qty, "average_cost": cost, "statement": statement,
                })
            grouped[key] = item
        return list(grouped.values())

    @field_validator("benchmark")
    @classmethod
    def normalize_benchmark(cls, value: str) -> str:
        return value.strip().upper() or "^GSPTSE"


class PortfolioPositionSnapshot(BaseModel):
    symbol: str
    ticker: str
    name: str
    sector: str
    market: PortfolioMarket = "CA"
    currency: str
    native_currency: str | None = None
    native_price: float | None = None
    quantity: float
    average_cost: float | None
    price: float
    fx_rate: float
    cost_basis: float | None
    market_value: float
    unrealized_pnl: float | None
    unrealized_pnl_percent: float | None = None
    day_pnl: float
    day_change_percent: float
    weight_percent: float
    momentum_20d: float | None = None
    rsi_14: float | None = None
    relative_volume: float | None = None
    trend: str | None = None
    score: float | None = Field(default=None, ge=0, le=100)
    source: str
    delayed: bool


class PortfolioAllocation(BaseModel):
    key: str
    label: str
    value: float
    weight_percent: float


class PortfolioPerformancePoint(BaseModel):
    time: int
    portfolio: float
    benchmark: float | None = None
    coverage_percent: float | None = Field(default=None, ge=0, le=100)


class PortfolioContributor(BaseModel):
    symbol: str
    name: str
    value: float
    value_percent: float
    kind: Literal["day", "unrealized"]


PortfolioPerformanceRange = Literal["1w", "1m", "3m", "ytd", "1y", "5y", "10y", "max"]


class PortfolioPerformanceWeight(_Listing):
    weight_percent: float = Field(gt=0, le=100)


class PortfolioPerformanceRequest(BaseModel):
    positions: list[PortfolioPerformanceWeight] = Field(min_length=1, max_length=100)
    benchmark: str = "^GSPTSE"
    range: PortfolioPerformanceRange = "1y"

    @field_validator("benchmark")
    @classmethod
    def normalize_benchmark(cls, value: str) -> str:
        return value.strip().upper() or "^GSPTSE"

    @model_validator(mode="after")
    def validate_weights(self) -> "PortfolioPerformanceRequest":
        symbols = [(item.market, item.symbol) for item in self.positions]
        if len(symbols) != len(set(symbols)):
            raise ValueError("Les poids de performance doivent être uniques par symbole.")
        if sum(item.weight_percent for item in self.positions) <= 0:
            raise ValueError("Le portefeuille doit avoir un poids positif.")
        return self


class PortfolioPerformanceView(BaseModel):
    range: PortfolioPerformanceRange
    range_label: str
    benchmark: str
    benchmark_name: str
    points: list[PortfolioPerformancePoint]
    requested_range: PortfolioPerformanceRange | None = None
    strict_points: list[PortfolioPerformancePoint] = Field(default_factory=list)
    proxy_points: list[PortfolioPerformancePoint] = Field(default_factory=list)
    effective_start: datetime | None = None
    effective_end: datetime | None = None
    effective_days: int | None = None
    effective_years: float | None = None
    requested_days: int | None = None
    effective_coverage_percent: float | None = Field(default=None, ge=0, le=100)
    requested_window_coverage_percent: float | None = Field(default=None, ge=0, le=100)
    history_status: Literal["full", "partial", "insufficient"] = "insufficient"
    portfolio_return_percent: float | None = None
    benchmark_return_percent: float | None = None
    excess_return_percent: float | None = None
    coverage_percent: float = Field(ge=0, le=100)
    methodology: str
    generated_at: datetime
    refresh_after_seconds: int = 300


class PortfolioRisk(BaseModel):
    volatility_percent: float | None = None
    beta: float | None = None
    max_drawdown_percent: float | None = None
    sharpe_ratio: float | None = None
    concentration_hhi: float | None = None
    top_position_percent: float | None = None
    top_three_percent: float | None = None
    diversification_score: float | None = Field(default=None, ge=0, le=100)
    risk_level: Literal["Faible", "Modéré", "Élevé", "Très élevé"] | None = None
    history_coverage_percent: float = Field(default=0, ge=0, le=100)
    history_observations: int = Field(default=0, ge=0)


class PortfolioCoverage(BaseModel):
    symbols_expected: int = Field(ge=0)
    symbols_available: int = Field(ge=0)
    coverage_percent: float = Field(ge=0, le=100)


class PortfolioHorizonResult(BaseModel):
    horizon: Literal["1d", "1w", "1m", "3m", "ytd", "1y"]
    return_percent: float | None = None
    benchmark_return_percent: float | None = None
    excess_return_percent: float | None = None
    coverage: PortfolioCoverage
    methodology: Literal["observed_day", "current_positions_reconstructed"]


class PortfolioHorizonContribution(BaseModel):
    symbol: str
    contribution_percent: float
    security_return_percent: float
    current_weight_percent: float


class PortfolioContributionResult(BaseModel):
    horizon: Literal["1d", "1w", "1m", "3m", "ytd", "1y"]
    items: list[PortfolioHorizonContribution] = Field(default_factory=list)
    coverage: PortfolioCoverage
    methodology: Literal["observed_day", "current_positions_reconstructed"]


class PortfolioCorrelationMatrix(BaseModel):
    symbols: list[str]
    values: list[list[float | None]]
    observations: list[list[int]]
    average_correlation: float | None = None
    highest_pair: tuple[str, str, float] | None = None
    lowest_pair: tuple[str, str, float] | None = None
    minimum_observations: int = 40


class PortfolioStressTest(BaseModel):
    key: Literal["tsx", "wti", "cad_usd", "canada_10y"]
    label: str
    shock: float
    shock_unit: Literal["percent", "basis_points"]
    estimated_portfolio_change_percent: float | None = None
    coverage: PortfolioCoverage
    methodology: str


class PortfolioRiskContribution(BaseModel):
    symbol: str
    portfolio_weight_percent: float
    standalone_volatility_percent: float
    component_risk: float
    risk_contribution_percent: float
    observations: int = Field(ge=0)


class PortfolioRiskContributionSnapshot(BaseModel):
    items: list[PortfolioRiskContribution] = Field(default_factory=list)
    portfolio_volatility_percent: float | None = None
    coverage: PortfolioCoverage
    observations: int = Field(ge=0)
    methodology: str = "Covariance des rendements quotidiens synchronisés; volatilité annualisée."


class PortfolioFactorSensitivity(BaseModel):
    symbol: str
    factor: Literal["tsx", "wti", "cad_usd", "canada_10y"]
    beta: float
    observations: int = Field(ge=0)


class PortfolioScenarioRequest(BaseModel):
    tsx_percent: float | None = Field(default=None, ge=-80, le=80)
    wti_percent: float | None = Field(default=None, ge=-80, le=80)
    cad_usd_percent: float | None = Field(default=None, ge=-80, le=80)
    canada_10y_bps: float | None = Field(default=None, ge=-500, le=500)

    @model_validator(mode="after")
    def has_shock(self) -> "PortfolioScenarioRequest":
        if all(value is None for value in self.model_dump().values()):
            raise ValueError("Au moins un choc doit être fourni.")
        return self


class PortfolioScenarioPositionImpact(BaseModel):
    symbol: str
    contribution_percent_points: float
    sensitivity: float
    observations: int


class PortfolioScenarioResult(BaseModel):
    factor: Literal["tsx", "wti", "cad_usd", "canada_10y"]
    shock: float
    shock_unit: Literal["percent", "basis_points"]
    estimated_portfolio_change_percent: float | None = None
    positions: list[PortfolioScenarioPositionImpact] = Field(default_factory=list)
    coverage: PortfolioCoverage
    methodology: str = "Sensibilités historiques observées; scénario, pas prévision."
    limitations: list[str] = Field(default_factory=list)


class PortfolioCorrelationCluster(BaseModel):
    label: str
    symbols: list[str]
    combined_weight_percent: float
    average_internal_correlation: float
    observations: int
    coverage_percent: float
    top_risk_contributors: list[str] = Field(default_factory=list)


class PortfolioAttributionHorizon(BaseModel):
    horizon: Literal["1d", "1w", "1m", "3m", "ytd", "1y"]
    portfolio_return_percent: float | None = None
    benchmark_return_percent: float | None = None
    excess_return_percent: float | None = None
    contributions: list[PortfolioHorizonContribution] = Field(default_factory=list)
    top_contributors: list[PortfolioHorizonContribution] = Field(default_factory=list)
    top_detractors: list[PortfolioHorizonContribution] = Field(default_factory=list)
    sector_contributions: dict[str, float] = Field(default_factory=dict)
    coverage: PortfolioCoverage
    methodology: Literal["observed_day", "current_positions_reconstructed"]


class RiskExposure(BaseModel):
    ticker: str
    currency: Literal["CAD", "USD"]
    weight: float
    daily_mean: float
    daily_sigma: float
    variance_share: float | None


class RiskSample(BaseModel):
    reason: Literal["scope", "history", "fx", "dates", "short", "demo"] | None = None
    expected: int
    covered: int = 0
    observations: int = 0
    start: str | None = None
    end: str | None = None
    fx: bool = False
    capital: float | None = None
    daily_mean: float | None = None
    daily_sigma: float | None = None
    exposures: list[RiskExposure] = Field(default_factory=list, max_length=100)


class PortfolioSnapshot(BaseModel):
    risk_sample: RiskSample | None = None
    base_currency: str
    benchmark: str
    benchmark_name: str
    total_market_value: float
    total_cost_basis: float | None
    total_unrealized_pnl: float | None
    total_unrealized_pnl_percent: float | None = None
    total_day_pnl: float
    total_day_change_percent: float
    portfolio_score: float | None = Field(default=None, ge=0, le=100)
    positions: list[PortfolioPositionSnapshot]
    sector_allocation: list[PortfolioAllocation]
    currency_allocation: list[PortfolioAllocation]
    performance: list[PortfolioPerformancePoint]
    risk: PortfolioRisk | None = None
    contributors: list[PortfolioContributor]
    detractors: list[PortfolioContributor]
    performance_horizons: list[PortfolioHorizonResult] = Field(default_factory=list)
    contribution_horizons: list[PortfolioContributionResult] = Field(default_factory=list)
    correlation: PortfolioCorrelationMatrix | None = None
    stress_tests: list[PortfolioStressTest] = Field(default_factory=list)
    risk_contributions: PortfolioRiskContributionSnapshot | None = None
    factor_sensitivities: list[PortfolioFactorSensitivity] = Field(default_factory=list)
    correlation_clusters: list[PortfolioCorrelationCluster] = Field(default_factory=list)
    attribution: list[PortfolioAttributionHorizon] = Field(default_factory=list)
    risk_reading: list[str] = Field(default_factory=list)
    methodology: str = ""
    notes: list[str]
    generated_at: datetime
    refresh_after_seconds: int = 30


AlertMetric = Literal[
    "price",
    "change_percent",
    "rsi_14",
    "momentum_20d",
    "relative_volume",
    "score",
    "ma_cross",
    "high_52w",
    "low_52w",
]
AlertOperator = Literal["above", "below"]
AlertKind = Literal["threshold", "event"]
AlertEventType = Literal[
    "terminal_anomaly",
    "terminal_regime",
    "earnings_upcoming",
    "insider_unusual",
    "company_news",
    "fundamental_margin_drop",
    "fundamental_debt_rise",
    "fundamental_fcf_drop",
    "fundamental_results",
]
AlertType = Literal[
    "price_level",
    "indicator_threshold",
    "indicator_cross",
    "drawing_break",
    "strategy_signal",
]


class DrawingAlertPoint(BaseModel):
    time: int = Field(ge=0)
    price: float


class AlertCondition(BaseModel):
    metric: AlertMetric
    operator: AlertOperator
    threshold: float = Field(allow_inf_nan=False)


class AlertRule(BaseModel):
    id: str
    symbol: str
    metric: AlertMetric | None = None
    operator: AlertOperator | None = None
    threshold: float | None = None
    enabled: bool = True
    kind: AlertKind = "threshold"
    event_type: AlertEventType | None = None
    cooldown_minutes: int = Field(default=1_440, ge=5, le=43_200)
    label: str | None = None
    alert_type: AlertType = "price_level"
    conditions: list[AlertCondition] = Field(default_factory=list, max_length=3)
    match: Literal["all", "any"] = "all"
    indicator_id: str | None = Field(default=None, max_length=40)
    indicator_output: str = Field(default="value", max_length=40)
    indicator_inputs: dict[str, float | int | str] = Field(default_factory=dict)
    comparison_indicator_id: str | None = Field(default=None, max_length=40)
    comparison_indicator_output: str = Field(default="value", max_length=40)
    comparison_indicator_inputs: dict[str, float | int | str] = Field(
        default_factory=dict
    )
    drawing_points: list[DrawingAlertPoint] = Field(default_factory=list, max_length=2)
    strategy_id: str | None = Field(default=None, max_length=50)
    strategy_parameters: dict[str, float | int | str] = Field(default_factory=dict)
    strategy_signal: Literal["buy", "sell"] = "buy"

    @field_validator("id", "symbol")
    @classmethod
    def clean_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("La valeur ne peut pas être vide.")
        return value.upper() if value != value.lower() else value

    @field_validator(
        "indicator_inputs",
        "comparison_indicator_inputs",
        "strategy_parameters",
    )
    @classmethod
    def limit_alert_parameters(
        cls,
        values: dict[str, float | int | str],
    ) -> dict[str, float | int | str]:
        if len(values) > 12:
            raise ValueError("Une alerte accepte au plus 12 paramètres.")
        if any(
            not key.strip()
            or len(key) > 40
            or isinstance(value, str) and len(value) > 80
            for key, value in values.items()
        ):
            raise ValueError("Paramètres d’alerte invalides.")
        return values

    @model_validator(mode="after")
    def validate_rule_contract(self) -> "AlertRule":
        if (self.conditions or self.metric in {"ma_cross", "high_52w", "low_52w"}) and (
            self.kind != "threshold" or self.alert_type != "price_level"
        ):
            raise ValueError("Les conditions combinées exigent des indicateurs de marché.")
        if self.kind == "event":
            if self.event_type is None:
                raise ValueError("Une alerte événementielle exige event_type.")
            limits = {
                "fundamental_margin_drop": 100.0,
                "fundamental_debt_rise": 100.0,
                "fundamental_fcf_drop": 100.0,
            }
            if self.event_type in limits and self.threshold is not None:
                if not 0 < self.threshold <= limits[self.event_type]:
                    raise ValueError("Le seuil fondamental doit être positif et au plus 100.")
            return self
        if self.metric is None or self.operator is None or self.threshold is None:
            raise ValueError("Une alerte de seuil exige metric, operator et threshold.")
        return self


class AlertEvaluateRequest(BaseModel):
    rules: list[AlertRule] = Field(min_length=1, max_length=50)


class AlertEvaluation(BaseModel):
    quality: Observation | None = None
    id: str
    symbol: str
    name: str
    metric: AlertMetric | None = None
    event_type: AlertEventType | None = None
    alert_type: AlertType = "price_level"
    metric_label: str
    operator: AlertOperator | None = None
    threshold: float | None = None
    current_value: float | None = None
    unit: str
    triggered: bool
    status: Literal["triggered", "monitoring", "unavailable", "disabled"]
    message: str
    source: str | None = None
    event_fingerprint: str | None = None
    event_value: str | None = None
    evaluated_at: datetime


class AlertSnapshot(BaseModel):
    items: list[AlertEvaluation]
    triggered_count: int
    monitored_count: int
    unavailable_count: int
    generated_at: datetime
    refresh_after_seconds: int = 30


GoalType = Literal["retirement", "home", "education", "reserve", "wealth", "flexible"]
AdvisorLevel = Literal["low", "medium", "high"]


class AdvisorProfile(BaseModel):
    currency: Literal["CAD", "USD"] = "CAD"
    goal_type: GoalType | None = None
    goal_name: str | None = Field(default=None, max_length=80)
    horizon_years: int | None = Field(default=None, ge=1, le=50)
    target_amount: float | None = Field(default=None, ge=0, le=1_000_000_000)
    current_savings: float | None = Field(default=None, ge=0, le=1_000_000_000)
    monthly_contribution: float | None = Field(default=None, ge=0, le=10_000_000)
    essential_monthly_expenses: float | None = Field(default=None, ge=0, le=10_000_000)
    liquid_reserve: float | None = Field(default=None, ge=0, le=1_000_000_000)
    high_interest_debt: bool | None = None
    income_stability: AdvisorLevel | None = None
    liquidity_need: AdvisorLevel | None = None
    loss_comfort: AdvisorLevel | None = None
    experience: Literal["beginner", "intermediate", "advanced"] | None = None

    @field_validator("goal_name")
    @classmethod
    def clean_goal_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        clean = value.strip()
        return clean or None


class AdvisorProjection(BaseModel):
    key: str
    label: str
    annual_return_percent: float
    projected_value: float
    gap_to_target: float | None = None
    progress_percent: float | None = None


class AdvisorPriority(BaseModel):
    key: str
    level: Literal["low", "medium", "high"]
    title: str
    detail: str
    action: str


class AdvisorRiskDimension(BaseModel):
    key: str
    label: str
    value: str
    status: Literal["favorable", "balanced", "caution", "incomplete"]
    detail: str


class AdvisorStressTest(BaseModel):
    label: str
    shock_percent: float
    estimated_loss: float
    estimated_value: float
    detail: str


class AdvisorPlanRequest(BaseModel):
    profile: AdvisorProfile
    portfolio_positions: list[PortfolioPositionInput] = Field(default_factory=list, max_length=100)

    def to_portfolio_request(self) -> PortfolioAnalyzeRequest:
        return PortfolioAnalyzeRequest(
            positions=self.portfolio_positions,
            base_currency=self.profile.currency,
        )


class AdvisorPlan(BaseModel):
    title: str
    summary: str
    currency: str
    profile_completeness: int = Field(ge=0, le=100)
    readiness_score: float = Field(ge=0, le=100)
    capacity_profile: Literal["Prudente", "Équilibrée", "Dynamique"]
    capacity_score: int
    reserve_months: float | None = None
    portfolio_score: float | None = None
    portfolio_risk_level: str | None = None
    top_position_percent: float | None = None
    projections: list[AdvisorProjection] = Field(default_factory=list)
    priorities: list[AdvisorPriority] = Field(default_factory=list)
    risk_dimensions: list[AdvisorRiskDimension] = Field(default_factory=list)
    stress_tests: list[AdvisorStressTest] = Field(default_factory=list)
    boundaries: list[str] = Field(default_factory=list)
    generated_at: datetime


class AssistantFact(BaseModel):
    label: str
    value: str
    tone: Literal["positive", "negative", "neutral", "info"] = "neutral"


class AssistantLink(BaseModel):
    label: str
    href: str


class AssistantSource(BaseModel):
    label: str
    detail: str
    status: Literal["live", "delayed", "fallback", "internal"]


class AdvisorAssistantContext(BaseModel):
    space: Literal["today", "projects", "shop", "dossier"]
    scenario_kind: Literal["savings", "home", "debt", "wealth"] | None = None
    shopping_category: Literal["credit_card", "banking", "mortgage", "student_loan", "personal_loan", "auto_insurance", "life_insurance", "tax"] | None = None


class AssistantRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1200)
    context_symbol: str | None = None
    portfolio_positions: list[PortfolioPositionInput] = Field(
        default_factory=list,
        max_length=100,
    )
    advisor_profile: AdvisorProfile | None = None
    advisor_context: AdvisorAssistantContext | None = None


class AssistantResponse(BaseModel):
    intent: str
    title: str
    answer: str
    facts: list[AssistantFact] = Field(default_factory=list)
    links: list[AssistantLink] = Field(default_factory=list)
    sources: list[AssistantSource] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    confidence: Literal["élevée", "moyenne", "limitée"]
    disclaimer: str
    guardrail_triggered: bool = False
    plan: AdvisorPlan | None = None
    generated_at: datetime


class DataQualitySource(BaseModel):
    key: str
    label: str
    category: str
    status: Literal["healthy", "degraded", "stale", "unavailable", "idle"]
    quality: Observation | None = None
    technical_status: Literal["ok", "degraded", "unavailable", "unknown"] = "unknown"
    cache_age_seconds: float | None = None
    coverage_percent: float | None = Field(default=None, ge=0, le=100)
    coverage_total: int | None = None
    coverage_unit: Literal["feeds", "instruments"] | None = None
    coverage_count: int | None = None
    rights: Literal["unknown"] = "unknown"
    limitation: Literal["delayed", "on_demand", "feed", "unknown"] = "unknown"
    freshness_seconds: float | None = None
    item_count: int | None = None
    source: str
    detail: str


class DataQualityMetric(BaseModel):
    key: str
    label: str
    value: str
    status: Literal["healthy", "degraded", "critical", "neutral"]
    detail: str


class DataQualityEndpoint(BaseModel):
    path: str
    label: str
    status: Literal["available", "degraded", "not_warmed"]
    detail: str


class DataQualitySnapshot(BaseModel):
    overall_score: float = Field(ge=0, le=100)
    overall_status: Literal["Excellent", "Bon", "Dégradé", "Critique"]
    provider_mode: str
    uptime_seconds: float
    metrics: list[DataQualityMetric]
    sources: list[DataQualitySource]
    endpoints: list[DataQualityEndpoint]
    recommendations: list[str]
    generated_at: datetime
    refresh_after_seconds: int = 60
