"use client";

import {useCopy} from "./Copy";
import Link from "next/link";
import Markets from "./Markets";
import {
  ArrowUpRight,
  Building2,
  ExternalLink,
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
  getInstitutionSecurityActivity,
  getInstitutionSecurityHoldings,
  getInstitutionsSnapshot,
} from "@/lib/api";
import { localeFor, pick } from "@/lib/i18n";
import type {
  InstitutionFlow,
  InstitutionSecuritySearch, SecurityLookup,
  InstitutionSummary,
  InstitutionsSnapshot,
} from "@/lib/types";

import styles from "./InstitutionsClient.module.css";
import { formatMoney, formatNumber, formatSigned, formatPercent } from "./Amount";
import { type CountryFilter, movements, options, formatDate, quarterLabel, normalizedCountry, countryLabel, statusLabel, Disclosure, SourcePanel } from "./FilingUI";

type InstitutionSort = "value" | "new" | "increased" | "reduced";
type RadarTab = "increased" | "new" | "reduced" | "closed";
type InstitutionView = "overview" | "managers" | "securities" | "radar";
const MANAGERS_PER_PAGE = 20;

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
