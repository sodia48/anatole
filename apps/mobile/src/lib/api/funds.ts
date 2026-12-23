import { apiRequest } from "./base";

export type FundKind = "all" | "mutual" | "etf";
export type FundWindow = "ytd" | "1mo" | "3mo" | "6mo" | "1y" | "3y" | "5y" | "10y" | "max";
export type ManagedPortfolio = {
  kind: "managed";
  manager: "Wealthsimple";
  verified_at: string;
  name_fr: string;
  name_en: string;
  service_fee_fr: string;
  service_fee_en: string;
  underlying_mer_fr: string;
  underlying_mer_en: string;
  conditions_fr: string;
  conditions_en: string;
  source_url: string;
  source_url_fr: string;
  fees_url: string;
  fees_url_fr: string;
};
export type ComparisonFund = Fund & {
  price_change?: number | null;
  nav_change?: number | null;
  annualized_change?: number | null;
  published_return?: number | null;
  published_cumulative?: number | null;
  start?: string;
  end?: string;
};
export type FundWeight = { name: string; weight_pct: number };
export type FundField = "nav" | "mer_pct" | "management_fee_pct" | "risk" | "returns" | "nav_history" | "calendar_returns";
type FundCoverage = {
  status: "available" | "stale" | "not_supplied" | "rights_pending" | "unavailable" | "historical";
  as_of?: string;
  source_url?: string;
};
export type Fund = {
  code: string;
  kind: "mutual" | "etf";
  name: string;
  manager: string;
  currency: string;
  category: string;
  exposure?: string;
  series?: string;
  as_of?: string;
  source_url?: string | null;
  document_only?: boolean;
  holdings?: FundWeight[];
  holdings_date?: string;
  mer_pct?: number | null;
  management_fee_pct?: number;
  minimum?: number;
  nav?: number;
  nav_date?: string;
  coverage?: Partial<Record<FundField, FundCoverage>>;
  assets?: number;
  assets_date?: string;
  risk?: string;
  distributions?: string;
  benchmark?: string;
  conditions_fr?: string;
  conditions_en?: string;
  calendar_returns?: Record<string, number>;
  returns?: Partial<Record<"ytd" | "1y" | "3y" | "5y" | "10y", number>>;
  returns_date?: string;
};

export type FundAnalysis = {
  fund: Fund & {
    stale?: boolean;
    siblings?: Pick<Fund, "code" | "series" | "currency" | "mer_pct">[];
    geography?: FundWeight[];
    sectors?: FundWeight[];
  };
  metrics: {
    start_date?: string | null;
    end_date?: string | null;
    return_pct?: number | null;
    annualized_return_pct?: number | null;
    volatility_pct?: number | null;
    max_drawdown_pct?: number | null;
    basis?: string;
  };
};

type Directory = {
  items: Fund[];
  total: number;
  managers: { name: string }[];
  categories: string[];
  stale: boolean;
};

export type Filters = {
  kind: "all" | "mutual";
  q: string;
  manager: string;
  category: string;
  sort: "mer" | "name";
};

const endpoint = "/api/v1/discovery/funds";
export const fundsApi = {
  managed(signal?: AbortSignal) {
    return apiRequest<{ items: ManagedPortfolio[] }>(`${endpoint}/managed`, { signal });
  },
  directory(filters: Filters, offset: number, signal?: AbortSignal) {
    const params = new URLSearchParams({ ...filters, offset: String(offset), limit: "40" });
    return apiRequest<Directory>(`${endpoint}?${params}`, { signal, cache: "no-store" });
  },
  analysis(code: string, signal?: AbortSignal, window: FundWindow = "1y") {
    const suffix = window === "1y" ? "" : `?window=${window}`;
    return apiRequest<FundAnalysis>(`${endpoint}/${encodeURIComponent(code)}/analysis${suffix}`, { signal, cache: "no-store", timeoutMs: 18_000 });
  },
  compare(codes: string[], window: FundWindow, signal?: AbortSignal) {
    const selected = encodeURIComponent(codes.join(","));
    return apiRequest<{ items: ComparisonFund[]; stale: boolean }>(`${endpoint}/compare?selected=${selected}&window=${window}`, { signal, cache: "no-store", timeoutMs: 18_000 });
  },
};
