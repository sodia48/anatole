"use client";

import { ObservationLine } from "@/components/ObservationLine";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Bell,
  BellRing,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "@/components/layout/AppIcons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  evaluateAlerts,
  searchSymbols,
} from "@/lib/api";
import type {
  AlertEvaluation,
  AlertMetric,
  AlertRule,
  AlertSnapshot,
  SymbolSearchItem,
} from "@/lib/types";

import { WORKSPACE_SYNC_EVENT } from "@/lib/workspace-sync";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

import "./Workspace.css";

const STORAGE_KEY = "anatole:alerts:v1";
const NOTIFIED_KEY = "anatole:alerts:notified:v1";
const NOTIFIED_AT_KEY = "anatole:alerts:notified-at:v1";

const METRICS: Array<{
  key: AlertMetric;
  defaultThreshold: number;
}> = [
  { key: "price", defaultThreshold: 100 },
  { key: "change_percent", defaultThreshold: 3 },
  { key: "rsi_14", defaultThreshold: 70 },
  { key: "momentum_20d", defaultThreshold: 5 },
  { key: "relative_volume", defaultThreshold: 1.8 },
  { key: "score", defaultThreshold: 70 },
  { key: "ma_cross", defaultThreshold: 0 },
  { key: "high_52w", defaultThreshold: 0 },
  { key: "low_52w", defaultThreshold: 0 },
];

const FUNDAMENTAL_EVENTS = [
  { key: "fundamental_margin_drop", threshold: 3 },
  { key: "fundamental_debt_rise", threshold: 0.25 },
  { key: "fundamental_fcf_drop", threshold: 20 },
  { key: "fundamental_results", threshold: null },
] as const;

type FundamentalEvent = typeof FUNDAMENTAL_EVENTS[number]["key"];

export type AlertsCopy = Record<AnatoleLanguage, {
  labels: Record<
    "stale" | "metric" | "threshold" | "workspace" | "alerts" | "triggered" |
    "local" | "create" | "newRule" | "symbol" | "kind" | "market" |
    "fundamental" | "reminder" | "day" | "week" | "month" | "minChange" |
    "submit" | "monitoring" | "configured" | "empty" | "initial" | "scope" |
    "checked", string
  >;
  intro: string;
  createHint: string;
  scope: string;
  sectionHint: string;
  emptyHint: string;
  metricLabels: string[];
  combination: string[];
  eventLabels: string[];
  kpiLabels: string[];
  statusLabels: string[];
  errorLabels: string[];
  permissionLabels: string[];
  actionLabels: string[];
}>;

function metricLabel(metric: AlertMetric | null | undefined, strings: AlertsCopy[AnatoleLanguage]): string {
  if (!metric) return "";
  const index = METRICS.findIndex((item) => item.key === metric);
  return strings.metricLabels[index] ?? metric;
}

function alertRuleLabel(rule: AlertRule, strings: AlertsCopy[AnatoleLanguage]): string {
  if (rule.kind === "event") {
    const index = FUNDAMENTAL_EVENTS.findIndex((item) => item.key === rule.event_type);
    return strings.eventLabels[index] ?? "";
  }
  return [rule,...rule.conditions??[]].map(({metric,operator,threshold})=>
    metricLabel(metric, strings) + (metric?.endsWith("52w") ? "" :
      metric==="ma_cross" ? (operator==="above"?" ↑":" ↓") : (operator==="above"?" ≥ ":" ≤ ")+threshold)
  ).join(" "+strings.combination[rule.match==="any"?3:2]+" ");
}

function loadRules(): AlertRule[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as AlertRule[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatValue(item: AlertEvaluation): string {
  if (item.current_value == null) return "—";
  if (item.unit === "$" ) return `${item.current_value.toFixed(2)} $`;
  if (item.unit === "%") return `${item.current_value >= 0 ? "+" : ""}${item.current_value.toFixed(2)} %`;
  if (item.unit === "x") return `${item.current_value.toFixed(2)}x`;
  if (item.unit === "/100") return `${item.current_value.toFixed(1)}/100`;
  return item.current_value.toFixed(1);
}

function statusClass(status: AlertEvaluation["status"]): string {
  if (status === "triggered") return "anatole-ws_statusTriggered__";
  if (status === "monitoring") return "anatole-ws_statusMonitoring__";
  if (status === "unavailable") return "anatole-ws_statusUnavailable__";
  return "anatole-ws_statusIdle__";
}

export function AlertsClient({ copy }: { copy: AlertsCopy }) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const strings = copy[language];
  const labels = strings.labels;
  const searchParams = useSearchParams();
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [symbol, setSymbol] = useState("");
  const [metric, setMetric] = useState<AlertMetric>("price");
  const [operator, setOperator] = useState<"above" | "below">("above");
  const [threshold, setThreshold] = useState("100");
  const [match, setMatch] = useState<""|"all"|"any">("");
  const [extra, setExtra] = useState<AlertMetric>("relative_volume");
  const [limit, setLimit] = useState("2");
  const [side, setSide] = useState<"above"|"below">("above");
  const evaluating = useRef<AbortController | null>(null);
  const [ruleKind, setRuleKind] = useState<"threshold" | "event">("threshold");
  const [fundamentalEvent, setFundamentalEvent] = useState<FundamentalEvent>("fundamental_margin_drop");
  const [fundamentalFrequency, setFundamentalFrequency] = useState(1440);
  const [suggestions, setSuggestions] = useState<SymbolSearchItem[]>([]);
  const [snapshot, setSnapshot] = useState<AlertSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const hydrated = useRef(false);

  useEffect(() => {
    const applySyncedRules = () => setRules(loadRules());
    window.addEventListener(WORKSPACE_SYNC_EVENT, applySyncedRules);
    return () => window.removeEventListener(WORKSPACE_SYNC_EVENT, applySyncedRules);
  }, []);

  useEffect(() => {
    const saved = loadRules();
    const requestedSymbol = searchParams.get("symbol")?.toUpperCase().replace(/\.TO$/, "");
    const timer = window.setTimeout(() => {
      setRules(saved);
      setSymbol(requestedSymbol ?? "");
      if ("Notification" in window) setPermission(Notification.permission);
      else setPermission("unsupported");
      hydrated.current = true;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams]);

  useEffect(() => {
    if (!hydrated.current) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
  }, [rules]);

  useEffect(() => {
    if (!symbol.trim()) {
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
  }, [symbol]);

  const runEvaluation = async (current = rules) => {
    if (!current.length) {
      setSnapshot(null);
      return;
    }
    setLoading(true);
    setError(null);
    evaluating.current?.abort();
    const controller = new AbortController();
    evaluating.current=controller;
    try {
      const result = await evaluateAlerts(current, controller.signal);
      if (controller.signal.aborted) return;
      if (result.stale) throw new Error(labels.stale);
      // Apply the same eligibility to the displayed crossing and the notification.
      let blocked = 0;
      const recent = (s: string) => s === "fresh" || s === "delayed";
      const items = result.items.map((item): AlertEvaluation => {
        const q = item.quality, fx = q?.fx;
        if (item.triggered && q && (q.session !== "open" || q.currency !== "CAD" || !q.as_of || q.fallback || q.reason ||
            q.provenance === "demo" || q.availability !== "available" || !recent(q.freshness) ||
            (q.provenance === "derived" && !fx) ||
            (fx && (!fx.eligible || !fx.as_of || fx.kind !== "spot" || fx.fallback || !recent(fx.freshness))))) {
          blocked++;
          return { ...item, triggered: false, status: "unavailable", current_value: null,
            event_fingerprint: null, message: strings.statusLabels[2] };
        }
        return item;
      });
      setSnapshot(blocked ? { ...result, items, unavailable_count: result.unavailable_count + blocked,
        triggered_count: result.triggered_count - blocked } : result);
      if (permission === "granted") {
        const notified = new Set<string>(
          JSON.parse(window.localStorage.getItem(NOTIFIED_KEY) ?? "[]") as string[],
        );
        const lastNotified = JSON.parse(window.localStorage.getItem(NOTIFIED_AT_KEY) ?? "{}") as Record<string, number>;
        let changed = false;
        for (const item of items) {
          if (!item.triggered) continue;
          const key = item.event_fingerprint ? `${item.id}:${item.event_fingerprint}` : `${item.id}:${item.triggered}:${Math.round((item.current_value ?? 0) * 100)}`;
          const rule = current.find((entry) => entry.id.toUpperCase() === item.id.toUpperCase());
          const cooldownMs = (rule?.cooldown_minutes ?? 1_440) * 60_000;
          if (!notified.has(key) && Date.now() - (lastNotified[item.id] ?? 0) >= cooldownMs) {
            new Notification(pick(language, `Alerte Anatole · ${item.symbol}`, `Anatole alert · ${item.symbol}`), {
              body: language==="en" && rule ? alertRuleLabel(rule,strings) : item.message,
              tag: item.id,
            });
            notified.add(key);
            lastNotified[item.id] = Date.now();
            changed = true;
          }
        }
        if (changed) {
          window.localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...notified].slice(-100)));
          window.localStorage.setItem(NOTIFIED_AT_KEY, JSON.stringify(lastNotified));
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(language === "fr" && reason instanceof Error ? reason.message : strings.errorLabels[0]);
    } finally {
      if (evaluating.current===controller) setLoading(false);
    }
  };

  useEffect(() => {
    if (!rules.length) return;
    const timer = window.setTimeout(() => void runEvaluation(rules), 350);
    const interval = window.setInterval(() => {
      if (!document.hidden) void runEvaluation(rules);
    }, 30_000);
    return () => {
      evaluating.current?.abort();
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules, permission]);

  const addRule = () => {
    const clean = symbol.trim().toUpperCase().replace(/\.TO$/, "");
    const parsedThreshold = Number(threshold.replace(",","."));
    const other = Number(limit.replace(",","."));
    if (rules.length>=50) return setError(strings.combination[6]);
    if(!/^[A-Z0-9.^-]{1,15}$/.test(clean)) return setError(strings.errorLabels[2]);
    if (ruleKind === "event") {
      const selected = FUNDAMENTAL_EVENTS.find((item) => item.key === fundamentalEvent);
      const value = selected?.threshold === null ? null : parsedThreshold;
      if (!clean || (value !== null && (!Number.isFinite(value) || value <= 0 || value > 100))) {
        setError(strings.errorLabels[1]);
        return;
      }
      setRules((current) => [...current, { id: `${clean}-${fundamentalEvent}-${Date.now()}`.toUpperCase(), symbol: clean, kind: "event", event_type: fundamentalEvent, threshold: value, cooldown_minutes: fundamentalFrequency, enabled: true }]);
      setError(null);
      return;
    }
    if (!threshold.trim() || !Number.isFinite(parsedThreshold)
      || match && (!limit.trim() || !Number.isFinite(other))) {
      setError(strings.errorLabels[2]);
      return;
    }
    const id = `${clean}-${metric}-${operator}-${Date.now()}`.toUpperCase();
    setRules((current) => [
      ...current,
      {
        id,
        symbol: clean,
        metric,
        operator,
        threshold: parsedThreshold,
        ...(match&&{match,conditions:[{metric:extra,operator:side,threshold:other}]}),
        cooldown_minutes:1440,
        enabled: true,
      },
    ]);
    setSymbol("");
    setSuggestions([]);
    setError(null);
  };

  const requestNotifications = async () => {
    if (!("Notification" in window)) {
      setPermission("unsupported");
      return;
    }
    const next = await Notification.requestPermission();
    setPermission(next);
  };

  const triggered = snapshot?.items.filter((item) => item.triggered) ?? [];
  const activeCount = rules.filter((rule) => rule.enabled).length;
  const resultsById = useMemo(
    () => new Map(snapshot?.items.map((item) => [item.id.toUpperCase(), item]) ?? []),
    [snapshot],
  );

  function fields(second=false) {
    const id=second?"alert-next":"alert";
    const key=second?extra:metric;
    const value=second?setLimit:setThreshold;
    const cross=key==="ma_cross";
    return <>
      <label className="anatole-ws_field__">{labels.metric}{second?" 2":""}
        <select id={id+"-metric"} value={key} onChange={e=>{
          const next=METRICS[e.target.selectedIndex];
          (second?setExtra:setMetric)(next.key);
          value(String(next.defaultThreshold));
        }}>{METRICS.map((m,i)=><option value={m.key} key={m.key}>{strings.metricLabels[i]}</option>)}</select>
      </label>
      {!key.endsWith("52w")&&<label className="anatole-ws_field__">Condition
        <select id={id+"-operator"} value={second?side:operator} onChange={e=>(second?setSide:setOperator)(e.target.value as "above"|"below")}>
          <option value="above">{cross?strings.combination[4]:"≥"}</option>
          <option value="below">{cross?strings.combination[5]:"≤"}</option>
        </select>
      </label>}
      {!cross&&!key.endsWith("52w")&&<label className="anatole-ws_field__">{labels.threshold}
        <input id={id+"-threshold"} inputMode="decimal" value={second?limit:threshold} onChange={e=>value(e.target.value)}/>
      </label>}
    </>;
  }

  return (
    <main className={"anatole-ws_page__"}>
      <section className={`panel ${"anatole-ws_hero__"}`}>
        <div className={"anatole-ws_heroCopy__"}>
          <span className="eyebrow">{labels.workspace} · V0.7</span>
          <h1>{labels.alerts}</h1>
          <p>{strings.intro}</p>
        </div>
        <div className={"anatole-ws_heroMetric__"}>
          <strong>{triggered.length}</strong>
          <span>{labels.triggered}</span>
          <small>{activeCount} {pick(language, `règle${activeCount > 1 ? "s" : ""} active${activeCount > 1 ? "s" : ""}`, `active rule${activeCount === 1 ? "" : "s"}`)} · {labels.local}</small>
        </div>
      </section>

      <section className={`panel ${"anatole-ws_toolbar__"}`}>
        <div className={"anatole-ws_toolbarTop__"}>
          <div><span className="eyebrow">{labels.create}</span><h2>{labels.newRule}</h2><p>{strings.createHint}</p></div>
          <div className={"anatole-ws_actionRow__"}>
            <button className={"anatole-ws_secondaryButton__"} type="button" onClick={requestNotifications} disabled={permission === "granted" || permission === "unsupported"}>
              <BellRing size={15} /> {permission === "granted" ? strings.permissionLabels[0] : permission === "denied" ? strings.permissionLabels[1] : permission === "unsupported" ? strings.permissionLabels[2] : strings.permissionLabels[3]}
            </button>
            <button className={"anatole-ws_secondaryButton__"} type="button" disabled={loading || !rules.length} onClick={() => void runEvaluation()}><RefreshCw size={15} /> {loading ? strings.actionLabels[0] : strings.actionLabels[1]}</button>
          </div>
        </div>

        <div className={"anatole-ws_alertFormGrid__"}>
          <div className={"anatole-ws_searchField__"}>
            <label htmlFor="alert-symbol">{labels.symbol}</label>
            <div style={{ position: "relative" }}><Search size={15} style={{ position: "absolute", left: 12, top: 14, color: "var(--text-secondary)" }} /><input id="alert-symbol" className={"anatole-ws_searchInput__"} style={{ paddingLeft: 36 }} value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="MDA, RY, XIC…" /></div>
            {suggestions.length ? <div className={"anatole-ws_suggestions__"}>{suggestions.map((item) => <button className={"anatole-ws_suggestion__"} key={item.symbol} type="button" onClick={() => { setSymbol(item.symbol); setSuggestions([]); }}><strong>{item.symbol}</strong><span><b>{item.name}</b><small>{item.sector} · {item.exchange}</small></span></button>)}</div> : null}
          </div>
          <div className={"anatole-ws_field__"}><label htmlFor="alert-kind">{labels.kind}</label><select id="alert-kind" value={ruleKind} onChange={(event) => { const kind = event.target.value as "threshold" | "event"; setRuleKind(kind); setThreshold(kind==="event"?"3":String(METRICS.find(m=>m.key===metric)?.defaultThreshold)); }}><option value="threshold">{labels.market}</option><option value="event">{labels.fundamental}</option></select></div>
          {ruleKind==="threshold"?<>
            {fields()}
            <label className="anatole-ws_field__">{strings.combination[0]}
              <select id="alert-match" value={match} onChange={e=>setMatch(e.target.value as typeof match)}>
                {["","all","any"].map((key,i)=><option value={key} key={key}>{strings.combination[i+1]}</option>)}
              </select>
            </label>
            {match && fields(true)}
          </>:<>
            <div className={"anatole-ws_field__"}><label htmlFor="fundamental-event">{labels.fundamental}</label><select id="fundamental-event" value={fundamentalEvent} onChange={(event) => { const selected = FUNDAMENTAL_EVENTS.find((item) => item.key === event.target.value); if (selected) { setFundamentalEvent(selected.key); setThreshold(String(selected.threshold ?? "")); } }}>{FUNDAMENTAL_EVENTS.map((item, index) => <option key={item.key} value={item.key}>{strings.eventLabels[index]}</option>)}</select></div>
            <div className={"anatole-ws_field__"}><label htmlFor="fundamental-frequency">{labels.reminder}</label><select id="fundamental-frequency" value={fundamentalFrequency} onChange={(event) => setFundamentalFrequency(Number(event.target.value))}><option value={1440}>{labels.day}</option><option value={10080}>{labels.week}</option><option value={43200}>{labels.month}</option></select></div>
          {fundamentalEvent !== "fundamental_results" ? <div className={"anatole-ws_field__"}><label htmlFor="alert-threshold">{ruleKind === "event" ? labels.minChange : labels.threshold}</label><input id="alert-threshold" inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} /></div> : null}
          </>}
          <button className={"anatole-ws_primaryButton__"} type="button" onClick={addRule}><Plus size={16} /> {labels.submit}</button>
        </div>
      </section>

      {error ? <div className={"anatole-ws_errorNotice__"}>{error}</div> : null}

      <section className={"anatole-ws_kpiGrid__"}>
        <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{strings.kpiLabels[0]}</span><strong>{rules.length}</strong><small>{strings.kpiLabels[1]}</small></article>
        <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{strings.kpiLabels[2]}</span><strong>{activeCount}</strong><small>{strings.kpiLabels[3]}</small></article>
        <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{strings.kpiLabels[4]}</span><strong className={triggered.length ? "anatole-ws_positive__" : ""}>{triggered.length}</strong><small>{strings.kpiLabels[5]}</small></article>
        <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>{strings.kpiLabels[6]}</span><strong className={snapshot?.unavailable_count ? "anatole-ws_negative__" : ""}>{snapshot?.unavailable_count ?? 0}</strong><small>{strings.kpiLabels[7]}</small></article>
        <article className={`panel ${"anatole-ws_kpiCard__"}`}><span>Notifications</span><strong>{permission === "granted" ? strings.kpiLabels[8] : strings.kpiLabels[9]}</strong><small>{permission === "granted" ? strings.kpiLabels[10] : strings.kpiLabels[11]}</small></article>
      </section>

      <section className={`panel ${"anatole-ws_panel__"}`}>
        <div className={"anatole-ws_sectionHeading__"}><div><span className="eyebrow">{labels.monitoring}</span><h2>{labels.configured}</h2><p>{strings.sectionHint}</p></div></div>
        {!rules.length ? (
          <div className={"anatole-ws_emptyState__"}><Bell size={30} /><strong>{labels.empty}</strong><span>{strings.emptyHint}</span></div>
        ) : (
          <div className={"anatole-ws_alertList__"}>
            {rules.map((rule) => {
              const result = resultsById.get(rule.id.toUpperCase());
              return (
                <article className={`${"anatole-ws_alertCard__"} ${result?.triggered ? "anatole-ws_alertCardTriggered__" : ""}`} key={rule.id}>
                  <div className={"anatole-ws_alertMain__"}>
                    <div className={"anatole-ws_alertIdentity__"}>
                      <span className={"anatole-ws_symbolBadge__"}>{rule.symbol}</span>
                      <span><b>{result?.name ?? rule.symbol}</b><small>{alertRuleLabel(rule, strings)} · {rule.cooldown_minutes ?? 1440} min</small></span>
                    </div>
                    <div className={"anatole-ws_actionRow__"}>
                      <span className={`${"anatole-ws_statusPill__"} ${result ? statusClass(result.status) : "anatole-ws_statusIdle__"}`}>{result?.status === "triggered" ? strings.statusLabels[0] : result?.status === "monitoring" ? strings.statusLabels[1] : result?.status === "unavailable" ? strings.statusLabels[2] : rule.enabled ? strings.statusLabels[3] : strings.statusLabels[4]}</span>
                      <button className={`${"anatole-ws_toggle__"} ${rule.enabled ? "anatole-ws_toggleOn__" : ""}`} type="button" aria-label={rule.enabled ? strings.actionLabels[2] : strings.actionLabels[3]} onClick={() => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, enabled: !item.enabled } : item))}><i /></button>
                      <button className={"anatole-ws_iconButton__"} type="button" aria-label={strings.actionLabels[4]} onClick={() => setRules((current) => current.filter((item) => item.id !== rule.id))}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className={"anatole-ws_inlineBetween__"}>
                    <span className={"anatole-ws_alertMeta__"}>{result ? (rule.kind === "event" || language === "fr" ? result.message : alertRuleLabel(rule,strings)) : labels.initial}</span>
                    <strong className={result?.triggered ? "anatole-ws_positive__" : ""}>{result ? formatValue(result) : "…"}</strong>
                  </div>
                  <ObservationLine value={result?.quality} language={language} stale={!!error && !!result} />
                  <div className={"anatole-ws_actionRow__"}><Link className={"anatole-ws_secondaryButton__"} href={`/focus/${rule.symbol}`}>{strings.actionLabels[5]}</Link><Link className={"anatole-ws_secondaryButton__"} href={`/assistant?symbol=${rule.symbol}`}>{strings.actionLabels[6]}</Link>{result?.source?.startsWith("https://") ? <a className={"anatole-ws_secondaryButton__"} href={result.source} rel="noopener noreferrer" target="_blank">{strings.actionLabels[7]}</a> : null}</div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className={"anatole-ws_notice__"}><strong>{labels.scope}</strong> {strings.scope}</div>
      <div style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 10 }}>{snapshot ? `${labels.checked} ${new Date(snapshot.generated_at).toLocaleString(localeFor(language))}` : null}</div>
    </main>
  );
}
