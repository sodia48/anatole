import type { FundamentalDiagnostic, PeerComparison } from "@anatole/shared/fundamental-intelligence";
import type { ScenarioRequest, ScenarioSimulation } from "@anatole/shared/fundamental-scenarios";
import type { FundamentalDocumentResearch } from "@anatole/shared/fundamental-documents";
import type { FundamentalCapitalResearch } from "@anatole/shared/fundamental-capital";
import type {
  CalendarSnapshot,
  EarningsCalendarSnapshot,
  ComparisonRange,
  ComparisonSnapshot,
  CockpitSnapshot,
  EtfDirectorySnapshot,
  InstitutionDetail,
  InstitutionFlow, SecurityLookup,
  InstitutionSecuritySearch,
  InstitutionsSnapshot,
  FocusSnapshot,
  FocusFundamentalOverlaySnapshot,
  HealthStatus,
  NewsBriefRequest,
  NewsBriefResponse,
  NewsSnapshot,
  PsychologySnapshot,
  ReliabilitySnapshot,
  ScreenerSnapshot,
  SymbolSearchResponse,
  StockHistoryResponse,
  StockNewsSnapshot,
  WatchlistSnapshot,
  AlertRule,
  AdvisorPlan,
  AdvisorProfile,
  AlertSnapshot,
  AssistantResponse,
  DataQualitySnapshot,
  PortfolioPerformanceRange,
  PortfolioPerformanceView,
  PortfolioPositionInput,
  PortfolioSnapshot,
  AnatoleScriptValidation,
  BacktestRequest,
  BacktestResult,
  CompanyNetworkEvidenceResponse,
  CompanyNetworkSnapshot,
  CompanyRelationshipPath,
} from "./types";
import { readLastGoodJson, resilientFetch } from "./resilient-fetch";
import type { UnifiedAssistantRequest, UnifiedAssistantResponse } from "./assistant-context";

const DEFAULT_API_URL = "https://anatole-api.onrender.com";

function apiBaseUrl(): string {
  if (typeof window !== "undefined") {
    return "/api/anatole";
  }

  return (
    process.env.ANATOLE_API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_API_BASE_URL ??
    DEFAULT_API_URL
  ).replace(/\/+$/, "");
}

async function apiError(response: Response): Promise<Error> {
  let detail = `Erreur API ${response.status}`;

  try {
    const payload = (await response.json()) as {
      detail?: unknown;
      message?: unknown;
    };
    const candidate = payload.detail ?? payload.message;
    if (typeof candidate === "string" && candidate.trim()) {
      detail = candidate.trim();
    }
  } catch {
    // Une réponse proxy peut être du texte ou du HTML.
  }

  const requestId = response.headers.get("X-Request-ID");
  const error = new Error(
    requestId ? `${detail} · Référence ${requestId}` : detail,
  ) as Error & { requestId?: string };
  if (requestId) error.requestId = requestId;
  return error;
}

type PublicApiCacheEntry = {
  value: unknown;
  storedAt: number;
};

type ApiNetworkResult<T> = {
  value: T;
  stale: boolean;
};

const PUBLIC_API_MEMORY_CACHE = new Map<string, PublicApiCacheEntry>();
const PUBLIC_API_INFLIGHT = new Map<string, Promise<unknown>>();
const MAX_PUBLIC_API_MEMORY_ENTRIES = 32;
const PUBLIC_API_STALE_RACE_MS = 650;

function publicStaleTtlMs(path: string): number {
  if (path.startsWith("/api/v1/market/cockpit")) return 5 * 60_000;
  if (path.startsWith("/api/v1/discovery/news")) return 2 * 60 * 60_000;
  if (path.startsWith("/api/v1/discovery/calendar")) return 6 * 60 * 60_000;
  if (path.startsWith("/api/v1/discovery/etfs")) return 24 * 60 * 60_000;
  if (path.startsWith("/api/v1/discovery/screener")) return 30 * 60_000;
  if (path.startsWith("/api/v1/discovery/ipo")) return 24 * 60 * 60_000;
  if (path.startsWith("/api/v1/discovery/insiders")) return 2 * 60 * 60_000;
  if (path.startsWith("/api/v1/discovery/institutions")) return 12 * 60 * 60_000;
  return 0;
}

function markSnapshotStale<T>(value: T): T {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>), stale: true } as T;
  }
  return value;
}

function raceFreshWithCached<T>(
  fresh: Promise<T>,
  cached: T | null,
  signal?: AbortSignal,
): Promise<T> {
  if (cached === null) return fresh;

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(markSnapshotStale(cached));
    }, PUBLIC_API_STALE_RACE_MS);

    fresh.then(
      (value) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        if (signal?.aborted) {
          reject(error);
          return;
        }
        resolve(markSnapshotStale(cached));
      },
    );
  });
}


function publicFreshTtlMs(path: string): number {
  if (path.startsWith("/api/v1/market/cockpit")) {
    return path.includes("universe=composite") || path.includes("universe=tsxv") ? 25_000 : 8_000;
  }
  if (path.startsWith("/api/v1/discovery/news")) return 60_000;
  if (path.startsWith("/api/v1/discovery/calendar")) return 60_000;
  if (path.startsWith("/api/v1/discovery/earnings-calendar")) return 0;
  if (path.startsWith("/api/v1/discovery/etfs")) return 60_000;
  if (path.startsWith("/api/v1/discovery/screener")) {
    return path.includes("universe=composite") || path.includes("universe=tsxv") ? 45_000 : 20_000;
  }
  if (path.startsWith("/api/v1/discovery/ipo")) return 120_000;
  if (path.startsWith("/api/v1/discovery/insiders")) return 90_000;
  if (path.startsWith("/api/v1/discovery/institutions")) return 120_000;
  return 0;
}

function readPublicApiMemoryCache<T>(
  key: string,
  freshTtlMs: number,
): T | null {
  const entry = PUBLIC_API_MEMORY_CACHE.get(key);
  if (!entry) return null;

  if (Date.now() - entry.storedAt > freshTtlMs) {
    PUBLIC_API_MEMORY_CACHE.delete(key);
    return null;
  }

  PUBLIC_API_MEMORY_CACHE.delete(key);
  PUBLIC_API_MEMORY_CACHE.set(key, entry);
  return entry.value as T;
}

function writePublicApiMemoryCache<T>(key: string, value: T): void {
  if (PUBLIC_API_MEMORY_CACHE.has(key)) {
    PUBLIC_API_MEMORY_CACHE.delete(key);
  }

  PUBLIC_API_MEMORY_CACHE.set(key, {
    value,
    storedAt: Date.now(),
  });

  while (PUBLIC_API_MEMORY_CACHE.size > MAX_PUBLIC_API_MEMORY_ENTRIES) {
    const oldestKey = PUBLIC_API_MEMORY_CACHE.keys().next().value;
    if (typeof oldestKey !== "string") break;
    PUBLIC_API_MEMORY_CACHE.delete(oldestKey);
  }
}

function clientAbortError(): DOMException {
  return new DOMException("The operation was aborted", "AbortError");
}

function awaitWithoutCancellingSharedRequest<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(clientAbortError());

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(clientAbortError());
    };

    signal.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

const psychologyPath = "/api/v1/discovery/psychology";
const terminalPath = "/api/v1/analysis/terminal";
const contextPath = "/api/v1/canada/market-context";
const participationPath = psychologyPath + "/participation";

export const getParticipation = (signal: AbortSignal) =>
  apiRequest<import("@anatole/shared").BasketParticipation | null>(participationPath, {}, signal, 5000);

async function apiNetworkRequest<T>(
  path: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  idempotent: boolean,
): Promise<ApiNetworkResult<T>> {
  const basket = path === participationPath;
  const strict = basket || path === contextPath || path.startsWith(contextPath + "?");
  const response = await resilientFetch(`${apiBaseUrl()}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    signal,
    timeoutMs,
    idempotent,
    ...(strict || path === psychologyPath || path === terminalPath
      ? { allowStale: false, retries: 0 } : {}),
  });

  // An older API may lack this optional route. Stop only its polling on rollback.
  if (basket && response.status === 404) return { value: null as T, stale: false };
  if (!response.ok) {
    throw await apiError(response);
  }

  const stale = response.headers.get("X-Anatole-Stale") === "true";
  if (strict && stale) throw new Error("Stale market context");
  const payload = await response.json();
  const value =
    stale &&
    payload &&
    typeof payload === "object" &&
    !Array.isArray(payload)
      ? ({ ...payload, stale: true } as T)
      : (payload as T);

  return { value: basket && payload.disabled === true ? null as T : value, stale };
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
  timeoutMs = 20_000,
  idempotent = false,
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const freshTtlMs = method === "GET" ? publicFreshTtlMs(path) : 0;

  if (freshTtlMs <= 0) {
    const result = await apiNetworkRequest<T>(
      path,
      init,
      signal,
      timeoutMs,
      idempotent,
    );
    return result.value;
  }

  const cached = readPublicApiMemoryCache<T>(path, freshTtlMs);
  if (cached !== null) {
    return cached;
  }

  const staleTtlMs = publicStaleTtlMs(path);
  const persistentCached = staleTtlMs > 0
    ? readLastGoodJson<T>(`${apiBaseUrl()}${path}`, staleTtlMs)
    : null;

  const existing = PUBLIC_API_INFLIGHT.get(path) as Promise<T> | undefined;
  if (existing) {
    return raceFreshWithCached(
      awaitWithoutCancellingSharedRequest(existing, signal),
      persistentCached,
      signal,
    );
  }

  const shared = apiNetworkRequest<T>(
    path,
    init,
    undefined,
    timeoutMs,
    idempotent,
  ).then((result) => {
    if (!result.stale) {
      writePublicApiMemoryCache(path, result.value);
    }
    return result.value;
  });

  PUBLIC_API_INFLIGHT.set(path, shared as Promise<unknown>);

  const clearInflight = () => {
    if (PUBLIC_API_INFLIGHT.get(path) === shared) {
      PUBLIC_API_INFLIGHT.delete(path);
    }
  };
  void shared.then(clearInflight, clearInflight);

  return raceFreshWithCached(
    awaitWithoutCancellingSharedRequest(shared, signal),
    persistentCached,
    signal,
  );
}

export function getHealthStatus(
  signal?: AbortSignal,
): Promise<HealthStatus> {
  return apiRequest<HealthStatus>("/health", {}, signal, 10_000);
}

export type CockpitUniverse = "tsx60" | "composite" | "tsxv";

function cockpitSnapshotMatchesUniverse(
  snapshot: CockpitSnapshot,
  universe: CockpitUniverse,
): boolean {
  const label = snapshot.universe.trim().toLowerCase();

  if (universe === "tsxv") return label.includes("tsx venture");
  if (universe === "composite") return label.includes("composite");
  return label.includes("tsx 60") && !label.includes("composite");
}

export async function getCockpitSnapshot(
  universe: CockpitUniverse = "tsx60",
  signal?: AbortSignal,
): Promise<CockpitSnapshot> {
  const timeoutMs = universe === "tsx60" ? 30_000 : 95_000;

  const snapshot = await apiRequest<CockpitSnapshot>(
    `/api/v1/market/cockpit?universe=${encodeURIComponent(universe)}`,
    {},
    signal,
    timeoutMs,
  );

  if (!cockpitSnapshotMatchesUniverse(snapshot, universe)) {
    throw new Error(
      `Réponse de marché incohérente pour l’univers ${universe}`,
    );
  }

  return snapshot;
}

export function getWatchlistSnapshot(
  tickers: string[],
  signal?: AbortSignal,
  details = false,
): Promise<WatchlistSnapshot> {
  return apiRequest<WatchlistSnapshot>(
    "/api/v1/market/watchlist",
    {
      method: "POST",
      body: JSON.stringify({ tickers, ...(details && { details }) }),
    },
    signal,
    30_000,
  );
}

export function getFocusSnapshot(
  ticker: string,
  signal?: AbortSignal,
): Promise<FocusSnapshot> {
  return apiRequest<FocusSnapshot>(
    `/api/v1/stocks/${encodeURIComponent(
      ticker,
    )}/focus?range=1y&interval=1d`,
    {},
    signal,
    30_000,
  );
}

export function getStockNewsSnapshot(
  ticker: string,
  company: string,
  language: "fr" | "en" = "fr",
  signal?: AbortSignal,
  page = 1,
  pageSize = 12,
  relevance: "all" | "direct" | "sector" | "market" | "official" = "all",
): Promise<StockNewsSnapshot> {
  const params = new URLSearchParams({
    company,
    lang: language,
    page: String(page),
    page_size: String(pageSize),
    relevance,
  });
  return apiRequest<StockNewsSnapshot>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/news?${params.toString()}`,
    {},
    signal,
    25_000,
  );
}

export type ScreenerUniverse =
  | "composite"
  | "tsx60"
  | "tsxv";

export function getScreenerSnapshot(
  universe: ScreenerUniverse =
    "composite",
  signal?: AbortSignal,
): Promise<ScreenerSnapshot> {
  return apiRequest<ScreenerSnapshot>(
    `/api/v1/discovery/screener?universe=${universe}`,
    {},
    signal,
    universe !== "tsx60"
      ? 120_000
      : 45_000,
  );
}

export type NewsLanguage =
  | "fr"
  | "en";

export function getNewsSnapshot(
  language: NewsLanguage = "fr",
  signal?: AbortSignal,
): Promise<NewsSnapshot> {
  return apiRequest<NewsSnapshot>(
    `/api/v1/discovery/news?lang=${language}`,
    {},
    signal,
    30_000,
  );
}

export function getNewsBrief(
  request: NewsBriefRequest,
  signal?: AbortSignal,
): Promise<NewsBriefResponse> {
  return apiRequest<NewsBriefResponse>(
    "/api/v1/discovery/news/brief",
    {
      method: "POST",
      body: JSON.stringify(request),
    },
    signal,
    12_000,
    true,
  );
}

export type CalendarLanguage =
  | "fr"
  | "en";

export function getCalendarSnapshot(
  language: CalendarLanguage = "fr",
  signal?: AbortSignal,
): Promise<CalendarSnapshot> {
  return apiRequest<CalendarSnapshot>(
    `/api/v1/discovery/calendar?lang=${language}`,
    {},
    signal,
    35_000,
  );
}

export async function getEarningsCalendarSnapshot(
  universe: "canada" | "composite" | "tsx60" = "canada",
  signal?: AbortSignal,
): Promise<EarningsCalendarSnapshot> {
  const path = `/api/v1/discovery/earnings-calendar?universe=${universe}`;
  const previous = readLastGoodJson<EarningsCalendarSnapshot>(
    `${apiBaseUrl()}${path}`,
    48 * 60 * 60_000,
  );
  const snapshot = await apiRequest<EarningsCalendarSnapshot>(path, {}, signal, 35_000);
  const previousUsable = previous !== null && previous.status !== "loading" && previous.status !== "unavailable" && previous.events.length > 0;
  if (previousUsable && (snapshot.status === "loading" || snapshot.status === "unavailable")) {
    return {
      ...previous,
      stale: true,
      refresh_in_progress: snapshot.refresh_in_progress || snapshot.status === "loading",
    };
  }
  return snapshot;
}

const contextFor = (lang: string) => (signal: AbortSignal) =>
  apiRequest<import("@anatole/shared").CanadaMarketContext>(contextPath + "?lang=" + lang, {}, signal, 5000);
export const getCanadaContext = { fr: contextFor("fr"), en: contextFor("en") };

export function getPsychologySnapshot(
  signal?: AbortSignal,
): Promise<PsychologySnapshot> {
  return apiRequest<PsychologySnapshot>(
    psychologyPath,
    {},
    signal,
    10_000,
  );
}

export function getEtfDirectory(
  signal?: AbortSignal,
): Promise<EtfDirectorySnapshot> {
  return apiRequest<EtfDirectorySnapshot>(
    "/api/v1/discovery/etfs",
    {},
    signal,
    35_000,
  );
}

export function getFocusSnapshotForRange(
  ticker: string,
  range: string,
  interval: string,
  signal?: AbortSignal,
): Promise<FocusSnapshot> {
  const params = new URLSearchParams({ range, interval });
  return apiRequest<FocusSnapshot>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/focus?${params.toString()}`,
    {},
    signal,
    45_000,
  );
}

export function getCompanyNetwork(
  ticker: string,
  depth: 1 | 2 = 1,
  includeSecondary = true,
  signal?: AbortSignal,
  refresh = false,
): Promise<CompanyNetworkSnapshot> {
  const params = new URLSearchParams({
    depth: String(depth),
    include_secondary: String(includeSecondary),
    refresh: String(refresh),
  });
  return apiRequest<CompanyNetworkSnapshot>(
    `/api/v1/discovery/company-network/${encodeURIComponent(ticker)}?${params.toString()}`,
    {},
    signal,
    60_000,
  );
}

export function getCompanyNetworkEvidence(
  ticker: string,
  includeSecondary = true,
  signal?: AbortSignal,
): Promise<CompanyNetworkEvidenceResponse> {
  const params = new URLSearchParams({ include_secondary: String(includeSecondary) });
  return apiRequest<CompanyNetworkEvidenceResponse>(
    `/api/v1/discovery/company-network/${encodeURIComponent(ticker)}/evidence?${params.toString()}`,
    {},
    signal,
    45_000,
  );
}

export function findCompanyRelationshipPath(
  fromTicker: string,
  toTicker: string,
  includeSecondary = true,
  signal?: AbortSignal,
): Promise<CompanyRelationshipPath> {
  const params = new URLSearchParams({
    from_ticker: fromTicker,
    to_ticker: toTicker,
    max_depth: "3",
    include_secondary: String(includeSecondary),
  });
  return apiRequest<CompanyRelationshipPath>(
    `/api/v1/discovery/company-network/path?${params.toString()}`,
    {},
    signal,
    60_000,
  );
}

export function getStockHistory(
  ticker: string,
  range: string,
  interval: string,
  signal?: AbortSignal,
): Promise<StockHistoryResponse> {
  const params = new URLSearchParams({ range, interval });
  return apiRequest<StockHistoryResponse>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/history?${params.toString()}`,
    {},
    signal,
    45_000,
  );
}

export function getFocusFundamentalOverlay(
  ticker: string,
  signal?: AbortSignal,
): Promise<FocusFundamentalOverlaySnapshot> {
  return apiRequest<FocusFundamentalOverlaySnapshot>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamentals`,
    {},
    signal,
    45_000,
  );
}

export function getFundamentalDiagnostic(ticker: string, signal?: AbortSignal): Promise<FundamentalDiagnostic> {
  return apiRequest<FundamentalDiagnostic>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/diagnostic`,
    {}, signal, 45_000,
  );
}

export function getFundamentalPeers(ticker: string, peers?: string[], signal?: AbortSignal): Promise<PeerComparison> {
  const selection = peers === undefined ? "" : `?peers=${encodeURIComponent(peers.join(","))}`;
  return apiRequest<PeerComparison>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/peers${selection}`,
    {}, signal, 45_000,
  );
}

export function runFundamentalScenarios(ticker: string, request: ScenarioRequest, signal?: AbortSignal): Promise<ScenarioSimulation> {
  return apiRequest<ScenarioSimulation>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/scenarios`,
    { method: "POST", body: JSON.stringify(request) }, signal, 45_000,
  );
}

export function getFundamentalDocuments(ticker: string, query?: string, signal?: AbortSignal): Promise<FundamentalDocumentResearch> {
  const search = query?.trim() ? `?query=${encodeURIComponent(query.trim())}` : "";
  return apiRequest<FundamentalDocumentResearch>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/documents${search}`,
    {}, signal, 60_000,
  );
}

export function getFundamentalCapital(ticker: string, signal?: AbortSignal): Promise<FundamentalCapitalResearch> {
  return apiRequest<FundamentalCapitalResearch>(
    `/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/capital`,
    {}, signal, 30_000,
  );
}

export function runFocusBacktest(
  request: BacktestRequest,
  signal?: AbortSignal,
): Promise<BacktestResult> {
  return apiRequest<BacktestResult>(
    "/api/v1/backtest",
    { method: "POST", body: JSON.stringify(request) },
    signal,
    90_000,
  );
}

export function validateAnatoleScript(
  source: string,
  signal?: AbortSignal,
): Promise<AnatoleScriptValidation> {
  return apiRequest<AnatoleScriptValidation>(
    "/api/v1/backtest/script/validate",
    { method: "POST", body: JSON.stringify({ source }) },
    signal,
    20_000,
  );
}

export function getInstitutionsSnapshot(
  limit = 50,
  refresh = false,
  signal?: AbortSignal,
): Promise<InstitutionsSnapshot> {
  const params = new URLSearchParams({
    limit: String(limit),
    refresh: String(refresh),
  });

  return apiRequest<InstitutionsSnapshot>(
    `/api/v1/discovery/institutions?${params.toString()}`,
    {},
    signal,
    60_000,
  );
}

export function getInstitutionDetail(
  cik: string,
  refresh = false,
  signal?: AbortSignal,
  page?: { limit: number; offset: number; query: string; status: string; sort: string },
): Promise<InstitutionDetail> {
  const params = new URLSearchParams({
    refresh: String(refresh),
  });
  if (page) {
    params.set("limit", String(page.limit));
    params.set("offset", String(page.offset));
    if (page.query) params.set("q", page.query);
    params.set("status", page.status);
    params.set("sort", page.sort);
  }

  return apiRequest<InstitutionDetail>(
    `/api/v1/discovery/institutions/${encodeURIComponent(cik)}?${params.toString()}`,
    {},
    signal,
    90_000,
  );
}

export function getInstitutionSecurityActivity(
  query: string,
  signal?: AbortSignal,
): Promise<SecurityLookup | InstitutionFlow> {
  const params = new URLSearchParams({ q: query.trim(), scope:"shares" });

  return apiRequest<SecurityLookup | InstitutionFlow>(
    `/api/v1/discovery/institutions/security/activity?${params.toString()}`,
    {},
    signal,
    120_000,
  );
}

export function getInstitutionSecurityHoldings(
  query: string,
  limit = 20,
  offset = 0,
  signal?: AbortSignal,
): Promise<InstitutionSecuritySearch> {
  const params = new URLSearchParams({
    q: query.trim(), scope:"shares", limit: String(limit), offset: String(offset),
  });
  return apiRequest<InstitutionSecuritySearch>(
    `/api/v1/discovery/institutions/security/holdings?${params.toString()}`,
    {}, signal, 20_000,
  );
}

export function searchSymbols(
  query: string,
  signal?: AbortSignal,
): Promise<SymbolSearchResponse> {
  const params = new URLSearchParams({
    q: query.trim(),
    limit: "12",
  });

  return apiRequest<SymbolSearchResponse>(
    `/api/v1/search/symbols?${params.toString()}`,
    {},
    signal,
    15_000,
  );
}

export function quoteWebSocketUrl(ticker: string): string {
  const configured =
    process.env.NEXT_PUBLIC_WS_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    DEFAULT_API_URL;
  const base = configured
    .replace(/\/+$/, "")
    .replace(/^https:/, "wss:")
    .replace(/^http:/, "ws:");

  return `${base}/ws/v1/quotes/${encodeURIComponent(ticker)}`;
}


export function compareInstruments(
  symbols: string[],
  range: ComparisonRange,
  signal?: AbortSignal,
): Promise<ComparisonSnapshot> {
  return apiRequest<ComparisonSnapshot>(
    "/api/v1/analysis/compare",
    {
      method: "POST",
      body: JSON.stringify({ symbols, range }),
    },
    signal,
    60_000,
  );
}

export function getTerminalSnapshot(
  signal?: AbortSignal,
): Promise<unknown> {
  return apiRequest<unknown>(
    terminalPath,
    {},
    signal,
    60_000,
  );
}


export function analyzePortfolio(
  positions: PortfolioPositionInput[],
  signal?: AbortSignal,
  fast = false,
): Promise<PortfolioSnapshot> {
  return apiRequest<PortfolioSnapshot>(
    `/api/v1/workspace/portfolio${fast ? "?fast=true" : ""}`,
    { method: "POST", body: JSON.stringify({ positions, base_currency: "CAD" }) },
    signal,
    60_000,
    true,
  );
}

export function getPortfolioPerformance(
  positions: Array<{
    symbol: string;
    weight_percent: number;
    market?: "CA" | "US" | "INTL";
  }>,
  benchmark: string,
  range: PortfolioPerformanceRange,
  signal?: AbortSignal,
): Promise<PortfolioPerformanceView> {
  return apiRequest<PortfolioPerformanceView>(
    "/api/v1/workspace/portfolio/performance",
    {
      method: "POST",
      body: JSON.stringify({ positions, benchmark, range }),
    },
    signal,
    ["5y", "10y", "max"].includes(range) ? 90_000 : 45_000,
    true,
  );
}

export function evaluateAlerts(
  rules: AlertRule[],
  signal?: AbortSignal,
): Promise<AlertSnapshot> {
  return apiRequest<AlertSnapshot>(
    "/api/v1/workspace/alerts/evaluate",
    { method: "POST", body: JSON.stringify({ rules }) },
    signal,
    45_000,
  );
}

export function getAdvisorPlan(
  profile: AdvisorProfile,
  portfolioPositions: PortfolioPositionInput[] = [],
  signal?: AbortSignal,
): Promise<AdvisorPlan> {
  return apiRequest<AdvisorPlan>(
    "/api/v1/workspace/advisor-plan",
    {
      method: "POST",
      body: JSON.stringify({
        profile,
        portfolio_positions: portfolioPositions,
      }),
    },
    signal,
    60_000,
  );
}

export function askAnatole(
  message: string,
  options: {
    contextSymbol?: string;
    portfolioPositions?: PortfolioPositionInput[];
    advisorProfile?: AdvisorProfile;
    advisorContext?: {
      space: "today" | "projects" | "shop" | "dossier";
      scenario_kind?: "savings" | "home" | "debt" | "wealth";
      shopping_category?: "credit_card" | "banking" | "mortgage" | "student_loan" | "personal_loan" | "auto_insurance" | "life_insurance" | "tax";
    };
  } = {},
  signal?: AbortSignal,
): Promise<AssistantResponse> {
  return apiRequest<AssistantResponse>(
    "/api/v1/workspace/assistant",
    {
      method: "POST",
      body: JSON.stringify({
        message,
        context_symbol: options.contextSymbol ?? null,
        portfolio_positions: options.portfolioPositions ?? [],
        advisor_profile: options.advisorProfile ?? null,
        advisor_context: options.advisorContext ?? null,
      }),
    },
    signal,
    60_000,
  );
}

export function askUnifiedAssistant(request: UnifiedAssistantRequest, signal?: AbortSignal): Promise<UnifiedAssistantResponse> {
  return apiRequest<UnifiedAssistantResponse>("/api/v1/assistant/chat", {
    method: "POST",
    body: JSON.stringify(request),
  }, signal, 45_000);
}

export function getDataQuality(
  signal?: AbortSignal,
): Promise<DataQualitySnapshot> {
  return apiRequest<DataQualitySnapshot>(
    "/api/v1/workspace/data-quality",
    {},
    signal,
    20_000,
  );
}

export function getReliabilityStatus(
  signal?: AbortSignal,
): Promise<ReliabilitySnapshot> {
  return apiRequest<ReliabilitySnapshot>(
    "/api/v1/reliability/status",
    {},
    signal,
    12_000,
  );
}
