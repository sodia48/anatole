"use client";

import { useEffect, useState } from "react";
import {useCopy} from "./Copy";
import {amount} from "./Amount";
import styles from "./Markets.module.css";

type Security = {
  code?:string; currency?:string; kind?:string;
  cusip?:string; issuer: string; ticker: string; exchanges: string[]; isin?: string; source: string;
};
type Position = {
  cik: string; manager: string; cusip: string; issuer: string; filed_at: string; source: string;
  security?: Security; shares: number; share_change: number; status: string; comparable: boolean;
  security_class: string; put_call: string; amount_type: string; value: number;
};
type Disclosure = {
  stale?:boolean; kind: string; manager: string; observed: string; weight?:number;rank?:number;cad_millions?:number; shares?: number;
  change?: number; source: string; security: Security;
};
type Result = { identity_state?:"linked"|"identifier"|"unknown"|"choose"|"unlinked"; quarter_stale?:boolean; nport_state?:string; series?:number; suggestions?:Security[];funds?:{stale?:boolean;series:string; manager:string;observed:string;filed:string;source:string;shares:string;usd:string;issuer:string;cusip:string}[]; periods: string[]; period: string; results: Position[]; more: boolean; disclosures: Disclosure[] };
type Props = {refresh:number;query:string;choose:(q:string)=>void; language: "fr" | "en"; managers: { cik: string; name: string }[] };

export default function Markets({ language, managers, query, choose, refresh }: Props) {
  const tr=useCopy(language);
  const n = (value:number|string,unit="",sign=false)=>amount(value,language,unit,sign);
  const shares=tr.shares;
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page,setPage]=useState({query,offset:0});
  const offset=page.query===query?page.offset:0;
  const setOffset=(offset:number)=>setPage({query,offset});
  const [data, setData] = useState<{ key: string; refresh?: number; result?: Result; failed?: boolean }>({ key: "-" });
  const params = new URLSearchParams({ ...filters, q:query, offset: String(offset) }).toString();
  const loading = params !== data.key || data.refresh !== refresh;
  const result = params === data.key ? data.result : undefined;
  const state = result?.identity_state;
  const directoryOnly = state === "unknown" && !!result?.suggestions?.length && !result.suggestions.some(s=>s.cusip);
  const unresolved = state === "unlinked" || state === "choose" || state === "unknown" && !result?.results.length;

  const update = (key: string, value: string) => {
    const next = { ...filters, [key]: value };
    if (!value) delete next[key];
    if (key === "market") delete next.exchange;
    setFilters(next);
    setOffset(0);
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/anatole/api/v1/discovery/institutions/markets?" + params, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if(response.headers.get("X-Anatole-Stale")==="true") body.quarter_stale=true;
        if (!Array.isArray(body.results) || !Array.isArray(body.periods) || !Array.isArray(body.disclosures)) throw new Error();
        if (!controller.signal.aborted) setData({ key: params, refresh, result: body });
      } catch {
        if (!controller.signal.aborted) setData(old => ({key: params, refresh, failed: true, result: old.key === params ? old.result : undefined}));
      }
    }, 240);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [params, refresh]);

  const movements: Record<string, string> = {
    new: tr.new, increased: tr.increased,
    reduced: tr.reduced, closed: tr.closed, unchanged: tr.unchanged,
  };
  function select(key: string, label: string, options: Record<string,string>) {
    return <label>{label}<select value={filters[key] ?? ""} onChange={e => update(key, e.target.value)}>
      <option value="">{key === "period" ? tr.latestpublished : tr.allMore}</option>
      {Object.entries(options).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select></label>;
  }
  return <section className={styles.panel} aria-busy={loading}>
    <h2>{tr.positionsbymarket}</h2>
    <div className={styles.tabs}>
      {[["CA","Canada"], ["US",tr.unitedStates], ["",tr.allmarkets]].map(([id,label]) =>
        <button type="button" aria-pressed={(filters.market ?? "") === id} key={id} onClick={() => update("market",id)}>{label}</button>)}
    </div>
    <small>{tr.partialcoverageMarkets}</small>
    <small>{filters.manager || filters.status || filters.filed_at ? tr.only13 : tr.separate}</small>
    <div className={styles.fields}>
      {select("manager",tr.manager,Object.fromEntries(managers.map(m => [m.cik,m.name])))}
      {select("period",tr.text13Fquarter,Object.fromEntries((result?.periods ?? []).map(d => [d,d])))}
      {select("status",tr.changeMore,movements)}
    </div>
    <details><summary>{tr.countryexchangesectora}</summary>
      <div className={styles.fields}>
        {select("country",tr.issuercountry,{CA:"Canada",US:tr.unitedStates})}
        {select("exchange",tr.exchange,{TSX:"TSX",TSXV:"TSXV",NYSE:"NYSE",NASDAQ:"NASDAQ"})}
        {select("sector",tr.sector,{financials:tr.financials,materials:tr.materials,technology:tr.technology,energy:tr.energy,consumer:tr.consumer,funds:tr.funds})}
        <label>{tr.sECfilingdate}<input type="date" value={filters.filed_at ?? ""} onChange={e => update("filed_at",e.target.value)} /></label>
      </div>
    </details>
    <div className={styles.tabs}>
      <button type="button" onClick={() => { choose(''); setFilters({}); setOffset(0); }}>{tr.reset}</button>
      <span role="status">{!result ? loading ? tr.loading : tr.indexunavailable : <>
        {loading ? tr.rechecking : data.failed ? tr.prior : ""} 13F · {result.period}
        {result.quarter_stale && " · " + tr.archived}
        {unresolved ? " · "+(directoryOnly ? tr.noID : tr[state]) : state==="unknown" ? " · "+tr.issuerMatch : !result.results.length && " · " + tr.noverified13Fposition}
      </>}</span>
    </div>
    {result && <>
      <div className={styles.tabs}>{result.suggestions?.map(s=>{
        const id=s.code ?? s.ticker+(s.exchanges.includes("TSXV")?".V":s.exchanges.includes("TSX")?".TO":"");
        return <button key={id} onClick={()=>choose(id)}>{id} · {s.issuer} · {s.exchanges.join(" / ")} {s.currency} {s.kind}</button>
      })}</div>
      {!unresolved&&query&&!offset&&!result.results.length&&!result.disclosures.length&&!result.funds?.length&&
        <small>{result.suggestions?.length?result.suggestions.some(s=>s.cusip)?null:tr.noID:tr.unknown}</small>}
      {unresolved && result.nport_state==="unavailable" && <small>{tr.noFundData}</small>}
      {query && !unresolved && <aside className={styles.coverage}>
        <strong>{tr.breakdown}</strong>
        <div className={styles.tabs}>
          <span>13F · {new Set(result.results.map(row => row.cik)).size}</span>
          {!offset && !filters.manager && !filters.status && !filters.filed_at && <>
            {result.nport_state==="unavailable" || !result.funds ? <span>{tr.noFundData}</span> : <>
              <span>N-PORT · {new Set(result.funds?.map(row => row.series)).size} / {result.series ?? "—"}</span>
              {result.nport_state==="bundle" && <small>{tr.seed}</small>}
            </>}
            {Object.entries({fund:tr.funds, pension:tr.pensions, ownership:tr.ownership}).map(([kind,title]) =>
              <span key={kind}>{title} · {new Set(result.disclosures.filter(row => row.kind === kind).map(row => row.manager)).size}</span>)}
          </>}
        </div>
        <a target="_blank" rel="noreferrer" href="https://systems.securities-administrators.ca/onlinehelp/general-help/search-sedar/general-help-for-searching-sedar/">{tr.manual} ↗</a>
        <small>{tr.manualHelp}</small>
      </aside>}
      {!!result.funds?.length && <>
        <h3>N-PORT · {tr.separatefundsexcludedf}</h3>
        <div className={styles.grid}>{result.funds.map(d=><article key={d.series+d.observed+d.cusip}>
          <strong>{d.issuer}</strong>{d.manager}
          <b>{n(d.usd,"USD")}</b>
          <div>{n(d.shares)} {shares}</div>
          <small>{d.stale&&tr.archived+' · '}{tr.asof} {d.observed} · {d.cusip}</small>
          <a href={d.source} target="_blank" rel="noreferrer">SEC N-PORT · {d.filed} ↗</a>
        </article>)}</div>
      </>}
      {!!result.disclosures.length && <details>
        <summary>{tr.canadiandisclosuresout} ({result.disclosures.length})</summary>
        <div className={styles.grid}>{result.disclosures.map(d => <article key={d.manager+d.security.ticker}>
          <strong>{d.security.ticker} · {d.manager}</strong>
          {d.stale && <small>{tr.archived}</small>}
          {d.weight!=null&&<span>{d.kind === "fund" ? tr.fundweight : tr.undilutedstake} · {n(d.weight,"%")}</span>}
          {d.rank!=null&&<span>{tr.rank} · {d.rank}</span>}
          {d.cad_millions!=null&&<span>{tr.exposure} · {d.cad_millions.toLocaleString(language === "fr" ? "fr-CA" : "en-CA")}</span>}
          {d.shares != null && <span>{n(d.shares)} {shares} {d.change!=null&&n(d.change,"",true)}</span>}
          <a href={d.source} target="_blank" rel="noreferrer">{tr.disclosure} · {d.observed} ↗</a>
        </article>)}</div>
      </details>}
      <div className={styles.grid}>{result.results.map(r => {
        const prev=r.shares-r.share_change;
        return <article key={[r.cik,r.cusip,r.security_class,r.put_call].join("/")}>

        <strong>{r.security ? r.security.ticker + " · " + r.security.issuer : r.issuer}</strong>
        {r.manager}
        <span>{r.security?.exchanges.join(" / ") ?? tr.listingunverified} · {r.security_class==="COM"?tr.commonshares:r.security_class} {r.put_call}</span>
        <b>{n(r.value,"USD")}</b>
        <div>{n(r.shares)} {r.amount_type==="SH"?shares:r.amount_type==="PRN"?tr.principal:r.amount_type}</div>
        <div data-sign={r.comparable?Math.sign(r.share_change):0}>
          {r.comparable?<>{r.share_change>0?"↑ ":r.share_change<0?"↓ ":""}{movements[r.status]} · {n(r.share_change,"",true)} {prev>0&&<>· {n(100*r.share_change/prev,"%",true)}</>}</>:tr.nocomparison}
        </div>
        <details><summary>{tr.identifiers}</summary>{r.cusip} <a href={r.security?.source}>{r.security?.isin}</a></details>
        <small>{tr.q}{Math.ceil(+result.period.slice(5,7)/3)} {result.period.slice(0,4)}</small>
        <a href={r.source} target="_blank" rel="noreferrer">SEC 13F · {r.filed_at} ↗</a>
      </article>})}</div>
      <div className={styles.tabs}>
        {offset > 0 && <button type="button" onClick={() => setOffset(offset-20)}>{tr.previouspositions}</button>}
        {result.more && <button type="button" onClick={() => setOffset(offset+20)}>{tr.nextpositions}</button>}
      </div>
    </>}
  </section>;
}
