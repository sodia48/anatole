import type { AlertRule, PortfolioPositionInput, SyncedWorkspaceData } from "./api/types";
import { normalizeTicker } from "./ticker";

export const positionKey = (item: PortfolioPositionInput) =>
  [item.account ?? "", item.market ?? "CA", normalizeTicker(item.symbol)].join(":");
export function bounded(items: PortfolioPositionInput[]) {
  if (items.length > 100) throw new RangeError("100 positions maximum");
  return items;
}

function mergeBy<T>(remote: T[], local: T[], key: (item: T) => string, max: number): T[] {
  const values = new Map<string, T>();
  for (const item of remote) values.set(key(item), item);
  for (const item of local) values.set(key(item), item);
  return [...values.values()].slice(0, max);
}

export function mergeWorkspaceData(remote: SyncedWorkspaceData, local: SyncedWorkspaceData): SyncedWorkspaceData {
  const watchlist = [...new Set([...remote.watchlist, ...local.watchlist].map(normalizeTicker).filter(Boolean))].slice(0, 30);
  const portfolio = bounded(mergeBy<PortfolioPositionInput>(remote.portfolio, local.portfolio, positionKey, Infinity));
  const alerts = mergeBy<AlertRule>(remote.alerts, local.alerts, (item) => item.id, 50);
  const preferences = (local.preferences.onboarding_version ?? 0) > (remote.preferences.onboarding_version ?? 0)
    ? { ...remote.preferences, ...local.preferences }
    : remote.preferences;
  return {
    ...remote,
    watchlist,
    portfolio,
    alerts,
    preferences,
    cockpit_universe: remote.cockpit_universe,
    comparator_symbols: [...new Set([...remote.comparator_symbols, ...local.comparator_symbols].map(normalizeTicker).filter(Boolean))].slice(0, 5),
    focus_layouts: local.focus_layouts.length ? local.focus_layouts : remote.focus_layouts,
    focus_scripts: local.focus_scripts.length ? local.focus_scripts : remote.focus_scripts,
    terminal_presets: mergeBy(remote.terminal_presets ?? [], local.terminal_presets ?? [], (item) => item.id, 10),
  };
}
