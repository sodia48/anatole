"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowRight,
  BarChart3,
  GitCompareArrows,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  X,
} from "@/components/layout/AppIcons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  compareInstruments,
  searchSymbols,
} from "@/lib/api";
import type {
  ComparisonInstrument,
  ComparisonRange,
  ComparisonSeries,
  ComparisonSnapshot,
  SymbolSearchItem,
} from "@/lib/types";

import { WORKSPACE_SYNC_EVENT } from "@/lib/workspace-sync";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

import "./analysis.css";

const ResearchCompare = dynamic(()=>import("./ResearchCompare"),{ssr:false});

const RANGE_OPTIONS: Array<{
  value: ComparisonRange;
  label: string;
}> = [
  { value: "1mo", label: "1M" },
  { value: "3mo", label: "3M" },
  { value: "6mo", label: "6M" },
  { value: "ytd", label: "YTD" },
  { value: "1y", label: "1A" },
  { value: "3y", label: "3A" },
  { value: "5y", label: "5A" },
];

const CHART_COLORS = [
  "#4f91ff",
  "#18c8a0",
  "#f2b84b",
  "#b27cff",
  "#ff6f8b",
];

const DEFAULT_SYMBOLS = ["RY", "TD", "SHOP"];
const STORAGE_KEY = "anatole:comparison-symbols:v1";

function cleanSymbol(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/\.TO$/i, "")
    .replace(/[^A-Z0-9.:^-]/g, "")
    .slice(0, 15);
}

function formatPercent(
  value: number | null,
  digits = 2,
  language: AnatoleLanguage = "fr",
): string {
  if (value === null || !Number.isFinite(value)) {
    return "—";
  }

  return new Intl.NumberFormat(localeFor(language), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  }).format(value) + " %";
}

function formatNumber(
  value: number | null,
  digits = 2,
  language: AnatoleLanguage = "fr",
): string {
  if (value === null || !Number.isFinite(value)) {
    return "—";
  }

  return new Intl.NumberFormat(localeFor(language), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatCurrency(
  value: number,
  currency: string,
  language: AnatoleLanguage,
): string {
  try {
    return new Intl.NumberFormat(localeFor(language), {
      style: "currency",
      currency: currency || "CAD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${formatNumber(value, 2, language)} ${currency}`;
  }
}

function formatCompactCurrency(
  value: number | null,
  currency: string,
  language: AnatoleLanguage,
): string {
  if (value === null || !Number.isFinite(value)) {
    return "—";
  }

  try {
    return new Intl.NumberFormat(localeFor(language), {
      style: "currency",
      currency: currency || "CAD",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return new Intl.NumberFormat(localeFor(language), {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }
}

function valueClass(value: number | null): string {
  if (value === null || value === 0) {
    return "";
  }

  return value > 0 ? "positive" : "negative";
}

function PerformanceChart({
  series,
  language,
}: {
  series: ComparisonSeries[];
  language: AnatoleLanguage;
}) {
  const chart = useMemo(() => {
    const points = series.flatMap((item) => item.points);

    if (!points.length) {
      return null;
    }

    const minTime = Math.min(...points.map((item) => item.time));
    const maxTime = Math.max(...points.map((item) => item.time));
    const rawMin = Math.min(...points.map((item) => item.value));
    const rawMax = Math.max(...points.map((item) => item.value));
    const range = Math.max(rawMax - rawMin, 4);
    const minValue = rawMin - range * 0.12;
    const maxValue = rawMax + range * 0.12;
    const width = 1000;
    const height = 360;
    const left = 62;
    const right = 24;
    const top = 20;
    const bottom = 38;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const timeSpan = Math.max(maxTime - minTime, 1);
    const valueSpan = Math.max(maxValue - minValue, 1);

    const toX = (time: number) =>
      left + ((time - minTime) / timeSpan) * plotWidth;
    const toY = (value: number) =>
      top + ((maxValue - value) / valueSpan) * plotHeight;

    return {
      width,
      height,
      left,
      right,
      top,
      bottom,
      minTime,
      maxTime,
      minValue,
      maxValue,
      toX,
      toY,
    };
  }, [series]);

  if (!chart) {
    return (
      <div className={"anatole-analysis_emptyInline__"}>
        {pick(language, "Historique insuffisant pour tracer la comparaison.", "Insufficient history to chart the comparison.")}
      </div>
    );
  }

  const yTicks = Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    return chart.maxValue -
      (chart.maxValue - chart.minValue) * ratio;
  });
  const xTicks = [
    chart.minTime,
    chart.minTime + (chart.maxTime - chart.minTime) / 2,
    chart.maxTime,
  ];
  const dateFormatter = new Intl.DateTimeFormat(localeFor(language), {
    month: "short",
    year: "2-digit",
  });

  return (
    <>
      <div className={"anatole-analysis_chartLegend__"}>
        {series.map((item, index) => (
          <span
            className={"anatole-analysis_legendItem__"}
            style={{ color: `var(--light-text, ${CHART_COLORS[index % CHART_COLORS.length]})` }}
            key={item.symbol}
          >
            <span className={"anatole-analysis_legendDot__"} style={{ color: CHART_COLORS[index % CHART_COLORS.length] }} />
            {item.symbol}
          </span>
        ))}
      </div>
      <div className={"anatole-analysis_chartWrap__"}>
        <svg
          className={"anatole-analysis_chart__"}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          role="img"
          aria-label={pick(language, "Performance normalisée des titres comparés", "Normalized performance of compared securities")}
          preserveAspectRatio="none"
        >
          {yTicks.map((tick) => {
            const y = chart.toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={chart.left}
                  x2={chart.width - chart.right}
                  y1={y}
                  y2={y}
                  stroke="rgba(84, 124, 149, 0.22)"
                  strokeWidth="1"
                />
                <text
                  x={chart.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  className={"anatole-analysis_chartAxis__"}
                >
                  {tick.toFixed(0)}
                </text>
              </g>
            );
          })}

          <line
            x1={chart.left}
            x2={chart.width - chart.right}
            y1={chart.toY(100)}
            y2={chart.toY(100)}
            stroke="rgba(238, 247, 255, 0.35)"
            strokeDasharray="5 7"
          />

          {xTicks.map((tick, index) => (
            <text
              x={chart.toX(tick)}
              y={chart.height - 11}
              textAnchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}
              className={"anatole-analysis_chartAxis__"}
              key={tick}
            >
              {dateFormatter.format(new Date(tick * 1000))}
            </text>
          ))}

          {series.map((item, index) => {
            const path = item.points
              .map((point, pointIndex) => {
                const command = pointIndex === 0 ? "M" : "L";
                return `${command}${chart.toX(point.time).toFixed(2)},${chart
                  .toY(point.value)
                  .toFixed(2)}`;
              })
              .join(" ");

            return (
              <path
                d={path}
                fill="none"
                stroke={CHART_COLORS[index % CHART_COLORS.length]}
                strokeWidth="2.6"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
                key={item.symbol}
              />
            );
          })}
        </svg>
      </div>
    </>
  );
}

function CorrelationGrid({
  snapshot,
}: {
  snapshot: ComparisonSnapshot;
}) {
  const symbols = snapshot.correlation.symbols;
  const columns = `repeat(${symbols.length + 1}, minmax(0, 1fr))`;

  return (
    <div className={"anatole-analysis_tableWrap__"} tabIndex={0} role="region" aria-label="Correlations">
      <div
        className={"anatole-analysis_correlationGrid__"}
        style={{ gridTemplateColumns: columns }}
      >
        <span className={"anatole-analysis_correlationHeader__"}>Corr.</span>
        {symbols.map((symbol) => (
          <span className={"anatole-analysis_correlationHeader__"} key={`head:${symbol}`}>
            {symbol}
          </span>
        ))}
        {symbols.map((symbol, rowIndex) => (
          <div style={{ display: "contents" }} key={`row:${symbol}`}>
            <span className={"anatole-analysis_correlationHeader__"}>{symbol}</span>
            {snapshot.correlation.values[rowIndex].map((value, columnIndex) => {
              const intensity = Math.min(Math.abs(value ?? 0), 1);
              const background = value === null
                ? "rgba(44, 65, 80, 0.28)"
                : value >= 0
                  ? `rgba(22, 199, 154, ${0.08 + intensity * 0.48})`
                  : `rgba(255, 77, 103, ${0.08 + intensity * 0.48})`;

              return (
                <span
                  className={"anatole-analysis_correlationCell__"}
                  style={{ background }}
                  title={`${symbol} / ${symbols[columnIndex]}`}
                  key={`${symbol}:${symbols[columnIndex]}`}
                >
                  {value === null ? "—" : value.toFixed(2)}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function InstrumentProfile({
  instrument,
  language,
}: {
  instrument: ComparisonInstrument;
  language: AnatoleLanguage;
}) {
  const translatePoint = (value: string): string => {
    if (language === "fr") return value;
    return ({
      "Performance de période solide": "Strong period performance",
      "Performance de période négative": "Negative period performance",
      "Rendement ajusté au risque favorable": "Favourable risk-adjusted return",
      "Rendement ajusté au risque négatif": "Negative risk-adjusted return",
      "Volatilité contenue": "Contained volatility",
      "Volatilité élevée": "High volatility",
      "Momentum 20 jours positif": "Positive 20-day momentum",
      "Momentum 20 jours sous pression": "20-day momentum under pressure",
      "Tendance technique haussière": "Bullish technical trend",
      "Tendance technique baissière": "Bearish technical trend",
      "RSI en zone de surachat": "RSI in overbought territory",
      "RSI dans une zone constructive": "RSI in a constructive range",
      "Valorisation prospective modérée": "Moderate forward valuation",
      "Valorisation prospective exigeante": "Demanding forward valuation",
      "Rendement du dividende notable": "Notable dividend yield",
      "Profil équilibré sans avantage dominant": "Balanced profile with no dominant advantage",
      "Aucune faiblesse majeure détectée dans les données disponibles": "No major weakness detected in available data",
    } as Record<string, string>)[value] ?? value;
  };
  return (
    <article className={`panel ${"anatole-analysis_profileCard__"}`}>
      <div className={"anatole-analysis_profileHeader__"}>
        <div>
          <h3>{instrument.symbol}</h3>
          <p>{instrument.name}</p>
        </div>
        <span className={"anatole-analysis_profileScore__"}>{instrument.score ?? "—"}</span>
      </div>
      <div className={"anatole-analysis_prosCons__"}>
        <div className={"anatole-analysis_pros__"}>
          <h4>{pick(language, "Forces", "Strengths")}</h4>
          <ul>
            {instrument.strengths.map((item) => (
              <li key={item}>{translatePoint(item)}</li>
            ))}
          </ul>
        </div>
        <div className={"anatole-analysis_cons__"}>
          <h4>{pick(language, "Points de vigilance", "Watch points")}</h4>
          <ul>
            {instrument.weaknesses.map((item) => (
              <li key={item}>{translatePoint(item)}</li>
            ))}
          </ul>
        </div>
      </div>
      <div className={"anatole-analysis_profileActions__"}>
        <Link className={"anatole-analysis_secondaryLink__"} href={`/focus/${instrument.symbol}`}>
          <BarChart3 size={14} /> Focus
        </Link>
        <Link className={"anatole-analysis_secondaryLink__"} href={`/watchlist?add=${instrument.symbol}`}>
          {pick(language, "Ajouter à la Watchlist", "Add to Watchlist")} <ArrowRight size={13} />
        </Link>
      </div>
    </article>
  );
}

export function ComparatorClient() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("ComparatorClient", language);
  const [symbols, setSymbols] = useState<string[]>(DEFAULT_SYMBOLS);
  const [range, setRange] = useState<ComparisonRange>("1y");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SymbolSearchItem[]>([]);
  const [snapshot, setSnapshot] = useState<ComparisonSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const pending = useRef<AbortController|null>(null);
  const [restored,restore] = useState(false);
  const [expanded,expand] = useState(false);

  useEffect(() => {
    const applySyncedSymbols = () => {
      try {
        const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
        if (Array.isArray(stored)) {
          const next = [...new Set(stored.filter((value): value is string => typeof value === "string").map(cleanSymbol).filter(Boolean))].slice(0, 5);
          if (next.length >= 2) setSymbols(next);
        }
      } catch {
        // Le comparateur conserve les symboles courants.
      }
    };
    window.addEventListener(WORKSPACE_SYNC_EVENT, applySyncedSymbols);
    return () => window.removeEventListener(WORKSPACE_SYNC_EVENT, applySyncedSymbols);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = (params.get("symbols") ?? "")
          .split(",")
          .map(cleanSymbol)
          .filter(Boolean);
        const requestedPeriod = params.get("period");
        const match = RANGE_OPTIONS.find(r => r.value === requestedPeriod);
        if (match) setRange(match.value);
        const uniqueFromUrl = [...new Set(fromUrl)].slice(0, 5);

        if (uniqueFromUrl.length >= 2) {
          setSymbols(uniqueFromUrl);
          return;
        }

        const stored = JSON.parse(
          window.localStorage.getItem(STORAGE_KEY) ?? "null",
        ) as unknown;
        if (
          Array.isArray(stored) &&
          stored.length >= 2 &&
          stored.length <= 5 &&
          stored.every((value) => typeof value === "string")
        ) {
          setSymbols(stored.map(cleanSymbol).filter(Boolean));
        }
      } catch {
        // Les valeurs par défaut restent actives.
      } finally {restore(true)}
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!restored) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(symbols));
    } catch {
      // La comparaison fonctionne sans stockage local.
    }
  }, [symbols,restored]);

  useEffect(() => {
    const clean = query.trim();
    if (clean.length < 1) {
      const timer = window.setTimeout(() => setSuggestions([]), 0);
      return () => window.clearTimeout(timer);
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await searchSymbols(clean, controller.signal);
        setSuggestions(
          response.items.filter((item) => !symbols.includes(item.symbol)).slice(0, 7),
        );
      } catch (reason) {
        if ((reason as Error).name !== "AbortError") {
          setSuggestions([]);
        }
      }
    }, 170);

    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [query, symbols]);

  async function loadComparison(
    selectedSymbols = symbols,
    selectedRange = range,
  ): Promise<void> {
    if (selectedSymbols.length < 2) {
      setError(words.select_at_least);
      return;
    }

    const version = requestVersion.current + 1;
    pending.current?.abort();
    requestVersion.current = version;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError(null);

    try {
      const response = await compareInstruments(
        selectedSymbols,
        selectedRange,
        controller.signal,
      );
      if (requestVersion.current === version) {
        setSnapshot(response);
      }
    } catch (reason) {
      if (
        requestVersion.current === version &&
        (reason as Error).name !== "AbortError"
      ) {
        setError(
          reason instanceof Error
            ? reason.message
            : words.the_comparator_is,
        );
      }
    } finally {
      if (requestVersion.current === version) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    if (!restored) return;
    const timeout = window.setTimeout(() => {
      void loadComparison(symbols, range);
    }, 180);

    return () => {window.clearTimeout(timeout);pending.current?.abort();requestVersion.current++};
    // loadComparison est volontairement déclenché uniquement par la sélection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbols, range,restored]);

  function addSymbol(rawValue: string): void {
    const symbol = cleanSymbol(rawValue);
    if (!symbol || symbols.includes(symbol) || symbols.length >= 5) {
      setQuery("");
      setSuggestions([]);
      return;
    }

    setSymbols((current) => [...current, symbol]);
    setQuery("");
    setSuggestions([]);
  }

  function removeSymbol(symbol: string): void {
    if (symbols.length <= 2) {
      setError(words.the_comparator_must);
      return;
    }
    setSymbols((current) => current.filter((item) => item !== symbol));
  }

  const bestPerformance = snapshot?.instruments
    .slice()
    .sort((left, right) => right.total_return_percent - left.total_return_percent)[0];
  const bestSharpe = snapshot?.instruments
    .filter((item) => item.sharpe_ratio !== null)
    .slice()
    .sort((left, right) => (right.sharpe_ratio ?? -999) - (left.sharpe_ratio ?? -999))[0];
  const lowestRisk = snapshot?.instruments
    .filter((item) => item.volatility_percent !== null)
    .slice()
    .sort((left, right) => (left.volatility_percent ?? 999) - (right.volatility_percent ?? 999))[0];

  return (
    <div className={"anatole-analysis_page__"}>
      <header className={`panel ${"anatole-analysis_hero__"}`}>
        <div className={"anatole-analysis_heroCopy__"}>
          <span className="eyebrow">{words.professional_analysis} · V0.6</span>
          <h1>{words.comparator}</h1>
          <p>
            {words.place_up_to}
          </p>
        </div>
        <div className={"anatole-analysis_heroScore__"}>
          <GitCompareArrows size={24} color="#27d5ae" />
          <strong>{snapshot?.instruments.length ?? symbols.length}</strong>
          <span>{words.securities_analyzed}</span>
          <small>{snapshot?.range_label ?? words.preparing_data}</small>
        </div>
      </header>

      <section className={`panel ${"anatole-analysis_controlPanel__"}`}>
        <div className={"anatole-analysis_controlTop__"}>
          <div className={"anatole-analysis_controlTitle__"}>
            <span className="eyebrow">{words.comparison_universe}</span>
            <h2>{words.build_your_group}</h2>
            <p>{words.minimum_two_maximum}</p>
          </div>
          <div className={"anatole-analysis_rangeRow__"} aria-label={words.comparison_period}>
            {RANGE_OPTIONS.map((option) => (
              <button
                type="button"
                className={`${"anatole-analysis_rangeButton__"} ${
                  range === option.value ? "anatole-analysis_rangeButtonActive__" : ""
                }`}
                aria-pressed={range === option.value}
                onClick={() => setRange(option.value)}
                key={option.value}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className={"anatole-analysis_symbolComposer__"}>
          <div className={"anatole-analysis_symbolSearchWrap__"}>
            <label className={"anatole-analysis_symbolSearch__"}>
              <Search size={18} />
              <input
                value={query}
                placeholder={words.add_a_ticker}
                aria-label={words.add_a_security}
                spellCheck={false}
                autoComplete="off"
                disabled={symbols.length >= 5}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addSymbol(query);
                  }
                }}
              />
              <small>{symbols.length}/5</small>
            </label>
            {query && suggestions.length ? (
              <div className={"anatole-analysis_suggestions__"}>
                {suggestions.map((item) => (
                  <button
                    type="button"
                    className={"anatole-analysis_suggestion__"}
                    onClick={() => addSymbol(item.symbol)}
                    key={item.symbol}
                  >
                    <strong>{item.symbol}</strong>
                    <span>
                      <b>{item.name}</b>
                      <small>{item.sector} · {item.exchange}</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className={"anatole-analysis_compareButton__"}
            disabled={loading || symbols.length < 2}
            onClick={() => void loadComparison()}
          >
            {loading ? <RefreshCw size={17} className={"anatole-analysis_spinIcon__"} /> : <Sparkles size={17} />}
            {loading ? words.analyzing : words.refresh}
          </button>
        </div>

        <div className={"anatole-analysis_selectionRow__"}>
          {symbols.map((symbol) => (
            <span className={"anatole-analysis_symbolChip__"} key={symbol}>
              {symbol}
              <button
                type="button"
                aria-label={pick(language, `Retirer ${symbol}`, `Remove ${symbol}`)}
                onClick={() => removeSymbol(symbol)}
              >
                <X size={13} />
              </button>
            </span>
          ))}
          {symbols.length < 5 ? (
            <span className="muted small-copy">
              <Plus size={12} /> {pick(language, `Ajoute encore ${5 - symbols.length} titre(s)`, `Add ${5 - symbols.length} more securities`)}
            </span>
          ) : null}
        </div>
        {error ? <div className={"anatole-analysis_errorNotice__"}>{language === "fr" ? error : "The comparison could not be updated."}</div> : null}
      </section>

      <details className="pro-panel" onToggle={event=>expand(event.currentTarget.open)}>
        <summary>{language==="fr"?"Comparer avec un indice, un taux ou une matière première":"Compare with an index, rate or commodity"}</summary>
        {expanded&&<ResearchCompare symbols={symbols} range={range} fr={language==="fr"}/>}
      </details>
      {loading && !snapshot ? (
        <section className={`panel ${"anatole-analysis_loadingPanel__"}`}>
          <div className={"anatole-analysis_loadingCopy__"}>
            <span className={"anatole-analysis_spinner__"} />
            <strong>{words.building_comparison}</strong>
            <span>{words.history_risk_momentum}</span>
          </div>
        </section>
      ) : null}

      {snapshot ? (
        <>
          <section className={"anatole-analysis_kpiGrid__"}>
            <article className={`panel ${"anatole-analysis_kpiCard__"}`}>
              <span>{words.best_performance}</span>
              <strong>{bestPerformance?.symbol ?? "—"}</strong>
              <small>{formatPercent(bestPerformance?.total_return_percent ?? null, 2, language)}</small>
            </article>
            <article className={`panel ${"anatole-analysis_kpiCard__"}`}>
              <span>{words.best_sharpe}</span>
              <strong>{bestSharpe?.symbol ?? "—"}</strong>
              <small>{formatNumber(bestSharpe?.sharpe_ratio ?? null, 2, language)}</small>
            </article>
            <article className={`panel ${"anatole-analysis_kpiCard__"}`}>
              <span>{words.lowest_volatility}</span>
              <strong>{lowestRisk?.symbol ?? "—"}</strong>
              <small>{formatPercent(lowestRisk?.volatility_percent ?? null, 2, language)}</small>
            </article>
            <article className={`panel ${"anatole-analysis_kpiCard__"}`}>
              <span>{words.beta_benchmark}</span>
              <strong>TSX</strong>
              <small>{snapshot.benchmark_name}</small>
            </article>
          </section>

          <section className={`panel ${"anatole-analysis_sectionPanel__"}`}>
            <div className={"anatole-analysis_sectionHeading__"}>
              <div>
                <span className="eyebrow">BASE 100</span>
                <h2>{words.normalized_performance}</h2>
                <p>{words.each_series_begins}</p>
              </div>
              <span className={"anatole-analysis_sectionHeadingMeta__"}>
                {words.period}: {snapshot.range_label}<br />
                {words.data_delayed_depending}
              </span>
            </div>
            <PerformanceChart series={snapshot.series} language={language} />
          </section>

          <section className={`panel ${"anatole-analysis_sectionPanel__"}`}>
            <div className={"anatole-analysis_sectionHeading__"}>
              <div>
                <span className="eyebrow">{words.anatole_ranking}</span>
                <h2>{words.return_risk_and}</h2>
                <p>{words.the_rank_summarizes}</p>
              </div>
              <Trophy size={21} color="#f2b84b" />
            </div>
            <div className={"anatole-analysis_tableWrap__"} tabIndex={0} role="region" aria-label={words.return_risk_and}>
              <table className={"anatole-analysis_compareTable__"} data-mobile-cards="compare">
                <thead>
                  <tr>
                    <th>{words.security}</th>
                    <th>{words.type}</th>
                    <th>{words.price}</th>
                    <th>{words.period}</th>
                    <th>{words.annualized}</th>
                    <th>{words.volatility}</th>
                    <th>Sharpe</th>
                    <th>{words.beta}</th>
                    <th>Drawdown</th>
                    <th>Momentum 20j</th>
                    <th>RSI</th>
                    <th>{words.fwd_p_e}</th>
                    <th>{words.dividend}</th>
                    <th>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.instruments.map((instrument) => (
                    <tr key={instrument.symbol}>
                      <td data-label={words.security}>
                        <div className={"anatole-analysis_instrumentCell__"}>
                          <span className={"anatole-analysis_rankBadge__"}>{instrument.rank}</span>
                          <span>
                            <strong>{instrument.symbol}</strong>
                            <small>{instrument.name}</small>
                          </span>
                        </div>
                      </td>
                      <td data-label={words.type}><span className={"anatole-analysis_typePill__"}>{language === "en" ? ({ Action: "Stock", ETF: "ETF", Indice: "Index" } as Record<string, string>)[instrument.instrument_type] ?? instrument.instrument_type : instrument.instrument_type}</span></td>
                      <td data-label={words.price}>{formatCurrency(instrument.price, instrument.currency, language)}</td>
                      <td data-label={words.period} className={valueClass(instrument.total_return_percent)}>{formatPercent(instrument.total_return_percent, 2, language)}</td>
                      <td data-label={words.annualized} className={valueClass(instrument.annualized_return_percent)}>{formatPercent(instrument.annualized_return_percent, 2, language)}</td>
                      <td data-label={words.volatility}>{formatPercent(instrument.volatility_percent, 2, language)}</td>
                      <td data-label="Sharpe">{formatNumber(instrument.sharpe_ratio, 2, language)}</td>
                      <td data-label={words.beta}>{formatNumber(instrument.beta, 2, language)}</td>
                      <td data-label="Drawdown" className="negative">{formatPercent(instrument.max_drawdown_percent, 2, language)}</td>
                      <td data-label="Momentum 20d" className={valueClass(instrument.momentum_20d)}>{formatPercent(instrument.momentum_20d, 2, language)}</td>
                      <td data-label="RSI">{formatNumber(instrument.rsi_14, 1, language)}</td>
                      <td data-label={words.forward_p_e}>{instrument.forward_pe === null ? "—" : `${formatNumber(instrument.forward_pe, 1, language)}×`}</td>
                      <td data-label={words.dividend}>{formatPercent(instrument.dividend_yield_percent, 2, language)}</td>
                      <td data-label="Score"><span className={"anatole-analysis_scorePill__"}>{instrument.score ?? "—"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={"anatole-analysis_terminalColumns__"}>
            <article className={`panel ${"anatole-analysis_sectionPanel__"}`}>
              <div className={"anatole-analysis_sectionHeading__"}>
                <div>
                  <span className="eyebrow">DIVERSIFICATION</span>
                  <h2>{words.correlation_matrix}</h2>
                  <p>{words.v1_moves_together}</p>
                </div>
                <ShieldCheck size={20} color="#27d5ae" />
              </div>
              <CorrelationGrid snapshot={snapshot} />
            </article>
            <article className={`panel ${"anatole-analysis_sectionPanel__"}`}>
              <div className={"anatole-analysis_sectionHeading__"}>
                <div>
                  <span className="eyebrow">{words.guidance}</span>
                  <h2>{words.risk_interpretation}</h2>
                </div>
              </div>
              <div className={"anatole-analysis_notice__"}>
                {pick(language, `Le ratio de Sharpe utilise un taux sans risque technique de ${snapshot.risk_free_rate_percent.toFixed(1)} %. Le bêta est estimé contre le S&P/TSX Composite. Les données manquantes restent marquées « — » plutôt que remplacées par des estimations.`, `The Sharpe ratio uses a technical risk-free rate of ${snapshot.risk_free_rate_percent.toFixed(1)}%. Beta is estimated against the S&P/TSX Composite. Missing data remains marked “—” instead of being replaced with estimates.`)}
              </div>
            </article>
          </section>

          <section>
            <div className={"anatole-analysis_sectionHeading__"}>
              <div>
                <span className="eyebrow">{words.security_by_security}</span>
                <h2>{words.strengths_and_watch}</h2>
              </div>
            </div>
            <div className={"anatole-analysis_profileGrid__"}>
              {snapshot.instruments.map((instrument) => (
                <InstrumentProfile instrument={instrument} language={language} key={instrument.symbol} />
              ))}
            </div>
          </section>

          <footer className={`panel ${"anatole-analysis_methodology__"}`}>
            {language === "fr" ? snapshot.methodology : "The composite score uses performance, risk-adjusted return, volatility, momentum, RSI, trend, and available valuation data. It is an analysis tool, not a recommendation."} {words.market_capitalizations}: {snapshot.instruments.map((item) => `${item.symbol} ${formatCompactCurrency(item.market_cap, item.currency, language)}`).join(" · ")}.
          </footer>
        </>
      ) : null}
    </div>
  );
}
