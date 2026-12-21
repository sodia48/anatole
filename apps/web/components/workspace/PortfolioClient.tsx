"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  BarChart3,
  Download,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "@/components/layout/AppIcons";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  analyzePortfolio,
  searchSymbols,
} from "@/lib/api";
import type {
  PortfolioAllocation,
  PortfolioMarket,
  PortfolioPositionInput,
  PortfolioSnapshot,
  SymbolSearchItem,
} from "@/lib/types";

import { WORKSPACE_SYNC_EVENT } from "@/lib/workspace-sync";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";
import {
  beginPortfolioObservation,
  elapsedPortfolioMs,
  formatPortfolioMs,
  markPortfolioObservation,
  portfolioSpeedGrade,
  type PortfolioObservation,
  type PortfolioObservationHandle,
} from "@/lib/portfolio-observatory";
import { PortfolioIntelligence } from "./PortfolioIntelligence";
import { PortfolioPerformancePanel } from "./PortfolioPerformancePanel";

import "./Workspace.css";

const STORAGE_KEY = "anatole:portfolio:v1";
const SNAPSHOT_CACHE_KEY = "anatole:portfolio:snapshot:v2";
const HISTORY_SNAPSHOT_CACHE_KEY = "anatole:portfolio:history:v1";
// La valorisation reste fraîche 24 h; le dernier historique complet peut être
// montré jusqu'à 7 jours pendant que le recalcul frais arrive en arrière-plan.
const SNAPSHOT_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const HISTORY_SNAPSHOT_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PORTFOLIO_FAST_HEAD_START_MS = 900;
const MONEY_FORMATTERS = new Map<string, Intl.NumberFormat>();

const COLORS = [
  "#2d76ff",
  "#16c79a",
  "#8a63ff",
  "#f5a742",
  "#00b8d9",
  "#ff6b8a",
  "#7ecb55",
  "#c58cff",
];

function money(value: number, currency = "CAD", language: AnatoleLanguage = "fr"): string {
  const key = `${language}:${currency}`;
  let formatter = MONEY_FORMATTERS.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(localeFor(language), {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    });
    MONEY_FORMATTERS.set(key, formatter);
  }
  return formatter.format(value);
}

function percent(value: number | null, digits = 1): string {
  return value === null ? "N/D" : `${value >= 0 ? "+" : ""}${value.toFixed(digits)} %`;
}

function tone(value: number): string {
  return value > 0.001 ? "anatole-ws_positive__" : value < -0.001 ? "anatole-ws_negative__" : "";
}

function riskLabel(value: NonNullable<PortfolioSnapshot["risk"]>["risk_level"], language: AnatoleLanguage): string {
  if (!value) return pick(language, "N/D", "N/A");
  if (language === "fr") return value;
  return ({
    Faible: "Low",
    Modéré: "Moderate",
    Élevé: "High",
    "Très élevé": "Very high",
  } as Record<string, string>)[value] ?? value;
}

function optionalFixed(value: number | null, digits: number, language: AnatoleLanguage, suffix = ""): string {
  return value === null ? pick(language, "N/D", "N/A") : `${value.toFixed(digits)}${suffix}`;
}

function hasCompleteHistory(snapshot: PortfolioSnapshot | null): boolean {
  if (!snapshot) return false;
  return snapshot.performance.length > 0 && (snapshot.risk?.history_coverage_percent ?? 0) >= 70;
}

function positionsFingerprint(positions: PortfolioPositionInput[]): string {
  return JSON.stringify(positions.map((position) => ({
    symbol: position.symbol,
    market: position.market ?? "CA",
    quantity: position.quantity,
    average_cost: position.average_cost,
  })));
}

type CachedPortfolioSnapshot = {
  fingerprint: string;
  saved_at: number;
  snapshot: PortfolioSnapshot;
};

function readPortfolioCache(
  key: string,
  positions: PortfolioPositionInput[],
  maxAgeMs: number,
): PortfolioSnapshot | null {
  if (typeof window === "undefined" || !positions.length) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedPortfolioSnapshot;
    if (
      cached.fingerprint !== positionsFingerprint(positions)
      || !cached.snapshot
      || Date.now() - Number(cached.saved_at) > maxAgeMs
    ) {
      return null;
    }
    return cached.snapshot;
  } catch {
    return null;
  }
}

function loadCachedPortfolioSnapshot(positions: PortfolioPositionInput[]): PortfolioSnapshot | null {
  const historical = readPortfolioCache(
    HISTORY_SNAPSHOT_CACHE_KEY,
    positions,
    HISTORY_SNAPSHOT_CACHE_MAX_AGE_MS,
  );
  const valuation = readPortfolioCache(
    SNAPSHOT_CACHE_KEY,
    positions,
    SNAPSHOT_CACHE_MAX_AGE_MS,
  );

  if (valuation && historical && hasCompleteHistory(historical)) {
    return mergeFastSnapshotWithHistory(valuation, historical);
  }
  return valuation ?? historical;
}

function writePortfolioCache(
  key: string,
  fingerprint: string,
  snapshot: PortfolioSnapshot,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify({
      fingerprint,
      saved_at: Date.now(),
      snapshot,
    } satisfies CachedPortfolioSnapshot));
  } catch {
    // Le portefeuille reste utilisable si le stockage local est indisponible.
  }
}

function saveCachedPortfolioSnapshot(fingerprint: string, snapshot: PortfolioSnapshot): void {
  writePortfolioCache(SNAPSHOT_CACHE_KEY, fingerprint, snapshot);
}

function saveHistoricalPortfolioSnapshot(fingerprint: string, snapshot: PortfolioSnapshot): void {
  if (hasCompleteHistory(snapshot)) {
    writePortfolioCache(HISTORY_SNAPSHOT_CACHE_KEY, fingerprint, snapshot);
  }
}

function mergeFastSnapshotWithHistory(
  fastSnapshot: PortfolioSnapshot,
  historicalSnapshot: PortfolioSnapshot,
): PortfolioSnapshot {
  if (!hasCompleteHistory(historicalSnapshot)) return fastSnapshot;

  const previousPositions = new Map(
    historicalSnapshot.positions.map((item) => [item.symbol, item]),
  );
  const positions = fastSnapshot.positions.map((item) => {
    const previous = previousPositions.get(item.symbol);
    return previous ? {
      ...item,
      momentum_20d: previous.momentum_20d,
      rsi_14: previous.rsi_14,
      relative_volume: previous.relative_volume,
      trend: previous.trend,
      score: previous.score,
    } : item;
  });

  const risk = fastSnapshot.risk && historicalSnapshot.risk ? {
    ...historicalSnapshot.risk,
    concentration_hhi: fastSnapshot.risk.concentration_hhi,
    top_position_percent: fastSnapshot.risk.top_position_percent,
    top_three_percent: fastSnapshot.risk.top_three_percent,
    diversification_score: fastSnapshot.risk.diversification_score,
  } : historicalSnapshot.risk;

  return {
    ...fastSnapshot,
    positions,
    portfolio_score: historicalSnapshot.portfolio_score,
    performance: historicalSnapshot.performance,
    risk,
    performance_horizons: historicalSnapshot.performance_horizons,
    contribution_horizons: historicalSnapshot.contribution_horizons,
    correlation: historicalSnapshot.correlation,
    stress_tests: historicalSnapshot.stress_tests,
    risk_reading: historicalSnapshot.risk_reading,
    methodology: historicalSnapshot.methodology,
  };
}

function logPortfolioSnapshot(kind: "fast" | "full", snapshot: PortfolioSnapshot): void {
  if (process.env.NODE_ENV !== "production") {
    console.debug(`portfolio-${kind}`, {
      performance: snapshot.performance.length,
      risk: snapshot.risk,
    });
  }
}

function visiblePortfolioNotes(snapshot: PortfolioSnapshot): string[] {
  const historyIsUsable = (snapshot.risk?.history_coverage_percent ?? 0) >= 70 && snapshot.performance.length > 0;
  return snapshot.notes.filter((note) => !historyIsUsable || !/couverture historique/i.test(note));
}

function normalizePortfolioSymbol(value: string, market: PortfolioMarket): string {
  const clean = value.trim().toUpperCase();
  return market === "CA" ? clean.replace(/\.TO$/, "") : clean;
}

function portfolioMarketLabel(market: PortfolioMarket, language: AnatoleLanguage): string {
  if (market === "US") return pick(language, "États-Unis", "United States");
  if (market === "INTL") return pick(language, "International", "International");
  return pick(language, "Canada", "Canada");
}

function loadPositions(): PortfolioPositionInput[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as PortfolioPositionInput[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (item) =>
            item &&
            typeof item.symbol === "string" &&
            Number(item.quantity) > 0 &&
            Number(item.average_cost) >= 0,
        )
      : [];
  } catch {
    return [];
  }
}

function AllocationCard({ title, items, totalLabel, language }: { title: string; items: PortfolioAllocation[]; totalLabel: string; language: AnatoleLanguage }) {
  let cursor = 0;
  const stops = items.map((item, index) => {
    const start = cursor;
    cursor += item.weight_percent;
    return `${COLORS[index % COLORS.length]} ${start}% ${cursor}%`;
  });
  return (
    <section className={`panel ${"anatole-ws_panel__"}`}>
      <div className={"anatole-ws_cardHeader__"}>
        <div><span className="eyebrow">{pick(language, "RÉPARTITION", "ALLOCATION")}</span><h3>{title}</h3></div>
      </div>
      <div className={"anatole-ws_allocationLayout__"}>
        <div className={"anatole-ws_donut__"} style={{ background: items.length ? `conic-gradient(${stops.join(",")})` : "var(--surface-raised)" }}>
          <strong>{items.length}</strong><small>{totalLabel}</small>
        </div>
        <div className={"anatole-ws_allocationList__"}>
          {items.slice(0, 8).map((item, index) => (
            <div className={"anatole-ws_allocationRow__"} key={item.key}>
              <span><i style={{ display: "inline-block", width: 7, height: 7, marginRight: 7, borderRadius: 99, background: COLORS[index % COLORS.length] }} />{item.label}</span>
              <span className={"anatole-ws_progress__"}><i style={{ width: `${Math.min(item.weight_percent, 100)}%` }} /></span>
              <strong>{item.weight_percent.toFixed(1)} %</strong>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

type PortfolioClientProps = {
  initialIntelligenceTab?:
    | "performance"
    | "contribution"
    | "risk"
    | "correlation"
    | "stress";
};

export function PortfolioClient({
  initialIntelligenceTab = "performance",
}: PortfolioClientProps = {}) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("PortfolioClient", language);
  const searchParams = useSearchParams();
  const importedRef = useRef<HTMLInputElement>(null);
  const refreshControllerRef = useRef<AbortController | null>(null);
  const [positions, setPositions] = useState<PortfolioPositionInput[]>([]);
  const [symbol, setSymbol] = useState("");
  const [market, setMarket] = useState<PortfolioMarket>("CA");
  const [quantity, setQuantity] = useState("10");
  const [averageCost, setAverageCost] = useState("");
  const [suggestions, setSuggestions] = useState<SymbolSearchItem[]>([]);
  const [snapshot, setSnapshot] = useState<PortfolioSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setHistoryError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(true);
  const [snapshotFromCache, setSnapshotFromCache] = useState(false);
  const [observation, setObservation] = useState<PortfolioObservation | null>(null);
  const observationRef = useRef<PortfolioObservationHandle | null>(null);
  const refreshSequenceRef = useRef(0);
  const snapshotRef = useRef<PortfolioSnapshot | null>(null);
  const snapshotPositionsRef = useRef("");
  const refreshPositionsRef = useRef("");

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useLayoutEffect(() => {
    if (!observationRef.current) observationRef.current = beginPortfolioObservation();
    const saved = loadPositions();
    const add = searchParams.get("add")?.toUpperCase().replace(/\.TO$/, "");
    const nextPositions = add && !saved.some((item) => item.symbol === add)
      ? [...saved, { symbol: add, quantity: 1, average_cost: 0 }]
      : saved;
    const cached = loadCachedPortfolioSnapshot(nextPositions);
    let cancelled = false;

    // React lint interdit les setState synchrones dans le corps d'un effect.
    // Une microtask conserve le démarrage avant la prochaine opportunité de
    // peinture tout en évitant une cascade synchrone de renders.
    queueMicrotask(() => {
      if (cancelled) return;

      setPositions(nextPositions);
      setBuilderOpen(nextPositions.length === 0 || Boolean(add));
      if (cached) {
        const fingerprint = positionsFingerprint(nextPositions);
        snapshotRef.current = cached;
        snapshotPositionsRef.current = fingerprint;
        setSnapshot(cached);
        setSnapshotFromCache(true);
      }
      if (observationRef.current) {
        setObservation(markPortfolioObservation(observationRef.current, {
          cache_hit: Boolean(cached),
          display_ms: cached ? elapsedPortfolioMs(observationRef.current) : null,
        }));
      }
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  useEffect(() => {
    const applySyncedPositions = () => {
      const synced = loadPositions();
      setPositions((current) => positionsFingerprint(current) === positionsFingerprint(synced) ? current : synced);
    };
    window.addEventListener(WORKSPACE_SYNC_EVENT, applySyncedPositions);
    return () => window.removeEventListener(WORKSPACE_SYNC_EVENT, applySyncedPositions);
  }, []);

  useEffect(() => {
    const applyPrewarmedSnapshot = () => {
      const currentPositions = loadPositions();
      const cached = loadCachedPortfolioSnapshot(currentPositions);
      if (!cached) return;
      const fingerprint = positionsFingerprint(currentPositions);
      if (fingerprint !== positionsFingerprint(positions)) return;

      snapshotRef.current = cached;
      snapshotPositionsRef.current = fingerprint;
      setSnapshot(cached);
      setSnapshotFromCache(true);
    };

    window.addEventListener(
      "anatole:portfolio-cache-updated",
      applyPrewarmedSnapshot,
    );
    return () => window.removeEventListener(
      "anatole:portfolio-cache-updated",
      applyPrewarmedSnapshot,
    );
  }, [positions]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
  }, [hydrated, positions]);

  useEffect(() => {
    if (market !== "CA" || !symbol.trim()) {
      const timer = window.setTimeout(() => setSuggestions([]), 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await searchSymbols(symbol, controller.signal);
        setSuggestions(response.items.slice(0, 6));
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [market, symbol]);

  const refresh = async (
    current = positions,
    options: { fullOnly?: boolean } = {},
  ) => {
    if (!current.length) {
      refreshControllerRef.current?.abort();
      refreshPositionsRef.current = "";
      snapshotRef.current = null;
      snapshotPositionsRef.current = "";
      setSnapshot(null);
      setSnapshotFromCache(false);
      setLoading(false);
      setError(null);
      setHistoryError(null);
      try {
        window.localStorage.removeItem(SNAPSHOT_CACHE_KEY);
        window.localStorage.removeItem(HISTORY_SNAPSHOT_CACHE_KEY);
      } catch {
        // Ignore storage failures.
      }
      return;
    }
    const targetPositions = positionsFingerprint(current);
    if (
      refreshControllerRef.current
      && !refreshControllerRef.current.signal.aborted
      && refreshPositionsRef.current === targetPositions
    ) {
      return;
    }
    refreshControllerRef.current?.abort();
    const controller = new AbortController();
    const sequence = refreshSequenceRef.current + 1;
    refreshSequenceRef.current = sequence;
    refreshControllerRef.current = controller;
    refreshPositionsRef.current = targetPositions;
    const isCurrentRequest = () => refreshControllerRef.current === controller && refreshSequenceRef.current === sequence && !controller.signal.aborted;
    const applySnapshot = (nextSnapshot: PortfolioSnapshot) => {
      snapshotRef.current = nextSnapshot;
      snapshotPositionsRef.current = targetPositions;
      setSnapshot(nextSnapshot);
      setSnapshotFromCache(false);
      saveCachedPortfolioSnapshot(targetPositions, nextSnapshot);
    };
    const applyFullSnapshot = (fullSnapshot: PortfolioSnapshot) => {
      logPortfolioSnapshot("full", fullSnapshot);
      applySnapshot(fullSnapshot);
      saveHistoricalPortfolioSnapshot(targetPositions, fullSnapshot);
      const historyIsUsable = hasCompleteHistory(fullSnapshot);
      if (observationRef.current) {
        setObservation(markPortfolioObservation(observationRef.current, {
          analysis_ms: elapsedPortfolioMs(observationRef.current),
        }));
      }
      if (!historyIsUsable) {
        const message = pick(
          language,
          "Certaines données historiques du portefeuille sont temporairement indisponibles.",
          "Some historical portfolio data is temporarily unavailable.",
        );
        setError(message);
        setHistoryError(message);
      } else {
        setError(null);
        setHistoryError(null);
      }
    };
    setLoading(true);
    setError(null);
    setHistoryError(null);
    try {
      if (options.fullOnly) {
        const fullSnapshot = await analyzePortfolio(current, controller.signal);
        if (!isCurrentRequest()) return;
        applyFullSnapshot(fullSnapshot);
        return;
      }
      // Donne une courte priorité réseau aux cotations de séance. Auparavant
      // le full snapshot lançait immédiatement 10+ historiques et pouvait
      // occuper le pool HTTP avant même la première valorisation.
      const fastPromise = analyzePortfolio(
        current,
        controller.signal,
        true,
      );
      const cachedForCurrentPositions =
        snapshotPositionsRef.current === targetPositions;
      const fullHeadStartMs = cachedForCurrentPositions
        ? 150
        : PORTFOLIO_FAST_HEAD_START_MS;
      const fullPromise = (async () => {
        await Promise.race([
          fastPromise.then(
            () => undefined,
            () => undefined,
          ),
          new Promise<void>((resolve) => {
            window.setTimeout(resolve, fullHeadStartMs);
          }),
        ]);
        if (!isCurrentRequest()) {
          throw new DOMException("Portfolio refresh aborted", "AbortError");
        }
        return analyzePortfolio(current, controller.signal);
      })();

      try {
        const currentSnapshot = await fastPromise;
        if (!isCurrentRequest()) return;
        logPortfolioSnapshot("fast", currentSnapshot);
        if (observationRef.current) {
          setObservation(markPortfolioObservation(observationRef.current, {
            price_ms: elapsedPortfolioMs(observationRef.current),
          }));
        }
        if (
          snapshotPositionsRef.current === targetPositions
          && hasCompleteHistory(snapshotRef.current)
        ) {
          applySnapshot(
            mergeFastSnapshotWithHistory(
              currentSnapshot,
              snapshotRef.current as PortfolioSnapshot,
            ),
          );
        } else {
          applySnapshot(currentSnapshot);
        }
      } catch (reason) {
        if (!isCurrentRequest()) return;
        console.error("portfolio_fast_valuation_failed", reason);
      }

      try {
        const fullSnapshot = await fullPromise;
        if (!isCurrentRequest()) return;
        applyFullSnapshot(fullSnapshot);
      } catch (reason) {
        if (!isCurrentRequest()) return;
        console.error("portfolio_full_analysis_failed", reason);
        if (
          snapshotPositionsRef.current === targetPositions
          && hasCompleteHistory(snapshotRef.current)
        ) return;
        const message = pick(
          language,
          "Certaines données historiques du portefeuille sont temporairement indisponibles.",
          "Some historical portfolio data is temporarily unavailable.",
        );
        setError(message);
        setHistoryError(message);
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (options.fullOnly) {
        console.error("portfolio_full_analysis_failed", reason);
        if (
          snapshotPositionsRef.current === targetPositions
          && hasCompleteHistory(snapshotRef.current)
        ) return;
        const message = pick(
          language,
          "Certaines données historiques du portefeuille sont temporairement indisponibles.",
          "Some historical portfolio data is temporarily unavailable.",
        );
        setError(message);
        setHistoryError(message);
        return;
      }
      console.error("portfolio_valuation_failed", reason);
      setError(pick(
        language,
        "Certaines données du portefeuille sont temporairement indisponibles.",
        "Some portfolio data is temporarily unavailable.",
      ));
    } finally {
      if (refreshControllerRef.current === controller) {
        refreshPositionsRef.current = "";
        setLoading(false);
      }
    }
  };

  useEffect(() => () => refreshControllerRef.current?.abort(), []);

  useEffect(() => {
    if (!hydrated || !positions.length) return;
    // Premier affichage sans cache : presque immédiat. Une vue déjà visible
    // peut attendre un peu afin d'absorber les éditions rapides de quantité.
    const refreshDelayMs = snapshotRef.current ? 250 : 60;
    const timer = window.setTimeout(
      () => void refresh(positions),
      refreshDelayMs,
    );
    return () => window.clearTimeout(timer);
    // refresh intentionally follows the position state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, positions]);

  const addPosition = () => {
    const clean = normalizePortfolioSymbol(symbol, market);
    const qty = Number(quantity);
    const cost = Number(averageCost || 0);
    if (!clean || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) {
      setError(words.enter_a_symbol);
      return;
    }
    if (positions.some(
      (item) =>
        item.symbol === clean
        && (item.market ?? "CA") === market,
    )) {
      setError(pick(
        language,
        `${clean} est déjà dans ce marché.`,
        `${clean} is already in this market.`,
      ));
      return;
    }
    const nextPositions = [
      ...positions,
      { symbol: clean, quantity: qty, average_cost: cost, market },
    ];
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(nextPositions),
      );
    } catch {
      // La position reste en mémoire même si le stockage navigateur échoue.
    }
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(nextPositions),
      );
    } catch {
      // La position reste en mémoire même si le stockage navigateur échoue.
    }
    setPositions(nextPositions);
    void refresh(nextPositions);
    setSymbol("");
    setQuantity("10");
    setAverageCost("");
    setSuggestions([]);
    setError(null);
    setBuilderOpen(false);
  };

  const updatePosition = (index: number, patch: Partial<PortfolioPositionInput>) => {
    setPositions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  const loadExample = () => {
    setPositions([
      { symbol: "RY", quantity: 12, average_cost: 122 },
      { symbol: "TD", quantity: 18, average_cost: 78 },
      { symbol: "XIC", quantity: 25, average_cost: 33 },
      { symbol: "SHOP", quantity: 6, average_cost: 92 },
    ]);
    setBuilderOpen(false);
  };

  const exportCsv = () => {
    const rows = [
      "symbol,market,quantity,average_cost",
      ...positions.map((item) => `${item.symbol},${item.market ?? "CA"},${item.quantity},${item.average_cost}`),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "anatole-portefeuille.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const importCsv = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result ?? "").split(/\r?\n/).slice(1);
      const parsed = lines.flatMap((line) => {
        const parts = line.split(",");
        const rawSymbol = parts[0];
        const hasMarket = ["CA", "US", "INTL"].includes(String(parts[1] ?? "").trim().toUpperCase());
        const parsedMarket = (hasMarket ? String(parts[1]).trim().toUpperCase() : "CA") as PortfolioMarket;
        const rawQuantity = parts[hasMarket ? 2 : 1];
        const rawCost = parts[hasMarket ? 3 : 2];
        const clean = normalizePortfolioSymbol(rawSymbol ?? "", parsedMarket);
        const qty = Number(rawQuantity);
        const cost = Number(rawCost);
        return clean && qty > 0 && cost >= 0
          ? [{ symbol: clean, market: parsedMarket, quantity: qty, average_cost: cost }]
          : [];
      });
      if (parsed.length) setPositions(parsed.slice(0, 30));
      else setError(words.the_csv_must);
    };
    reader.readAsText(file);
  };

  const performanceReturn = snapshot?.performance.length
    ? ((snapshot.performance[snapshot.performance.length - 1].portfolio / snapshot.performance[0].portfolio) - 1) * 100
    : null;

  const liveCount = useMemo(
    () => snapshot?.positions.filter((item) => !item.source.startsWith("demo")).length ?? 0,
    [snapshot],
  );
  const snapshotBySymbol = useMemo(
    () => new Map(snapshot?.positions.map((item) => [item.symbol, item]) ?? []),
    [snapshot],
  );
  const analyticsPending = Boolean(loading && snapshot && !hasCompleteHistory(snapshot));
  const pendingValue = loading && !snapshot
    ? words.loading
    : pick(language, "N/D", "N/A");
  const analyticsValue = analyticsPending
    ? words.analyzing
    : pick(language, "N/D", "N/A");
  const observationGrade = observation ? portfolioSpeedGrade(observation) : "pending";

  return (
    <main className={"anatole-ws_page__"}>
      <section className={`panel ${"anatole-ws_hero__"}`}>
        <div className={"anatole-ws_heroCopy__"}>
          <span className="eyebrow">{words.my_workspace} · V0.7</span>
          <h1>{words.portfolio}</h1>
          <p>{words.local_positions_performance}</p>
        </div>
        <div className={"anatole-ws_heroMetric__"}>
          <strong>{snapshot?.portfolio_score?.toFixed(1) ?? (analyticsPending ? "…" : pick(language, "N/D", "N/A"))}</strong>
          <span>{words.portfolio_score}</span>
          <small>{positions.length} {pick(language, `position${positions.length > 1 ? "s" : ""}`, `position${positions.length === 1 ? "" : "s"}`)} · {liveCount} {pick(language, `cotation${liveCount > 1 ? "s" : ""} publique${liveCount > 1 ? "s" : ""}`, `public quote${liveCount === 1 ? "" : "s"}`)}</small>
        </div>
      </section>

      {positions.length ? (
        <>
          <div className={"anatole-ws_portfolioStatus__"} role="status">
            <span className={loading ? "anatole-ws_statusDotBusy__" : "anatole-ws_statusDot__"} />
            <strong>
              {snapshotFromCache
                ? words.showing_the_latest
                : loading
                  ? words.refreshing_data_in
                  : words.portfolio_up_to}
            </strong>
            {analyticsPending ? <small>{words.valuation_available_historical}</small> : null}
          </div>
          {observation ? (
            <div className={`${"anatole-ws_portfolioObservatory__"} ${`anatole-ws_portfolioObservatory_${observationGrade}__`}`} data-testid="portfolio-observatory">
              <strong>{words.speed}</strong>
              <span>{observation.cache_hit ? `${words.display} ${formatPortfolioMs(observation.display_ms)}` : words.no_cache}</span>
              <span>{words.prices} {formatPortfolioMs(observation.price_ms)}</span>
              <span>{words.analysis} {formatPortfolioMs(observation.analysis_ms)}</span>
              <i>{observationGrade === "instant" ? words.instant : observationGrade === "fast" ? words.fast : observationGrade === "slow" ? words.needs_optimization : words.measuring}</i>
            </div>
          ) : null}
        </>
      ) : null}

      <section className={`panel ${"anatole-ws_toolbar__"}`}>
        <div className={"anatole-ws_toolbarTop__"}>
          <div><span className="eyebrow">{words.build}</span><h2>{words.add_or_import}</h2><p>{words.average_cost_is}</p></div>
          <div className={"anatole-ws_actionRow__"}>
            <button className={"anatole-ws_primaryButton__"} type="button" onClick={() => setBuilderOpen((current) => !current)}><Plus size={15} /> {builderOpen ? words.close : words.add}</button>
            {!positions.length ? <button className={"anatole-ws_secondaryButton__"} type="button" onClick={loadExample}>{words.load_example}</button> : null}
            <button className={"anatole-ws_secondaryButton__"} type="button" onClick={() => importedRef.current?.click()}><Upload size={15} /> {words.import_csv}</button>
            <button className={"anatole-ws_secondaryButton__"} type="button" disabled={!positions.length} onClick={exportCsv}><Download size={15} /> {words.export}</button>
            <input ref={importedRef} aria-label={words.import_a_csv} hidden type="file" accept=".csv,text/csv" onChange={(event) => importCsv(event.target.files?.[0])} />
          </div>
        </div>
        {builderOpen ? <div className={`${"anatole-ws_formGrid__"} ${"anatole-ws_portfolioGlobalForm__"}`}>
          <div className={"anatole-ws_field__"}>
            <label htmlFor="portfolio-market">{words.market}</label>
            <select id="portfolio-market" value={market} onChange={(event) => { setMarket(event.target.value as PortfolioMarket); setSymbol(""); setSuggestions([]); }}>
              <option value="CA">{words.canada_tsx_tsxv}</option>
              <option value="US">{words.united_states_nyse}</option>
              <option value="INTL">{pick(language, "International", "International")}</option>
            </select>
          </div>
          <div className={"anatole-ws_searchField__"}>
            <label htmlFor="portfolio-symbol">{words.symbol_or_company}</label>
            <div style={{ position: "relative" }}><Search size={15} style={{ position: "absolute", left: 12, top: 14, color: "var(--text-secondary)" }} /><input id="portfolio-symbol" className={"anatole-ws_searchInput__"} style={{ paddingLeft: 36 }} value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="RY, SHOP, XIC…" /></div>
            {suggestions.length ? <div className={"anatole-ws_suggestions__"}>{suggestions.map((item) => <button className={"anatole-ws_suggestion__"} key={item.symbol} type="button" onClick={() => { setSymbol(item.symbol); setSuggestions([]); }}><strong>{item.symbol}</strong><span><b>{item.name}</b><small>{item.sector} · {item.exchange}</small></span></button>)}</div> : null}
            {market !== "CA" ? <small className={"anatole-ws_marketHint__"}>{market === "US" ? words.enter_the_exact : words.enter_the_yahoo}</small> : null}
          </div>
          <div className={"anatole-ws_field__"}><label htmlFor="portfolio-quantity">{words.quantity}</label><input id="portfolio-quantity" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></div>
          <div className={"anatole-ws_field__"}><label htmlFor="portfolio-average-cost">{words.average_cost}</label><input id="portfolio-average-cost" inputMode="decimal" value={averageCost} onChange={(event) => setAverageCost(event.target.value)} placeholder="0.00" /></div>
          <button className={"anatole-ws_primaryButton__"} type="button" onClick={addPosition}><Plus size={16} /> {words.add}</button>
        </div> : null}
      </section>

      {error ? <div className={"anatole-ws_errorNotice__"} role="alert"><span>{error}</span><button className={"anatole-ws_secondaryButton__"} disabled={loading} onClick={() => void refresh(positions, { fullOnly: true })} type="button"><RefreshCw aria-hidden="true" size={15} /> {words.retry}</button></div> : null}

      {!positions.length ? (
        <section className={`panel ${"anatole-ws_emptyState__"}`}>
          <BarChart3 size={30} />
          <strong>{words.your_portfolio_is}</strong>
          <span>{words.add_a_position}</span>
          <button className={"anatole-ws_primaryButton__"} type="button" onClick={loadExample}>{words.load_example_1}</button>
        </section>
      ) : (
        <>
          <section className={"anatole-ws_kpiGrid__"}>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.current_value}</span><strong>{snapshot ? money(snapshot.total_market_value, snapshot.base_currency, language) : pendingValue}</strong><small>CAD</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.unrealized_p_l}</span><strong className={snapshot ? tone(snapshot.total_unrealized_pnl) : ""}>{snapshot ? money(snapshot.total_unrealized_pnl, snapshot.base_currency, language) : pendingValue}</strong><small>{snapshot ? percent(snapshot.total_unrealized_pnl_percent) : pendingValue}</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.session}</span><strong className={snapshot ? tone(snapshot.total_day_pnl) : ""}>{snapshot ? money(snapshot.total_day_pnl, snapshot.base_currency, language) : pendingValue}</strong><small>{snapshot ? percent(snapshot.total_day_change_percent) : pendingValue}</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.v1_year_performance}</span><strong className={performanceReturn === null ? "" : tone(performanceReturn)}>{snapshot ? (performanceReturn === null ? analyticsValue : percent(performanceReturn)) : pendingValue}</strong><small>{analyticsPending ? words.historical_analysis_in : words.portfolio_reconstructed_using}</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.risk}</span><strong>{snapshot ? (snapshot.risk?.risk_level ? riskLabel(snapshot.risk.risk_level, language) : analyticsValue) : pendingValue}</strong><small>{snapshot ? `${words.diversification} ${snapshot.risk?.diversification_score == null ? pick(language, "N/D", "N/A") : `${snapshot.risk.diversification_score.toFixed(1)}/100`}` : pendingValue}</small></article>
          </section>

          <section className={`panel ${"anatole-ws_panel__"}`}>
            <div className={"anatole-ws_sectionHeading__"}><div><span className="eyebrow">POSITIONS</span><h2>{words.portfolio_details}</h2><p>{words.edit_quantities_or}</p></div><button className={"anatole-ws_secondaryButton__"} type="button" disabled={loading} onClick={() => void refresh(positions, { fullOnly: true })}><RefreshCw size={15} /> {loading ? words.refreshing : words.refresh}</button></div>
            <div className={"anatole-ws_tableWrap__"}>
              <table className={"anatole-ws_table__"} data-mobile-cards="portfolio">
                <thead><tr><th>{words.security}</th><th>{words.quantity}</th><th>{words.average_cost}</th><th>{words.price}</th><th>{words.value}</th><th>{words.weight}</th><th>P&amp;L</th><th>{words.day}</th><th>Score</th><th /></tr></thead>
                <tbody>
                  {positions.map((position, index) => {
                    const result = snapshotBySymbol.get(position.symbol);
                    return <tr key={position.symbol} className={searchParams.get("security") === (position.market === "US" ? "US:"+position.symbol : position.symbol.includes(".") ? position.symbol : position.symbol+".TO") ? "research-held" : undefined}>
                      <td data-label={words.security}><div className={"anatole-ws_instrument__"}><span className={"anatole-ws_symbolBadge__"}>{position.symbol}</span><span><b>{result?.name ?? position.symbol}</b><small>{portfolioMarketLabel(position.market ?? "CA", language)} · {result?.native_currency ?? result?.currency ?? "—"} · {result?.sector ?? (loading && !snapshot ? words.loading_2 : words.data_temporarily_unavailable)}</small></span></div></td>
                      <td data-label={words.quantity}><input aria-label={pick(language, `Quantité de ${position.symbol}`, `${position.symbol} quantity`)} style={{ width: 82, background: "transparent", border: "1px solid var(--border)", borderRadius: 8, color: "inherit", padding: "7px 8px", textAlign: "right" }} value={position.quantity} onChange={(event) => updatePosition(index, { quantity: Math.max(0.0001, Number(event.target.value) || 0.0001) })} /></td>
                      <td data-label={words.average_cost}><input aria-label={pick(language, `Coût moyen de ${position.symbol}`, `${position.symbol} average cost`)} style={{ width: 96, background: "transparent", border: "1px solid var(--border)", borderRadius: 8, color: "inherit", padding: "7px 8px", textAlign: "right" }} value={position.average_cost} onChange={(event) => updatePosition(index, { average_cost: Math.max(0, Number(event.target.value) || 0) })} /></td>
                      <td data-label={words.price}>{result ? money(result.native_price ?? result.price, result.native_currency ?? result.currency, language) : pendingValue}</td>
                      <td data-label={words.value}>{result ? money(result.market_value, snapshot?.base_currency, language) : pendingValue}</td>
                      <td data-label={words.weight}>{result ? `${result.weight_percent.toFixed(1)} %` : pendingValue}</td>
                      <td data-label={words.unrealized_p_l} className={result ? tone(result.unrealized_pnl) : ""}>{result ? `${money(result.unrealized_pnl, snapshot?.base_currency, language)} · ${percent(result.unrealized_pnl_percent)}` : pendingValue}</td>
                      <td data-label={words.session} className={result ? tone(result.day_pnl) : ""}>{result ? `${money(result.day_pnl, snapshot?.base_currency, language)} · ${percent(result.day_change_percent)}` : pendingValue}</td>
                      <td data-label="Score">{result?.score !== null && result?.score !== undefined ? <span className={"anatole-ws_scorePill__"}>{result.score.toFixed(0)}</span> : analyticsPending ? analyticsValue : pendingValue}</td>
                      <td data-label="Action"><button className={"anatole-ws_iconButton__"} type="button" aria-label={pick(language, `Supprimer ${position.symbol}`, `Delete ${position.symbol}`)} onClick={() => setPositions((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={14} /></button></td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {snapshot ? (
            <>
              <div className={"anatole-ws_gridTwo__"}>
                <PortfolioPerformancePanel language={language} snapshot={snapshot} />
                <section className={`panel ${"anatole-ws_panel__"}`}>
                  <div className={"anatole-ws_cardHeader__"}><div><span className="eyebrow">{words.risk_3}</span><h3>{words.assessment}</h3><p>{words.concentration_volatility_and}</p></div><span className={`${"anatole-ws_statusPill__"} ${snapshot.risk?.risk_level === "Faible" ? "anatole-ws_statusHealthy__" : snapshot.risk?.risk_level === "Modéré" ? "anatole-ws_statusMonitoring__" : snapshot.risk?.risk_level ? "anatole-ws_statusDegraded__" : ""}`}>{riskLabel(snapshot.risk?.risk_level ?? null, language)}</span></div>
                  {snapshot.risk ? <div className={"anatole-ws_riskGrid__"}>
                    <div className={"anatole-ws_riskMetric__"}><span>{words.volatility}</span><strong>{optionalFixed(snapshot.risk.volatility_percent, 1, language, " %")}</strong></div>
                    <div className={"anatole-ws_riskMetric__"}><span>{words.tsx_beta}</span><strong>{optionalFixed(snapshot.risk.beta, 2, language)}</strong></div>
                    <div className={"anatole-ws_riskMetric__"}><span>{words.max_drawdown}</span><strong className={snapshot.risk.max_drawdown_percent === null ? "" : "anatole-ws_negative__"}>{optionalFixed(snapshot.risk.max_drawdown_percent, 1, language, " %")}</strong></div>
                    <div className={"anatole-ws_riskMetric__"}><span>Sharpe</span><strong>{optionalFixed(snapshot.risk.sharpe_ratio, 2, language)}</strong></div>
                    <div className={"anatole-ws_riskMetric__"}><span>{words.largest_position}</span><strong>{optionalFixed(snapshot.risk.top_position_percent, 1, language, " %")}</strong></div>
                    <div className={"anatole-ws_riskMetric__"}><span>Top 3</span><strong>{optionalFixed(snapshot.risk.top_three_percent, 1, language, " %")}</strong></div>
                  </div> : <div className={"anatole-ws_notice__"}>{words.risk_assessment_is}</div>}
                  {visiblePortfolioNotes(snapshot).map((note, index) => <div className={"anatole-ws_notice__"} style={{ marginTop: 10 }} key={note}>{language === "fr" ? note : pick(language, "", [
                    "This portfolio risk note is based on the current positions and available market history.",
                    "Concentration and volatility should be reviewed alongside the underlying data coverage.",
                    "Risk indicators are informational and do not constitute financial advice.",
                  ][index] ?? "Additional portfolio risk information is available.")}</div>)}
                </section>
              </div>

              <PortfolioIntelligence
                initialTab={initialIntelligenceTab}
                language={language}
                snapshot={snapshot}
              />

              <div className={"anatole-ws_gridEqual__"}>
                <AllocationCard language={language} title={words.sector_allocation} items={snapshot.sector_allocation} totalLabel={words.sectors} />
                <AllocationCard language={language} title={words.currency_exposure} items={snapshot.currency_allocation} totalLabel={words.currencies} />
              </div>

              <div className={"anatole-ws_gridEqual__"}>
                <section className={`panel ${"anatole-ws_panel__"}`}><div className={"anatole-ws_cardHeader__"}><div><span className="eyebrow">{words.contributors}</span><h3>{words.session_drivers}</h3></div></div><div className={"anatole-ws_compactList__"} style={{ marginTop: 14 }}>{snapshot.contributors.length ? snapshot.contributors.map((item) => <div className={"anatole-ws_contributorRow__"} key={item.symbol}><span><strong>{item.symbol}</strong><small>{item.name}</small></span><strong className={"anatole-ws_positive__"}>{money(item.value, snapshot.base_currency, language)} · {percent(item.value_percent)}</strong></div>) : <div className={"anatole-ws_notice__"}>{words.no_positive_contributor}</div>}</div></section>
                <section className={`panel ${"anatole-ws_panel__"}`}><div className={"anatole-ws_cardHeader__"}><div><span className="eyebrow">{words.detractors}</span><h3>{words.session_pressures}</h3></div></div><div className={"anatole-ws_compactList__"} style={{ marginTop: 14 }}>{snapshot.detractors.length ? snapshot.detractors.map((item) => <div className={"anatole-ws_contributorRow__"} key={item.symbol}><span><strong>{item.symbol}</strong><small>{item.name}</small></span><strong className={"anatole-ws_negative__"}>{money(item.value, snapshot.base_currency, language)} · {percent(item.value_percent)}</strong></div>) : <div className={"anatole-ws_notice__"}>{words.no_negative_detractor}</div>}</div></section>
              </div>
            </>
          ) : loading ? <div className={"anatole-ws_skeleton__"} /> : null}
        </>
      )}

      <div className={"anatole-ws_notice__"}>{words.tracking_portfolio_only}</div>
      <div style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 10 }}>{snapshot ? <>{words.last_analysis} {new Date(snapshot.generated_at).toLocaleString(localeFor(language))} · <Link href="/parametres?section=quality">{words.check_sources}</Link></> : null}</div>
    </main>
  );
}
