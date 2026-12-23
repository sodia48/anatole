"use client";

import { analysisLines, quotedLine } from "@anatole/shared/portfolio";
import { analyzePortfolio } from "@/lib/api";
import type {
  PortfolioPositionInput,
  PortfolioSnapshot,
} from "@/lib/types";

const POSITIONS_KEY = "anatole:portfolio:v1";
const SNAPSHOT_KEY = "anatole:portfolio:snapshot:v3";
const HISTORY_KEY = "anatole:portfolio:history:v2";
const FAST_FRESH_MS = 20_000;
const HISTORY_FRESH_MS = 20 * 60 * 1000;

type CachedPortfolioSnapshot = {
  fingerprint: string;
  saved_at: number;
  snapshot: PortfolioSnapshot;
};

const requests = new Map<string, Promise<PortfolioSnapshot>>();

export function positionsFingerprint(positions: PortfolioPositionInput[]): string {
  return JSON.stringify([localStorage.getItem("anatole:portfolio:owner") || "", "CAD",
    positions.map(x => [x.symbol, x.market ?? "CA", x.quantity, x.average_cost, x.account ?? "", x.statement])]);
}

export function sharedAnalysis(positions: PortfolioPositionInput[], signal?: AbortSignal, fast = false) {
  const key = positionsFingerprint(positions) + fast;
  // Cancellation belongs to each consumer. A departing prefetch must not cancel
  // a request that the page has joined. Only the active fingerprint may render.
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  const pending = requests.get(key);
  if (pending) return pending;
  const task = analyzePortfolio(analysisLines(positions), undefined, fast).finally(() => requests.delete(key));
  requests.set(key, task);
  return task;
}

function readPositions(): PortfolioPositionInput[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(POSITIONS_KEY);
    const parsed = raw ? JSON.parse(raw) as PortfolioPositionInput[] : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) =>
      item && quotedLine(item)
      && typeof item.symbol === "string"
      && Number(item.quantity) > 0
      && Number(item.average_cost) >= 0,
    );
  } catch {
    return [];
  }
}

function readEntry(
  key: string,
  expectedFingerprint: string,
): CachedPortfolioSnapshot | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as CachedPortfolioSnapshot;
    if (
      entry.fingerprint !== expectedFingerprint
      || !entry.snapshot
      || !Number.isFinite(Number(entry.saved_at))
    ) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

function isFresh(
  key: string,
  expectedFingerprint: string,
  maxAgeMs: number,
): boolean {
  const entry = readEntry(key, expectedFingerprint);
  return Boolean(entry && Date.now() - Number(entry.saved_at) <= maxAgeMs);
}

function hasUsefulHistory(snapshot: PortfolioSnapshot): boolean {
  return (
    snapshot.performance.length > 0
    && (snapshot.risk?.history_coverage_percent ?? 0) >= 70
  );
}

function persist(
  key: string,
  portfolioFingerprint: string,
  snapshot: PortfolioSnapshot,
): void {
  try {
    window.localStorage.setItem(key, JSON.stringify({
      fingerprint: portfolioFingerprint,
      saved_at: Date.now(),
      snapshot,
    } satisfies CachedPortfolioSnapshot));
  } catch {
    // Le préchargement est best-effort.
  }
}

function announceCacheUpdate(): void {
  window.dispatchEvent(new Event("anatole:portfolio-cache-updated"));
}

async function warm(positions: PortfolioPositionInput[], key: string, fast: boolean) {
  if (isFresh(fast ? SNAPSHOT_KEY : HISTORY_KEY, key, fast ? FAST_FRESH_MS : HISTORY_FRESH_MS)) return;
  const snapshot = await sharedAnalysis(positions, undefined, fast).catch(() => null);
  if (!snapshot || positionsFingerprint(readPositions()) !== key) return;
  persist(SNAPSHOT_KEY, key, snapshot);
  if (!fast && hasUsefulHistory(snapshot)) persist(HISTORY_KEY, key, snapshot);
  announceCacheUpdate();
}

export async function prewarmPortfolio(
  mode: "fast" | "full" = "fast",
): Promise<void> {
  if (typeof window === "undefined" || document.visibilityState === "hidden") {
    return;
  }

  const positions = readPositions();
  if (!positions.length) return;

  const key = positionsFingerprint(positions);
  await Promise.all([warm(positions, key, true), mode === "full" && warm(positions, key, false)]);
}
