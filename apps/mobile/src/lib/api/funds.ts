import { apiRequest } from "./base";

export type FundKind = "all" | "mutual" | "etf";
export type FundWindow = "1y" | "3y" | "5y";
export type ComparisonFund = Fund & {
  price_change?: number;
  published_return?: number | null;
  start?: string;
  end?: string;
};
export type FundWeight = { name: string; weight_pct: number };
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
  mer_pct?: number | null;
  management_fee_pct?: number;
  minimum?: number;
  nav?: number;
  nav_date?: string;
  assets?: number;
  assets_date?: string;
  risk?: string;
  distributions?: string;
  benchmark?: string;
  conditions_fr?: string;
  conditions_en?: string;
  calendar_returns?: Record<string, number>;
  returns?: Partial<Record<"1y" | "3y" | "5y" | "10y", number>>;
  returns_date?: string;
};

export type FundAnalysis = {
  fund: Fund & {
    stale?: boolean;
    siblings?: Pick<Fund, "code" | "series" | "currency" | "mer_pct">[];
    holdings?: FundWeight[];
    holdings_date?: string;
    geography?: FundWeight[];
    sectors?: FundWeight[];
  };
  metrics: {
    start_date?: string | null;
    end_date?: string | null;
    return_pct?: number | null;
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
  directory(filters: Filters, offset: number, signal?: AbortSignal) {
    const params = new URLSearchParams({ ...filters, offset: String(offset), limit: "40" });
    return apiRequest<Directory>(`${endpoint}?${params}`, { signal });
  },
  analysis(code: string, signal?: AbortSignal) {
    return apiRequest<FundAnalysis>(`${endpoint}/${encodeURIComponent(code)}/analysis`, { signal, timeoutMs: 18_000 });
  },
  compare(codes: string[], window: FundWindow, signal?: AbortSignal) {
    const selected = encodeURIComponent(codes.join(","));
    return apiRequest<{ items: ComparisonFund[] }>(`${endpoint}/compare?selected=${selected}&window=${window}`, { signal, timeoutMs: 18_000 });
  },
};
