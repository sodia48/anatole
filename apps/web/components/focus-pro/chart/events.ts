import {getInstitutionSecurityHoldings,getStockNewsSnapshot} from "@/lib/api";
import {getInsiderSnapshot} from "@/lib/ipo-insiders-api";
import type {FundamentalMarker} from "../types";
import {nativeHistory} from "./native";

// No marker is a proxy for publication. Without a filing date a 13F
// appears as a position at quarter end, identified as such in the detail.
export function loadEvents(symbol:string,company:string,lang:"fr"|"en",signal:AbortSignal,receive:(rows:FundamentalMarker[])=>void,security:string){
  const us=symbol.startsWith("US:");
  const code=symbol.replace(/^US:/,"");
  const t=(fr:string,en:string)=>lang==="fr"?fr:en;
  const list:FundamentalMarker[]=[];
  function add(date:string|number,title:string,detail:string,source:string,url?:string){
    if(!date||!source||signal.aborted)return;
    const time=typeof date==="string"?Date.parse(date)/1000:date;
    if(Number.isFinite(time))list.push({id:"market-"+list.length,time,kind:"corporate_event",title,detail,source,url});
  }
  const done=()=>{if(!signal.aborted)receive([...list]);};
  nativeHistory(symbol,signal).then(h=>{
    for(const e of h.events){
      if(e.kind==="split")add(e.time,"S", (e.value<1?t("Regroupement","Reverse split"):t("Fractionnement","Split"))+" × "+e.value,h.source);
      else add(e.time,"D",t("Dividende","Dividend")+(e.currency?" · "+e.value+" "+e.currency:""),h.source);
    }
  }).then(done,done);
  if(symbol.includes(":")&&!us)return;
  getStockNewsSnapshot(symbol,company,lang,signal,1,12,"official").then(h=>{
    for(const n of h.items)if(n.origin==="company_release")add(n.event_published_at||n.published_at,"◆",n.title,n.publisher,n.url);
  }).then(done,done);
  getInsiderSnapshot({market:us?"us":"canada",ticker:code,days:365,scanLimit:1},signal).then(h=>{
    for(const r of h.trades)if(r.ticker.replace(/\.TO$/,"")===code)
      add(r.filing_date||r.trade_date||"","I",(r.filing_date?t("Dépôt d’initié · opération du ","Insider filing · transaction on ")+(r.trade_date||"—"):t("Opération · dépôt non daté","Trade · filing date unknown"))+" · "+r.insider_name,r.source_name,r.source_url);
  }).then(done,done);
  // The chart route can be shortened for quotes. 13F needs the original
  // listing, including its market. Never attach a marker by name alone.
  getInstitutionSecurityHoldings(security,10,0,signal).then(h=>{
    if(h.query!==security.trim().toUpperCase())return;
    for(const p of h.results)if(!p.put_call)
      add(h.report_period,"13F",t("Position en fin de période · dépôt non daté","Period-end position · filing date unknown")+" · "+p.institution_name,"SEC EDGAR",p.filing_url);
  }).then(done,done);
}
