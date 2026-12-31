import { retainedList, retainUntil } from "./ipo-recovery";
import { completeIpoList, ipoDeadline, missingIpoSource, readIpoPages } from "@anatole/shared/ipo";
import { ApiError, apiRequest } from "./base";
import type { FundamentalDiagnostic, PeerComparison } from "@anatole/shared/fundamental-intelligence";
import type { ScenarioRequest, ScenarioSimulation } from "@anatole/shared/fundamental-scenarios";
import type { FundamentalDocumentResearch } from "@anatole/shared/fundamental-documents";
import type { FundamentalCapitalResearch } from "@anatole/shared/fundamental-capital";
import type {
  CalendarSnapshot,
  CockpitSnapshot,
  CompanyNetworkEvidenceResponse,
  CompanyNetworkSnapshot,
  CompanyRelationshipPath,
  EarningsSnapshot,
  EtfDirectorySnapshot,
  EtfHistoryRange,
  EtfHistorySnapshot,
  EtfHoldingsSnapshot,
  FocusSnapshot,
  FundamentalSnapshot,
  InsiderSnapshot,
  IpoSnapshot,
  NewsSnapshot,
  NewsBriefRequest,
  NewsBriefResponse,
  PsychologySnapshot,
  ProvincialMacroSnapshot,
  ProvinceCode,
  ScreenerSnapshot,
  ScreenerUniverse,
  StockNewsSnapshot,
  WatchlistSnapshot,
} from "./types";

type CockpitUniverse = "tsx60" | "composite" | "tsxv";

type MobileInstitutionsSnapshot = {
  report_period: string | null;
  institutions: { cik: string; name: string; report_period: string }[];
  institutions_reporting?: number | null;
  institutions_expected?: number | null;
  partial_report_period?: string | null;
  partial_institutions_reporting?: number;
  last_sync_at?: string | null;
  next_check_at?: string | null;
  collection_error?: string | null;
  sources: { status: string }[];
};

function cockpitSnapshotMatchesUniverse(
  snapshot: CockpitSnapshot,
  universe: CockpitUniverse,
): boolean {
  const label = snapshot.universe.trim().toLowerCase();

  if (universe === "tsxv") return label.includes("tsx venture");
  if (universe === "composite") return label.includes("composite");
  return label.includes("tsx 60") && !label.includes("composite");
}

async function getCockpitSnapshot(
  universe: CockpitUniverse,
  signal?: AbortSignal,
): Promise<CockpitSnapshot> {
  const snapshot = await apiRequest<CockpitSnapshot>(
    `/api/v1/market/cockpit?universe=${universe}`,
    {
      timeoutMs: universe === "tsx60" ? 8_000 : 30_000,
      signal,
    },
  );

  if (!cockpitSnapshotMatchesUniverse(snapshot, universe)) {
    throw new Error(
      `Réponse de marché incohérente pour l’univers ${universe}`,
    );
  }

  return snapshot;
}

export const marketApi = {
  institutions: (signal?: AbortSignal) => apiRequest<MobileInstitutionsSnapshot>(
    "/api/v1/discovery/institutions?limit=100", { timeoutMs: 15_000, signal },
  ),
  cockpit: (universe: CockpitUniverse = "tsx60", signal?: AbortSignal) =>
    getCockpitSnapshot(universe, signal),
  screener: (universe: ScreenerUniverse = "composite", signal?: AbortSignal) => apiRequest<ScreenerSnapshot>(`/api/v1/discovery/screener?universe=${universe}`, { timeoutMs: universe === "tsx60" ? 10_000 : 35_000, signal }),
  terminal: (signal?: AbortSignal) => apiRequest<unknown>("/api/v1/analysis/terminal", { timeoutMs: 15_000, signal }),
  marketContext: (lang: "fr" | "en", signal?: AbortSignal) => apiRequest<import("@anatole/shared").CanadaMarketContext>(
    "/api/v1/canada/market-context?lang=" + lang, { timeoutMs: 5_000, signal, rejectStale: true, cache: "no-store" }),
  participation: (signal?: AbortSignal) => apiRequest<import("@anatole/shared").BasketResponse>(
    "/api/v1/discovery/psychology/participation", { timeoutMs: 5_000, signal, rejectStale: true, cache: "no-store" })
    .then(payload => "disabled" in payload ? null : payload)
    .catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }),
  psychology: (signal?: AbortSignal) => apiRequest<PsychologySnapshot>("/api/v1/discovery/psychology", { timeoutMs: 10_000, signal }),
  focus: (ticker: string, range = "1y", interval = "1d", signal?: AbortSignal) => apiRequest<FocusSnapshot>(`/api/v1/stocks/${encodeURIComponent(ticker)}/focus?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`, { timeoutMs: 12_000, signal }),
  fundamentals: (ticker: string, signal?: AbortSignal) => apiRequest<FundamentalSnapshot>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamentals`, { timeoutMs: 18_000, signal }),
  fundamentalDiagnostic: (ticker: string, signal?: AbortSignal) => apiRequest<FundamentalDiagnostic>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/diagnostic`, { timeoutMs: 18_000, signal }),
  fundamentalPeers: (ticker: string, peers?: string[], signal?: AbortSignal) => apiRequest<PeerComparison>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/peers${peers === undefined ? "" : `?peers=${encodeURIComponent(peers.join(","))}`}`, { timeoutMs: 45_000, signal }),
  fundamentalScenarios: (ticker: string, request: ScenarioRequest, signal?: AbortSignal) => apiRequest<ScenarioSimulation>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/scenarios`, { method: "POST", body: JSON.stringify(request), timeoutMs: 45_000, signal }),
  fundamentalDocuments: (ticker: string, query?: string, signal?: AbortSignal) => apiRequest<FundamentalDocumentResearch>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/documents${query?.trim() ? `?query=${encodeURIComponent(query.trim())}` : ""}`, { timeoutMs: 60_000, signal }),
  fundamentalCapital: (ticker: string, signal?: AbortSignal) => apiRequest<FundamentalCapitalResearch>(`/api/v1/stocks/${encodeURIComponent(ticker)}/fundamental-intelligence/capital`, { timeoutMs: 30_000, signal }),
  companyNetwork: (ticker: string, depth: 1 | 2 = 1, signal?: AbortSignal) => apiRequest<CompanyNetworkSnapshot>(`/api/v1/discovery/company-network/${encodeURIComponent(ticker)}?depth=${depth}`, { timeoutMs: 25_000, signal }),
  companyNetworkEvidence: (ticker: string, signal?: AbortSignal) => apiRequest<CompanyNetworkEvidenceResponse>(`/api/v1/discovery/company-network/${encodeURIComponent(ticker)}/evidence`, { timeoutMs: 20_000, signal }),
  companyNetworkPath: (from: string, to: string, signal?: AbortSignal) => apiRequest<CompanyRelationshipPath>(`/api/v1/discovery/company-network/path?from_ticker=${encodeURIComponent(from)}&to_ticker=${encodeURIComponent(to)}&max_depth=3`, { timeoutMs: 25_000, signal }),
  watchlist: (tickers: string[], signal?: AbortSignal) => apiRequest<WatchlistSnapshot>("/api/v1/market/watchlist", { method: "POST", body: JSON.stringify({ tickers }), timeoutMs: 10_000, signal }),
  news: (language: "fr" | "en", signal?: AbortSignal) => apiRequest<NewsSnapshot>(`/api/v1/discovery/news?lang=${language}`, { timeoutMs: 10_000, signal }),
  newsBrief: (request: NewsBriefRequest, signal?: AbortSignal) => apiRequest<NewsBriefResponse>("/api/v1/discovery/news/brief", { method: "POST", body: JSON.stringify(request), timeoutMs: 12_000, signal }),
  stockNews: (ticker: string, company: string, language: "fr" | "en", signal?: AbortSignal) => apiRequest<StockNewsSnapshot>(`/api/v1/stocks/${encodeURIComponent(ticker)}/news?company=${encodeURIComponent(company)}&lang=${language}`, { timeoutMs: 12_000, signal }),
  earnings: (signal?: AbortSignal) => apiRequest<EarningsSnapshot>("/api/v1/discovery/earnings-calendar?universe=composite", { timeoutMs: 12_000, signal }),
  calendar: (language: "fr" | "en", signal?: AbortSignal) => apiRequest<CalendarSnapshot>(`/api/v1/discovery/calendar?lang=${language}`, { timeoutMs: 12_000, signal }),
  provincialCalendar: (region: ProvinceCode, language: "fr" | "en", signal?: AbortSignal) => apiRequest<ProvincialMacroSnapshot>(`/api/v1/discovery/provincial-calendar?region=${encodeURIComponent(region)}&lang=${language}`, { timeoutMs: 10_000, signal }),
  etfDirectory: (signal?: AbortSignal) => apiRequest<EtfDirectorySnapshot>("/api/v1/discovery/etfs", { timeoutMs: 12_000, signal }),
  etfHoldings: (ticker: string, limit = 25, signal?: AbortSignal) => apiRequest<EtfHoldingsSnapshot>(`/api/v1/discovery/etfs/${encodeURIComponent(ticker)}/holdings?limit=${limit}`, { timeoutMs: 18_000, signal }),
  etfHistory: (ticker: string, range: EtfHistoryRange, signal?: AbortSignal) => apiRequest<EtfHistorySnapshot>(`/api/v1/discovery/etfs/${encodeURIComponent(ticker)}/history?range=${encodeURIComponent(range)}`, { timeoutMs: 18_000, signal }),
  ipo: async (signal?: AbortSignal, refresh = false, previous?: IpoSnapshot) => {
    const read = (offset: number, limit: number) => apiRequest<IpoSnapshot>(
      `/api/v1/discovery/ipo?country=all&instrument=all&progressive=true&limit=${limit}&offset=${offset}${refresh && !offset ? "&refresh=true" : ""}`,
      { timeoutMs: 20_000, signal },
    );
    try {
      if (!refresh && previous?.prices_pending && retainUntil(previous) > Date.now()) {
        const probe = await read(0, 1);
        if (probe.generated_at === previous.generated_at && probe.total_available === previous.total_available
            && !missingIpoSource(probe) && retainUntil(previous) > Date.now()) return previous;
      }
      const snapshot = await readIpoPages(read, signal);
      if (ipoDeadline(snapshot) <= Date.now()) throw new Error('Expired IPO snapshot');
      if (!completeIpoList(snapshot) || missingIpoSource(snapshot)) return retainedList(previous) ?? snapshot;
      return snapshot;
    } catch (error) {
      const retained = !signal?.aborted && retainedList(previous);
      if (retained) return retained;
      throw error;
    }
  },
  insiders: ({ market, ticker, days, scanLimit, refresh = false }: { market: "canada" | "us"; ticker?: string; days: number; scanLimit: number; refresh?: boolean }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ market, days: String(days), scan_limit: String(scanLimit), limit: "220" });
    if (ticker?.trim()) query.set("ticker", ticker.trim().toUpperCase());
    if (refresh) query.set("refresh", "true");
    return apiRequest<InsiderSnapshot>(`/api/v1/discovery/insiders?${query.toString()}`, { timeoutMs: scanLimit <= 10 ? 12_000 : 30_000, signal });
  },
};
