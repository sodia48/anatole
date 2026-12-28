import { useEffect, useState, type ReactNode } from "react";
import { getFocusFundamentalOverlay, getFocusSnapshot, getWatchlistSnapshot } from "@/lib/api";
import { readWatchlist, WATCHLIST_EVENT } from "@/lib/watchlist";
import { readLocalWorkspace, type WatchAnnotation } from "@/lib/workspace-sync";
import { localeFor, type AnatoleLanguage } from "@/lib/i18n";
import type { FocusFundamentalOverlaySnapshot, FocusSnapshot, MarketTile, Quote } from "@/lib/types";
import { Sparkline } from "../watchlist/Sparkline";
import { revenueRows } from "./presentation";
import { research } from "./useCockpit";

type Props = {words: typeof import("./labels").words.fr; visible: string[]; tiles:MarketTile[]; symbol:string; notes:Record<string,WatchAnnotation>; language:AnatoleLanguage};

export function useResearchWidgets({visible, tiles, symbol, notes, language, words}: Props):Record<string,ReactNode> {
  const [data, set] = useState<{symbol:string; received:number; facts?:FocusFundamentalOverlaySnapshot; chart?:FocusSnapshot}>();
  const [tracked, watch] = useState<Quote[]>([]);
  const [positions, portfolio] = useState<string[]>([]);
  const showLists=visible.includes("watch");
  const showPortfolio=visible.includes("portfolio");
  const chart=visible.includes("chart");
  const facts=visible.includes("dividends")||visible.includes("reports");

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    let request=0;
    async function refresh(){
      const revision=++request;
      if(showPortfolio) portfolio(readLocalWorkspace().data.portfolio.filter(row=>!row.market||row.market==="CA").map(row=>row.symbol));
      if(!showLists || document.hidden)return;
      const symbols=readWatchlist();
      try {
        const items=symbols.length?(await getWatchlistSnapshot(symbols,signal)).items:[];
        if(!signal.aborted&&revision===request)watch(items);
      }catch{ /* Keep the time-stamped previous quotes. */ }
    }
    const timer=setTimeout(refresh,0);
    const interval=showLists?setInterval(refresh,60_000):undefined;
    window.addEventListener(WATCHLIST_EVENT,refresh);
    return ()=>{controller.abort();clearTimeout(timer);clearInterval(interval);window.removeEventListener(WATCHLIST_EVENT,refresh);};
  },[showLists,showPortfolio]);

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    if (!symbol || (!facts&&!chart)) return;
    const timer=setTimeout(async()=>{
      const [report,quote]=await Promise.all([
        facts?getFocusFundamentalOverlay(symbol,signal).catch(()=>undefined):undefined,
        chart?getFocusSnapshot(symbol,signal).catch(()=>undefined):undefined,
      ]);
      if(!signal.aborted)set({symbol,received:Date.now(),facts:report,chart:quote});
    },180);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[symbol,chart,facts]);

  const number=(v:number)=>v.toLocaleString(localeFor(language),{maximumFractionDigits:3});
  const current=data?.symbol===symbol?data:null;
  const report=current?.facts;
  const metrics=report?.metrics;
  const fr=language==="fr";
  const revenue=current && report?.quarterly_financials?.some(row=>Number.isFinite(row.total_revenue))
    ? revenueRows(report.quarterly_financials,report.financial_currency,fr,current.received) : null;
  const quote=current?.chart;
  const price=(items:(Quote|MarketTile)[])=>items.map(item=><button key={item.ticker} aria-pressed={item.symbol===symbol} onClick={()=>research(item.symbol,item.name,"sector" in item ? item.sector : undefined)}>
    <b>{item.symbol}</b> {item.price>0?number(item.price)+" "+("currency" in item?item.currency:"CAD"):"—"}
    {item.price>0 && <strong className={item.change_percent>=0?"positive":"negative"}>{number(item.change_percent)} %</strong>}
  </button>);
  const panel=(title:string,body:ReactNode,href?:string)=><section className="panel pro-data">
    <h2>{title}</h2>
    {body || <small>{words.noDataAvailable}</small>}
    {href&&<a href={href}>{words.open} ↗</a>}
  </section>;
  const groups = new Map<string,Quote[]>();
  for (const item of tracked) {
    const tags=notes[item.symbol]?.label?.split(",").map(name=>name.trim()).filter(Boolean);
    for(const tag of new Set(tags?.length?tags:[words.following])) groups.set(tag,[...groups.get(tag)??[],item]);
  }
  const link="/focus/"+encodeURIComponent(symbol);
  const empty=!current?"…":null;
  return {
    watch:panel(words.myLists,tracked.length?<div className="pro-lists">
      {[...groups].map(([name,items])=><div key={name}><h3>{name}</h3>{price(items)}</div>)}
    </div>:null,"/watchlist"),
    resources:visible.includes("resources")&&panel(words.energyAndMaterials,<div className="pro-lists">
      {price(tiles.filter(row=>/energy|materials|énergie|matériaux|mines/i.test(row.sector)))}</div>),
    portfolio:showPortfolio&&panel(words.portfolioInThis,<div className="pro-lists">
      {price(tiles.filter(row=>positions.includes(row.symbol)))}</div>,"/portefeuille"),
    chart:panel(symbol+" · 1 "+words.year,quote?<div className="pro-chart">
      <b>{number(quote.quote.price)} {quote.quote.currency}</b>
      <Sparkline points={quote.history.map(c=>[c.time,c.close])}/>
      <small>{quote.quote.source} · {quote.quote.timestamp.slice(0,10)}</small>
    </div>:empty,link),
    dividends:panel(symbol+" · "+words.dividends,metrics?.dividend_yield!=null?<div>
      <b>{number(metrics.dividend_yield)} %</b>
      {report?.events?.ex_dividend_date&&<p>Ex-div. · {report.events.ex_dividend_date.slice(0,10)}</p>}
      <small>{report?.source}</small>
    </div>:empty,link),
    reports:panel(symbol+" · "+words.quarterlyRevenue,revenue?<div className="pro-revenue">
      <small>{revenue.old ? (fr ? "Historique · plus d’un an" : "Historical · over a year old") :
        (fr ? "Fin de période" : "Period end")}
        {report?.stale && (fr ? " · Repli sur cache" : " · Cached fallback")}
        {report?.refresh_in_progress && (fr ? " · Actualisation" : " · Refreshing")}
      </small>
      {revenue.rows.map(({day,date,amount,exact},i)=>
        <div key={i}>
          <time dateTime={day || undefined}>{date}</time>
          <strong title={exact} aria-label={exact}>{amount}</strong>
        </div>)}
      <details>
        <summary>{fr ? "Source et montants exacts" : "Source and exact amounts"}</summary>
        <small>{report?.source || (fr ? "N/D" : "N/A")}</small>
        {revenue.rows.map(({date,exact},i)=><small key={i}>{date} · {exact}</small>)}
      </details>
    </div>:empty,link),
  };
}
