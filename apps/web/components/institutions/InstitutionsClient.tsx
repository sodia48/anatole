"use client";

import {useCopy} from "./Copy";
import Link from "next/link";
import Markets from "./Markets";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  ExternalLink,
  Info,
  RefreshCw,
  Search,
} from "@/components/layout/AppIcons";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { usePreferences } from "@/components/providers/PreferencesProvider";
import {
  getInstitutionDetail,
  getInstitutionSecurityActivity,
  getInstitutionSecurityHoldings,
  getInstitutionsSnapshot,
} from "@/lib/api";
import { localeFor, pick } from "@/lib/i18n";
import type {
  InstitutionDetail,
  InstitutionFlow,
  InstitutionHoldingStatus,
  InstitutionSecuritySearch, SecurityLookup,
  InstitutionSourceStatus,
  InstitutionSummary,
  InstitutionsSnapshot,
} from "@/lib/types";

import styles from "./InstitutionsClient.module.css";



type CountryFilter = "all" | "canada" | "usa" | "other";
type InstitutionSort = "value" | "new" | "increased" | "reduced";
type RadarTab = "increased" | "new" | "reduced" | "closed";
type InstitutionView = "overview" | "managers" | "securities" | "radar";
const MANAGERS_PER_PAGE = 20;
const HOLDINGS_PER_PAGE = 100;
type HoldingSort = "weight" | "value" | "shares" | "percent";
type HoldingFilter = "all" | InstitutionHoldingStatus;

const movements = ["new","increased","reduced","closed"] as const;
const STATUS_ORDER: InstitutionHoldingStatus[] = [...movements,"unchanged"];

import {changeTone} from "./display";
import {amount,formatMoney,formatNumber,formatSigned,formatPercent} from "./Amount";

function options(items:string[][]) {
  return items.map(([value,label])=><option key={value} value={value}>{label}</option>);
}

function formatDate(value: string | null, locale: string): string {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function quarterLabel(value: string | null, language: "fr" | "en"): string {
  if (!value) return "—";
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  const quarter = Math.ceil(month / 3);
  return `${language === "fr" ? "T" : "Q"}${quarter} ${year}`;
}

function normalizedCountry(country: string): CountryFilter {
  const normalized = country
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (normalized === "canada") return "canada";
  if (normalized.includes("etats-unis") || normalized.includes("united states")) {
    return "usa";
  }
  return "other";
}

function countryLabel(country: string, language: "fr" | "en"): string {
  const normalized = normalizedCountry(country);
  if (normalized === "canada") return "Canada";
  if (normalized === "usa") {
    return language === "fr" ? "États-Unis" : "United States";
  }
  if (country === "Non déterminé" || !country) {
    return language === "fr" ? "Non déterminé" : "Undetermined";
  }
  return country;
}

function statusLabel(status: InstitutionHoldingStatus, language: "fr" | "en"): string {
  const labels: Record<InstitutionHoldingStatus, [string, string]> = {
    new: ["Nouvelle position", "New position"],
    increased: ["Position augmentée", "Increased position"],
    reduced: ["Position réduite", "Reduced position"],
    closed: ["Position fermée", "Closed position"],
    unchanged: ["Position inchangée", "Unchanged position"],
  };
  return pick(language, ...labels[status]);
}

function StatusBadge({
  status,
  language,
}: {
  status: InstitutionHoldingStatus;
  language: "fr" | "en";
}) {
  return (
    <span className={`${styles.statusBadge} ${styles[`status_${status}`]}`}>
      {statusLabel(status, language)}
    </span>
  );
}

function Disclosure({ language }: { language: "fr" | "en" }) {
  const tr=useCopy(language);
  return (
    <aside className={styles.disclosure}>
      <Info aria-hidden="true" size={17} />
      <div>
        <strong>
          {tr.readingchanges}
        </strong>
        <p>
          {tr.sharechangescomparetwo}
        </p>
        <details>
          <summary>{tr.text13Ffiling}</summary>
          <p>
            {tr.a13Freportscertain}
          </p>
        </details>
      </div>
    </aside>
  );
}

function SourcePanel({
  sources,
  generatedAt,
  extractedAt,
  validatedAt,
  language,
}: {
  sources: InstitutionSourceStatus[];
  generatedAt: string;
  extractedAt?: string | null;
  validatedAt?: string | null;
  language: "fr" | "en";
}) {
  const tr=useCopy(language);
  const locale = localeFor(language);
  return (
    <section className={styles.sources} aria-label={"Sources"}>
      <div>
        <span className={styles.eyebrow}>{tr.oFFICIALSOURCES}</span>
        <h2>SEC EDGAR — Form 13F-HR</h2>
        <p>
          {tr.generatedon} {formatDate(generatedAt, locale)}
        </p>
        {extractedAt && <p>{tr.dataextractedon} {formatDate(extractedAt, locale)}</p>}
        {validatedAt && <p>{tr.validatedon} {formatDate(validatedAt, locale)}</p>}
      </div>
      <div className={styles.sourceList}>
        {sources.map((source) => (
          <a key={`${source.source}-${source.url}`} href={source.url} target="_blank" rel="noreferrer">
            <span className={`${styles.sourceStatus} ${styles[`source_${source.status}`]}`}>
              {source.status.toUpperCase()}
            </span>
            <span>{source.source}</span>
            <ExternalLink aria-hidden="true" size={14} />
          </a>
        ))}
      </div>
    </section>
  );
}

function InstitutionRows({
  institutions,
  locale,
  language,
}: {
  institutions: InstitutionSummary[];
  locale: string;
  language: "fr" | "en";
}) {
  const tr=useCopy(language);
  return (
    <>
      <div className={styles.desktopTable}>
        <table>
          <thead>
            <tr>
              {["Institution",tr.text13Fvalue,tr.valuechange,tr.holdings,tr.new,tr.increased,tr.reduced,
                tr.closed,tr.period,tr.filedon].map(title=><th key={title}>{title}</th>)}
            </tr>
          </thead>
          <tbody>
            {institutions.map((institution) => (
              <tr key={institution.cik}>
                <td data-label={"Institution"}>
                  <Link className={styles.institutionLink} href={`/institutions/${institution.cik}`}>
                    <Building2 aria-hidden="true" size={16} />
                    <span>
                      <strong>{institution.name}</strong>
                      <small>CIK {institution.cik} · {countryLabel(institution.country, language)}</small>
                    </span>
                  </Link>
                </td>
                <td data-label={tr.text13Fvalue}><strong>{formatMoney(institution.total_13f_value, locale)}</strong></td>
                <td data-label={tr.valuechange}>{institution.comparison_available && institution.previous_total_13f_value != null ? formatPercent(institution.previous_total_13f_value === 0 ? null : (institution.total_13f_value / institution.previous_total_13f_value - 1) * 100, locale) : "—"}</td>
                <td data-label={tr.holdings}>{formatNumber(institution.holdings_count, locale)}</td>
                {movements.map((status,i)=>
                  <td key={status} data-label={tr[status]} className={institution.comparison_available ? i<2?styles.positive:styles.negative : undefined}>
                    {institution.comparison_available ? formatNumber(institution[`${status}_positions_count`], locale) : "—"}
                  </td>)}
                <td data-label={tr.period}>{formatDate(institution.report_period, locale)}</td>
                <td data-label={tr.filedon}>{formatDate(institution.filed_at, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Radar({
  snapshot,
  language,
  locale,
  onInspect,
}: {
  snapshot: InstitutionsSnapshot;
  language: "fr" | "en";
  locale: string;
  onInspect: (flow: InstitutionFlow) => void;
}) {
  const tr=useCopy(language);
  const [tab, setTab] = useState<RadarTab>("increased");
  const flows = snapshot[`top_${tab}` as const];
  const tabLabels = {increased:tr.rise,new:tr.newpositions,reduced:tr.drop,closed:tr.exits};

  return (
    <aside className={styles.radar}>
      <span className={styles.eyebrow}>{tr.gLOBALRADAR}</span>
      <h2>{tr.reportedchanges}</h2>
      <p className={styles.radarContext}>{quarterLabel(snapshot.report_period, language)} · {tr.comparedwith} {quarterLabel(snapshot.previous_report_period, language)} · {snapshot.institutions_comparable ?? "—"}/{snapshot.institutions_reporting ?? snapshot.institutions.length} {tr.comparablemanagers} · {tr.mixed}</p>
      <div className={styles.tabList} role="tablist" aria-label={tr.radarcategory}>
        {(Object.keys(tabLabels) as RadarTab[]).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {tabLabels[key]}
          </button>
        ))}
      </div>
      <ol className={styles.flowList}>
        {flows.slice(0, 10).map((flow) => (
          <li key={`${flow.cusip}-${flow.ticker ?? "unknown"}`}>
            <span className={styles.flowRank}>{String(flows.indexOf(flow) + 1).padStart(2, "0")}</span>
            <div>
              <strong>{flow.ticker ?? flow.issuer}</strong>
              <span>{flow.ticker ? flow.issuer : `CUSIP ${flow.cusip}`}</span>
            </div>
            <div className={styles.flowNumbers}>
              <strong>{flow[`institutions_${tab}`]}</strong>
              <span>{"institutions"}</span>
              {flow.aggregate_share_change !== null && (
                <small>{formatSigned(flow.aggregate_share_change, locale)} {tr.reportedshares}</small>
              )}
              <small>{formatMoney(flow.current_reported_value, locale)} · {flow.institutions_holding} {tr.hold}</small>
              <button type="button" onClick={() => onInspect(flow)}>{tr.viewfilers}</button>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function ActivitySearch({ language, locale, managers, initialQuery = "", remember }: { remember:(value:string)=>void; language: "fr" | "en"; locale: string; initialQuery?: string; managers: InstitutionSummary[] }) {
  const tr=useCopy(language);
  const [query, setQuery] = useState(initialQuery);
  const initial = useRef(initialQuery);
  const [lookup, setResult] = useState<SecurityLookup | InstitutionFlow | null>(null);
  const info = lookup && "state" in lookup ? lookup : null;
  const result = lookup && "institution_names" in lookup ? lookup : info?.flow;
  const listing = info?.choices.length === 1 ? info.choices[0] : null;
  const request = useRef(0);
  const last = useRef("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [positions, setPositions] = useState<InstitutionSecuritySearch | null>(null);
  const [refresh,retry] = useState(0);
  const [positionsLoading, setPositionsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (value: string, signal?: AbortSignal) => {
    if (!value.trim()) return;
    const ticket = ++request.current;
    setPositionsLoading(false);
    setLoading(true);
    if (last.current !== value.trim()) setResult(null);
    last.current = value.trim();
    setSearchedQuery(last.current);
    setError(null);
    setPositions(null);
    try {
      const activity = await getInstitutionSecurityActivity(value, signal);
      if (ticket !== request.current || signal?.aborted) return;
      setResult(activity);
    } catch {
      if (ticket !== request.current || signal?.aborted) return;
      setError(tr.indexunavailable);
    } finally {
      if (ticket === request.current && !signal?.aborted) setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    if (!initial.current) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void search(initial.current, controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [search]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    retry(n=>n+1);
    choose(query.trim());
  }

  function choose(value:string) {
    const url = new URL(location.href);
    if(value) url.searchParams.set("security",value);
    else url.searchParams.delete("security");
    window.history.replaceState(null,"",url);
    initial.current = value;
    remember(value);
    setQuery(value);
    if(value) void search(value);
    else {request.current++;setResult(null);setError(null);setLoading(false)}
  }

  async function loadPositions(offset = 0) {
    if (!searchedQuery || positionsLoading) return;
    const ticket = request.current;
    setPositionsLoading(true);
    try {
      const page = await getInstitutionSecurityHoldings(searchedQuery, 20, offset);
      if (ticket === request.current) {
        if (info && page.report_period !== info.report_period) setError(tr.expiredPage);
        else setPositions(page);
      }
    } catch (caught) {
      if (ticket === request.current) setError(caught instanceof Error ? caught.message : tr.holdingsunavailable);
    } finally {
      if (ticket === request.current) setPositionsLoading(false);
    }
  }

  return (
    <><section className={styles.activity}>
      <div>
        <span className={styles.eyebrow}>{tr.text13FSEARCH}</span>
        <h2>{tr.securityfilers}</h2>
        <p>{tr.nametickerCUSIPor}</p>
      </div>
      <form onSubmit={submit}>
        <label htmlFor="institution-security-search">{tr.tickerorCUSIP}</label>
        <div>
          <Search aria-hidden="true" size={17} />
          <input id="institution-security-search" value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} placeholder="5N+, RY.TO, ISIN…" />
          <button type="submit" disabled={loading || !query.trim()}>{loading ? tr.analyzing : tr.search}</button>
        </div>
      </form>
      {error && searchedQuery === query.trim() && <p className={styles.inlineError} role="alert">{lookup && tr.prior+" · "}{error}</p>}
      {loading && lookup && searchedQuery === query.trim() && <small>{tr.rechecking}</small>}
      {lookup && searchedQuery === query.trim() && (
        <div className={styles.activityResult}>
          {info && <section className={styles.identity} role="status">
            {info.choices.map(s => <div key={s.code}>
              <button type="button" onClick={()=>choose(s.code)}>
                {s.code} · {s.venue} · {s.currency} · {s.issuer} {s.kind==="COM" ? tr.commonShares : [s.kind && s.kind!=="CDR" && tr.className,s.kind].filter(Boolean).join(" ")}
              </button>
              <a href={s.source} target="_blank" rel="noreferrer">
                {s.cusip || s.venue} {s.since && tr.since+" "+s.since}{s.until && tr.through+" "+s.until} ↗
              </a>
            </div>)}
            <strong>{info.stale && tr.old13+" · "}{info.report_period} {tr[info.state]}</strong>
            {listing?.underlying && <><p>{tr.receipt}</p>
              <Link href={"/institutions?security="+encodeURIComponent(listing.underlying)} prefetch={false}>{tr.underlying} →</Link>
            </>}
          </section>}
          {result && <>
            <small>{info ? tr.all13 : tr.mixed}</small>
            <div className={styles.activityTitle}>
              <div><strong>{listing?.code ?? result.issuer}</strong><span>{result.issuer} · CUSIP {result.cusip}</span></div>
              {(listing || !info && result.ticker) && <Link href={"/focus/"+encodeURIComponent(listing?.code ?? result.ticker!)} prefetch={false}>{tr.openFocus} ↗</Link>}
            </div>
            <dl>
              {[[tr.holders,result.institutions_holding],[tr.increasedMore,result.institutions_increased],
                [tr.reducedMore,result.institutions_reduced],[tr.newpositions,result.institutions_new],
                [tr.closedpositions,result.institutions_closed],[tr.reportedvalue,formatMoney(result.current_reported_value,locale)],
                [tr.shareTotal,result.shares==null?"—":formatNumber(result.shares,locale)]
              ].map(([label,value])=><div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
            <p><strong>{tr.topfilers}</strong> {result.institution_names.join(" · ")}</p>
            <Link href={`/institutions/security/history?q=${encodeURIComponent(searchedQuery)}`}>{tr.positionhistory} →</Link>
            <button type="button" onClick={() => void loadPositions()} disabled={positionsLoading}>
              {tr.viewreportingmanagers}
            </button>
            {positions && <div className={styles.positionResults}>
              <p>{tr.reportedholdings} · {positions.total} · {quarterLabel(positions.report_period, language)}</p>
              <ul>{positions.results.map((position) => <li key={`${position.cik}-${position.cusip}-${position.security_class}-${position.put_call ?? ""}`}>
                <Link href={`/institutions/${position.cik}`}>{position.institution_name}</Link>
                <span>{statusLabel(position.status, language)} {position.put_call} · {formatNumber(position.shares, locale)} · {formatMoney(position.value, locale)}</span>
                <a href={position.filing_url} target="_blank" rel="noreferrer">SEC <ExternalLink aria-hidden="true" size={12} /></a>
              </li>)}</ul>
              <div className={styles.pager}>
                <button type="button" onClick={() => void loadPositions(Math.max(0, positions.offset - positions.limit))} disabled={positionsLoading || positions.offset === 0}>{tr.previous}</button>
                <span>{positions.offset + 1}–{Math.min(positions.offset + positions.results.length, positions.total)} / {positions.total}</span>
                <button type="button" onClick={() => void loadPositions(positions.offset + positions.limit)} disabled={positionsLoading || positions.offset + positions.limit >= positions.total}>{tr.next}</button>
              </div>
            </div>}
          </>}
        </div>
      )}
    </section>
    <Markets refresh={refresh} language={language} managers={managers} query={query.trim()} choose={choose} /></>
  );
}

export function InstitutionsClient({ initialSecurity = "" }: { initialSecurity?: string }) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const tr=useCopy(language);
  const locale = localeFor(language);
  const [snapshot, setSnapshot] = useState<InstitutionsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState<CountryFilter>("all");
  const [sort, setSort] = useState<InstitutionSort>("value");
  const [view, setView] = useState<InstitutionView>(initialSecurity ? "securities" : "overview");
  const [page, setPage] = useState(0);
  const [selectedSecurity, setSelectedSecurity] = useState(initialSecurity);

  const load = useCallback(async (refresh = false, signal?: AbortSignal) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    try {
      const next = await getInstitutionsSnapshot(100, refresh, signal);
      setSnapshot(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tr.text13Fdataunavailable);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tr]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void load(false, controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  const institutions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sortValue: Record<InstitutionSort, keyof InstitutionSummary> = {
      value: "total_13f_value",
      new: "new_positions_count",
      increased: "increased_positions_count",
      reduced: "reduced_positions_count",
    };
    return [...(snapshot?.institutions ?? [])]
      .filter((institution) => !needle || institution.name.toLowerCase().includes(needle) || institution.cik.includes(needle))
      .filter((institution) => country === "all" || normalizedCountry(institution.country) === country)
      .sort((left, right) => Number(right[sortValue[sort]]) - Number(left[sortValue[sort]]));
  }, [country, query, snapshot?.institutions, sort]);

  const pageCount = Math.max(1, Math.ceil(institutions.length / MANAGERS_PER_PAGE));
  const visibleInstitutions = institutions.slice(page * MANAGERS_PER_PAGE, (page + 1) * MANAGERS_PER_PAGE);
  const latestFilings = [...(snapshot?.institutions ?? [])]
    .filter((institution) => institution.filed_at)
    .sort((left, right) => (right.filed_at ?? "").localeCompare(left.filed_at ?? ""))
    .slice(0, 5);

  const totalValue = snapshot?.institutions.reduce((sum, institution) => sum + institution.total_13f_value, 0) ?? 0;
  const totalNew = snapshot?.institutions.reduce((sum, institution) => sum + institution.new_positions_count, 0) ?? 0;

  if (loading && snapshot === null) {
    return <main data-institutions="" className={styles.page}><section className={styles.loading}><span className={styles.spinner} /><div><h1>{tr.loadinginstitutions}</h1><p>SEC EDGAR — Form 13F</p></div></section></main>;
  }

  if (snapshot === null) {
    return <main data-institutions="" className={styles.page}><section className={styles.failure}><Building2 aria-hidden="true" size={34} /><h1>{tr.dataunavailable}</h1><p>{error ?? tr.text13Fdataunavailable}</p><button type="button" onClick={() => void load()}>{tr.tryagain}</button></section></main>;
  }

  return (
    <main data-institutions="" className={styles.page}>
      {(snapshot.stale || error) && <div className={styles.staleBanner}><strong>STALE</strong><span>{snapshot.message ?? error ?? tr.lastreliablesnapshotsh}</span></div>}
      <section className={`${styles.hero} ${styles.overviewHero}`}>
        <div>
          <span className={styles.eyebrow}>INSTITUTIONS · SEC EDGAR</span>
          <h1>{tr.institutionalintellige}</h1>
          <p>{snapshot.period_status === "published_edgar" ? tr.latestvalidatedquarter : snapshot.period_status === "published_dataset" ? tr.latestcompletequarter : tr.period} : <strong>{quarterLabel(snapshot.report_period, language)}</strong> · {snapshot.period_status === "published_dataset" ? tr.publishedSECquarterlyd : snapshot.period_status === "published_edgar" ? tr.verifiedEDGARfilings : tr.coveragetoverify}</p>
          {snapshot.period_status === "published_edgar" && snapshot.institutions_expected && <p>{snapshot.institutions_reporting ?? snapshot.institutions.length}/{snapshot.institutions_expected} {tr.verifiedmanagers} · {Math.max(0, snapshot.institutions_expected - (snapshot.institutions_reporting ?? snapshot.institutions.length))} {tr.withoutverifiedholding}</p>}
          {!!snapshot.reporting_exceptions?.length && <details>
            <summary>{tr.coveragedetails}</summary>
            {snapshot.reporting_exceptions.map(item => <p key={item.cik}>
              {item.name} · {({
                third_party: tr.reportedbyanothermanag,
                notice: tr.noticewithoutpositions,
                missing: tr.nofilingfound,
                pending: tr.pendingvalidation,
                unverified: tr.verificationunavailabl,
              })[item.status]} {item.reporters.map(r => r.name).join(", ")}
              {item.source && <a href={item.source} target="_blank" rel="noreferrer"> · {item.form} · {item.filed_at} ↗</a>}
            </p>)}
          </details>}
          {snapshot.partial_report_period && <p>{tr.quarterbeingcollected} : {quarterLabel(snapshot.partial_report_period, language)} · {snapshot.partial_institutions_reporting ?? "—"} {snapshot.partial_institutions_reporting === 1 ? tr.managerreportedothersp : tr.managersreportedothers}</p>}
          {snapshot.last_sync_at && <p>{tr.lastsuccessfulsync} : {formatDate(snapshot.last_sync_at, locale)}</p>}
          {snapshot.next_check_at && <p>{tr.nextcheck} : {formatDate(snapshot.next_check_at, locale)}</p>}
          {snapshot.collection_error && <p role="status">{snapshot.collection_error}</p>}
        </div>
        <button className={styles.refreshButton} type="button" onClick={() => void load(true)} disabled={refreshing}><RefreshCw aria-hidden="true" size={15} className={refreshing ? styles.spinning : undefined} />{tr.refresh}</button>
      </section>
      <small>k = 10³ · M = 10⁶ · G / B = 10⁹ · T = 10¹²</small>
      <section className={styles.metrics} aria-label={tr.metrics}>
          {[
            [tr.trackedinstitutions,snapshot.institutions_reporting ?? snapshot.institutions.length,(snapshot.institutions_comparable ?? "—")+" "+tr.comparable],
            [tr.reported13Fvalue,formatMoney(totalValue,locale),tr.sumincludesoverlaps],
            [tr.newpositions,snapshot.institutions.some(row=>row.comparison_available) ? formatNumber(totalNew,locale) : "—"],
            [tr.latestfilings,latestFilings.length],
          ].map(([title,value,note])=><div key={String(title)}><span>{title}</span><strong>{value}</strong>{note&&<small>{note}</small>}</div>)}
      </section>
      <nav className={styles.viewTabs} aria-label={tr.institutionviews}>
        {([
          ["overview", "Vue d’ensemble", "Overview"],
          ["managers", "Gestionnaires", "Managers"],
          ["securities", "Titres", "Securities"],
          ["radar", "Radar", "Radar"],
        ] as const).map(([key, fr, en]) => <button key={key} type="button" aria-current={view === key ? "page" : undefined} onClick={() => setView(key)}>{pick(language, fr, en)}</button>)}
      </nav>
      {view === "overview" && <section className={styles.directory}>
          <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>{tr.lATESTFILINGS}</span><h2>{tr.verifiedfilings}</h2></div><button className={styles.textButton} type="button" onClick={() => setView("managers")}>{tr.allmanagers} <ArrowUpRight aria-hidden="true" size={14} /></button></div>
          <ul className={styles.latestList}>{latestFilings.map((institution) => <li key={institution.cik}><Link href={`/institutions/${institution.cik}`}><strong>{institution.name}</strong><span>{quarterLabel(institution.report_period, language)} · {formatMoney(institution.total_13f_value, locale)}</span></Link><time dateTime={institution.filed_at ?? undefined}>{formatDate(institution.filed_at, locale)}</time></li>)}</ul>
      </section>}
      {view === "managers" && <section className={styles.directory}>
          <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>{tr.rANKING}</span><h2>{tr.text13Fmanagers}</h2><p>{institutions.length} {tr.results} · {quarterLabel(snapshot.report_period, language)}</p></div></div>
          <div className={styles.filters}>
            <label className={styles.searchBox}><Search aria-hidden="true" size={17} /><span className={styles.srOnly}>{tr.searchaninstitution}</span><input aria-label={tr.searchaninstitution} value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder={tr.nameorCIK} /></label>
            <label><span>{tr.country}</span><select value={country} onChange={(event) => { setCountry(event.target.value as CountryFilter); setPage(0); }}>{options([["all",tr.all],["canada","Canada"],["usa",tr.unitedStates],["other",tr.other]])}</select></label>
            <label><span>{tr.sortby}</span><select aria-label={tr.sortinstitutions} value={sort} onChange={(event) => { setSort(event.target.value as InstitutionSort); setPage(0); }}>{options([["value",tr.value],["new",tr.new],["increased",tr.increased],["reduced",tr.reduced]])}</select></label>
          </div>
          {institutions.length > 0 ? <InstitutionRows institutions={visibleInstitutions} locale={locale} language={language} /> : <p className={styles.emptyInline}>{tr.noinstitutionmatchesth}</p>}
          {institutions.length > MANAGERS_PER_PAGE && <div className={styles.pager}><button type="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>{tr.previous}</button><span>{page + 1} / {pageCount}</span><button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((current) => current + 1)}>{tr.next}</button></div>}
      </section>}
      {view === "securities" && <>
        <ActivitySearch remember={setSelectedSecurity} language={language} locale={locale} managers={snapshot.institutions} initialQuery={selectedSecurity} />
      </>}
      {view === "radar" && <Radar snapshot={snapshot} language={language} locale={locale} onInspect={(flow) => { setSelectedSecurity(flow.cusip); setView("securities"); }} />}
      <Disclosure language={language} />
      <SourcePanel sources={snapshot.sources} generatedAt={snapshot.generated_at} extractedAt={snapshot.extracted_at} validatedAt={snapshot.validated_at} language={language} />
    </main>
  );
}

export function InstitutionDetailClient() {
  const params = useParams<{ cik: string }>();
  const cik = decodeURIComponent(params.cik ?? "");
  const { preferences } = usePreferences();
  const language = preferences.language;
  const tr=useCopy(language);
  const locale = localeFor(language);
  const [detail, setDetail] = useState<InstitutionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HoldingFilter>("all");
  const [sort, setSort] = useState<HoldingSort>("weight");
  const [offset, setOffset] = useState(0);

  const load = useCallback(async (refresh = false, signal?: AbortSignal) => {
    if (!cik) return;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    try {
      const nextDetail = await getInstitutionDetail(cik, refresh, signal, {
        limit: HOLDINGS_PER_PAGE, offset, query: query.trim(), status: filter, sort,
      });
      if (signal?.aborted) return;
      setDetail(nextDetail);
      setError(null);
    } catch (caught) {
      if (!signal?.aborted) setError(caught instanceof Error ? caught.message : tr.text13Fdataunavailable);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [cik, tr, offset, query, filter, sort]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void load(false, controller.signal);
    }, query ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, query]);

  const holdings = useMemo(() => {
    if (typeof detail?.holdings_total === "number") return detail.holdings;
    const needle = query.trim().toLowerCase();
    return [...(detail?.holdings ?? [])]
      .filter((holding) => filter === "all" || holding.status === filter)
      .filter((holding) => !needle || holding.issuer.toLowerCase().includes(needle) || holding.cusip.toLowerCase().includes(needle) || holding.ticker?.toLowerCase().includes(needle))
      .sort((left, right) => {
        if (sort === "weight") return right.portfolio_weight_percent - left.portfolio_weight_percent;
        if (sort === "value") return right.value - left.value;
        if (sort === "shares") return Math.abs(right.share_change) - Math.abs(left.share_change);
        return Math.abs(right.share_change_percent ?? 0) - Math.abs(left.share_change_percent ?? 0);
      });
  }, [detail?.holdings, detail?.holdings_total, filter, query, sort]);
  const holdingsTotal = typeof detail?.holdings_total === "number" ? detail.holdings_total : holdings.length;

  if (loading && detail === null) return <main data-institutions="" className={styles.page}><section className={styles.loading}><span className={styles.spinner} /><div><h1>{tr.loading13Fholdings}</h1><p>SEC EDGAR</p></div></section></main>;
  if (detail === null) return <main data-institutions="" className={styles.page}><section className={styles.failure}><Building2 aria-hidden="true" size={34} /><h1>{tr.dataunavailable}</h1><p>{error}</p><Link href="/institutions">{tr.backtoinstitutions}</Link></section></main>;

  const institution = detail.institution;
  const comparable = institution.comparison_available;
  function changeCell(label:string, value:number|null, unit="") {
    const change = comparable ? value : null;
    const tone = changeTone(change);
    return <td data-label={label} className={tone && styles[tone]}>{amount(change,locale,unit,true)}</td>;
  }
  const metrics: Array<[string, React.ReactNode]> = [
    [tr.text13Fholdingsvalue, formatMoney(institution.total_13f_value, locale)],
    [tr.numberofholdings, formatNumber(institution.holdings_count, locale)],
    [tr.top10concentration, amount(institution.top10_concentration_percent, locale, "%")],
    ...movements.map((key):[string,React.ReactNode] => [
      tr[`${key}positions`], comparable ? formatNumber(institution[`${key}_positions_count`], locale) : "—"
    ]),
  ];

  return (
    <main data-institutions="" className={styles.page}>
      {(detail.stale || detail.message || error) && <div className={styles.staleBanner}><strong>{detail.stale ? "STALE" : tr.cOLLECTING}</strong><span>{detail.message ?? error ?? tr.lastreliablesnapshotsh}</span></div>}
      <Link className={styles.backLink} href="/institutions"><ArrowLeft aria-hidden="true" size={16} />{tr.allinstitutions}</Link>
      <section className={`${styles.hero} ${styles.detailHero}`}>
        <div><span className={styles.eyebrow}>{countryLabel(institution.country, language)} · FORM 13F</span><h1>{institution.name}</h1><p>CIK {institution.cik} · {tr.report}: {formatDate(institution.report_period, locale)} · {tr.filed}: {formatDate(institution.filed_at, locale)}</p><a className={styles.secLink} href={institution.filing_url} target="_blank" rel="noreferrer">SEC EDGAR — Form 13F-HR <ExternalLink aria-hidden="true" size={14} /></a></div>
        <button className={styles.refreshButton} type="button" onClick={() => void load(true)} disabled={refreshing}><RefreshCw aria-hidden="true" size={15} className={refreshing ? styles.spinning : undefined} />{tr.refresh}</button>
      </section>
      <section className={`${styles.metrics} ${styles.detailMetrics}`}>{metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>
      <Link className={styles.backLink} href={`/institutions/${encodeURIComponent(cik)}/history`}>{tr.quarterlyhistory} →</Link>
      {!comparable && <div className={styles.staleBanner}><strong>{tr.cOMPARISONUNAVAILABLE}</strong><span>{tr.noofficialpriorquarter}</span></div>}
      {normalizedCountry(institution.country) === "canada" && <aside className={styles.canadaNote}>{tr.uS13Ffilingsmay}</aside>}
      <Disclosure language={language} />
      <section className={styles.holdingsPanel} aria-busy={loading}>
        <div className={styles.sectionHeading}><div><span className={styles.eyebrow}>{tr.rEPORTEDHOLDINGS}</span><h2>{tr.quarterlycomparison}</h2><p>{formatDate(detail.previous_report_period, locale)} → {formatDate(institution.report_period, locale)}</p></div><strong>{formatNumber(holdingsTotal, locale)}</strong></div>
        <div className={styles.holdingTabs} role="tablist" aria-label={tr.holdingstatus}>{(["all", ...STATUS_ORDER.slice(0, 4)] as HoldingFilter[]).map((status) => <button key={status} type="button" role="tab" aria-selected={filter === status} onClick={() => { setOffset(0); setFilter(status); }}>{status === "all" ? tr.all : statusLabel(status, language)}</button>)}</div>
        <div className={styles.filters}>
          <label className={styles.searchBox}><Search aria-hidden="true" size={17} /><span className={styles.srOnly}>{tr.searchaholding}</span><input aria-label={tr.searchaholding} value={query} maxLength={80} onChange={(event) => { setOffset(0); setQuery(event.target.value); }} placeholder={tr.tickerissuerorCUSIP} /></label>
          <label><span>{tr.sortby}</span><select value={sort} onChange={(event) => { setOffset(0); setSort(event.target.value as HoldingSort); }}>{options([["weight",tr.weight],["value",tr.value],["shares","∆ "+tr.shares],["percent","∆ %"]])}</select></label>
        </div>
        {holdings.length > 0 ? <><div className={styles.desktopTable}><table><thead><tr>{["Ticker",tr.issuer,tr.quantity,tr.sharechange,tr.change,tr.reportedvalue,tr.portfolioweight,tr.status].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{holdings.map((holding) => <tr key={`${holding.cusip}-${holding.put_call ?? "shares"}`}><td data-label="Ticker"><strong>{holding.ticker ?? "—"}</strong>{holding.put_call && <span className={styles.optionBadge}>{holding.put_call}</span>}<small>CUSIP {holding.cusip}</small></td><td data-label={tr.issuer}>{holding.issuer}<small>{holding.security_class==='COM'?tr.commonshares:holding.security_class}</small></td><td data-label={tr.quantity}>{formatNumber(holding.shares, locale)} {holding.amount_type==="SH"?tr.shares:holding.amount_type==="PRN"?tr.principal:""}</td>
          {changeCell(tr.sharechange, holding.share_change)}
          {changeCell(tr.change, holding.share_change_percent, "%")}
          <td data-label={tr.reportedvalue}>{formatMoney(holding.value, locale)}</td><td data-label={tr.portfolioweight}>{amount(holding.portfolio_weight_percent, locale, "%")}</td><td data-label={tr.status}>{comparable ? <StatusBadge status={holding.status} language={language} /> : "—"}</td></tr>)}</tbody></table></div></> : <p className={styles.emptyInline}>{tr.noholdingmatchesthese}</p>}
        {typeof detail.holdings_total === "number" && (holdingsTotal > HOLDINGS_PER_PAGE || offset > 0) && <div className={styles.pager}><button type="button" disabled={loading || offset === 0} onClick={() => setOffset((current) => Math.max(0, current - HOLDINGS_PER_PAGE))}>{tr.previous}</button><span>{formatNumber(holdingsTotal ? offset + 1 : 0, locale)}–{formatNumber(Math.min(offset + HOLDINGS_PER_PAGE, holdingsTotal), locale)} / {formatNumber(holdingsTotal, locale)}</span><button type="button" disabled={loading || offset + HOLDINGS_PER_PAGE >= holdingsTotal} onClick={() => setOffset((current) => current + HOLDINGS_PER_PAGE)}>{tr.next}</button></div>}
      </section>
      <SourcePanel sources={detail.source_statuses} generatedAt={detail.generated_at} language={language} />
    </main>
  );
}
