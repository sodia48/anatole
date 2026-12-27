import { resilientFetch } from "./resilient-fetch";

import type { IpoSnapshot } from "@anatole/shared";
import { completeIpoList, missingIpoSource, readIpoPages } from "@anatole/shared/ipo";
export type { IpoItem, IpoInstrumentType, IpoSnapshot } from "@anatole/shared";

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
      retries: path.startsWith("/api/v1/discovery/ipo?") ? 0 : 1,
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
  current?: IpoSnapshot,
): Promise<IpoSnapshot> {
  const read = (offset: number, limit: number) => {
    const query = new URLSearchParams({ country: "all", instrument: "all", limit: String(limit), progressive: "true" });
    if (offset) query.set("offset", String(offset));
    if (!offset && forceRefresh) query.set("refresh", "true");
    return apiGet<IpoSnapshot>(`/api/v1/discovery/ipo?${query}`, signal, 60_000);
  };
  // A one-row probe avoids repeatedly transferring the full directory while
  // documents are still being checked. Never retry a manual refresh per page.
  if (!forceRefresh && current && completeIpoList(current)) {
    const probe = await read(0, 1);
    if (probe.generated_at === current.generated_at && probe.total_available === current.total_available
        && !missingIpoSource(probe)) return current;
  }
  return readIpoPages(read, signal);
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
