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
import { useEffect, useMemo, useState } from "react";

import { getTerminalSnapshot } from "@/lib/api";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";
import type {
  TerminalAlert,
  TerminalOpportunity,
  TerminalSector,
  TerminalSnapshot,
} from "@/lib/types";

import { MarketViews, metric, readingDate, useReading } from "./MarketViews";
import "./analysis.css";
import { analysisClass, TerminalV2Sections } from "./TerminalV2Sections";

type FeedMode = "all" | "volume" | "momentum" | "pressure";

const FEED_MODES: Array<{ value: FeedMode; label: readonly [string, string] }> = [
  { value: "all", label: ["Tous", "All"] },
  { value: "volume", label: ["Volume", "Volume"] },
  { value: "momentum", label: ["Momentum", "Momentum"] },
  { value: "pressure", label: ["Sous pression", "Under pressure"] },
];

function formatPercent(value: number, language: AnatoleLanguage = "fr"): string {
  return metric(value, language, true) + " %";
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
    return analysisClass("stateLeadership");
  }
  if (sector.state === "Accumulation") {
    return analysisClass("stateAccumulation");
  }
  if (sector.state === "Distribution") {
    return analysisClass("stateDistribution");
  }
  if (sector.state === "Faiblesse") {
    return analysisClass("stateWeakness");
  }
  return "";
}

function alertClass(alert: TerminalAlert): string {
  if (alert.severity === "high") {
    return analysisClass("alertHigh");
  }
  if (alert.severity === "watch") {
    return analysisClass("alertWatch");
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
    <article className={`panel ${analysisClass("sectionPanel")}`}>
      <div className={analysisClass("sectionHeading")}>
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
      <div className={analysisClass("tableWrap")}>
        <table className={analysisClass("rankTable")} data-mobile-cards="terminal">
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
                  <div className={analysisClass("instrumentCell")}>
                    <span className={analysisClass("rankBadge")}>{index + 1}</span>
                    <span>
                      <strong>{item.symbol}</strong>
                      <small>{item.sector}</small>
                    </span>
                  </div>
                </td>
                <td data-label={pick(language, "Séance", "Session")} className={valueClass(item.change_percent)}>
                  {formatPercent(item.change_percent, language)}
                </td>
                <td data-label="Momentum" className={valueClass(item.momentum_20d)}>
                  {formatPercent(item.momentum_20d, language)}
                </td>
                <td data-label="Volume relatif">{metric(item.relative_volume, language)}×</td>
                <td data-label="RSI">{metric(item.rsi_14, language)}</td>
                <td data-label="Score">
                  <span className={analysisClass("scorePill")}>{metric(item.score, language)}</span>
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
      prefetch={false} href={`/focus/${encodeURIComponent(item.symbol)}`}
      className={analysisClass("marketSignalCard")}
      data-direction={direction}
      aria-label={pick(language, `${item.symbol}, ${item.name}, variation ${formatPercent(item.change_percent, language)}, score ${metric(item.score, language)} sur 100`, `${item.symbol}, ${item.name}, change ${formatPercent(item.change_percent, language)}, score ${metric(item.score, language)} out of 100`)}
    >
      <div className={analysisClass("signalCardTop")}>
        <div className={analysisClass("signalIdentity")}>
          <strong>{item.symbol}</strong>
          <span>{item.name}</span>
        </div>
        <div className={analysisClass("signalPrice")}>
          <span>{formatPrice(item.price, language)}</span>
          <strong className={valueClass(item.change_percent)}>
            {formatPercent(item.change_percent, language)}
          </strong>
        </div>
      </div>

      <div className={analysisClass("signalBar")} aria-label={pick(language, `Score Anatole ${metric(item.score, language)} sur 100`, `Anatole score ${metric(item.score, language)} out of 100`)}>
        <span className={analysisClass("signalZoneRisk")} />
        <span className={analysisClass("signalZoneNeutral")} />
        <span className={analysisClass("signalZoneStrong")} />
        <i
          className={analysisClass("signalMarker")}
          style={{ left: `calc(${marker}% - 6px)` }}
        />
      </div>
      <div className={analysisClass("signalBarLabels")}>
        <span>Score 0</span>
        <span>100</span>
      </div>

      <div className={analysisClass("signalMetrics")}>
        <div>
          <span>Momentum</span>
          <strong className={valueClass(item.momentum_20d)}>
            {formatPercent(item.momentum_20d, language)}
          </strong>
        </div>
        <div>
          <span>Volume</span>
          <strong>{metric(item.relative_volume, language)}×</strong>
        </div>
        <div>
          <span>RSI</span>
          <strong>{metric(item.rsi_14, language)}</strong>
        </div>
      </div>

      <div className={analysisClass("signalFooter")}>
        <span>{opportunityLabel(item.opportunity_type, language)}</span>
        <span>
          Focus <ArrowRight size={12} />
        </span>
      </div>
    </Link>
  );
}

async function readTerminal(signal: AbortSignal) {
  const value = await getTerminalSnapshot(signal);
  if (!isTerminalV2Snapshot(value)) throw Error();
  return value;
}

export function TerminalClient() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("TerminalClient", language);
  const { data: snapshot, loading, retry } = useReading(readTerminal, 60);
  const refreshing = loading && !!snapshot;
  const [feedMode, setFeedMode] = useState<FeedMode>("all");
  const [sectorFilter, setSectorFilter] = useState("Tous");

  const ready = !!snapshot;
  useEffect(() => {
    if (!ready) return;
    const jump = () => {
      const hash = location.hash.slice(1);
      const query = new URLSearchParams(location.search);
      const key = hash || (query.has("symbol") || query.has("anomaly") ? "terminal-radar" : "");
      if (["rotation", "terminal-radar", "terminal-alerts"].includes(key)) {
        document.getElementById(key)?.scrollIntoView();
      }
    };
    jump();
    window.addEventListener("hashchange", jump);
    return () => window.removeEventListener("hashchange", jump);
  }, [ready]);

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
  const generatedAt = snapshot ? readingDate(snapshot.generated_at, language) : "";

  if (loading && !snapshot) {
    return (
      <div className={analysisClass("page")}>
        <MarketViews language={language} terminal />
        <section className={`panel ${analysisClass("loadingPanel")}`}>
          <div className={analysisClass("loadingCopy")}>
            <span className={analysisClass("spinner")} />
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
    <div className={`${analysisClass("page")} ${analysisClass("terminalPage")}`}>
      <MarketViews language={language} terminal />
      <header className={`panel ${analysisClass("hero")} ${analysisClass("terminalHeroV2")}`}>
        <div className={analysisClass("heroCopy")}>
          <span className="eyebrow">{words.market_flow} · TERMINAL PRO</span>
          <h1>Terminal Pro</h1>
          <p>
            {words.a_mobile_view}
          </p>
        </div>
        {snapshot ? (
          <div className={analysisClass("terminalPulse")}>
            <div
              className={analysisClass("scoreRing")}
              style={{
                background: snapshot.regime_score == null ? "rgba(52,83,102,.32)" : `conic-gradient(#20caa3 0 ${snapshot.regime_score}%, rgba(52,83,102,.32) ${snapshot.regime_score}% 100%)`,
              }}
            >
              <span>
                <strong>{metric(snapshot.regime_score, language)}</strong>
                <small>/100</small>
              </span>
            </div>
            <div className={analysisClass("regimeCopy")}>
              <span>{words.regime}</span>
              <strong>{snapshot.regime ? regimeLabel(snapshot.regime, language) : "N/D"}</strong>
              <small>{words.risk} {snapshot.risk_level ? riskLabel(snapshot.risk_level, language).toLowerCase() : "N/D"}</small>
            </div>
          </div>
        ) : null}
      </header>


      {snapshot ? (
        <>
          <section className={analysisClass("marketEventStrip")} data-testid="terminal-freshness">
            <div className={analysisClass("marketEventCopy")}>
              <strong>{words.coverage} · {snapshot.data_quality.real_symbols}/{snapshot.data_quality.expected_symbols} · {words.history} {snapshot.data_quality.history_symbols}/{snapshot.data_quality.expected_symbols}</strong>
              {snapshot.stale && <strong role="status">{words.lastGood} · {generatedAt}</strong>}
              <span>{words.market_data} · {readingDate(snapshot.data_quality.quotes_as_of, language)}</span>
              <strong>{words.daily_history} · {readingDate(snapshot.data_quality.history_as_of, language, true)}</strong>
            </div>
            {snapshot.radar_items.some((item) => item.delayed) ? <strong>{words.delayed}</strong> : null}
          </section>
          <section className={analysisClass("marketEventStrip")}>
            <div className={analysisClass("marketEventIcon")}>
              <Bell size={18} />
            </div>
            <div className={analysisClass("marketEventCopy")}>
              <span>{words.market_events}</span>
              <strong>
                {snapshot.alerts.length} {words.alerts} · {snapshot.high_relative_volume_count ?? "N/D"} {words.unusual_volumes}
              </strong>
            </div>
            <a href="#terminal-alerts">
              {words.view_all} <ArrowRight size={14} />
            </a>
          </section>

          <section className={analysisClass("terminalKpiStrip")}>
            <article>
              <span>TSX 60</span>
              <strong className={valueClass(snapshot.weighted_change_percent)}>
                {snapshot.weighted_change_percent == null ? (language === "fr" ? "N/D" : "N/A") : formatPercent(snapshot.weighted_change_percent, language)}
              </strong>
            </article>
            <article>
              <span>{words.breadth}</span>
              <strong>{snapshot.advance_ratio == null ? "N/D" : `${metric(snapshot.advance_ratio, language)} %`}</strong>
            </article>
            <article>
              <span>{words.above_50_session}</span>
              <strong>{snapshot.above_sma50_percent == null ? "N/D" : `${metric(snapshot.above_sma50_percent, language)} %`}</strong>
            </article>
            <article>
              <span>{words.average_score}</span>
              <strong>{snapshot.average_anatole_score?.toFixed(0) ?? "N/D"}</strong>
            </article>
          </section>

          {snapshot.breadth_pro.divergence.active && <p className="cockpit-warning">
            {words.divergence}
          </p>}
          <section className={`panel ${analysisClass("terminalFeedPanel")}`} id="terminal-signals">
            <div className={analysisClass("terminalFeedHeading")}>
              <div>
                <span className="eyebrow">{words.pro_radar}</span>
                <h2>{words.signals_to_monitor}</h2>
                <p>
                  {words.cards_rank_configurations}
                </p>
              </div>
              <Radar size={22} color="#55a0ff" />
            </div>

            <div className={analysisClass("terminalTabs")} role="tablist" aria-label={words.filter_the_pro}>
              {FEED_MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={feedMode === item.value}
                  className={feedMode === item.value ? analysisClass("terminalTabActive") : analysisClass("terminalTab")}
                  onClick={() => setFeedMode(item.value)}
                >
                  {pick(language, item.label[0], item.label[1])}
                </button>
              ))}
            </div>

            <div className={analysisClass("terminalSectorFilters")} aria-label={words.filter_by_sector}>
              {sectors.map((sector) => (
                <button
                  key={sector}
                  type="button"
                  className={sectorFilter === sector ? analysisClass("terminalSectorFilterActive") : analysisClass("terminalSectorFilter")}
                  onClick={() => setSectorFilter(sector)}
                >
                  {sector === "Tous" ? words.all : sector}
                </button>
              ))}
            </div>

            {visibleRadarItems.length ? (
              <div className={analysisClass("marketSignalGrid")}>
                {visibleRadarItems.slice(0, 5).map((item) => (
                  <MarketSignalCard key={item.symbol} item={item} language={language} />
                ))}
                {visibleRadarItems.length > 5 && <details>
                  <summary>{words.more} ({visibleRadarItems.length - 5})</summary>
                  {visibleRadarItems.slice(5).map(item => <MarketSignalCard key={item.symbol} item={item} language={language} />)}
                </details>}
              </div>
            ) : (
              <div className={analysisClass("emptyInline")}>
                {words.no_security_currently}
              </div>
            )}
          </section>

          <section className={`panel ${analysisClass("sectionPanel")}`}>
            <div id="rotation" className={analysisClass("sectionHeading")}>
              <div>
                <span className="eyebrow">{words.sector_rotation}</span>
                <h2>{words.leadership_map}</h2>
                <p>{words.a_compact_view}</p>
              </div>
              <Waves size={21} color="#55a0ff" />
            </div>
            <div className={analysisClass("terminalSectorGrid")}>
              {snapshot.sectors.map((sector) => (
                <article className={analysisClass("terminalSectorCard")} key={sector.sector}>
                  <div className={analysisClass("terminalSectorTop")}>
                    <strong>{sector.sector}</strong>
                    <span className={`${analysisClass("statePill")} ${stateClass(sector)}`}>
                      {stateLabel(sector.state, language)}
                    </span>
                  </div>
                  {sector.leadership_score != null ? <div className={analysisClass("terminalSectorScore")} data-testid={`terminal-sector-score-${sector.sector}`}>
                    <span style={{ width: `${sector.leadership_score}%` }} />
                    <i style={{ left: `calc(${sector.leadership_score}% - 4px)` }} />
                  </div> : null}
                  <div className={analysisClass("terminalSectorMetrics")}>
                    <div>
                      <span>{pick(language, "Séance", "Session")}</span>
                      <strong className={valueClass(sector.change_percent)}>
                        {formatPercent(sector.change_percent, language)}
                      </strong>
                    </div>
                    <div>
                      <span>Momentum</span>
                      <strong className={valueClass(sector.momentum_20d)}>
                        {sector.momentum_20d == null ? "N/D" : formatPercent(sector.momentum_20d, language)}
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

          <TerminalV2Sections language={language} snapshot={snapshot} />

          <section id="terminal-alerts" className={`panel ${analysisClass("sectionPanel")}`}>
            <div className={analysisClass("sectionHeading")}>
              <div>
                <span className="eyebrow">{words.monitoring}</span>
                <h2>{words.alerts_and_dislocations}</h2>
                <p>{words.signals_worth_reviewing}</p>
              </div>
              <Activity size={21} color="#f2b84b" />
            </div>
            <div className={analysisClass("alertList")}>
              {snapshot.alerts.length ? (
                snapshot.alerts.map((rawAlert) => {
                  const alert = alertCopy(rawAlert, language);
                  return (
                  <article
                    className={`${analysisClass("alertCard")} ${alertClass(alert)}`}
                    key={alert.id}
                  >
                    <span className={analysisClass("alertIcon")}>{alertIcon(alert)}</span>
                    <div className={analysisClass("alertCopy")}>
                      <div className={analysisClass("alertMeta")}>
                        <span>{alert.category}</span>
                        {alert.symbol ? <span>{alert.symbol}</span> : null}
                      </div>
                      <strong>{alert.title}</strong>
                      <p>{alert.detail}</p>
                    </div>
                    {alert.symbol ? (
                      <Link prefetch={false} href={`/focus/${encodeURIComponent(alert.symbol)}`} aria-label={pick(language, `Ouvrir ${alert.symbol} dans Focus`, `Open ${alert.symbol} in Focus`)}>
                        <ArrowRight size={15} />
                      </Link>
                    ) : null}
                  </article>
                  );
                })
              ) : (
                <div className={analysisClass("emptyInline")}>
                  {words.no_major_anomaly}
                </div>
              )}
            </div>
          </section>

          <details className={`panel ${analysisClass("terminalDetails")}`}>
            <summary>
              <span>
                <Gauge size={18} />
                {words.detailed_market_analysis}
              </span>
              <small>{words.components_leaders_pressure}</small>
            </summary>

            <div className={analysisClass("terminalDetailsBody")}>
              <section className={analysisClass("componentGrid")}>
                {snapshot.components.map((rawComponent) => {
                  const component = componentCopy(rawComponent, language);
                  return (
                  <article className={analysisClass("componentCard")} key={component.key}>
                    <div className={analysisClass("componentTop")}>
                      <span>{component.label}</span>
                      <strong>{component.score?.toFixed(0) ?? "N/D"}</strong>
                    </div>
                    {component.score != null ? <div className={analysisClass("componentTrack")} data-testid={`terminal-component-score-${component.key}`}>
                      <span style={{ width: `${component.score}%` }} />
                    </div> : null}
                    <b>{component.value}</b>
                    <p>{component.description}</p>
                  </article>
                  );
                })}
              </section>

              <section className={analysisClass("terminalColumns")}>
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

              <section className={analysisClass("kpiGrid")}>
                <article className={analysisClass("notice")}>
                  <strong>Leadership</strong><br />
                  {pick(language, `${strongestSector?.sector ?? "N/D"} domine avec un score de ${strongestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`, `${strongestSector?.sector ?? "N/D"} leads with a score of ${strongestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`)}
                </article>
                <article className={analysisClass("notice")}>
                  <strong>{words.weakness}</strong><br />
                  {pick(language, `${weakestSector?.sector ?? "N/D"} ferme la marche à ${weakestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`, `${weakestSector?.sector ?? "N/D"} trails at ${weakestSector?.leadership_score?.toFixed(0) ?? "N/D"}/100.`)}
                </article>
                <article className={analysisClass("notice")}>
                  <strong>{words.average_momentum}</strong><br />
                  {words.cross_sectional_20} {snapshot.average_momentum_20d == null ? "N/D" : formatPercent(snapshot.average_momentum_20d, language)}.
                </article>
                <article className={analysisClass("notice")}>
                  <strong>{words.refresh}</strong><br />
                  {words.calculation_generated_at} {generatedAt}. {refreshing ? words.refresh_in_progress : words.monitoring_active}
                </article>
              </section>

              <footer className={analysisClass("methodology")}>
                {language === "fr" ? snapshot.methodology : "The regime combines market breadth, moving-average position, average Anatole score, cross-sectional momentum, and weighted change. Radar items are research signals, not buy or sell recommendations."}
                <button
                  type="button"
                  className={analysisClass("secondaryLink")}
                  disabled={refreshing}
                  onClick={retry}
                >
                  <RefreshCw size={13} /> {refreshing ? words.refreshing : words.refresh_1}
                </button>
              </footer>
            </div>
          </details>
        </>
      ) : (
        <section className={`panel ${analysisClass("loadingPanel")}`}>
          <div className={analysisClass("loadingCopy")}>
            <Zap size={30} />
            <strong>{words.pro_terminal_is}</strong>
            <button type="button" className={analysisClass("compareButton")} onClick={retry}>
              {words.try_again}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
