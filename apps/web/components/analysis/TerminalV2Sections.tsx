"use client";

import { deleteTerminalPreset, filterTerminalRadar, TERMINAL_RADAR_DEFAULT_PRESETS, upsertTerminalPreset } from "@anatole/shared";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useAccount } from "@/components/providers/AccountProvider";
import { pick, type AnatoleLanguage } from "@/lib/i18n";
import type { TerminalAnomalyType, TerminalRadarFilters, TerminalRadarPreset, TerminalSnapshot } from "@/lib/types";
import { readLocalWorkspace, writeLocalWorkspace } from "@/lib/workspace-sync";

import { usePageCopy } from "@/components/workspace/PageCopy";
import { metric } from "./MarketViews";
import "./analysis.css";

// Static keys only. Both clients use the same selectors from analysis.css.
export function analysisClass(key: string) {
  return "anatole-analysis_" + key + "__";
}

function number(value: number | null, language: AnatoleLanguage = "fr"): string {
  return metric(value, language, true);
}

const TERMINAL_ANOMALIES: TerminalAnomalyType[] = ["volume_spike", "gap", "momentum_acceleration", "rsi_extreme", "sma_cross", "price_volume_divergence", "sector_dislocation", "score_shift"];
const TERMINAL_TRENDS = ["Haussière", "Mixte", "Baissière", "Indéterminée"];
const TERMINAL_SIGNALS = ["Momentum fort", "Constructif", "Neutre", "Fragile", "Sous pression"];
type NumericFilterKey = "score_min" | "score_max" | "momentum_20d_min" | "momentum_20d_max" | "relative_volume_min" | "rsi_min" | "rsi_max" | "change_percent_min" | "change_percent_max";

const ANOMALY_LABELS: Record<TerminalAnomalyType, readonly [string, string]> = {
  volume_spike: ["Pic de volume", "Volume spike"], gap: ["Gap", "Gap"], momentum_acceleration: ["Accélération momentum", "Momentum acceleration"],
  rsi_extreme: ["RSI extrême", "RSI extreme"], sma_cross: ["Croisement MM", "MA cross"], price_volume_divergence: ["Divergence prix-volume", "Price-volume divergence"],
  sector_dislocation: ["Dislocation sectorielle", "Sector dislocation"], score_shift: ["Variation du score", "Score shift"],
};

function trendLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ Haussière: "Bullish", Mixte: "Mixed", Baissière: "Bearish", Indéterminée: "Undetermined" } as Record<string, string>)[value] ?? value;
}

function signalLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ "Momentum fort": "Strong momentum", Constructif: "Constructive", Neutre: "Neutral", Fragile: "Fragile", "Sous pression": "Under pressure" } as Record<string, string>)[value] ?? value;
}

function RadarFilters({ filters, language, sectors, onChange }: { filters: TerminalRadarFilters; language: AnatoleLanguage; sectors: string[]; onChange: (filters: TerminalRadarFilters) => void }) {
  const numericFields: { key: NumericFilterKey; label: string; min?: number; max?: number; step?: string }[] = [];
  const activeFilters: { key: string; label: string }[] = [];
  function range(
    field: "score" | "momentum_20d" | "relative_volume" | "rsi" | "change_percent",
    label: string,
    bounds: { min?: number; max?: number; step?: string } = {},
    chip = label,
  ) {
    for (const side of ["min", "max"] as const) {
      if (field === "relative_volume" && side === "max") continue;
      const key = (field + "_" + side) as NumericFilterKey;
      numericFields.push({ key, label: label + " " + side, ...bounds });
      const value = filters[key];
      if (value != null) activeFilters.push({ key, label: chip + (side === "min" ? " ≥ " : " ≤ ") + value });
    }
  }
  range("score", "Score", { min: 0, max: 100 });
  range("momentum_20d", pick(language, "Momentum 20j", "20d momentum"));
  range("relative_volume", pick(language, "Volume relatif", "Relative volume"), { min: 0, step: ".1" });
  range("rsi", "RSI", { min: 0, max: 100 });
  range("change_percent", pick(language, "Variation séance", "Session change"), {}, pick(language, "Séance", "Session"));
  if (filters.sector) activeFilters.push({ key: "sector", label: filters.sector }); if (filters.trend) activeFilters.push({ key: "trend", label: trendLabel(filters.trend, language) }); if (filters.signal) activeFilters.push({ key: "signal", label: signalLabel(filters.signal, language) });
  for (const type of filters.anomaly_types ?? []) activeFilters.push({ key: `anomaly:${type}`, label: pick(language, ANOMALY_LABELS[type][0], ANOMALY_LABELS[type][1]) });
  const clear = (key: string) => key.startsWith("anomaly:")
    ? onChange({ ...filters, anomaly_types: (filters.anomaly_types ?? []).filter((type) => type !== key.slice(8)) })
    : onChange({ ...filters, [key]: null });
  return <>
    <div className={analysisClass("radarControls")}>{numericFields.map((field) => <label key={field.key}>{field.label}<input max={field.max} min={field.min} onChange={(event) => onChange({ ...filters, [field.key]: event.target.value ? Number(event.target.value) : null })} step={field.step} type="number" value={filters[field.key] ?? ""} /></label>)}
      <label>{pick(language, "Secteur", "Sector")}<select onChange={(event) => onChange({ ...filters, sector: event.target.value || null })} value={filters.sector ?? ""}><option value="">{pick(language, "Tous", "All")}</option>{sectors.map((sector) => <option key={sector} value={sector}>{sector}</option>)}</select></label>
      <label>{pick(language, "Tendance", "Trend")}<select onChange={(event) => onChange({ ...filters, trend: event.target.value || null })} value={filters.trend ?? ""}><option value="">{pick(language, "Toutes", "All")}</option>{TERMINAL_TRENDS.map((trend) => <option key={trend} value={trend}>{trendLabel(trend, language)}</option>)}</select></label>
      <label>{pick(language, "Signal", "Signal")}<select onChange={(event) => onChange({ ...filters, signal: event.target.value || null })} value={filters.signal ?? ""}><option value="">{pick(language, "Tous", "All")}</option>{TERMINAL_SIGNALS.map((signal) => <option key={signal} value={signal}>{signalLabel(signal, language)}</option>)}</select></label>
    </div>
    <fieldset className={analysisClass("anomalyFilters")}><legend>{pick(language, "Anomalies", "Anomalies")}</legend>{TERMINAL_ANOMALIES.map((type) => <label key={type}><input checked={(filters.anomaly_types ?? []).includes(type)} onChange={() => onChange({ ...filters, anomaly_types: (filters.anomaly_types ?? []).includes(type) ? (filters.anomaly_types ?? []).filter((value) => value !== type) : [...(filters.anomaly_types ?? []), type] })} type="checkbox" />{pick(language, ANOMALY_LABELS[type][0], ANOMALY_LABELS[type][1])}</label>)}</fieldset>
    {activeFilters.length ? <div className={analysisClass("activeFilters")} data-testid="terminal-active-filters">{activeFilters.map((item) => <button key={item.key} onClick={() => clear(item.key)} type="button">{item.label} ×</button>)}</div> : null}
  </>;
}

function PulseChart({ snapshot, range }: { snapshot: TerminalSnapshot; range: "1m" | "3m" | "6m" | "1y" }) {
  const points = useMemo(() => {
    const days = range === "1m" ? 31 : range === "3m" ? 93 : range === "6m" ? 186 : 370;
    const latestTimestamp = snapshot.regime_history.at(-1)?.timestamp ?? 0;
    const cutoff = latestTimestamp - days * 86_400;
    return snapshot.regime_history.filter((point) => Number.isFinite(point.timestamp) && point.timestamp >= cutoff && point.timestamp <= latestTimestamp && Number.isFinite(point.regime_score));
  }, [range, snapshot.regime_history]);
  if (points.length < 2) return <div className={analysisClass("v2Empty")}>N/D</div>;
  const start = points[0]!.timestamp;
  const end = points.at(-1)!.timestamp;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) return null;
  const x = (time: number) => (time - start) / (end - start) * 1000;
  const scorePath = points.map((point, index) => `${index ? "L" : "M"}${x(point.timestamp)},${300 - point.regime_score! * 3}`).join(" ");
  const benchmark = points.filter((point) => point.benchmark_value != null);
  const min = Math.min(...benchmark.map((point) => point.benchmark_value ?? 100));
  const max = Math.max(...benchmark.map((point) => point.benchmark_value ?? 100));
  const benchmarkPath = benchmark.map((point, index) => `${index ? "L" : "M"}${x(point.timestamp)},${280 - ((point.benchmark_value ?? min) - min) / Math.max(max - min, 1) * 240}`).join(" ");
  return <><small>TSX 60 · {new Date(start * 1000).toISOString().slice(0, 10)} – {new Date(end * 1000).toISOString().slice(0, 10)}</small><svg aria-label="Market Pulse" className={analysisClass("pulseChart")} viewBox="0 0 1000 300">
    <rect fill="rgba(255,74,104,.06)" height="84" width="1000" y="216" /><rect fill="rgba(246,185,74,.06)" height="81" width="1000" y="135" /><rect fill="rgba(32,202,163,.06)" height="135" width="1000" y="0" />
    <path d={benchmarkPath} fill="none" stroke="#7894a8" strokeWidth="3" /><path d={scorePath} fill="none" stroke="#2c9cff" strokeWidth="5" />
  </svg></>;
}

function RotationMatrix({ snapshot, language }: { snapshot: TerminalSnapshot; language: AnatoleLanguage }) {
  const scale = (value: number) => 250 + Math.max(-20, Math.min(20, value)) * 10;
  const drawable = snapshot.sector_rotation.filter((item) => item.x != null && item.y != null);
  const unavailable = snapshot.sector_rotation.filter((item) => item.x == null || item.y == null);
  return <><svg aria-label={pick(language, "Matrice de rotation sectorielle", "Sector rotation matrix")} className={analysisClass("rotationMatrix")} viewBox="0 0 500 500">
    <rect fill="rgba(255,90,120,.05)" height="250" width="250" x="0" y="250" /><rect fill="rgba(246,185,74,.05)" height="250" width="250" x="250" y="250" /><rect fill="rgba(44,156,255,.05)" height="250" width="250" x="0" y="0" /><rect fill="rgba(32,202,163,.06)" height="250" width="250" x="250" y="0" />
    <line stroke="#34566c" x1="250" x2="250" y1="0" y2="500" /><line stroke="#34566c" x1="0" x2="500" y1="250" y2="250" />
    {drawable.map((item) => {
      const cx = scale(item.x!); const cy = 500 - scale(item.y!); const hasPrevious = item.previous_x != null && item.previous_y != null;
      return <g data-testid={`terminal-rotation-bubble-${item.sector}`} key={item.sector}>{hasPrevious ? <line data-testid={`terminal-rotation-path-${item.sector}`} stroke="#7894a8" strokeWidth="2" x1={scale(item.previous_x!)} x2={cx} y1={500 - scale(item.previous_y!)} y2={cy} /> : null}<circle cx={cx} cy={cy} fill="#2c9cff" opacity=".85" r={Math.max(9, Math.min(25, 7 + item.member_count * 1.5))} /><text fill="var(--text)" fontSize="11" textAnchor="middle" x={cx} y={cy - 16}>{item.sector}</text></g>;
    })}
  </svg>{unavailable.length ? <div className={analysisClass("rotationUnavailable")}>{unavailable.map((item) => <span data-testid={`terminal-rotation-unavailable-${item.sector}`} key={item.sector}>{item.sector} — {pick(language, "données insuffisantes", "insufficient data")} · N/D</span>)}</div> : null}</>;
}

export function TerminalV2Sections({ snapshot, language }: { snapshot: TerminalSnapshot; language: AnatoleLanguage }) {
  const account = useAccount();
  const words = usePageCopy("TerminalClient", language);
  const [range, setRange] = useState<"1m" | "3m" | "6m" | "1y">("3m");
  const [filters, setFilters] = useState<TerminalRadarFilters>(() => {
    const requested = new URLSearchParams(typeof location === "undefined" ? "" : location.search).get("anomaly");
    const type = TERMINAL_ANOMALIES.find(item => item === requested);
    return type ? { anomaly_types: [type] } : {};
  });
  const [sort, setSort] = useState<TerminalRadarPreset["sort"]>("score_desc");
  const [presets, setPresets] = useState<TerminalRadarPreset[]>(() => readLocalWorkspace().data.terminal_presets ?? []);
  const [activePreset, setActivePreset] = useState("");
  const [symbol, setSymbol] = useState(() => new URLSearchParams(typeof location === "undefined" ? "" : location.search).get("symbol")?.toUpperCase());
  const visibleRadar = useMemo(() => filterTerminalRadar(snapshot.radar_items, filters, sort)
    .filter(item => !symbol || item.symbol === symbol), [filters, snapshot.radar_items, sort, symbol]);
  const sectors = useMemo(() => [...new Set(snapshot.radar_items.map((item) => item.sector))].sort(), [snapshot.radar_items]);
  const allPresets = [...TERMINAL_RADAR_DEFAULT_PRESETS, ...presets];

  function selectPreset(preset: TerminalRadarPreset) { setActivePreset(preset.id); setFilters(preset.filters); setSort(preset.sort); }
  async function persist(next: TerminalRadarPreset[]) {
    setPresets(next);
    const workspace = readLocalWorkspace().data;
    writeLocalWorkspace({ ...workspace, terminal_presets: next });
    await account.syncNow().catch(() => undefined);
  }
  async function savePreset() {
    const name = window.prompt(words.presetName, "Mon radar")?.trim();
    if (!name) return;
    const id = activePreset && presets.some((item) => item.id === activePreset) ? activePreset : `terminal-${Date.now()}`;
    const now = new Date().toISOString();
    await persist(upsertTerminalPreset(presets, { id, name: name.slice(0, 80), filters, sort, created_at: now, updated_at: now }));
    setActivePreset(id);
  }
  async function removePreset() {
    if (!activePreset) return;
    await persist(deleteTerminalPreset(presets, activePreset));
    setActivePreset("");
  }

  return <div className={analysisClass("v2Stack")} data-testid="terminal-v2">
      {snapshot.data_quality.warnings.map((warning) => <p className={analysisClass("v2Warning")} key={warning}>{warning}</p>)}
    <details className="panel market-layers"><summary>{words.horizons}</summary>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">MULTI-HORIZON</span><h2>{words.regimeTitle}</h2></div></div>
      <div className={analysisClass("horizonGrid")}>{snapshot.regime_horizons.map((item) => <article key={item.key}><span>{item.label}</span><strong>{item.regime ?? "N/D"}</strong><b>{item.score == null ? "N/D" : `${metric(item.score, language)}/100`}</b><small>{number(item.change_percent, language)} %</small></article>)}</div>

    </section>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">MARKET PULSE</span><h2>{words.regimeHistory}</h2></div><div className={analysisClass("v2Actions")}>{(["1m", "3m", "6m", "1y"] as const).map((value) => <button className={range === value ? analysisClass("v2Active") : ""} key={value} aria-pressed={range === value} onClick={() => setRange(value)}>{language === "fr" && value === "1y" ? "1A" : value.toUpperCase()}</button>)}</div></div><PulseChart range={range} snapshot={snapshot} /></section>
    </details>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">BREADTH PRO</span><h2>{words.participation}</h2></div><small>{metric(snapshot.breadth_pro.coverage_percent, language)} %</small></div><div className={analysisClass("v2MetricGrid")}>{[
      [words.directions, `${snapshot.breadth_pro.advancers ?? "N/D"} / ${snapshot.breadth_pro.decliners ?? "N/D"}`],
      ["MM20 / MM50 / MM200", `${number(snapshot.breadth_pro.above_sma20_percent, language)} / ${number(snapshot.breadth_pro.above_sma50_percent, language)} / ${number(snapshot.breadth_pro.above_sma200_percent, language)} %`],
      [words.newHighs, `${snapshot.breadth_pro.new_highs_52w ?? "N/D"} / ${snapshot.breadth_pro.new_lows_52w ?? "N/D"}`],
      [words.yearCoverage, `${metric(snapshot.breadth_pro.high_low_52w_eligible_symbols, language)} · ${number(snapshot.breadth_pro.high_low_52w_coverage_percent, language)} %`],
      [words.upVolume, number(snapshot.breadth_pro.up_volume, language)],
      [words.downVolume, number(snapshot.breadth_pro.down_volume, language)],
      [words.spread, `${number(snapshot.breadth_pro.concentration_spread_percent_points, language)} pp`],
    ].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>{snapshot.breadth_pro.divergence.active ? <p className={analysisClass("v2Warning")}><b>{snapshot.breadth_pro.divergence.title}</b> · {snapshot.breadth_pro.divergence.explanation}</p> : null}</section>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">ROTATION 2.0</span><h2>{words.observedRotation}</h2></div></div><RotationMatrix language={language} snapshot={snapshot} /><div className={analysisClass("sectorLinks")}>{snapshot.sector_rotation.map((item) => <Link href={`/cockpit?universe=tsx60&sector=${encodeURIComponent(item.sector)}`} key={item.sector}>{item.sector} · {item.quadrant}</Link>)}</div></section>

    <details className="panel market-layers"><summary>{words.related}</summary>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">{words.observed}</span><h2>{words.related}</h2></div></div><div className={analysisClass("driverGrid")}>{snapshot.market_drivers.map((item) => <article key={item.key}><div className={analysisClass("driverTitle")}><span>{item.label}</span><i className={item.status === "stale" ? analysisClass("statusStale") : item.status === "unavailable" ? analysisClass("statusUnavailable") : analysisClass("statusAvailable")}>{item.status === "available" ? words.current : item.status === "stale" ? words.last : words.unavailable}</i></div><strong>{item.value == null ? "N/D" : `${number(item.value, language)} ${item.unit}`}</strong><b>{item.change_5d == null ? "N/D" : `${number(item.change_5d, language)} ${item.change_unit} / 5J`}</b><small>{item.relationship_label ?? words.noCorrelation}</small></article>)}</div></section>
    </details>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span className="eyebrow">ANOMALY ENGINE</span><h2>{words.rarity}</h2></div></div><div className={analysisClass("anomalyGrid")}>{snapshot.anomalies.map((item) => <Link href={item.symbol ? `/focus/${encodeURIComponent(item.symbol)}` : "/terminal"} key={item.id}><span>{item.type.replaceAll("_", " ")}</span><strong>{item.title}</strong><b>{metric(item.rarity_score, language)}/100</b><small>{item.detail}</small></Link>)}</div></section>
    <section className={`panel ${analysisClass("v2Section")}`}><div className={analysisClass("v2Heading")}><div><span id="terminal-radar" className="eyebrow">RADAR PRO {symbol}</span><h2>{words.customFilters}</h2></div><small>{visibleRadar.length}/{snapshot.radar_items.length}</small></div><div className={analysisClass("presetBar")}>{allPresets.map((preset) => <button className={activePreset === preset.id ? analysisClass("v2Active") : ""} key={preset.id} onClick={() => { setSymbol(undefined); selectPreset(preset); }}>{preset.name}</button>)}<button onClick={() => { setActivePreset(""); setFilters({}); setSymbol(undefined); setSort("score_desc"); }}>{words.reset}</button></div><RadarFilters filters={filters} language={language} onChange={setFilters} sectors={sectors} /><div className={analysisClass("radarActions")}><button onClick={() => void savePreset()}>{words.savePreset}</button>{activePreset && presets.some((preset) => preset.id === activePreset) ? <button onClick={() => void removePreset()}>{words.deletePreset}</button> : null}</div><div className={analysisClass("radarTable")}>{visibleRadar.map((item) => <Link prefetch={false} href={`/focus/${encodeURIComponent(item.symbol)}`} key={item.symbol}><strong>{item.symbol}</strong><span>{item.sector}</span><b>{metric(item.score, language)}</b><small>{number(item.change_percent, language)} % · {metric(item.relative_volume, language)}× · RSI {number(item.rsi_14, language)}</small></Link>)}</div></section>
  </div>;
}
