"use client";

import type { QualityCopy } from "@/app/parametres/quality-copy";
import { ObservationLine } from "@/components/ObservationLine";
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

function ageLabel(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

export function DataQualityClient({ embedded = false, copy }: { embedded?: boolean; copy: QualityCopy }) {
  const { SOURCE_EN, ENDPOINT_EN, QUALITY_METRIC_EN } = copy;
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
      setReliability(reliabilityResult.status === "fulfilled" && !reliabilityResult.value.stale
        ? reliabilityResult.value : null);
    } catch {
      setReliability(null);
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
  const status = snapshot && (language === "en" ? ({ Excellent: "Excellent", Bon: "Good", "Dégradé": "Degraded", Critique: "Critical" } as Record<string, string>)[snapshot.overall_status] ?? snapshot.overall_status : snapshot.overall_status);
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
          <span>{snapshot ? status : words.analysis}</span>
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
                <strong className={metric.status === "healthy" ? "anatole-ws_positive__" : metric.status === "critical" ? "anatole-ws_negative__" : metric.status === "degraded" ? "anatole-ws_info__" : ""}>{metric.key === "provider" && language === "en" ? snapshot.provider_mode === "demo" ? "Demo" : "Public data" : metric.value}</strong>
                <small>{copy?.detail ?? metric.detail}</small>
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
                {!reliability ? words.unknown : reliability.status === "healthy" ? words.stable : reliability?.status === "critical" ? words.critical : words.monitor}
              </span>
            </div>
            <div className={"anatole-ws_qualityMetricGrid__"}>
              <article className={"anatole-ws_kpiCard__"}><span>{words.requests_received}</span><strong>{reliability?.total_requests ?? "—"}</strong><small>{words.since_current_startup}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>HTTP 5xx</span><strong className={!reliability?.total_requests ? "" : reliability.error_rate_5xx >= 1 ? "anatole-ws_negative__" : "anatole-ws_positive__"}>{reliability?.total_requests ? `${reliability.error_rate_5xx.toFixed(2)} %` : "—"}</strong><small>{reliability?.total_5xx ?? "—"} {words.server_error_s}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>{words.p95_latency}</span><strong>{reliability?.total_requests ? `${reliability.p95_duration_ms.toFixed(0)} ms` : "—"}</strong><small>{reliability?.slow_requests ?? "—"} {words.request_s_over}</small></article>
              <article className={"anatole-ws_kpiCard__"}><span>{words.beta_reports}</span><strong>{reliability?.reports_received ?? "—"}</strong><small>{words.recorded_in_operational}</small></article>
            </div>
            <div className={"anatole-ws_compactList__"} style={{ marginTop: 14 }}>
              {!reliability ? <p>{words.telemetry_unavailable}</p> : reliability.recent_errors.length ? reliability.recent_errors.slice(0, 6).map((incident) => (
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
              <span className={`${"anatole-ws_statusPill__"} ${snapshot.overall_score >= 80 ? "anatole-ws_statusHealthy__" : snapshot.overall_score >= 55 ? "anatole-ws_statusDegraded__" : "anatole-ws_statusUnavailable__"}`}>{status}</span>
            </div>
            <div className={"anatole-ws_sourceGrid__"}>
              {sources.map((source) => (
                <article className={"anatole-ws_sourceCard__"} key={source.key}>
                  <div className={"anatole-ws_sourceHeader__"}>
                  <div><small>{language === "en" ? SOURCE_EN[source.key]?.category ?? source.category : source.category}</small><h3>{language === "en" ? SOURCE_EN[source.key]?.label ?? source.label : source.label}</h3></div>
                    <span className={`${"anatole-ws_statusPill__"} ${sourceStatusClass(source.status)}`}>{sourceStatusLabel(source.status, language)}</span>
                  </div>
                  <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 12, lineHeight: 1.55 }}>{language === "en" ? SOURCE_EN[source.key]?.detail ?? source.detail : source.detail}</p>
                  <div>
                    <div className="anatole-ws_sourceMeta__"><span>{source.coverage_unit === "feeds" ? pick(language, "Flux opérationnels", "Working feeds") : words.coverage}</span><strong>
                      {source.coverage_percent == null ? words.unknown_coverage :
                        `${source.coverage_count ?? "—"}/${source.coverage_total ?? "—"} · ${source.coverage_percent.toFixed(1)} %`}
                    </strong></div>
                    {source.coverage_percent != null && <div className="anatole-ws_coverageBar__" style={{ marginTop: 7 }}><i style={{ width: `${source.coverage_percent}%` }} /></div>}
                    <ObservationLine value={source.quality} source language={language} stale={snapshot.stale || !!error} />
                    <small>{words.technical_health} · {source.technical_status === "ok" ? "OK" : source.technical_status === "unknown" || !source.technical_status ? words.unknown : sourceStatusLabel(source.technical_status, language)}
                      {" · Cache "}{ageLabel(source.cache_age_seconds ?? null)}
                    </small>
                    <small style={{ display: "block" }}>{words.rights} · {source.limitation === "on_demand" ? words.on_demand : source.limitation === "feed" ? words.feed : source.limitation === "delayed" ? words.may_delay : "—"}</small>
                  </div>
                  <div className={"anatole-ws_sourceMeta__"}><span><Database size={11} /> {source.source}</span><span><Clock3 size={11} /> {words.age} {ageLabel(source.freshness_seconds)}</span>{source.item_count !== null ? <span>{source.item_count} {pick(language, `élément${source.item_count > 1 ? "s" : ""}`, `item${source.item_count === 1 ? "" : "s"}`)}</span> : null}</div>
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
                    <div className={"anatole-ws_instrument__"}><span className={"anatole-ws_symbolBadge__"}>{index + 1}</span><span><b>{language === "fr" ? item : copy.recommendations.find(([key]) => item.includes(key))?.[1] ?? item}</b></span></div>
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
