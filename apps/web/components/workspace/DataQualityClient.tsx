"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import {
  Activity,
  CheckCircle2,
  Clock3,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
  AlertTriangle,
} from "@/components/layout/AppIcons";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import { getDataQuality, getReliabilityStatus } from "@/lib/api";
import type {
  DataQualitySnapshot,
  DataQualitySource,
  ReliabilitySnapshot,
} from "@/lib/types";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

import "./Workspace.css";

function sourceStatusClass(status: DataQualitySource["status"]): string {
  if (status === "healthy") return "anatole-ws_statusHealthy__";
  if (status === "degraded") return "anatole-ws_statusDegraded__";
  if (status === "stale") return "anatole-ws_statusStale__";
  if (status === "unavailable") return "anatole-ws_statusUnavailable__";
  return "anatole-ws_statusIdle__";
}

function sourceStatusLabel(status: DataQualitySource["status"], language: AnatoleLanguage): string {
  const labels = {
    healthy: ["Saine", "Healthy"],
    degraded: ["Dégradée", "Degraded"],
    stale: ["Périmée", "Stale"],
    unavailable: ["Indisponible", "Unavailable"],
    idle: ["À réchauffer", "Not warmed"],
  } as const;
  return pick(language, labels[status][0], labels[status][1]);
}

function ageLabel(seconds: number | null, language: AnatoleLanguage): string {
  if (seconds === null) return pick(language, "Aucun cache actif", "No active cache");
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

const QUALITY_METRIC_EN: Record<string, { label: string; detail: (value: string) => string }> = {
  provider: { label: "Provider mode", detail: () => "Active source for market quotes and history." },
  coverage: { label: "Average coverage", detail: (value) => `${value.split(" ")[0]} healthy sources are currently tracked.` },
  upstream: { label: "Upstream failures", detail: () => "Failed requests among external data calls." },
  retries: { label: "External retries", detail: () => "Peak concurrent requests; the global limit is configured at 6." },
  "api-5xx": { label: "API 5xx errors", detail: () => "5xx responses among requests received by the current process." },
  "api-p95": { label: "API p95 latency", detail: () => "Requests exceeding the 2.5-second slow-request threshold." },
  uptime: { label: "Process uptime", detail: () => "Elapsed time since the current FastAPI process started." },
};

const SOURCE_EN: Record<string, { label: string; category: string; detail: string }> = {
  quotes: { label: "TSX 60 quotes", category: "Market", detail: "Price, session change, volume, and market breadth." },
  "screener-tsx60": { label: "TSX 60 screener", category: "Analysis", detail: "History, RSI, momentum, relative volume, and score." },
  "screener-composite": { label: "S&P/TSX Composite screener", category: "Analysis", detail: "Composite universe, history, RSI, momentum, relative volume, and score." },
  "tsx-composite-universe": { label: "S&P/TSX Composite universe", category: "Market", detail: "Operational list of Canadian Composite companies, excluding cash and derivatives." },
  "etf-directory": { label: "ETF directory", category: "ETF", detail: "The full directory remains available while quotes are enriched in the background." },
  "etf-holdings": { label: "ETF holdings", category: "ETF", detail: "Holdings are loaded on demand and then cached." },
  news: { label: "Official news", category: "Discovery", detail: "Official RSS/Atom feeds with deduplication and lexical sentiment." },
  calendar: { label: "Economic calendar", category: "Discovery", detail: "Official Canadian events with importance and categories." },
  psychology: { label: "Market psychology", category: "Analysis", detail: "Momentum, volatility, trend, and sector leadership." },
  ipo: { label: "IPOs and new listings", category: "Discovery", detail: "Official Canadian and U.S. sources." },
  insiders: { label: "Insider transactions", category: "Discovery", detail: "On-demand scans cached by market, period, and universe." },
  fundamentals: { label: "Fundamentals", category: "Companies", detail: "Earnings, financial statements, and consensus loaded on demand." },
};

const ENDPOINT_EN: Record<string, { label: string; detail: string }> = {
  "/health": { label: "API health", detail: "Local liveness with no external dependency." },
  "/api/v1/market/cockpit": { label: "Cockpit", detail: "The cache is preserved during a temporary outage." },
  "/api/v1/discovery/screener": { label: "Screener", detail: "Separate TSX 60 and Composite caches with batched history and concurrency limits." },
  "/api/v1/discovery/etfs/{ticker}/holdings": { label: "ETF holdings", detail: "On-demand loading with holdings cache." },
  "/api/v1/discovery/ipo": { label: "IPO", detail: "TMX and SEC EDGAR; latest data is retained as fallback." },
  "/api/v1/discovery/insiders": { label: "Insiders", detail: "Limited scans protect the public API." },
  "/api/v1/analysis/terminal": { label: "Pro Terminal", detail: "Reuses Cockpit and Screener caches." },
  "/api/v1/workspace/portfolio": { label: "Portfolio", detail: "On-demand analysis; positions are stored only in the browser." },
  "/api/v1/reliability/status": { label: "Observability v0.8", detail: "Latency, 5xx rate, recent errors, and beta reports for the current process." },
};

function recommendationLabel(value: string, language: AnatoleLanguage): string {
  if (language === "fr") return value;
  if (value.includes("mode démonstration")) return "The provider is in demo mode; enable MARKET_DATA_PROVIDER=yahoo in production.";
  if (value.includes("échec upstream")) return "The upstream failure rate is high; inspect Render logs using the X-Request-ID.";
  if (value.includes("nombreux retries")) return "Public sources require many retries; avoid repeated manual refreshes.";
  if (value.includes("HTTP 5xx")) return "The process HTTP 5xx rate exceeds 1%; use the X-Request-ID to isolate affected routes.";
  if (value.includes("p95")) return "The p95 response time exceeds 2.5 seconds; review slow routes before the next deployment.";
  if (value.includes("cartes dégradées")) return "Review the degraded cards below to identify the affected source or cache.";
  return "No urgent action. Inactive sources warm up when their section is first opened.";
}

export function DataQualityClient({ embedded = false }: { embedded?: boolean }) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("DataQualityClient", language);
  const [snapshot, setSnapshot] = useState<DataQualitySnapshot | null>(null);
  const [reliability, setReliability] = useState<ReliabilitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState("Toutes");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const [qualityResult, reliabilityResult] = await Promise.allSettled([
        getDataQuality(signal),
        getReliabilityStatus(signal),
      ]);
      if (qualityResult.status === "fulfilled") {
        setSnapshot(qualityResult.value);
      } else {
        throw qualityResult.reason;
      }
      if (reliabilityResult.status === "fulfilled") {
        setReliability(reliabilityResult.value);
      }
    } catch {
      setError(words.data_quality_is);
    } finally {
      setLoading(false);
    }
  }, [words.data_quality_is]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void refresh(controller.signal), 0);
    const interval = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      controller.abort();
    };
  }, [refresh]);

  const categories = useMemo(
    () => ["Toutes", ...new Set(snapshot?.sources.map((item) => item.category) ?? [])],
    [snapshot],
  );
  const sources = snapshot?.sources.filter((item) => category === "Toutes" || item.category === category) ?? [];
  const healthyCount = snapshot?.sources.filter((item) => item.status === "healthy").length ?? 0;
  const degradedCount = snapshot?.sources.filter((item) => ["degraded", "stale", "unavailable"].includes(item.status)).length ?? 0;

  return (
    <main className={`${"anatole-ws_page__"} ${embedded ? "anatole-ws_embedded__" : ""}`}>
      <a className="anatole-ws_secondaryButton__" href="/canada/observatoire?view=quality">
        <Database size={16} /> {words.canada_360_bonds} →
      </a>
      <section className={`panel ${"anatole-ws_hero__"}`}>
        <div className={"anatole-ws_heroCopy__"}>
          <span className="eyebrow">{words.intelligence} · V0.8</span>
          <h1>{words.data_quality}</h1>
          <p>{words.coverage_freshness_provider}</p>
        </div>
        <div className={"anatole-ws_heroMetric__"}>
          <strong>{snapshot ? snapshot.overall_score.toFixed(0) : "—"}</strong>
          <span>{snapshot ? (language === "en" ? ({ Excellent: "Excellent", Bon: "Good", "Dégradé": "Degraded", Critique: "Critical" } as Record<string, string>)[snapshot.overall_status] ?? snapshot.overall_status : snapshot.overall_status) : words.analysis}</span>
          <small>{healthyCount} {pick(language, `source${healthyCount > 1 ? "s" : ""} saine${healthyCount > 1 ? "s" : ""}`, `healthy source${healthyCount === 1 ? "" : "s"}`)} · {degradedCount} {words.to_monitor}</small>
        </div>
      </section>

      <section className={`panel ${"anatole-ws_toolbar__"}`}>
        <div className={"anatole-ws_toolbarTop__"}>
          <div><span className="eyebrow">{words.observability}</span><h2>{words.anatole_pipeline_status}</h2><p>{words.a_source_marked}</p></div>
          <div className={"anatole-ws_actionRow__"}>
            <button className={"anatole-ws_secondaryButton__"} type="button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} /> {loading ? words.refreshing : words.refresh}</button>
          </div>
        </div>
        <div className={"anatole-ws_filterRow__"} style={{ marginTop: 14 }}>
          {categories.map((item) => <button className={item === category ? "anatole-ws_primaryButton__" : "anatole-ws_secondaryButton__"} type="button" key={item} onClick={() => setCategory(item)}>{item === "Toutes" ? words.all : language === "en" ? ({ "Marché": "Market", Analyse: "Analysis", "Découverte": "Discovery", "Sociétés": "Companies" } as Record<string, string>)[item] ?? item : item}</button>)}
        </div>
      </section>

      {error ? <div className={"anatole-ws_errorNotice__"}>{error}</div> : null}

      {!snapshot && loading ? <div className={"anatole-ws_skeleton__"} /> : null}

      {snapshot ? (
        <>
          <section className={"anatole-ws_qualityMetricGrid__"}>
            {snapshot.metrics.map((metric) => {
              const copy = language === "en" ? QUALITY_METRIC_EN[metric.key] : undefined;
              return (
              <article className={`panel ${"anatole-ws_kpiCard__"}`} key={metric.key}>
                <span>{copy?.label ?? metric.label}</span>
                <strong className={metric.status === "healthy" ? "anatole-ws_positive__" : metric.status === "critical" ? "anatole-ws_negative__" : metric.status === "degraded" ? "anatole-ws_info__" : ""}>{metric.value}</strong>
                <small>{copy?.detail(metric.detail) ?? metric.detail}</small>
              </article>
              );
            })}
          </section>


          <section className={`panel ${"anatole-ws_panel__"}`}>
            <div className={"anatole-ws_sectionHeading__"}>
              <div>
                <span className="eyebrow">{words.production_reliability}</span>
                <h2>{words.process_errors_and}</h2>
                <p>{words.real_measurements_since}</p>
              </div>
              <span className={`${"anatole-ws_statusPill__"} ${reliability?.status === "healthy" ? "anatole-ws_statusHealthy__" : reliability?.status === "critical" ? "anatole-ws_statusUnavailable__" : "anatole-ws_statusDegraded__"}`}>
                {reliability?.status === "healthy" ? words.stable : reliability?.status === "critical" ? words.critical : words.monitor}
              </span>
            </div>
            <div className={"anatole-ws_qualityMetricGrid__"}>
              <article className={"anatole-ws_kpiCard__"}><span>{words.requests_received}</span><strong>{reliability?.total_requests ?? "—"}</strong><small>{words.since_current_startup}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>HTTP 5xx</span><strong className={(reliability?.error_rate_5xx ?? 0) >= 1 ? "anatole-ws_negative__" : "anatole-ws_positive__"}>{reliability ? `${reliability.error_rate_5xx.toFixed(2)} %` : "—"}</strong><small>{reliability?.total_5xx ?? 0} {words.server_error_s}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>{words.p95_latency}</span><strong>{reliability ? `${reliability.p95_duration_ms.toFixed(0)} ms` : "—"}</strong><small>{reliability?.slow_requests ?? 0} {words.request_s_over}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>{words.beta_reports}</span><strong>{reliability?.reports_received ?? 0}</strong><small>{words.recorded_in_operational}</small></article>
            </div>
            <div className={"anatole-ws_compactList__"} style={{ marginTop: 14 }}>
              {reliability?.recent_errors.length ? reliability.recent_errors.slice(0, 6).map((incident) => (
                <div className={"anatole-ws_endpointRow__"} key={`${incident.request_id}-${incident.occurred_at}`}>
                  <div><strong>{incident.method} {incident.path}</strong><small style={{ display: "block", marginTop: 4 }}>{new Date(incident.occurred_at).toLocaleString("fr-CA")} · {incident.duration_ms.toFixed(0)} ms</small></div>
                  <code>{incident.request_id}</code>
                  <span className={`${"anatole-ws_statusPill__"} ${"anatole-ws_statusUnavailable__"}`}>HTTP {incident.status_code}</span>
                </div>
              )) : <div className={"anatole-ws_notice__"}><CheckCircle2 size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />{words.no_5xx_errors}</div>}
            </div>
          </section>

          <section className={`panel ${"anatole-ws_panel__"}`}>
            <div className={"anatole-ws_sectionHeading__"}>
              <div><span className="eyebrow">SOURCES</span><h2>{words.coverage_and_freshness}</h2><p>{sources.length} {pick(language, `source${sources.length > 1 ? "s" : ""} affichée${sources.length > 1 ? "s" : ""}`, `source${sources.length === 1 ? "" : "s"} shown`)}</p></div>
              <span className={`${"anatole-ws_statusPill__"} ${snapshot.overall_score >= 80 ? "anatole-ws_statusHealthy__" : snapshot.overall_score >= 55 ? "anatole-ws_statusDegraded__" : "anatole-ws_statusUnavailable__"}`}>{snapshot.overall_status}</span>
            </div>
            <div className={"anatole-ws_sourceGrid__"}>
              {sources.map((source) => (
                <article className={"anatole-ws_sourceCard__"} key={source.key}>
                  <div className={"anatole-ws_sourceHeader__"}>
                  <div><small>{language === "en" ? SOURCE_EN[source.key]?.category ?? source.category : source.category}</small><h3>{language === "en" ? SOURCE_EN[source.key]?.label ?? source.label : source.label}</h3></div>
                    <span className={`${"anatole-ws_statusPill__"} ${sourceStatusClass(source.status)}`}>{sourceStatusLabel(source.status, language)}</span>
                  </div>
                  <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 10, lineHeight: 1.55 }}>{language === "en" ? SOURCE_EN[source.key]?.detail ?? source.detail : source.detail}</p>
                  <div>
                    <div className={"anatole-ws_sourceMeta__"}><span>{words.coverage}</span><strong>{source.coverage_percent.toFixed(0)} %</strong></div>
                    <div className={"anatole-ws_coverageBar__"} style={{ marginTop: 7 }}><i style={{ width: `${source.coverage_percent}%` }} /></div>
                  </div>
                  <div className={"anatole-ws_sourceMeta__"}><span><Database size={11} /> {source.source}</span><span><Clock3 size={11} /> {ageLabel(source.freshness_seconds, language)}</span>{source.item_count !== null ? <span>{source.item_count} {pick(language, `élément${source.item_count > 1 ? "s" : ""}`, `item${source.item_count === 1 ? "" : "s"}`)}</span> : null}</div>
                </article>
              ))}
            </div>
          </section>

          <div className={"anatole-ws_gridTwo__"}>
            <section className={`panel ${"anatole-ws_panel__"}`}>
              <div className={"anatole-ws_sectionHeading__"}><div><span className="eyebrow">ROUTES</span><h2>{words.functional_availability}</h2><p>{words.status_of_the}</p></div></div>
              <div className={"anatole-ws_compactList__"}>
                {snapshot.endpoints.map((endpoint) => (
                  <div className={"anatole-ws_endpointRow__"} key={endpoint.path}>
                    <div><strong>{language === "en" ? ENDPOINT_EN[endpoint.path]?.label ?? endpoint.label : endpoint.label}</strong><small style={{ display: "block", marginTop: 4 }}>{language === "en" ? ENDPOINT_EN[endpoint.path]?.detail ?? endpoint.detail : endpoint.detail}</small></div>
                    <code>{endpoint.path}</code>
                    <span className={`${"anatole-ws_statusPill__"} ${endpoint.status === "available" ? "anatole-ws_statusHealthy__" : endpoint.status === "degraded" ? "anatole-ws_statusDegraded__" : "anatole-ws_statusIdle__"}`}>{endpoint.status === "available" ? words.available : endpoint.status === "degraded" ? words.degraded : words.not_warmed}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className={`panel ${"anatole-ws_panel__"}`}>
              <div className={"anatole-ws_sectionHeading__"}><div><span className="eyebrow">ACTIONS</span><h2>{words.recommendations}</h2><p>{words.priorities_derived_from}</p></div></div>
              <div className={"anatole-ws_compactList__"}>
                {snapshot.recommendations.map((item, index) => (
                  <div className={"anatole-ws_recommendation__"} key={item}>
                    <div className={"anatole-ws_instrument__"}><span className={"anatole-ws_symbolBadge__"}>{index + 1}</span><span><b>{recommendationLabel(item, language)}</b></span></div>
                  </div>
                ))}
              </div>
              <div className={"anatole-ws_notice__"} style={{ marginTop: 12 }}><ShieldCheck size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />{words.the_score_measures}</div>
            </section>
          </div>

          <section className={"anatole-ws_gridThree__"}>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.api_process}</span><strong className={"anatole-ws_positive__"}><Server size={20} /> {words.online}</strong><small>Uptime {(snapshot.uptime_seconds / 3600).toFixed(1)} h</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.provider_mode}</span><strong>{snapshot.provider_mode === "public" ? "Public" : words.demo}</strong><small>{words.quotes_and_history}</small></article>
            <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{words.assessment}</span><strong>{degradedCount ? <><AlertTriangle size={20} /> {words.monitor}</> : <><CheckCircle2 size={20} /> Stable</>}</strong><small>{degradedCount} {pick(language, `source${degradedCount > 1 ? "s" : ""} dégradée${degradedCount > 1 ? "s" : ""}`, `degraded source${degradedCount === 1 ? "" : "s"}`)}</small></article>
          </section>

          <div style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 10 }}><Activity size={12} style={{ verticalAlign: "middle", marginRight: 5 }} />{words.generated} {new Date(snapshot.generated_at).toLocaleString(localeFor(language))} · {words.refresh_60_s}</div>
        </>
      ) : null}
    </main>
  );
}
