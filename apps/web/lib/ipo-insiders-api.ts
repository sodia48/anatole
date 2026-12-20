import { resilientFetch } from "./resilient-fetch";

export type IpoInstrumentType =
  | "company"
  | "etf"
  | "cdr"
  | "fund"
  | "other";

export type IpoItem = {
  id: string;
  event_date: string | null;
  company: string;
  symbol: string;
  symbols: string[];
  exchange: string;
  country: "Canada" | "États-Unis";
  event_type: string;
  status:
    | "Cotée"
    | "Dossier déposé"
    | "À venir"
    | "Reportée"
    | "Retirée"
    | "À confirmer";
  instrument_type: IpoInstrumentType;
  instrument_label: string;
  source_name: string;
  source_url: string;
  official: boolean;
  confidence_score: number;
  focus_available: boolean;
  offer_price: number | null;
  offer_price_low: number | null;
  offer_price_high: number | null;
  offer_currency: string;
  offer_price_status:
    | "final"
    | "range"
    | "reference"
    | "not_published";
  offer_price_label: string;
  price_source_url: string | null;
};

export type IpoSnapshot = {
  items: IpoItem[];
  total_available?: number | null;
  summary: {
    total: number;
    canada: number;
    united_states: number;
    companies: number;
    newly_listed: number;
    regulatory_filings: number;
  };
  sources: Array<{
    source: string;
    status: "available" | "partial" | "unavailable";
    count: number;
    detail: string | null;
    url: string;
  }>;
  generated_at: string;
  refresh_after_seconds: number;
  message: string | null;
};

export type InsiderTransactionType =
  | "buy"
  | "sell"
  | "grant"
  | "exercise"
  | "tax"
  | "other";
export type InsiderCurrencySource = "source" | "verified" | "inferred" | "unknown";
export type InsiderPriceType = "market" | "exercise" | "grant" | "conversion" | "private" | "unknown";
export type InsiderClassificationSource = "regulatory_code" | "provider_code" | "inferred_change" | "unknown";
export type InsiderPriceValidation = "verified" | "plausible" | "outside_market_range" | "not_applicable" | "unavailable";

export type InsiderTrade = {
  id: string;
  ticker: string;
  company: string;
  market: "Canada" | "États-Unis";
  insider_name: string;
  role: string;
  transaction_type: InsiderTransactionType;
  transaction_label: string;
  transaction_code: string;
  trade_date: string | null;
  filing_date: string | null;
  shares: number | null;
  price: number | null;
  price_currency?: string | null;
  value_currency?: string | null;
  currency_source?: InsiderCurrencySource;
  price_type?: InsiderPriceType;
  classification_source?: InsiderClassificationSource;
  price_validation?: InsiderPriceValidation;
  price_validation_detail?: string | null;
  market_price_ranges?: Array<{ listing: string; currency: string; low: number; high: number }>;
  value: number | null;
  holdings_after: number | null;
  ownership: string;
  unusual: boolean;
  source_name: string;
  source_url: string;
  official_verification_url: string;
  official_source: boolean;
  regulatory_source_name?: string | null;
};

export type InsiderSnapshot = {
  trades: InsiderTrade[];
  summary: {
    transactions: number;
    companies: number;
    buys: number;
    sells: number;
    grants_and_exercises: number;
    buy_value: number | null;
    sell_value: number | null;
    net_value: number | null;
    buy_value_currency?: string | null;
    sell_value_currency?: string | null;
    net_value_currency?: string | null;
    buy_ratio_percent: number;
    unusual_transactions: number;
  };
  sources: Array<{
    source: string;
    status: "available" | "partial" | "unavailable";
    count: number;
    detail: string | null;
    url: string;
  }>;
  market: "Canada" | "États-Unis";
  requested_ticker: string | null;
  scanned_symbols: number;
  generated_at: string;
  refresh_after_seconds: number;
  message: string | null;
};

function apiBaseUrl(): string {
  if (typeof window !== "undefined") {
    return "/api/anatole";
  }

  const configured =
    process.env.ANATOLE_API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_API_BASE_URL ??
    "https://anatole-api.onrender.com";

  return configured.replace(/\/+$/, "");
}

async function apiGet<T>(
  path: string,
  signal?: AbortSignal,
  timeoutMs = 45_000,
): Promise<T> {
  const response = await resilientFetch(
    `${apiBaseUrl()}${path}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      // The UI handles stale snapshots per query and marks them explicitly.
      allowStale: false,
      signal,
      retries: 1,
      timeoutMs,
    },
  );

  if (!response.ok) {
    let detail = `Erreur API ${response.status}`;

    try {
      const body = (await response.json()) as {
        detail?: string;
      };
      detail = body.detail ?? detail;
    } catch {
      // Conserver le message basé sur le statut.
    }

    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export async function getIpoSnapshot(
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<IpoSnapshot> {
  const query = new URLSearchParams({
    country: "all",
    instrument: "all",
    limit: "220",
  });

  if (forceRefresh) {
    query.set("refresh", "true");
  }

  const page = () => apiGet<IpoSnapshot>(
    `/api/v1/discovery/ipo?${query.toString()}`, signal, 60_000,
  );
  const first = await page();
  query.delete("refresh");
  // Finish the same snapshot before applying the local country/type/search filters.
  const byId = new Map(first.items.map(item => [item.id, item]));
  const total = first.total_available ?? first.items.length;
  let offset = first.items.length;
  while (offset > 0 && offset < total) {
    query.set("offset", String(offset));
    let next: IpoSnapshot;
    try {
      next = await page();
    } catch (error) {
      if (signal?.aborted) throw error;
      break;
    }
    if (next.generated_at !== first.generated_at ||
        (next.total_available ?? total) !== total || !next.items.length) break;
    const before = byId.size;
    for (const item of next.items) byId.set(item.id, item);
    if (byId.size === before) break;
    offset += next.items.length;
  }
  const items = Array.from(byId.values());
  return {
    ...first, items,
    summary: {
      total: items.length,
      canada: items.filter(i => i.country === "Canada").length,
      united_states: items.filter(i => i.country === "États-Unis").length,
      companies: items.filter(i => i.instrument_type === "company").length,
      newly_listed: items.filter(i => i.status === "Cotée").length,
      regulatory_filings: items.filter(i => i.status === "Dossier déposé").length,
    },
  };
}

export function getInsiderSnapshot(
  options: {
    market: "canada" | "us";
    ticker?: string;
    days: number;
    scanLimit?: number;
  },
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<InsiderSnapshot> {
  const query = new URLSearchParams({
    market: options.market,
    days: String(options.days),
    scan_limit: String(options.scanLimit ?? 16),
    limit: "220",
  });

  if (options.ticker?.trim()) {
    query.set(
      "ticker",
      options.ticker.trim().toUpperCase(),
    );
  }

  if (forceRefresh) {
    query.set("refresh", "true");
  }

  return apiGet<InsiderSnapshot>(
    `/api/v1/discovery/insiders?${query.toString()}`,
    signal,
    (options.scanLimit ?? 16) <= 10
      ? 42_000
      : 70_000,
  );
}
