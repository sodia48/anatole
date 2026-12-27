"use client";

import { usePageCopy } from "./PageCopy";

import { useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Grid3X3,
  ShieldAlert,
  Waves,
} from "@/components/layout/AppIcons";

import { pick, type AnatoleLanguage } from "@/lib/i18n";
import type {
  PortfolioContributionResult,
  PortfolioHorizon,
  PortfolioSnapshot,
  PortfolioStressTest,
} from "@/lib/types";

import "./Workspace.css";

type IntelligenceTab =
  | "performance"
  | "contribution"
  | "risk"
  | "correlation"
  | "stress";

const HORIZONS: PortfolioHorizon["horizon"][] = [
  "1d",
  "1w",
  "1m",
  "3m",
  "ytd",
  "1y",
];

function horizonLabel(value: PortfolioHorizon["horizon"], language: AnatoleLanguage): string {
  const labels = language === "fr"
    ? { "1d": "1 j", "1w": "1 sem.", "1m": "1 mois", "3m": "3 mois", ytd: "YTD", "1y": "1 an" }
    : { "1d": "1D", "1w": "1W", "1m": "1M", "3m": "3M", ytd: "YTD", "1y": "1Y" };
  return labels[value];
}

function number(value: number | null | undefined, digits = 2): string {
  return value == null || !Number.isFinite(value)
    ? "N/D"
    : value.toFixed(digits);
}

function signedPercent(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "N/D";
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)} %`;
}

function stressLabel(item: PortfolioStressTest, language: AnatoleLanguage): string {
  if (language === "fr") return item.label;
  return ({
    tsx: "TSX -5%",
    wti: "WTI -10%",
    cad_usd: "CAD/USD +5%",
    canada_10y: "Canada 10Y +50 bps",
  } as const)[item.key];
}

function riskReading(snapshot: PortfolioSnapshot, language: AnatoleLanguage): string[] {
  if (language === "fr" && snapshot.risk_reading?.length) {
    return snapshot.risk_reading;
  }

  const rows: string[] = [];
  const topSector = snapshot.sector_allocation.find(row => !["FNB non ventilé", "Non classé", "Autres"].includes(row.label));
  if (topSector) {
    rows.push(
      `${topSector.weight_percent.toFixed(1)}% of the portfolio is allocated to ${topSector.label}.`,
    );
  }
  if (snapshot.risk?.top_three_percent != null) {
    rows.push(
      `The three largest positions represent ${snapshot.risk.top_three_percent.toFixed(1)}% of the portfolio.`,
    );
  }
  if (snapshot.correlation?.highest_pair) {
    const [left, right, value] = snapshot.correlation.highest_pair;
    rows.push(
      `${left} and ${right} have a recent daily-return correlation of ${value.toFixed(2)}.`,
    );
  }
  return rows;
}

function coverageText(
  coverage: { symbols_available: number; symbols_expected: number; coverage_percent: number },
  language: AnatoleLanguage,
): string {
  return `${pick(language, "Couverture", "Coverage")} ${coverage.coverage_percent.toFixed(0)} % · ${coverage.symbols_available}/${coverage.symbols_expected}`;
}

function toneClass(value: number | null | undefined): string {
  if (value == null) return "";
  return value > 0.001 ? "anatole-ws_positive__" : value < -0.001 ? "anatole-ws_negative__" : "";
}

function PerformanceView({
  items,
  language,
}: {
  items: PortfolioHorizon[];
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  return (
    <div className={"anatole-ws_intelligenceHorizonGrid__"}>
      {HORIZONS.map((horizon) => {
        const item = items.find((candidate) => candidate.horizon === horizon);
        return (
          <article className={"anatole-ws_intelligenceMetricCard__"} key={horizon}>
            <span>{horizonLabel(horizon, language)}</span>
            <strong className={toneClass(item?.return_percent)}>
              {signedPercent(item?.return_percent)}
            </strong>
            <small>
              {item
                ? coverageText(item.coverage, language)
                : copy.insufficientHistory}
            </small>
            <i>
              {item?.methodology === "observed_day"
                ? copy.observed
                : copy.reconstructed}
            </i>
          </article>
        );
      })}
    </div>
  );
}

function ContributionView({
  items,
  language,
}: {
  items: PortfolioContributionResult[];
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const [horizon, setHorizon] = useState<PortfolioHorizon["horizon"]>("1d");
  const selected = items.find((item) => item.horizon === horizon);
  const maxContribution = Math.max(
    0.01,
    ...(selected?.items.map((item) => Math.abs(item.contribution_percent)) ?? []),
  );

  return (
    <div className={"anatole-ws_intelligenceStack__"}>
      <div className={"anatole-ws_intelligenceSubtabs__"}>
        {HORIZONS.map((item) => (
          <button
            aria-pressed={horizon === item}
            className={horizon === item ? "anatole-ws_intelligenceSubtabActive__" : "anatole-ws_intelligenceSubtab__"}
            key={item}
            onClick={() => setHorizon(item)}
            type="button"
          >
            {horizonLabel(item, language)}
          </button>
        ))}
      </div>

      <div className={"anatole-ws_intelligenceMeta__"}>
        <strong>
          {horizon === "1d"
            ? copy.observedSessionContribution
            : copy.reconstructedContribution}
        </strong>
        <span>
          {selected
            ? coverageText(selected.coverage, language)
            : copy.insufficientData}
        </span>
      </div>

      {selected?.items.length ? (
        <div className={"anatole-ws_contributionList__"}>
          {selected.items.map((item) => (
            <div className={"anatole-ws_contributionItem__"} key={item.symbol}>
              <strong>{item.symbol}</strong>
              <div>
                <span className={"anatole-ws_contributionTrack__"}>
                  <i
                    className={item.contribution_percent >= 0 ? "anatole-ws_contributionPositive__" : "anatole-ws_contributionNegative__"}
                    style={{ width: `${Math.max(4, Math.abs(item.contribution_percent) / maxContribution * 100)}%` }}
                  />
                </span>
                <small>
                  {copy.return} {signedPercent(item.security_return_percent)}
                  {" · "}
                  {copy.weight} {item.current_weight_percent.toFixed(1)} %
                </small>
              </div>
              <b className={toneClass(item.contribution_percent)}>
                {signedPercent(item.contribution_percent)}
              </b>
            </div>
          ))}
        </div>
      ) : (
        <div className={"anatole-ws_notice__"}>
          {copy.coverageIsInsufficient}
        </div>
      )}
    </div>
  );
}

function RiskView({
  snapshot,
  language,
}: {
  snapshot: PortfolioSnapshot;
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const risk = snapshot.risk;
  const rows = riskReading(snapshot, language);

  return (
    <div className={"anatole-ws_intelligenceStack__"}>
      <div className={"anatole-ws_intelligenceSummaryGrid__"}>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.historyCoverage}</span>
          <strong>{risk ? `${risk.history_coverage_percent.toFixed(0)} %` : "N/D"}</strong>
          <small>{risk ? `${risk.history_observations} ${"observations"}` : "—"}</small>
        </div>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.largestPosition}</span>
          <strong>{risk?.top_position_percent == null ? "N/D" : `${risk.top_position_percent.toFixed(1)} %`}</strong>
          <small>{snapshot.positions[0]?.symbol ?? "—"}</small>
        </div>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>Top 3</span>
          <strong>{risk?.top_three_percent == null ? "N/D" : `${risk.top_three_percent.toFixed(1)} %`}</strong>
          <small>{"Concentration"}</small>
        </div>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.averageCorrelation}</span>
          <strong>{number(snapshot.correlation?.average_correlation, 2)}</strong>
          <small>{copy.dailyReturns}</small>
        </div>
      </div>

      {rows.length ? (
        <div className={"anatole-ws_riskReadingList__"}>
          {rows.map((row) => (
            <div className={"anatole-ws_riskReadingItem__"} key={row}>
              <span />
              <p>{row}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className={"anatole-ws_notice__"}>
          {copy.theDetailedRisk}
        </div>
      )}
    </div>
  );
}

function CorrelationView({
  snapshot,
  language,
}: {
  snapshot: PortfolioSnapshot;
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const correlation = snapshot.correlation;
  if (!correlation?.symbols.length) {
    return (
      <div className={"anatole-ws_notice__"}>
        {copy.correlationsUnavailableAt}
      </div>
    );
  }

  const symbols = correlation.symbols.slice(0, 10);
  const indexBySymbol = new Map(correlation.symbols.map((symbol, index) => [symbol, index]));

  return (
    <div className={"anatole-ws_intelligenceStack__"}>
      <div className={"anatole-ws_intelligenceSummaryGrid__"}>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.average}</span>
          <strong>{number(correlation.average_correlation, 2)}</strong>
          <small>{copy.portfolioCorrelation}</small>
        </div>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.highestPair}</span>
          <strong>{correlation.highest_pair ? `${correlation.highest_pair[0]} / ${correlation.highest_pair[1]}` : "N/D"}</strong>
          <small>{correlation.highest_pair ? number(correlation.highest_pair[2], 2) : "—"}</small>
        </div>
        <div className={"anatole-ws_intelligenceSummaryMetric__"}>
          <span>{copy.lowestPair}</span>
          <strong>{correlation.lowest_pair ? `${correlation.lowest_pair[0]} / ${correlation.lowest_pair[1]}` : "N/D"}</strong>
          <small>{correlation.lowest_pair ? number(correlation.lowest_pair[2], 2) : "—"}</small>
        </div>
      </div>

      <div className={"anatole-ws_correlationWrap__"}>
        <table className={"anatole-ws_correlationTable__"}>
          <thead>
            <tr>
              <th />
              {symbols.map((symbol) => <th key={symbol}>{symbol}</th>)}
            </tr>
          </thead>
          <tbody>
            {symbols.map((rowSymbol) => {
              const rowIndex = indexBySymbol.get(rowSymbol) ?? -1;
              return (
                <tr key={rowSymbol}>
                  <th>{rowSymbol}</th>
                  {symbols.map((columnSymbol) => {
                    const columnIndex = indexBySymbol.get(columnSymbol) ?? -1;
                    const value = correlation.values[rowIndex]?.[columnIndex] ?? null;
                    return (
                      <td
                        className={
                          value == null
                            ? "anatole-ws_correlationUnavailable__"
                            : value >= 0.5
                              ? "anatole-ws_correlationHigh__"
                              : value <= 0
                                ? "anatole-ws_correlationLow__"
                                : "anatole-ws_correlationMid__"
                        }
                        key={columnSymbol}
                        title={`${rowSymbol} / ${columnSymbol}`}
                      >
                        {number(value, 2)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {correlation.symbols.length > symbols.length ? (
        <small className={"anatole-ws_intelligenceFootnote__"}>
          {pick(
            language,
            `Matrice limitée aux ${symbols.length} principales positions à l’écran pour préserver la fluidité.`,
            `Matrix limited to the first ${symbols.length} positions on screen to preserve responsiveness.`,
          )}
        </small>
      ) : null}
    </div>
  );
}

function StressView({
  items,
  language,
}: {
  items: PortfolioStressTest[];
  language: AnatoleLanguage;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  return (
    <div className={"anatole-ws_stressGrid__"}>
      {items.length ? items.map((item) => (
        <article className={"anatole-ws_stressCard__"} key={item.key}>
          <span>{stressLabel(item, language)}</span>
          <strong className={toneClass(item.estimated_portfolio_change_percent)}>
            {signedPercent(item.estimated_portfolio_change_percent)}
          </strong>
          <small>{coverageText(item.coverage, language)}</small>
          <p>
            {copy.estimateBasedOn}
          </p>
        </article>
      )) : (
        <div className={"anatole-ws_notice__"}>
          {copy.noUsableStress}
        </div>
      )}
    </div>
  );
}

export function PortfolioIntelligence({
  snapshot,
  language,
  initialTab = "performance",
}: {
  snapshot: PortfolioSnapshot;
  language: AnatoleLanguage;
  initialTab?: IntelligenceTab;
}) {
  const copy = usePageCopy("PortfolioDetails", language);
  const [tab, setTab] = useState<IntelligenceTab>(initialTab);
  const performance = snapshot.performance_horizons ?? [];
  const contributions = snapshot.contribution_horizons ?? [];
  const oneDay = performance.find((item) => item.horizon === "1d");
  const oneMonth = performance.find((item) => item.horizon === "1m");
  const oneYear = performance.find((item) => item.horizon === "1y");

  const summary = useMemo(() => ([
    [copy.session, signedPercent(oneDay?.return_percent)],
    [copy.month, signedPercent(oneMonth?.return_percent)],
    [copy.year, signedPercent(oneYear?.return_percent)],
    [
      copy.coverage,
      snapshot.risk ? `${snapshot.risk.history_coverage_percent.toFixed(0)} %` : "N/D",
    ],
  ]), [copy, oneDay?.return_percent, oneMonth?.return_percent, oneYear?.return_percent, snapshot.risk]);

  const tabs: Array<{
    id: IntelligenceTab;
    fr: string;
    en: string;
    icon: typeof Activity;
  }> = [
    { id: "performance", fr: "Horizons", en: "Horizons", icon: BarChart3 },
    { id: "contribution", fr: "Contribution", en: "Contribution", icon: Activity },
    { id: "risk", fr: "Risque", en: "Risk", icon: ShieldAlert },
    { id: "correlation", fr: "Corrélations", en: "Correlations", icon: Grid3X3 },
    { id: "stress", fr: "Stress tests", en: "Stress tests", icon: Waves },
  ];

  return (
    <section className={`panel ${"anatole-ws_panel__"} ${"anatole-ws_intelligencePanel__"}`} data-testid="portfolio-intelligence">
      <div className={"anatole-ws_intelligenceHeader__"}>
        <div>
          <span className="eyebrow">PORTFOLIO INTELLIGENCE</span>
          <h2>{copy.portfolioIntelligence}</h2>
          <p>
            {copy.horizonContributionConcentration}
          </p>
        </div>
      </div>

      <div className={"anatole-ws_intelligenceQuickStrip__"}>
        {summary.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className={"anatole-ws_intelligenceTabs__"} role="tablist" aria-label={copy.portfolioIntelligenceViews}>
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-selected={tab === item.id}
              className={tab === item.id ? "anatole-ws_intelligenceTabActive__" : "anatole-ws_intelligenceTab__"}
              key={item.id}
              onClick={() => setTab(item.id)}
              role="tab"
              type="button"
            >
              <Icon aria-hidden="true" size={15} />
              {pick(language, item.fr, item.en)}
            </button>
          );
        })}
      </div>

      <div className={"anatole-ws_intelligenceBody__"} role="tabpanel">
        {tab === "performance" ? (
          <PerformanceView items={performance} language={language} />
        ) : tab === "contribution" ? (
          <ContributionView items={contributions} language={language} />
        ) : tab === "risk" ? (
          <RiskView snapshot={snapshot} language={language} />
        ) : tab === "correlation" ? (
          <CorrelationView snapshot={snapshot} language={language} />
        ) : (
          <StressView items={snapshot.stress_tests ?? []} language={language} />
        )}
      </div>

      {snapshot.methodology ? (
        <small className={"anatole-ws_intelligenceFootnote__"}>
          {language === "fr"
            ? snapshot.methodology
            : "Multi-day horizons reconstruct current positions using constant quantities. Correlations and sensitivities use only the market history actually available."}
        </small>
      ) : null}
    </section>
  );
}
