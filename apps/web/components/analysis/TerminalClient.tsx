"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import { isTerminalV2Snapshot } from "@anatole/shared";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Gauge,
  Radar,
  RefreshCw,
  ShieldAlert,
  Waves,
  Zap,
} from "@/components/layout/AppIcons";
import { useCallback, useEffect, useMemo, useState } from "react";

import { getTerminalSnapshot } from "@/lib/api";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";
import type {
  TerminalAlert,
  TerminalOpportunity,
  TerminalSector,
  TerminalSnapshot,
} from "@/lib/types";

import "./analysis.css";
import { TerminalV2Sections } from "./TerminalV2Sections";

type FeedMode = "all" | "volume" | "momentum" | "pressure";

const FEED_MODES: Array<{ value: FeedMode; label: readonly [string, string] }> = [
  { value: "all", label: ["Tous", "All"] },
  { value: "volume", label: ["Volume", "Volume"] },
  { value: "momentum", label: ["Momentum", "Momentum"] },
  { value: "pressure", label: ["Sous pression", "Under pressure"] },
];

function formatPercent(value: number, digits = 2, language: AnatoleLanguage = "fr"): string {
  return `${new Intl.NumberFormat(localeFor(language), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  }).format(value)} %`;
}

function formatPrice(value: number, language: AnatoleLanguage): string {
  return new Intl.NumberFormat(localeFor(language), {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function valueClass(value: number | null): string {
  if (value == null || value === 0) {
    return "";
  }
  return value > 0 ? "positive" : "negative";
}

function stateClass(sector: TerminalSector): string {
  if (sector.state === "Leadership") {
    return "anatole-analysis_stateLeadership__";
  }
  if (sector.state === "Accumulation") {
    return "anatole-analysis_stateAccumulation__";
  }
  if (sector.state === "Distribution") {
    return "anatole-analysis_stateDistribution__";
  }
  if (sector.state === "Faiblesse") {
    return "anatole-analysis_stateWeakness__";
  }
  return "";
}

function alertClass(alert: TerminalAlert): string {
  if (alert.severity === "high") {
    return "anatole-analysis_alertHigh__";
  }
  if (alert.severity === "watch") {
    return "anatole-analysis_alertWatch__";
  }
  return "";
}

function alertIcon(alert: TerminalAlert) {
  if (alert.severity === "high") {
    return <ShieldAlert size={16} />;
  }
  if (alert.severity === "watch") {
    return <AlertTriangle size={16} />;
  }
  return <Activity size={16} />;
}

function formatAsOf(value: string | null, language: AnatoleLanguage, dateOnly = false): string {
  if (!value) return "N/D";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "N/D";
  return new Intl.DateTimeFormat(localeFor(language), dateOnly
    ? { year: "numeric", month: "2-digit", day: "2-digit" }
    : { hour: "2-digit", minute: "2-digit" }).format(date);
}

function regimeLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ Haussier: "Bullish", Constructif: "Constructive", Neutre: "Neutral", Fragile: "Fragile", Baissier: "Bearish" } as Record<string, string>)[value] ?? value;
}

function riskLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ Faible: "Low", Modéré: "Moderate", Élevé: "High", Critique: "Critical" } as Record<string, string>)[value] ?? value;
}

function stateLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ Leadership: "Leadership", Accumulation: "Accumulation", Neutre: "Neutral", Distribution: "Distribution", Faiblesse: "Weakness" } as Record<string, string>)[value] ?? value;
}

function opportunityLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  return ({ Leadership: "Leadership", "Sous pression": "Under pressure", Accélération: "Acceleration", Tendance: "Trend" } as Record<string, string>)[value] ?? value;
}

function componentCopy(component: TerminalSnapshot["components"][number], language: AnatoleLanguage) {
  if (language === "fr") return component;
  const copies: Record<string, { label: string; value: string; description: string }> = {
    breadth: { label: "Market breadth", value: component.value.replace("hausses", "gainers").replace("baisses", "decliners"), description: "Share of TSX 60 securities rising among directional moves." },
    trend: { label: "Trend structure", value: component.value.replace("au-dessus de la MM50", "above the 50-session average"), description: "Share of securities supported by their 20- and 50-session moving averages." },
    momentum: { label: "20-day momentum", value: component.value.replace("en moyenne", "on average"), description: "Average cross-sectional momentum of TSX 60 constituents." },
    quality: { label: "Signal quality", value: component.value, description: "Average Anatole score combining price, volume, momentum, RSI, and trend." },
  };
  return { ...component, ...(copies[component.key] ?? {}) };
}

function alertCopy(alert: TerminalAlert, language: AnatoleLanguage): TerminalAlert {
  if (language === "fr") return alert;
  if (alert.id === "market-breadth") return { ...alert, category: "Market", title: "Weak market breadth", detail: "Only a minority of directional moves are positive; index gains may be concentrated." };
  if (alert.id.startsWith("volume:")) return { ...alert, category: "Price-volume", title: `Unusual activity in ${alert.symbol}`, detail: "Relative volume and the session move are unusually high." };
  if (alert.id.startsWith("rsi:")) return { ...alert, category: "Extension", title: `${alert.symbol} is technically extended`, detail: "The 14-session RSI is elevated; strength can persist, but consolidation risk is higher." };
  return { ...alert, category: "Dislocation", title: `Pullback within a positive trend — ${alert.symbol}`, detail: "Positive 20-day momentum contrasts with a negative session." };
}

function uniqueRadarItems(snapshot: TerminalSnapshot): TerminalOpportunity[] {
  const items = new Map<string, TerminalOpportunity>();

  for (const item of [
    ...snapshot.opportunities,
    ...snapshot.leaders,
    ...snapshot.laggards,
  ]) {
    const current = items.get(item.symbol);
    if (!current || item.score > current.score) {
      items.set(item.symbol, item);
    }
  }

  return [...items.values()];
}

function RankingTable({
  title,
  items,
  direction,
  language,
}: {
  title: string;
  items: TerminalOpportunity[];
  direction: "leaders" | "laggards";
  language: AnatoleLanguage;
}) {
  return (
    <article className={`panel ${"anatole-analysis_sectionPanel__"}`}>
      <div className={"anatole-analysis_sectionHeading__"}>
        <div>
          <span className="eyebrow">
            {direction === "leaders" ? "LEADERSHIP" : pick(language, "PRESSION", "PRESSURE")}
          </span>
          <h2>{title}</h2>
        </div>
        {direction === "leaders" ? (
          <ArrowUpRight size={20} color="#27d5ae" />
        ) : (
          <ArrowDownRight size={20} color="#ff6f86" />
        )}
      </div>
      <div className={"anatole-analysis_tableWrap__"}>
        <table className={"anatole-analysis_rankTable__"} data-mobile-cards="terminal">
          <thead>
            <tr>
              <th>{pick(language, "Titre", "Security")}</th>
              <th>{pick(language, "Séance", "Session")}</th>
              <th>Momentum</th>
              <th>Volume</th>
              <th>RSI</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.symbol}>
                <td data-label={pick(language, "Titre", "Security")}>
                  <div className={"anatole-analysis_instrumentCell__"}>
                    <span className={"anatole-analysis_rankBadge__"}>{index + 1}</span>
                    <span>
                      <strong>{item.symbol}</strong>
                      <small>{item.sector}</small>
                    </span>
                  </div>
                </td>
                <td data-label={pick(language, "Séance", "Session")} className={valueClass(item.change_percent)}>
                  {formatPercent(item.change_percent, 2, language)}
                </td>
                <td data-label="Momentum" className={valueClass(item.momentum_20d)}>
                  {formatPercent(item.momentum_20d, 1, language)}
                </td>
                <td data-label="Volume relatif">{item.relative_volume.toFixed(1)}×</td>
                <td data-label="RSI">{item.rsi_14?.toFixed(1) ?? "—"}</td>
                <td data-label="Score">
                  <span className={"anatole-analysis_scorePill__"}>{item.score.toFixed(0)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

function MarketSignalCard({ item, language }: { item: TerminalOpportunity; language: AnatoleLanguage }) {
  const marker = Math.max(2, Math.min(98, item.score));
  const direction =
    item.change_percent > 0.005
      ? "up"
      : item.change_percent < -0.005
        ? "down"
        : "flat";

  return (
    <Link
      href={`/focus/${encodeURIComponent(item.symbol)}`}
      className={"anatole-analysis_marketSignalCard__"}
      data-direction={direction}
      aria-label={pick(language, `${item.symbol}, ${item.name}, variation ${formatPercent(item.change_percent, 2, language)}, score ${item.score.toFixed(0)} sur 100`, `${item.symbol}, ${item.name}, change ${formatPercent(item.change_percent, 2, language)}, score ${item.score.toFixed(0)} out of 100`)}
    >
      <div className={"anatole-analysis_signalCardTop__"}>
        <div className={"anatole-analysis_signalIdentity__"}>
          <strong>{item.symbol}</strong>
          <span>{item.name}</span>
        </div>
        <div className={"anatole-analysis_signalPrice__"}>
          <span>{formatPrice(item.price, language)}</span>
          <strong className={valueClass(item.change_percent)}>
            {formatPercent(item.change_percent, 2, language)}
          </strong>
        </div>
      </div>

      <div className={"anatole-analysis_signalBar__"} aria-label={pick(language, `Score Anatole ${item.score.toFixed(0)} sur 100`, `Anatole score ${item.score.toFixed(0)} out of 100`)}>
        <span className={"anatole-analysis_signalZoneRisk__"} />
        <span className={"anatole-analysis_signalZoneNeutral__"} />
        <span className={"anatole-analysis_signalZoneStrong__"} />
        <i
          className={"anatole-analysis_signalMarker__"}
          style={{ left: `calc(${marker}% - 6px)` }}
        />
      </div>
      <div className={"anatole-analysis_signalBarLabels__"}>
        <span>Score 0</span>
        <span>100</span>
      </div>

      <div className={"anatole-analysis_signalMetrics__"}>
        <div>
          <span>Momentum</span>
          <strong className={valueClass(item.momentum_20d)}>
            {formatPercent(item.momentum_20d, 1, language)}
          </strong>
        </div>
        <div>
          <span>Volume</span>
          <strong>{item.relative_volume.toFixed(1)}×</strong>
        </div>
        <div>
          <span>RSI</span>
          <strong>{item.rsi_14?.toFixed(0) ?? "—"}</strong>
        </div>
      </div>

      <div className={"anatole-analysis_signalFooter__"}>
        <span>{opportunityLabel(item.opportunity_type, language)}</span>
        <span>
          Focus <ArrowRight size={12} />
        </span>
      </div>
    </Link>
  );
}

export function TerminalClient() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("TerminalClient", language);
  const [snapshot, setSnapshot] = useState<TerminalSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedMode, setFeedMode] = useState<FeedMode>("all");
  const [sectorFilter, setSectorFilter] = useState("Tous");

  const load = useCallback(
    async (background = false, signal?: AbortSignal) => {
      if (background) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const response = await getTerminalSnapshot(signal);
        if (!isTerminalV2Snapshot(response)) {
          throw new Error(words.the_connected_backend);
        }
        setSnapshot(response);
      } catch (reason) {
        if ((reason as Error).name !== "AbortError") {
          setError(
            reason instanceof Error
              ? reason.message
              : words.pro_terminal_is,
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [language, words.pro_terminal_is, words.the_connected_backend],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(false, controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  useEffect(() => {
    if (!snapshot) {
      return;
    }

    const interval = window.setInterval(
      () => {
        if (!document.hidden) void load(true);
      },
      Math.max(snapshot.refresh_after_seconds, 60) * 1000,
    );

    return () => window.clearInterval(interval);
  }, [load, snapshot]);

  const radarItems = useMemo(
    () => (snapshot ? uniqueRadarItems(snapshot) : []),
    [snapshot],
  );

  const sectors = useMemo(() => {
    const values = new Set(radarItems.map((item) => item.sector));
    return ["Tous", ...[...values].sort((left, right) => left.localeCompare(right, "fr"))];
  }, [radarItems]);

  const visibleRadarItems = useMemo(() => {
    let items = [...radarItems];

    if (sectorFilter !== "Tous") {
      items = items.filter((item) => item.sector === sectorFilter);
    }

    if (feedMode === "volume") {
      return items.sort((left, right) => right.relative_volume - left.relative_volume);
    }
    if (feedMode === "momentum") {
      return items.sort((left, right) => right.momentum_20d - left.momentum_20d);
    }
    if (feedMode === "pressure") {
      return items.sort((left, right) => {
        const leftPressure = left.score + Math.max(left.change_percent, 0) * 3;
        const rightPressure = right.score + Math.max(right.change_percent, 0) * 3;
        return leftPressure - rightPressure;
      });
    }

    return items.sort((left, right) => right.score - left.score);
  }, [feedMode, radarItems, sectorFilter]);

  const scoredSectors = snapshot?.sectors.filter((sector) => sector.leadership_score != null) ?? [];
  const strongestSector = scoredSectors[0];
  const weakestSector = scoredSectors.at(-1);
  const generatedAt = useMemo(() => {
    if (!snapshot) {
      return "";
    }
    return new Intl.DateTimeFormat(localeFor(language), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(snapshot.generated_at));
  }, [language, snapshot]);

  if (loading && !snapshot) {
    return (
      <div className={"anatole-analysis_page__"}>
        <section className={`panel ${"anatole-analysis_loadingPanel__"}`}>
          <div className={"anatole-analysis_loadingCopy__"}>
            <span className={"anatole-analysis_spinner__"} />
            <strong>{words.initializing_pro_terminal}</strong>
            <span>
              {words.analyzing_breadth_trends}
            </span>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={`${"anatole-analysis_page__"} ${"anatole-analysis_terminalPage__"}`}>
      <header className={`panel ${"anatole-analysis_hero__"} ${"anatole-analysis_terminalHeroV2__"}`}>
        <div className={"anatole-analysis_heroCopy__"}>
          <span className="eyebrow">{words.market_flow} · TERMINAL PRO</span>
          <h1>Terminal Pro</h1>
          <p>
            {words.a_mobile_view}
          </p>
        </div>
        {snapshot ? (
          <div className={"anatole-analysis_terminalPulse__"}>
            <div
              className={"anatole-analysis_scoreRing__"}
              style={{
                background: snapshot.regime_score == null ? "rgba(52,83,102,.32)" : `conic-gradient(#20caa3 0 ${snapshot.regime_score}%, rgba(52,83,102,.32) ${snapshot.regime_score}% 100%)`,
              }}
            >
              <span>
                <strong>{snapshot.regime_score?.toFixed(0) ?? "N/D"}</strong>
                <small>/100</small>
              </span>
            </div>
            <div className={"anatole-analysis_regimeCopy__"}>
              <span>{words.regime}</span>
              <strong>{snapshot.regime ? regimeLabel(snapshot.regime, language) : "N/D"}</strong>
              <small>{words.risk} {snapshot.risk_level ? riskLabel(snapshot.risk_level, language).toLowerCase() : "N/D"}</small>
            </div>
          </div>
        ) : null}
      </header>

      {error ? (
        <div className={"anatole-analysis_errorNotice__"}>
          {language === "fr" ? error : "Pro Terminal is temporarily unavailable."} {snapshot ? words.the_latest_valid : ""}
        </div>
      ) : null}

      {snapshot ? (
        <>
          <section className={"anatole-analysis_marketEventStrip__"} data-testid="terminal-freshness">
            <div className={"anatole-analysis_marketEventCopy__"}>
              <span>{words.market_data} · {formatAsOf(snapshot.data_quality.quotes_as_of, language)}</span>
              <strong>{words.daily_history} · {formatAsOf(snapshot.data_quality.history_as_of, language, true)}</strong>
            </div>
            {snapshot.radar_items.some((item) => item.delayed) ? <strong>{words.delayed}</strong> : null}
          </section>
          <section className={"anatole-analysis_marketEventStrip__"}>
            <div className={"anatole-analysis_marketEventIcon__"}>
              <Bell size={18} />
            </div>
            <div className={"anatole-analysis_marketEventCopy__"}>
              <span>{words.market_events}</span>
              <strong>
                {snapshot.alerts.length} {words.alerts} · {snapshot.high_relative_volume_count ?? "N/D"} {words.unusual_volumes}
              </strong>
            </div>
            <a href="#terminal-alerts">
              {words.view_all} <ArrowRight size={14} />
            </a>
          </section>

          <section className={"anatole-analysis_terminalKpiStrip__"}>
            <article>
              <span>TSX 60</span>
              <strong className={valueClass(snapshot.weighted_change_percent)}>
                {snapshot.weighted_change_percent == null ? "N/D" : formatPercent(snapshot.weighted_change_percent, 2, language)}
              </strong>
            </article>
            <article>
              <span>{words.breadth}</span>
              <strong>{snapshot.advance_ratio == null ? "N/D" : `${snapshot.advance_ratio.toFixed(0)} %`}</strong>
            </article>
            <article>
              <span>{words.above_50_session}</span>
              <strong>{snapshot.above_sma50_percent == null ? "N/D" : `${snapshot.above_sma50_percent.toFixed(0)} %`}</strong>
            </article>
            <article>
              <span>{words.average_score}</span>
              <strong>{snapshot.average_anatole_score?.toFixed(0) ?? "N/D"}</strong>
            </article>
          </section>

          <TerminalV2Sections language={language} snapshot={snapshot} />

          <section className={`panel ${"anatole-analysis_terminalFeedPanel__"}`}>
            <div className={"anatole-analysis_terminalFeedHeading__"}>
              <div>
                <span className="eyebrow">{words.pro_radar}</span>
                <h2>{words.signals_to_monitor}</h2>
                <p>
                  {words.cards_rank_configurations}
                </p>
              </div>
              <Radar size={22} color="#55a0ff" />
            </div>

            <div className={"anatole-analysis_terminalTabs__"} role="tablist" aria-label={words.filter_the_pro}>
              {FEED_MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={feedMode === item.value}
                  className={feedMode === item.value ? "anatole-analysis_terminalTabActive__" : "anatole-analysis_terminalTab__"}
                  onClick={() => setFeedMode(item.value)}
                >
                  {pick(language, item.label[0], item.label[1])}
                </button>
              ))}
            </div>

            <div className={"anatole-analysis_terminalSectorFilters__"} aria-label={words.filter_by_sector}>
              {sectors.map((sector) => (
                <button
                  key={sector}
                  type="button"
                  className={sectorFilter === sector ? "anatole-analysis_terminalSectorFilterActive__" : "anatole-analysis_terminalSectorFilter__"}
                  onClick={() => setSectorFilter(sector)}
                >
                  {sector === "Tous" ? words.all : sector}
                </button>
              ))}
            </div>

            {visibleRadarItems.length ? (
              <div className={"anatole-analysis_marketSignalGrid__"}>
                {visibleRadarItems.map((item) => (
                  <MarketSignalCard key={item.symbol} item={item} language={language} />
                ))}
              </div>
            ) : (
              <div className={"anatole-analysis_emptyInline__"}>
                {words.no_security_currently}
              </div>
            )}
          </section>

          <section className={`panel ${"anatole-analysis_sectionPanel__"}`}>
            <div className={"anatole-analysis_sectionHeading__"}>
              <div>
                <span className="eyebrow">{words.sector_rotation}</span>
                <h2>{words.leadership_map}</h2>
                <p>{words.a_compact_view}</p>
              </div>
              <Waves size={21} color="#55a0ff" />
            </div>
            <div className={"anatole-analysis_terminalSectorGrid__"}>
              {snapshot.sectors.map((sector) => (
                <article className={"anatole-analysis_terminalSectorCard__"} key={sector.sector}>
                  <div className={"anatole-analysis_terminalSectorTop__"}>
                    <strong>{sector.sector}</strong>
                    <span className={`${"anatole-analysis_statePill__"} ${stateClass(sector)}`}>
                      {stateLabel(sector.state, language)}
                    </span>
                  </div>
                  {sector.leadership_score != null ? <div className={"anatole-analysis_terminalSectorScore__"} data-testid={`terminal-sector-score-${sector.sector}`}>
                    <span style={{ width: `${sector.leadership_score}%` }} />
                    <i style={{ left: `calc(${sector.leadership_score}% - 4px)` }} />
                  </div> : null}
                  <div className={"anatole-analysis_terminalSectorMetrics__"}>
                    <div>
                      <span>{pick(language, "Séance", "Session")}</span>
                      <strong className={valueClass(sector.change_percent)}>
                        {formatPercent(sector.change_percent, 2, language)}
                      </strong>
                    </div>
                    <div>
                      <span>Momentum</span>
                      <strong className={valueClass(sector.momentum_20d)}>
                        {sector.momentum_20d == null ? "N/D" : formatPercent(sector.momentum_20d, 1, language)}
                      </strong>
                    </div>
                    <div>
                      <span>{words.breadth}</span>
                      <strong>{sector.advancers}↑ {sector.decliners}↓</strong>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section id="terminal-alerts" className={`panel ${"anatole-analysis_sectionPanel__"}`}>
            <div className={"anatole-analysis_sectionHeading__"}>
              <div>
                <span className="eyebrow">{words.monitoring}</span>
                <h2>{words.alerts_and_dislocations}</h2>
                <p>{words.signals_worth_reviewing}</p>
              </div>
              <Activity size={21} color="#f2b84b" />
            </div>
            <div className={"anatole-analysis_alertList__"}>
              {snapshot.alerts.length ? (
                snapshot.alerts.map((rawAlert) => {
                  const alert = alertCopy(rawAlert, language);
                  return (
                  <article
                    className={`${"anatole-analysis_alertCard__"} ${alertClass(alert)}`}
                    key={alert.id}
                  >
                    <span className={"anatole-analysis_alertIcon__"}>{alertIcon(alert)}</span>
                    <div className={"anatole-analysis_alertCopy__"}>
                      <div className={"anatole-analysis_alertMeta__"}>
                        <span>{alert.category}</span>
                        {alert.symbol ? <span>{alert.symbol}</span> : null}
                      </div>
                      <strong>{alert.title}</strong>
                      <p>{alert.detail}</p>
                    </div>
                    {alert.symbol ? (
                      <Link href={`/focus/${encodeURIComponent(alert.symbol)}`} aria-label={pick(language, `Ouvrir ${alert.symbol} dans Focus`, `Open ${alert.symbol} in Focus`)}>
                        <ArrowRight size={15} />
                      </Link>
                    ) : null}
                  </article>
                  );
                })
              ) : (
                <div className={"anatole-analysis_emptyInline__"}>
                  {words.no_major_anomaly}
                </div>
              )}
            </div>
          </section>

          <details className={`panel ${"anatole-analysis_terminalDetails__"}`}>
            <summary>
              <span>
                <Gauge size={18} />
                {words.detailed_market_analysis}
              </span>
              <small>{words.components_leaders_pressure}</small>
            </summary>

            <div className={"anatole-analysis_terminalDetailsBody__"}>
              <section className={"anatole-analysis_componentGrid__"}>
                {snapshot.components.map((rawComponent) => {
                  const component = componentCopy(rawComponent, language);
                  return (
                  <article className={"anatole-analysis_componentCard__"} key={component.key}>
                    <div className={"anatole-analysis_componentTop__"}>
                      <span>{component.label}</span>
                      <strong>{component.score?.toFixed(0) ?? "N/D"}</strong>
                    </div>
                    {component.score != null ? <div className={"anatole-analysis_componentTrack__"} data-testid={`terminal-component-score-${component.key}`}>
                      <span style={{ width: `${component.score}%` }} />
                    </div> : null}
                    <b>{component.value}</b>
                    <p>{component.description}</p>
                  </article>
                  );
                })}
              </section>

              <section className={"anatole-analysis_terminalColumns__"}>
                <RankingTable
                  title={words.anatole_score_leaders}
                  items={snapshot.leaders}
                  direction="leaders"
                  language={language}
                />
                <RankingTable
                  title={words.securities_under_pressure}
                  items={snapshot.laggards}
                  direction="laggards"
                  language={language}
                />
              </section>

              <section className={"anatole-analysis_kpiGrid__"}>
                <article className={"anatole-analysis_notice__"}>
                  <strong>Leadership</strong><br />
                  {pick(language, `${strongestSector?.sector ?? "N/D"} domine avec un score de ${strongestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`, `${strongestSector?.sector ?? "N/D"} leads with a score of ${strongestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`)}
                </article>
                <article className={"anatole-analysis_notice__"}>
                  <strong>{words.weakness}</strong><br />
                  {pick(language, `${weakestSector?.sector ?? "N/D"} ferme la marche à ${weakestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`, `${weakestSector?.sector ?? "N/D"} trails at ${weakestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`)}
                </article>
                <article className={"anatole-analysis_notice__"}>
                  <strong>{words.average_momentum}</strong><br />
                  {words.cross_sectional_20} {snapshot.average_momentum_20d == null ? "N/D" : formatPercent(snapshot.average_momentum_20d, 2, language)}.
                </article>
                <article className={"anatole-analysis_notice__"}>
                  <strong>{words.refresh}</strong><br />
                  {words.calculation_generated_at} {generatedAt}. {refreshing ? words.refresh_in_progress : words.monitoring_active}
                </article>
              </section>

              <footer className={"anatole-analysis_methodology__"}>
                {language === "fr" ? snapshot.methodology : "The regime combines market breadth, moving-average position, average Anatole score, cross-sectional momentum, and weighted change. Radar items are research signals, not buy or sell recommendations."}
                <button
                  type="button"
                  className={"anatole-analysis_secondaryLink__"}
                  disabled={refreshing}
                  onClick={() => void load(true)}
                >
                  <RefreshCw size={13} /> {refreshing ? words.refreshing : words.refresh_1}
                </button>
              </footer>
            </div>
          </details>
        </>
      ) : (
        <section className={`panel ${"anatole-analysis_loadingPanel__"}`}>
          <div className={"anatole-analysis_loadingCopy__"}>
            <Zap size={30} />
            <strong>{words.pro_terminal_did}</strong>
            <button type="button" className={"anatole-analysis_compareButton__"} onClick={() => void load(false)}>
              {words.try_again}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
