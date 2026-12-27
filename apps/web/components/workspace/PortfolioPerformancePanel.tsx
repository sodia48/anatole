"use client";

import { usePageCopy } from "./PageCopy";

import { RefreshCw } from "@/components/layout/AppIcons";
import { useRef, useState } from "react";

import { getPortfolioPerformance } from "@/lib/api";
import { pick, type AnatoleLanguage } from "@/lib/i18n";
import type {
  PortfolioPerformancePoint,
  PortfolioPerformanceRange,
  PortfolioPerformanceView,
  PortfolioSnapshot,
} from "@/lib/types";

import "./Workspace.css";

const RANGE_OPTIONS: Array<{
  value: PortfolioPerformanceRange;
  label: string;
}> = [
  { value: "1w", label: "1S" },
  { value: "1m", label: "1M" },
  { value: "3m", label: "3M" },
  { value: "ytd", label: "YTD" },
  { value: "1y", label: "1A" },
  { value: "5y", label: "5A" },
  { value: "10y", label: "10A" },
  { value: "max", label: "MAX" },
];

const BENCHMARKS = [
  { value: "^GSPTSE", label: "S&P/TSX Composite" },
  { value: "^GSPC", label: "S&P 500" },
  { value: "VFV", label: "VFV · S&P 500 CAD" },
  { value: "XIC", label: "XIC · TSX Composite" },
  { value: "XIU", label: "XIU · TSX 60" },
  { value: "custom", label: "ETF / ticker personnalisé" },
] as const;

function cutoffForRange(
  range: PortfolioPerformanceRange,
  lastTime: number,
): number | null {
  if (range === "max" || range === "1y") return null;

  const end = new Date(lastTime * 1000);
  if (range === "ytd") {
    return Date.UTC(end.getUTCFullYear(), 0, 1) / 1000;
  }

  const days = range === "1w" ? 9 : range === "1m" ? 33 : 96;
  return lastTime - days * 86_400;
}

function rebaseLocalPoints(
  points: PortfolioPerformancePoint[],
  range: PortfolioPerformanceRange,
): PortfolioPerformancePoint[] {
  if (!points.length || range === "max") return [];

  const lastTime = points[points.length - 1].time;
  const cutoff = cutoffForRange(range, lastTime);
  const filtered = cutoff === null
    ? points
    : points.filter((point) => point.time >= cutoff);

  if (filtered.length < 2) return filtered;

  const first = filtered[0];
  const firstPortfolio = first.portfolio || 100;
  const firstBenchmark = first.benchmark;

  return filtered.map((point) => ({
    time: point.time,
    portfolio: Number(
      ((point.portfolio / firstPortfolio) * 100).toFixed(4),
    ),
    benchmark:
      point.benchmark !== null
      && firstBenchmark !== null
      && firstBenchmark !== 0
        ? Number(
            ((point.benchmark / firstBenchmark) * 100).toFixed(4),
          )
        : null,
  }));
}

function returnsFromPoints(points: PortfolioPerformancePoint[]): {
  portfolio: number | null;
  benchmark: number | null;
  excess: number | null;
} {
  if (points.length < 2) {
    return { portfolio: null, benchmark: null, excess: null };
  }

  const last = points[points.length - 1];
  const portfolio = last.portfolio - 100;
  const benchmark = last.benchmark === null
    ? null
    : last.benchmark - 100;

  return {
    portfolio,
    benchmark,
    excess: benchmark === null ? null : portfolio - benchmark,
  };
}

function linePath(
  values: Array<{ time: number; value: number }>,
  minValue: number,
  maxValue: number,
  width: number,
  height: number,
): string {
  if (!values.length) return "";

  const left = 46;
  const right = 18;
  const top = 18;
  const bottom = 30;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;
  const minTime = values[0].time;
  const maxTime = values[values.length - 1].time || minTime + 1;
  const range = Math.max(maxValue - minValue, 1);

  return values
    .map((point, index) => {
      const x = left + (
        (point.time - minTime)
        / Math.max(maxTime - minTime, 1)
      ) * chartWidth;
      const y = top + (
        1 - (point.value - minValue) / range
      ) * chartHeight;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function percent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "N/D";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)} %`;
}

function chartDateLabel(
  time: number,
  range: PortfolioPerformanceRange,
  language: AnatoleLanguage,
): string {
  const date = new Date(time * 1000);
  const locale = language === "fr" ? "fr-CA" : "en-CA";

  if (["5y", "10y", "max"].includes(range)) {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }

  if (range === "1w" || range === "1m") {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(date);
  }

  return new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  }).format(date);
}

function PerformanceChart({
  points,
  benchmarkName,
  language,
  range,
  loading,
  error,
  onRetry,
  proxy,
}: {
  points: PortfolioPerformancePoint[];
  benchmarkName: string;
  language: AnatoleLanguage;
  range: PortfolioPerformanceRange;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  proxy: boolean;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const width = 980;
  const height = 330;
  const portfolio = points.map((point) => ({
    time: point.time,
    value: point.portfolio,
  }));
  const benchmark = points
    .filter((point) => point.benchmark !== null)
    .map((point) => ({
      time: point.time,
      value: point.benchmark as number,
    }));

  const allValues = [...portfolio, ...benchmark].map(
    (point) => point.value,
  );
  const minValue = allValues.length ? Math.min(...allValues) : 90;
  const maxValue = allValues.length ? Math.max(...allValues) : 110;
  const padding = Math.max((maxValue - minValue) * 0.12, 2);
  const low = minValue - padding;
  const high = maxValue + padding;
  const ticks = Array.from(
    { length: 5 },
    (_, index) => high - ((high - low) / 4) * index,
  );
  const xTickIndexes = points.length >= 2
    ? [0, 0.25, 0.5, 0.75, 1].map((ratio) =>
        Math.round((points.length - 1) * ratio))
    : [];

  if (loading && !points.length) {
    return (
      <div
        aria-busy="true"
        aria-label={copy.loadingHistory}
        className={`${"anatole-ws_chartWrap__"} ${"anatole-ws_chartState__"}`}
      >
        <div className={"anatole-ws_skeleton__"} />
      </div>
    );
  }

  if (!points.length) {
    return (
      <div
        className={`${"anatole-ws_chartWrap__"} ${"anatole-ws_chartState__"}`}
        role={error ? "alert" : "status"}
      >
        <strong>
          {copy.portfolioHistoryIs}
        </strong>
        <button
          className={"anatole-ws_secondaryButton__"}
          onClick={onRetry}
          type="button"
        >
          <RefreshCw aria-hidden="true" size={15} />
          {copy.retry}
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className={"anatole-ws_chartWrap__"}>
        <svg
          className={"anatole-ws_chart__"}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={
            benchmarkName === "S&P/TSX Composite"
              ? copy.portfolioAndTsx
              : pick(
                  language,
                  `Performance du portefeuille et de ${benchmarkName}`,
                  `Portfolio and ${benchmarkName} performance`,
                )
          }
        >
          {ticks.map((tick, index) => {
            const y = 18 + (index / 4) * (height - 48);
            return (
              <g key={`${tick}-${index}`}>
                <line
                  x1="46"
                  x2={width - 18}
                  y1={y}
                  y2={y}
                  stroke="rgba(75,111,135,.22)"
                />
                <text
                  className={"anatole-ws_chartAxis__"}
                  x="8"
                  y={y + 4}
                >
                  {tick.toFixed(0)}
                </text>
              </g>
            );
          })}
          {xTickIndexes.map((pointIndex, index) => {
            const point = points[pointIndex];
            const x = 46 + (index / 4) * (width - 64);
            return (
              <text
                key={`x-${point.time}-${index}`}
                className={"anatole-ws_chartAxis__"}
                x={x}
                y={height - 8}
                textAnchor={
                  index === 0
                    ? "start"
                    : index === xTickIndexes.length - 1
                      ? "end"
                      : "middle"
                }
              >
                {chartDateLabel(point.time, range, language)}
              </text>
            );
          })}
          <path
            d={linePath(portfolio, low, high, width, height)}
            fill="none"
            stroke="#2d76ff"
            strokeWidth="3"
            strokeDasharray={proxy ? "4 6" : undefined}
            opacity={proxy ? 0.75 : 1}
            strokeLinejoin="round"
          />
          <path
            d={linePath(benchmark, low, high, width, height)}
            fill="none"
            stroke="#16c79a"
            strokeWidth="2"
            strokeDasharray="7 6"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {error ? (
        <div className={"anatole-ws_chartNotice__"}>{error}</div>
      ) : benchmark.length === 0 ? (
        <div className={"anatole-ws_chartNotice__"}>
          {benchmarkName === "S&P/TSX Composite"
            ? copy.thePortfolioCurve
            : pick(
                language,
                `La courbe du portefeuille reste disponible; l’historique de ${benchmarkName} est temporairement indisponible.`,
                `The portfolio curve remains available; ${benchmarkName} history is temporarily unavailable.`,
              )}
        </div>
      ) : null}
    </div>
  );
}

export function PortfolioPerformancePanel({
  snapshot,
  language,
}: {
  snapshot: PortfolioSnapshot;
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const [range, setRange] = useState<PortfolioPerformanceRange>("1y");
  const [benchmarkChoice, setBenchmarkChoice] = useState("^GSPTSE");
  const [customBenchmark, setCustomBenchmark] = useState("");
  const [remoteKey, setRemoteKey] = useState<string | null>(null);
  const [remote, setRemote] = useState<PortfolioPerformanceView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProxy, setShowProxy] = useState(false);
  const requestSequence = useRef(0);
  const cache = useRef(new Map<string, PortfolioPerformanceView>());

  const currentBenchmark = benchmarkChoice === "custom"
    ? customBenchmark.trim().toUpperCase()
    : benchmarkChoice;

  const useLocal =
    currentBenchmark === "^GSPTSE"
    && !["5y", "10y", "max"].includes(range);
  const localPoints = useLocal
    ? rebaseLocalPoints(snapshot.performance, range)
    : [];
  const key = `${range}:${currentBenchmark}`;
  const activeRemote = !useLocal && remoteKey === key ? remote : null;
  const proxyActive = Boolean(showProxy && activeRemote?.proxy_points?.length);
  const points = proxyActive ? activeRemote?.proxy_points ?? [] : activeRemote?.strict_points?.length
    ? activeRemote.strict_points : activeRemote?.points ?? localPoints;
  const localReturns = returnsFromPoints(localPoints);
  const proxyReturns = proxyActive ? returnsFromPoints(points) : null;
  const portfolioReturn = proxyReturns?.portfolio ?? activeRemote?.portfolio_return_percent
    ?? localReturns.portfolio;
  const benchmarkReturn = proxyReturns?.benchmark ?? activeRemote?.benchmark_return_percent
    ?? localReturns.benchmark;
  const excessReturn = proxyReturns?.excess ?? activeRemote?.excess_return_percent
    ?? localReturns.excess;
  const coverage = proxyActive
    ? points.slice(1).reduce((sum, point) => sum + (point.coverage_percent ?? 0), 0) / Math.max(points.length - 1, 1)
    : activeRemote?.effective_coverage_percent ?? activeRemote?.coverage_percent
    ?? snapshot.risk?.history_coverage_percent
    ?? 0;
  const historyStartYear = points.length
    ? new Date(points[0].time * 1000).getUTCFullYear()
    : null;

  const benchmarkName = activeRemote?.benchmark_name
    ?? (
      currentBenchmark === "^GSPTSE"
        ? "S&P/TSX Composite"
        : currentBenchmark
          ? BENCHMARKS.find(
              (item) => item.value === currentBenchmark,
            )?.label ?? currentBenchmark
          : copy.customBenchmark
    );

  async function loadRemote(
    nextRange: PortfolioPerformanceRange,
    nextBenchmark: string,
  ): Promise<void> {
    const normalized = nextBenchmark.trim().toUpperCase();
    if (!normalized) return;

    const nextKey = `${nextRange}:${normalized}`;
    const cached = cache.current.get(nextKey);
    if (cached) {
      setRemote(cached);
      setRemoteKey(nextKey);
      setError(null);
      setLoading(false);
      return;
    }

    const sequence = ++requestSequence.current;
    setLoading(true);
    setError(null);
    setRemote(null);
    setRemoteKey(nextKey);

    try {
      const result = await getPortfolioPerformance(
        snapshot.positions.map((item) => ({
          symbol: item.symbol,
          market: item.market ?? "CA",
          weight_percent: item.weight_percent,
        })),
        normalized,
        nextRange,
      );

      if (sequence !== requestSequence.current) return;
      cache.current.set(nextKey, result);
      setRemote(result);
    } catch (reason) {
      if (sequence !== requestSequence.current) return;
      setRemote(null);
      setError(
        reason instanceof Error
          ? reason.message
          : copy.comparativePerformanceIs,
      );
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }

  function selectRange(nextRange: PortfolioPerformanceRange): void {
    setRange(nextRange);
    setShowProxy(false);
    setError(null);

    if (
      currentBenchmark === "^GSPTSE"
      && !["5y", "10y", "max"].includes(nextRange)
    ) {
      requestSequence.current += 1;
      setRemote(null);
      setRemoteKey(null);
      setLoading(false);
      return;
    }

    void loadRemote(nextRange, currentBenchmark);
  }

  function selectBenchmark(value: string): void {
    setBenchmarkChoice(value);
    setShowProxy(false);
    setError(null);

    if (value === "custom") {
      requestSequence.current += 1;
      setRemote(null);
      setRemoteKey(null);
      setLoading(false);
      return;
    }

    if (
      value === "^GSPTSE"
      && !["5y", "10y", "max"].includes(range)
    ) {
      requestSequence.current += 1;
      setRemote(null);
      setRemoteKey(null);
      setLoading(false);
      return;
    }

    void loadRemote(range, value);
  }

  function applyCustom(): void {
    const normalized = customBenchmark.trim().toUpperCase();
    if (!normalized) return;
    void loadRemote(range, normalized);
  }

  return (
    <section className={`panel ${"anatole-ws_panel__"}`}>
      <div className={"anatole-ws_performancePanelHeader__"}>
        <div>
          <span className="eyebrow">PERFORMANCE</span>
          <h2>
            {pick(
              language,
              `Portefeuille vs ${benchmarkName}`,
              `Portfolio vs ${benchmarkName}`,
            )}
          </h2>
          <p>
            {copy.baseReconstructionUsing}
          </p>
        </div>

        <div className={"anatole-ws_performanceBenchmarkControls__"}>
          <label>
            <span>{"Benchmark"}</span>
            <select
              aria-label={copy.performanceBenchmark}
              value={benchmarkChoice}
              onChange={(event) => selectBenchmark(event.target.value)}
            >
              {BENCHMARKS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          {benchmarkChoice === "custom" ? (
            <div className={"anatole-ws_performanceCustomBenchmark__"}>
              <input
                aria-label={copy.benchmarkTicker}
                placeholder="VFV, XIC, XIU…"
                value={customBenchmark}
                onChange={(event) => setCustomBenchmark(event.target.value)}
              />
              <button
                className={"anatole-ws_secondaryButton__"}
                type="button"
                disabled={!customBenchmark.trim() || loading}
                onClick={applyCustom}
              >
                {copy.apply}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className={"anatole-ws_performanceRanges__"}
        role="group"
        aria-label={copy.performancePeriod}
      >
        {RANGE_OPTIONS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={
              range === item.value
                ? "anatole-ws_performanceRangeActive__"
                : ""
            }
            aria-pressed={range === item.value}
            onClick={() => selectRange(item.value)}
          >
            {item.label}
          </button>
        ))}
        {["5y", "10y", "max"].includes(range) ? (
          <span className={"anatole-ws_performanceRangeMeta__"}>
            {historyStartYear && activeRemote
              ? pick(
                  language,
                  `${RANGE_OPTIONS.find((item) => item.value === range)?.label} demandé · ${proxyActive ? "proxy disponible" : "historique strict disponible"} depuis ${new Date(points[0].time * 1000).toLocaleDateString("fr-CA", { timeZone: "UTC", year: "numeric", month: "long" })}`,
                  `${RANGE_OPTIONS.find((item) => item.value === range)?.label} requested · ${proxyActive ? "proxy available" : "strict history available"} since ${historyStartYear}`,
                )
              : loading
                ? copy.findingAvailableHistory
                : copy.historyUnavailable}
          </span>
        ) : null}
        {activeRemote?.history_status === "partial" && !proxyActive ? (
          <span className={"anatole-ws_performanceRangeMeta__"}>Historique partiel · {activeRemote.effective_years?.toFixed(1) ?? "N/D"} an exploitable</span>
        ) : null}
        {activeRemote?.proxy_points?.length ? (
          <button type="button" aria-pressed={proxyActive} onClick={() => setShowProxy((value) => !value)}>
            {proxyActive ? "Revenir à l’historique strict" : "Étendre avec proxy partiel"}
          </button>
        ) : null}
      </div>

      <div className={"anatole-ws_performanceSummary__"}>
        <div>
          <span>{copy.portfolio}</span>
          <strong>{percent(portfolioReturn)}</strong>
        </div>
        <div>
          <span>{benchmarkName}</span>
          <strong>{percent(benchmarkReturn)}</strong>
        </div>
        <div>
          <span>
            {copy.excessVsBenchmark}
          </span>
          <strong>{percent(excessReturn)}</strong>
        </div>
        <div>
          <span>{copy.displayedSeriesCoverage}</span>
          <strong>{coverage.toFixed(0)} %</strong>
        </div>
      </div>

      {activeRemote?.requested_window_coverage_percent != null && !proxyActive ? (
        <div className={"anatole-ws_chartNotice__"}>Couverture de la fenêtre demandée : {activeRemote.requested_window_coverage_percent.toFixed(0)} %.</div>
      ) : null}
      {proxyActive ? <div className={"anatole-ws_chartNotice__"}>Proxy historique des positions disponibles · poids renormalisés chaque jour; ce n’est pas la performance réelle du portefeuille complet.</div> : null}

      <div className={"anatole-ws_legend__"}>
        <span style={{ color: "var(--accent-text)" }}>
          <i /> {copy.portfolio}
        </span>
        <span style={{ color: "var(--positive-text)" }}>
          <i /> {benchmarkName}
        </span>
      </div>

      <PerformanceChart
        benchmarkName={benchmarkName}
        error={error}
        language={language}
        range={range}
        loading={loading}
        proxy={proxyActive}
        onRetry={() => void loadRemote(range, currentBenchmark)}
        points={points}
      />

      <div className={"anatole-ws_performanceMethodology__"}>
        {activeRemote?.methodology
          ?? copy.periodsUpTo}
      </div>
    </section>
  );
}
