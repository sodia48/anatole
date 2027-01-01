"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Building2, ExternalLink, RefreshCw, Search } from "@/components/layout/AppIcons";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { getInstitutionDetail } from "@/lib/api";
import { localeFor } from "@/lib/i18n";
import type { InstitutionDetail, InstitutionHoldingStatus } from "@/lib/types";
import { changeTone } from "./display";
import { amount, formatMoney, formatNumber } from "./Amount";
import { useCopy } from "./Copy";
import { movements, options, formatDate, normalizedCountry, countryLabel, statusLabel, Disclosure, SourcePanel } from "./FilingUI";
import styles from "./InstitutionsClient.module.css";

const HOLDINGS_PER_PAGE = 100;
type HoldingSort = "weight" | "value" | "shares" | "percent";
type HoldingFilter = "all" | InstitutionHoldingStatus;

const STATUS_ORDER: InstitutionHoldingStatus[] = [...movements,"unchanged"];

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
