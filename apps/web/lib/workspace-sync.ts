import type {
  AdvisorProfile,
  AlertRule,
  PortfolioPositionInput,
} from "./types";
import type {
  FocusLayout,
  FocusScript,
} from "@/components/focus-pro/types";
import type { TerminalRadarPreset } from "@anatole/shared";

export const WORKSPACE_SYNC_EVENT = "anatole-workspace-sync-applied";

export type CockpitLayout = {name: string; template: number; widgets: string[]; half: string[]};
export type WatchAnnotation = {note: string; label: string; color: string};
export type CockpitPreferences = {
  active: number;
  layouts: Record<string, CockpitLayout>;
  notes: Record<string, WatchAnnotation>;
  updated: number;
};

export type SyncedPreferences = {
  theme: "dark" | "blue";
  density: "comfortable" | "compact";
  decimals: 2 | 3;
  default_range: "1m" | "3m" | "6m" | "1y" | "5y";
  default_universe: "tsx60" | "composite" | "tsxv";
  language: "fr" | "en";
};

export type SyncedWorkspaceData = {
  watchlist: string[];
  portfolio: PortfolioPositionInput[];
  alerts: AlertRule[];
  preferences: SyncedPreferences;
  advisor_profile: AdvisorProfile | null;
  advisor_workspace: Record<string, unknown>;
  cockpit_universe: "tsx60" | "composite" | "tsxv";
  pro_cockpit?: CockpitPreferences | null;
  comparator_symbols: string[];
  focus_layouts: FocusLayout[];
  focus_scripts: FocusScript[];
  terminal_presets: TerminalRadarPreset[];
};

export type LocalWorkspaceSnapshot = {
  data: SyncedWorkspaceData;
  present: Record<keyof SyncedWorkspaceData, boolean>;
};

const PORTFOLIO_OWNER = "anatole:portfolio:owner";
const KEYS = {
  watchlist: "anatole.watchlist.v1",
  portfolio: "anatole:portfolio:v1",
  alerts: "anatole:alerts:v1",
  preferences: "anatole.preferences.v0.4",
  advisor_profile: "anatole:advisor-profile:v1",
  advisor_workspace: "anatole:advisor-workspace:v4",
  cockpit_universe: "anatole-cockpit-universe",
  pro_cockpit: "anatole:cockpit:v1",
  comparator_symbols: "anatole:comparison-symbols:v1",
  focus_layouts: "anatole:focus-layouts:v1",
  focus_scripts: "anatole:focus-scripts:v1",
  terminal_presets: "anatole:terminal-presets:v1",
} as const;

// Anonymous annotations must never be merged into a signed-in workspace.
export const cockpitKey = (owner?: string) => KEYS.pro_cockpit + (owner ? ":account:" + owner : ":guest");

export function parseCockpit(raw: string | null): CockpitPreferences {
  const data = parseJson<CockpitPreferences | null>(raw, null);
  return data?.layouts && data.notes && Number.isInteger(data.active)
    ? data : {active: 0, layouts: {}, notes: {}, updated: 0};
}

// Save against the current owner's latest copy, even if a quote refresh or
// a second tab updated another security since the editor was opened.
export function saveLocalCockpit(key: string, patch: Partial<CockpitPreferences>) {
  const store = window.localStorage;
  const current = parseCockpit(store.getItem(key));
  const data = {
    ...current, ...patch,
    notes: {...current.notes, ...patch.notes},
    updated: Math.max(Date.now(), (current.updated || 0) + 1),
  };
  store.setItem(key, JSON.stringify(data));
  window.dispatchEvent(new Event("anatole:layout"));
}

const DEFAULT_PREFERENCES: SyncedPreferences = {
  theme: "dark",
  density: "comfortable",
  decimals: 2,
  default_range: "1y",
  default_universe: "tsx60",
  language: "fr",
};

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function symbols(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim().toUpperCase().replace(/\.TO$/, ""))
      .filter((item) => /^[A-Z0-9.^-]{1,15}$/.test(item)),
  )].slice(0, max);
}

function portfolio(value: unknown): PortfolioPositionInput[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const output: PortfolioPositionInput[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<PortfolioPositionInput>;
    const market = item.market === "US" || item.market === "INTL" ? item.market : "CA";
    const rawSymbol = String(item.symbol ?? "").trim().toUpperCase();
    const symbol = market === "CA" ? rawSymbol.replace(/\.TO$/, "") : rawSymbol;
    const quantity = Number(item.quantity);
    const averageCost = Number(item.average_cost);
    const key = portfolioIdentity({ ...item, market, symbol, quantity, average_cost: averageCost });
    if (!symbol || seen.has(key) || !Number.isFinite(quantity) || !Number.isFinite(averageCost) || quantity <= 0 || averageCost < 0) continue;
    seen.add(key);
    output.push({ ...item, symbol, quantity, average_cost: averageCost, market });
  }
  return checkedPortfolio(output);
}

function alerts(value: unknown): AlertRule[] {
  if (!Array.isArray(value)) return [];
  const output: AlertRule[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as AlertRule;
    if (!item.id || !item.symbol || seen.has(item.id)) continue;
    seen.add(item.id);
    output.push(item);
  }
  return output.slice(0, 50);
}

const CHART_TYPES = new Set([
  "candles", "bars", "line", "area", "heikin_ashi",
]);
const TIMEFRAMES = new Set([
  "1m", "2m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M",
]);
const DRAWING_TOOLS = new Set([
  "trendline", "horizontal_line", "vertical_line", "ray", "rectangle",
  "parallel_channel", "fib_retracement", "fib_extension", "price_range",
  "date_range", "text",
]);

function focusLayouts(value: unknown): FocusLayout[] {
  if (!Array.isArray(value)) return [];
  const output: FocusLayout[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<FocusLayout>;
    const id = String(item.id ?? "").trim().slice(0, 80);
    const ticker = String(item.ticker ?? "")
      .trim().toUpperCase().replace(/\.TO$/, "").slice(0, 15);
    if (!id || !ticker || seen.has(id)) continue;
    seen.add(id);
    const drawings = Array.isArray(item.drawings)
      ? item.drawings.filter((drawing) => (
          drawing && DRAWING_TOOLS.has(drawing.tool)
          && Array.isArray(drawing.anchors)
        )).slice(0, 50)
      : [];
    const indicators = Array.isArray(item.indicators)
      ? item.indicators.filter((indicator) => (
          indicator && typeof indicator.id === "string"
          && typeof indicator.definition_id === "string"
        )).slice(0, 20)
      : [];
    const comparisons = Array.isArray(item.comparisons)
      ? item.comparisons.filter((comparison) => (
          comparison && typeof comparison.symbol === "string"
        )).slice(0, 5)
      : [];
    output.push({
      id,
      name: String(item.name ?? ticker).trim().slice(0, 80) || ticker,
      ticker,
      chart_type: CHART_TYPES.has(String(item.chart_type))
        ? item.chart_type as FocusLayout["chart_type"]
        : "candles",
      timeframe: TIMEFRAMES.has(String(item.timeframe))
        ? item.timeframe as FocusLayout["timeframe"]
        : "1D",
      indicators,
      drawings,
      comparisons,
      panes: Array.isArray(item.panes) ? item.panes.slice(0, 6) : [],
      fundamentals_visible: Boolean(item.fundamentals_visible),
      updated_at: typeof item.updated_at === "string" ? item.updated_at : null,
    });
  }
  return output.slice(0, 10);
}

function focusScripts(value: unknown): FocusScript[] {
  if (!Array.isArray(value)) return [];
  const output: FocusScript[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<FocusScript>;
    const id = String(item.id ?? "").trim().slice(0, 80);
    const source = String(item.source ?? "").slice(0, 8_000);
    if (!id || !source || seen.has(id)) continue;
    seen.add(id);
    output.push({
      id,
      name: String(item.name ?? "Anatole Script").trim().slice(0, 80),
      source,
      updated_at: typeof item.updated_at === "string" ? item.updated_at : null,
    });
  }
  return output.slice(0, 10);
}

function terminalPresets(value: unknown): TerminalRadarPreset[] {
  if (!Array.isArray(value)) return [];
  const output: TerminalRadarPreset[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<TerminalRadarPreset>;
    const id = String(item.id ?? "").trim().slice(0, 80);
    const name = String(item.name ?? "").trim().slice(0, 80);
    const allowedSorts = new Set(["score_desc", "score_asc", "volume_desc", "momentum_desc", "change_desc", "change_asc"]);
    if (!id || !name || seen.has(id) || !allowedSorts.has(String(item.sort))) continue;
    seen.add(id);
    output.push({
      id,
      name,
      filters: item.filters && typeof item.filters === "object" ? item.filters : {},
      sort: item.sort as TerminalRadarPreset["sort"],
      created_at: typeof item.created_at === "string" ? item.created_at : null,
      updated_at: typeof item.updated_at === "string" ? item.updated_at : null,
    });
  }
  return output.slice(0, 10);
}

function preferences(value: unknown): SyncedPreferences {
  if (!value || typeof value !== "object") return DEFAULT_PREFERENCES;
  const raw = value as Partial<{
    theme: string;
    density: string;
    decimals: number;
    defaultRange: string;
    default_range: string;
    defaultUniverse: string;
    default_universe: string;
    language: string;
  }>;
  const range = raw.default_range ?? raw.defaultRange;
  const universe = raw.default_universe ?? raw.defaultUniverse;
  return {
    theme: raw.theme === "blue" ? "blue" : "dark",
    density: raw.density === "compact" ? "compact" : "comfortable",
    decimals: raw.decimals === 3 ? 3 : 2,
    default_range: ["1m", "3m", "6m", "1y", "5y"].includes(range ?? "")
      ? (range as SyncedPreferences["default_range"])
      : "1y",
    default_universe: universe === "composite" || universe === "tsxv" ? universe : "tsx60",
    language: raw.language === "en" ? "en" : "fr",
  };
}

export function emptyWorkspace(): SyncedWorkspaceData {
  return {
    watchlist: [],
    portfolio: [],
    alerts: [],
    preferences: DEFAULT_PREFERENCES,
    advisor_profile: null,
    advisor_workspace: {},
    cockpit_universe: "tsx60",
    pro_cockpit: null,
    comparator_symbols: [],
    focus_layouts: [],
    focus_scripts: [],
    terminal_presets: [],
  };
}

export function readLocalWorkspace(owner?: string): LocalWorkspaceSnapshot {
  if (typeof window === "undefined") {
    const data = emptyWorkspace();
    return {
      data,
      present: Object.fromEntries(
        Object.keys(data).map((key) => [key, false]),
      ) as LocalWorkspaceSnapshot["present"],
    };
  }

  const raw = Object.fromEntries(
    Object.entries(KEYS).map(([key, storageKey]) => [key, window.localStorage.getItem(key === "pro_cockpit" ? cockpitKey(owner) : storageKey)]),
  ) as Record<keyof typeof KEYS, string | null>;

  const activeOwner = window.localStorage.getItem(PORTFOLIO_OWNER);
  if (activeOwner && activeOwner !== owner) raw.portfolio = null;
  const universe = raw.cockpit_universe === "composite" || raw.cockpit_universe === "tsxv"
    ? raw.cockpit_universe
    : "tsx60";
  return {
    data: {
      watchlist: symbols(parseJson(raw.watchlist, []), 30),
      portfolio: portfolio(parseJson(raw.portfolio, [])),
      alerts: alerts(parseJson(raw.alerts, [])),
      preferences: preferences(parseJson(raw.preferences, DEFAULT_PREFERENCES)),
      advisor_profile: parseJson<AdvisorProfile | null>(raw.advisor_profile, null),
      advisor_workspace: parseJson<Record<string, unknown>>(raw.advisor_workspace, {}),
      cockpit_universe: universe,
      pro_cockpit: parseJson<CockpitPreferences | null>(raw.pro_cockpit, null),
      comparator_symbols: symbols(parseJson(raw.comparator_symbols, []), 5),
      focus_layouts: focusLayouts(parseJson(raw.focus_layouts, [])),
      focus_scripts: focusScripts(parseJson(raw.focus_scripts, [])),
      terminal_presets: terminalPresets(parseJson(raw.terminal_presets, [])),
    },
    present: Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, value !== null]),
    ) as LocalWorkspaceSnapshot["present"],
  };
}

function checkedPortfolio(items: PortfolioPositionInput[]) {
  if (items.length > 100) throw new RangeError("Portefeuille · 100 positions maximum");
  return items;
}

function portfolioIdentity(item: PortfolioPositionInput): string {
  return `${item.account ?? ""}:${item.market ?? "CA"}:${item.symbol}`;
}

function mergeBySymbol(
  remote: PortfolioPositionInput[],
  local: PortfolioPositionInput[],
): PortfolioPositionInput[] {
  const values = new Map<string, PortfolioPositionInput>();
  for (const item of remote) values.set(portfolioIdentity(item), item);
  for (const item of local) values.set(portfolioIdentity(item), item);
  return checkedPortfolio([...values.values()]);
}

function mergeAlerts(remote: AlertRule[], local: AlertRule[]): AlertRule[] {
  const values = new Map<string, AlertRule>();
  for (const item of remote) values.set(item.id, item);
  for (const item of local) values.set(item.id, item);
  return [...values.values()].slice(0, 50);
}

export function mergeWorkspace(
  remote: SyncedWorkspaceData,
  local: LocalWorkspaceSnapshot,
): SyncedWorkspaceData {
  return {
    watchlist: symbols([...remote.watchlist, ...local.data.watchlist], 30),
    portfolio: local.present.portfolio
      ? mergeBySymbol(remote.portfolio, local.data.portfolio)
      : remote.portfolio,
    alerts: local.present.alerts
      ? mergeAlerts(remote.alerts, local.data.alerts)
      : remote.alerts,
    preferences: local.present.preferences ? local.data.preferences : remote.preferences,
    advisor_profile: local.present.advisor_profile
      ? local.data.advisor_profile
      : remote.advisor_profile,
    advisor_workspace: local.present.advisor_workspace
      ? local.data.advisor_workspace
      : remote.advisor_workspace ?? {},
    cockpit_universe: local.present.cockpit_universe
      ? local.data.cockpit_universe
      : remote.cockpit_universe,
    pro_cockpit: (local.data.pro_cockpit?.updated ?? 0) > (remote.pro_cockpit?.updated ?? 0)
      ? local.data.pro_cockpit : remote.pro_cockpit ?? null,
    comparator_symbols: symbols(
      [...remote.comparator_symbols, ...local.data.comparator_symbols],
      5,
    ),
    focus_layouts: local.present.focus_layouts
      ? mergeById(remote.focus_layouts ?? [], local.data.focus_layouts, 10)
      : remote.focus_layouts ?? [],
    focus_scripts: local.present.focus_scripts
      ? mergeById(remote.focus_scripts ?? [], local.data.focus_scripts, 10)
      : remote.focus_scripts ?? [],
    terminal_presets: local.present.terminal_presets
      ? mergeById(remote.terminal_presets ?? [], local.data.terminal_presets, 10)
      : remote.terminal_presets ?? [],
  };
}

function mergeById<T extends { id: string }>(
  remote: T[],
  local: T[],
  max: number,
): T[] {
  const values = new Map<string, T>();
  for (const item of remote) values.set(item.id, item);
  for (const item of local) values.set(item.id, item);
  return [...values.values()].slice(0, max);
}

function writeJson(key: string, value: unknown) {
  window.localStorage.setItem(key, JSON.stringify(value));
}

// Focus/Terminal do not own the portfolio or the remainder of the workspace.
export function saveWorkspaceField<K extends "focus_layouts" | "focus_scripts" | "terminal_presets" | "alerts">(
  owner: string | undefined, field: K, value: SyncedWorkspaceData[K],
): boolean {
  if (!["focus_layouts", "focus_scripts", "terminal_presets", "alerts"].includes(field) || !Array.isArray(value)) return false;
  if ((window.localStorage.getItem(PORTFOLIO_OWNER) ?? "") !== (owner ?? "")) return false;
  writeJson(KEYS[field], value.slice(0, field === "alerts" ? 50 : 10));
  window.dispatchEvent(new CustomEvent(WORKSPACE_SYNC_EVENT));
  return true;
}

export function writeLocalWorkspace(data: SyncedWorkspaceData, owner?: string): void {
  if (typeof window === "undefined") return;
  const active = window.localStorage.getItem(PORTFOLIO_OWNER);
  if (owner && active !== null && active !== owner) return;
  checkedPortfolio(data.portfolio);
  writeJson(KEYS.watchlist, data.watchlist);
  writeJson(KEYS.portfolio, data.portfolio);
  writeJson(KEYS.alerts, data.alerts);
  writeJson(KEYS.preferences, {
    theme: data.preferences.theme,
    density: data.preferences.density,
    decimals: data.preferences.decimals,
    defaultRange: data.preferences.default_range,
    defaultUniverse: data.preferences.default_universe,
    language: data.preferences.language,
  });
  if (data.advisor_profile) {
    writeJson(KEYS.advisor_profile, data.advisor_profile);
  } else {
    window.localStorage.removeItem(KEYS.advisor_profile);
  }
  writeJson(KEYS.advisor_workspace, data.advisor_workspace ?? {});
  window.localStorage.setItem(KEYS.cockpit_universe, data.cockpit_universe);
  if (data.pro_cockpit) {
    const key = cockpitKey(owner);
    if (data.pro_cockpit.updated >= parseCockpit(window.localStorage.getItem(key)).updated) {
      writeJson(key, data.pro_cockpit);
    }
  }
  writeJson(KEYS.comparator_symbols, data.comparator_symbols);
  writeJson(KEYS.focus_layouts, (data.focus_layouts ?? []).slice(0, 10));
  writeJson(KEYS.focus_scripts, (data.focus_scripts ?? []).slice(0, 10));
  writeJson(KEYS.terminal_presets, (data.terminal_presets ?? []).slice(0, 10));
  window.dispatchEvent(new Event("anatole-watchlist-change"));
  window.dispatchEvent(new CustomEvent(WORKSPACE_SYNC_EVENT));
}

export function workspaceFingerprint(data: SyncedWorkspaceData): string {
  return JSON.stringify(data);
}

// The legacy active key is also consumed by Focus and the economic simulator.
// Park unsent edits under their owner before switching the active workspace.
export function switchPortfolio(owner = "") {
  const storage = window.localStorage;
  const previous = storage.getItem(PORTFOLIO_OWNER) ?? "";
  if (previous === owner) return;
  const key = KEYS.portfolio;
  const saved = storage.getItem(key);
  if (previous && saved) storage.setItem(key + ":" + previous, saved);
  const next = owner ? storage.getItem(key + ":" + owner) : null;
  if (previous || next) storage.setItem(key, next || "[]");
  storage.setItem(PORTFOLIO_OWNER, owner);
  for (const name of ["snapshot:v2", "history:v1", "snapshot:v3", "history:v2"]) storage.removeItem("anatole:portfolio:" + name);
  window.dispatchEvent(new CustomEvent(WORKSPACE_SYNC_EVENT));
}
