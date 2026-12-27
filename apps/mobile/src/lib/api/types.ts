export type {
  AnalystConsensus,
  CockpitSnapshot,
  CompanyNetworkEvidenceResponse,
  CompanyNetworkNode,
  CompanyNetworkSnapshot,
  CompanyRelationship,
  CompanyRelationshipPath,
  EarningsEstimate,
  EarningsQuarter,
  EtfAllocationItem,
  EtfDirectoryItem,
  EtfDirectorySnapshot,
  EtfHistoryPoint,
  EtfHistoryRange,
  EtfHistorySnapshot,
  EtfHoldingDriver,
  EtfHoldingsSnapshot,
  FinancialHighlights,
  FinancialPeriod,
  FundamentalMetrics,
  FundamentalSnapshot,
  InsiderClassificationSource,
  InsiderCurrencySource,
  InsiderPriceType,
  InsiderPriceValidation,
  InsiderSnapshot,
  InsiderTrade,
  InsiderTransactionType,
  IpoInstrumentType,
  IpoItem,
  IpoSnapshot,
  MarketTile,
  OfficialCoverage,
  PsychologyComponent,
  PsychologySnapshot,
  RelationshipEvidence,
  ScreenerRow,
  ScreenerSnapshot,
  ScreenerUniverse,
  SectorSnapshot,
  TTMSummary,
  TerminalAlert,
  TerminalAnomaly,
  TerminalAnomalyType,
  TerminalBreadthDivergence,
  TerminalBreadthPoint,
  TerminalBreadthPro,
  TerminalComponent,
  TerminalDataQuality,
  TerminalMarketDriver,
  TerminalMethodologySection,
  TerminalOpportunity,
  TerminalRadarFilters,
  TerminalRadarItem,
  TerminalRadarPreset,
  TerminalRadarSort,
  TerminalRegime,
  TerminalRegimeHistoryPoint,
  TerminalRegimeHorizon,
  TerminalRisk,
  TerminalSector,
  TerminalSectorQuadrant,
  TerminalSectorRotation,
  TerminalSectorState,
  TerminalSnapshot,
} from "@anatole/shared";

export type AccountUser = {
  id: string;
  email: string;
  display_name: string | null;
  created_at: string;
  last_login_at: string | null;
  is_admin: boolean;
};

export type PortfolioMarket = "CA" | "US" | "INTL";
export type PortfolioPositionInput = {
  account?: string;
  statement?: {
    broker?: string; date?: string | null; price?: number | null; currency: string;
    fx?: number | null; fx_date?: string | null; sector?: string;
    kind: "stock" | "fund" | "cash" | "bond"; cost_known: boolean;
  } | null;
 symbol: string; quantity: number; average_cost: number; market?: PortfolioMarket };
export type AlertRule = {
  id: string;
  symbol: string;
  metric?: "price" | "change_percent" | "rsi_14" | "momentum_20d" | "relative_volume" | "score" | null;
  operator?: "above" | "below" | null;
  threshold?: number | null;
  enabled: boolean;
  label?: string | null;
  kind?: "threshold" | "event";
  event_type?: "terminal_anomaly" | "terminal_regime" | "earnings_upcoming" | "insider_unusual" | "company_news" | "fundamental_margin_drop" | "fundamental_debt_rise" | "fundamental_fcf_drop" | "fundamental_results" | null;
  cooldown_minutes?: number;
};

export type SyncedWorkspaceData = {
  watchlist: string[];
  portfolio: PortfolioPositionInput[];
  alerts: AlertRule[];
  preferences: {
    theme: "dark" | "blue";
    density: "comfortable" | "compact";
    decimals: 2 | 3;
    default_range: "1m" | "3m" | "6m" | "1y" | "5y";
    default_universe: "tsx60" | "composite" | "tsxv";
    language: "fr" | "en";
    preferred_regions?: string[];
    preferred_sectors?: string[];
    onboarding_version?: number;
  };
  advisor_profile?: unknown;
  cockpit_universe: "tsx60" | "composite" | "tsxv";
  comparator_symbols: string[];
  focus_layouts: unknown[];
  focus_scripts: unknown[];
  terminal_presets: import("@anatole/shared").TerminalRadarPreset[];
};

export type WorkspaceSnapshot = { revision: number; data: SyncedWorkspaceData; updated_at: string | null };
export type AccountSession = { token: string; token_type: "bearer"; expires_at: string; user: AccountUser; workspace: WorkspaceSnapshot };
export type AccountStatus = { user: AccountUser; workspace_revision: number; workspace_updated_at: string | null };

export type QuoteObservation = {
  availability: "available" | "unknown" | "unavailable";
  session: "open" | "closed" | "unknown";
  freshness: "fresh" | "delayed" | "stale" | "unknown";
  as_of?: string | null;
  checked_at: string;
  provenance: string;
  fallback: boolean;
  reason?: string | null;
  currency?: string | null;
  fx?: { kind: string; freshness: string; eligible: boolean; source: string; as_of: string; fallback: boolean } | null;
};
export type Quote = {
  quality?: QuoteObservation | null;
  native_price?: number | null;
  ticker: string;
  symbol: string;
  name: string;
  exchange: string;
  price: number;
  previous_close: number;
  change: number;
  change_percent: number;
  volume: number | null;
  day_high: number;
  day_low: number;
  currency: string;
  native_currency?: string | null;
  fx_rate_to_cad?: number | null;
  source: string;
  delayed: boolean;
  timestamp: string;
};
export type Candle = { time: string | number; open: number; high: number; low: number; close: number; volume: number };
export type FocusSnapshot = { quote: Quote; history: Candle[]; technicals: Record<string, unknown>; profile: { name: string; sector: string | null }; generated_at: string };
export type WatchlistSnapshot = { tickers: string[]; items: Quote[]; summary: { advancers: number; decliners: number; unchanged: number; average_change_percent: number }; generated_at: string; refresh_after_seconds: number };
export type FeedStatus = { source_url?: string | null; last_success_at?: string | null; checked_at?: string | null; source: string; status: string; detail: string | null };
export type NewsItem = {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  category: string;
  published_at: string;
  sentiment: string;
  sentiment_score: number;
  regions: string[];
  image_url?: string | null;
};
export type NewsSnapshot = { items: NewsItem[]; source_statuses: FeedStatus[]; generated_at: string; refresh_after_seconds: number };
export type StockNewsItem = { id: string; title: string; summary: string; url: string; publisher: string; published_at: string; related_tickers: string[]; image_url?: string | null; relevance?: "direct" | "sector"; origin?: "publisher" | "company_release"; event_type?: "results" | "dividend" | "acquisition" | "financing" | "leadership" | "operations" | "other" };
export type StockNewsSnapshot = { ticker: string; symbol: string; company: string; items: StockNewsItem[]; status: string; detail: string | null; coverage_note?: string | null; stale?: boolean; generated_at: string; refresh_after_seconds: number };
export type NewsBriefRequest = {
  title: string; summary: string; url: string; source: string; category: string; region: string;
  language: "fr" | "en"; context: "macro" | "stock";
  ticker?: string; company?: string; published_at?: string | null; related_tickers?: string[];
};
export type NewsBriefResponse = {
  summary: string; changes: string[]; why_it_matters: string; watch: string[];
  key_figures: { value: string; context: string; kind?: "actual" | "forecast" | "opinion" | "date"; label?: string; period?: string | null }[];
  figure_series?: { label: string; figures: { value: string; context: string; kind?: "actual" | "forecast" | "opinion" | "date"; label?: string; period?: string | null }[] }[];
  source_note: string; source_mode: "official_page" | "article_page" | "feed_summary" | "title_only";
  availability?: "article" | "publisher_excerpt" | "limited";
  translation_status?: "original" | "automatic" | "unavailable";
  detail_available?: boolean;
};
export type EarningsItem = {
  ticker: string;
  symbol: string;
  company: string;
  sector: string | null;
  weight: number | null;
  starts_at: string;
  window_start: string;
  window_end: string;
  time_is_estimated: boolean;
  eps_estimate: number | null;
  revenue_estimate: number | null;
  estimate_currency: string | null;
  eps_analyst_count: number | null;
  revenue_analyst_count: number | null;
  source: string;
  url: string;
};
export type EarningsSnapshot = {
  universe: string;
  universe_as_of: string | null;
  constituent_count: number;
  companies_with_dates: number;
  events: EarningsItem[];
  source_statuses: FeedStatus[];
  generated_at: string;
  refresh_after_seconds: number;
};
export type EconomicEvent = {
  id: string;
  title: string;
  country: string;
  currency: string;
  category: string;
  importance: string;
  starts_at: string;
  source: string;
  url: string | null;
  description: string | null;
  regions: string[];
};
export type CalendarEvent = EconomicEvent;
export type CalendarSnapshot = { events: EconomicEvent[]; source_statuses: FeedStatus[]; generated_at: string; refresh_after_seconds: number };
export type ProvinceCode = "QC" | "ON" | "BC" | "AB" | "SK" | "MB" | "NB" | "NS" | "PE" | "NL";
export type ProvincialMacroSource = {
  key: string;
  label: string;
  region: ProvinceCode;
  kind: "statistics" | "economic_accounts" | "dashboard" | "finance" | "government" | "statcan";
  url: string;
  status: "available" | "partial" | "unavailable";
  count: number;
  detail: string | null;
};
export type ProvincialMacroRelease = {
  id: string;
  region: ProvinceCode;
  province: string;
  title: string;
  summary: string;
  category: string;
  importance: "Élevée" | "Moyenne" | "Faible";
  importance_score: number;
  source: string;
  source_kind: ProvincialMacroSource["kind"];
  source_url: string;
  published_at: string | null;
  period: string | null;
  official: boolean;
  specificity: "province-direct" | "province-normalized" | "fiscal-direct";
};
export type ProvincialMacroEvent = {
  id: string;
  region: ProvinceCode;
  province: string;
  title: string;
  description: string;
  category: string;
  importance: "Élevée" | "Moyenne" | "Faible";
  importance_score: number;
  starts_at: string;
  time_is_estimated: boolean;
  source: string;
  source_kind: ProvincialMacroSource["kind"];
  source_url: string;
  official: boolean;
  specificity: "province-direct" | "province-normalized" | "fiscal-direct";
};
export type ProvincialMacroSnapshot = {
  region: ProvinceCode;
  province: string;
  language: "fr" | "en";
  mode: "province-first";
  latest_releases: ProvincialMacroRelease[];
  upcoming_events: ProvincialMacroEvent[];
  sources: ProvincialMacroSource[];
  generated_at: string;
  refresh_after_seconds: number;
  message: string | null;
};
export type PortfolioAllocation = { key: string; label: string; value: number; weight_percent: number };
export type PortfolioContributor = { symbol: string; name: string; value: number; value_percent: number; kind: "day" | "unrealized" };
export type PortfolioRisk = { volatility_percent: number | null; beta: number | null; max_drawdown_percent: number | null; sharpe_ratio: number | null; concentration_hhi: number | null; top_position_percent: number | null; top_three_percent: number | null; diversification_score: number | null; risk_level: string | null; history_coverage_percent?: number; history_observations?: number };
export type PortfolioCoverage = { symbols_expected: number; symbols_available: number; coverage_percent: number };
export type PortfolioHorizon = { horizon: "1d" | "1w" | "1m" | "3m" | "ytd" | "1y"; return_percent: number | null; coverage: PortfolioCoverage; methodology: "observed_day" | "current_positions_reconstructed" };
export type PortfolioHorizonContribution = { symbol: string; contribution_percent: number; security_return_percent: number; current_weight_percent: number };
export type PortfolioContributionResult = { horizon: PortfolioHorizon["horizon"]; items: PortfolioHorizonContribution[]; coverage: PortfolioCoverage; methodology: PortfolioHorizon["methodology"] };
export type PortfolioCorrelation = { symbols: string[]; values: (number | null)[][]; observations: number[][]; average_correlation: number | null; highest_pair: [string, string, number] | null; lowest_pair: [string, string, number] | null; minimum_observations: number };
export type PortfolioStressTest = { key: "tsx" | "wti" | "cad_usd" | "canada_10y"; label: string; shock: number; shock_unit: "percent" | "basis_points"; estimated_portfolio_change_percent: number | null; coverage: PortfolioCoverage; methodology: string };
export type PortfolioPositionSnapshot = PortfolioPositionInput & { symbol: string; ticker: string; name: string; sector: string; market?: PortfolioMarket; currency?: string; native_currency?: string | null; native_price?: number | null; price: number; market_value: number; unrealized_pnl: number | null; unrealized_pnl_percent: number | null; day_pnl?: number; day_change_percent: number; weight_percent: number; momentum_20d?: number | null; rsi_14?: number | null; relative_volume?: number | null; score?: number | null; source?: string; delayed?: boolean };
export type PortfolioSnapshot = { base_currency?: string; total_market_value: number; total_day_pnl: number; total_day_change_percent: number; total_unrealized_pnl: number | null; total_unrealized_pnl_percent?: number | null; portfolio_score?: number | null; sector_allocation: PortfolioAllocation[]; currency_allocation?: PortfolioAllocation[]; positions: PortfolioPositionSnapshot[]; risk?: PortfolioRisk | null; contributors?: PortfolioContributor[]; detractors?: PortfolioContributor[]; performance_horizons?: PortfolioHorizon[]; contribution_horizons?: PortfolioContributionResult[]; correlation?: PortfolioCorrelation | null; stress_tests?: PortfolioStressTest[]; risk_reading?: string[]; methodology?: string; notes?: string[]; generated_at?: string; refresh_after_seconds?: number };
export type AlertEvaluation = { quality?: QuoteObservation | null; id: string; symbol: string; status: string; message: string; current_value?: number | null; triggered: boolean; name?: string; metric_label?: string; unit?: string; source?: string | null; event_type?: AlertRule["event_type"]; event_fingerprint?: string | null; event_value?: string | null; evaluated_at?: string; last_triggered_at?: string | null };
export type AlertSnapshot = { items: AlertEvaluation[]; triggered_count: number; monitored_count: number; unavailable_count: number; generated_at?: string; refresh_after_seconds?: number };
export type NotificationItem = { id: string; kind: string; title: string; message: string; severity: "info" | "attention" | "important"; symbol: string | null; route: string | null; created_at: string; read_at: string | null };
export type NotificationFeed = { items: NotificationItem[]; unread_count: number; generated_at: string };
export type MobileDevice = { id: string; platform: "ios" | "android"; device_name: string | null; app_version: string | null; push_enabled: boolean; created_at: string; updated_at: string; last_seen_at: string };
export type SymbolSearchItem = { symbol: string; ticker: string; name: string; sector: string; exchange: string; universe: string; instrument_type: "stock" | "etf" | string; provider: string | null; exposure: string | null };
export type SymbolSearchResponse = { query: string; items: SymbolSearchItem[]; count: number };
export type ComparisonRange = "1mo" | "3mo" | "6mo" | "ytd" | "1y" | "3y" | "5y";
export type ComparisonInstrument = { ticker: string; symbol: string; name: string; sector: string; instrument_type: "action" | "etf" | "indice" | "autre"; currency: string; price: number; change_percent: number; total_return_percent: number; annualized_return_percent: number | null; volatility_percent: number | null; beta: number | null; max_drawdown_percent: number | null; sharpe_ratio: number | null; momentum_20d: number | null; rsi_14: number | null; relative_volume: number | null; trend: string; market_cap: number | null; trailing_pe: number | null; forward_pe: number | null; price_to_book: number | null; dividend_yield_percent: number | null; score: number | null; rank: number; strengths: string[]; weaknesses: string[]; source: string; delayed: boolean };
export type ComparisonSnapshot = { range: ComparisonRange; range_label: string; benchmark: string; benchmark_name: string; instruments: ComparisonInstrument[]; series: { symbol: string; name: string; points: { time: number; value: number }[] }[]; correlation: { symbols: string[]; values: (number | null)[][] }; risk_free_rate_percent: number; methodology: string; generated_at: string; refresh_after_seconds: number };
export type AssistantResponse = { intent: string; title: string; answer: string; facts: { label: string; value: string; tone: string }[]; links: { label: string; href: string }[]; sources: { label: string; detail: string; status: string }[]; suggestions: string[]; confidence: string; disclaimer: string; guardrail_triggered: boolean; generated_at: string };
