"use client";
import {ArrowUp,ArrowDown,Filter} from "@/components/layout/AppIcons";
import Link from "next/link";
import {useState,useEffect} from "react";
import {display} from "@/components/institutions/display";
import type {ScreenerRow as Row} from "@/lib/types";
import "./research-screen.css";

const names={
 price:["Cours","Price"],change_percent:["Séance","Day"],momentum_20d:["Momentum 20 j","20d momentum"],rsi_14:["RSI","RSI"],relative_volume:["Vol. relatif","Rel. vol."],volume:["Volume","Volume"],score:["Score","Score"],signal:["Signal","Signal"],sma_20:["MM20","SMA20"],sma_50:["MM50","SMA50"],trailing_pe:["C/B","P/E"],roe:["RCP","ROE"],earnings_growth:["Croiss. bénéfice","Earnings growth"],revenue_growth:["Croiss. revenus","Sales growth"],market_cap:["Capitalisation","Market cap"]
};
type Col = keyof typeof names;
const keys=Object.keys(names) as Col[];
const base=keys.slice(0,8),pref="anatole:screen-layout:1";
const fields=keys.filter(x=>x!=="signal");
const hr=(s:Row)=>"/focus/"+encodeURIComponent(s.ticker.endsWith(".V")?s.ticker:s.symbol);
function numeric(r:Row,k:Col) {const v=r[k];return typeof v==="number"&&Number.isFinite(v)?v:null}
function points(s:Row) {
 const a=s.closes||[],l=Math.min(...a),h=Math.max(...a);
 if(a.length<2)return null;
 return <svg aria-hidden="true" viewBox="0 0 98 24" width="98" height="24"><polyline fill="none" stroke="var(--blue)" strokeWidth="1.7" points={a.map((v,i)=>[1+i*96/(a.length-1),h===l?12:22-20*(v-l)/(h-l)].join(",")).join(" ")}/></svg>;
}
function download(rows:Row[]) {
 const file=new Blob([["Symbol,Score,Signal",...rows.filter(r=>r.score!=null).map(r=>[r.symbol.replace(/[^A-Za-z0-9.-]/g,"").replace(/^-/,""),r.score,(r.signal||"").replace(/[^a-zA-ZÀ-ÿ ]/g,"")].join(","))].join("\r\n")],{type:"text/csv"});
 const a=document.createElement("a");a.href=URL.createObjectURL(file);a.download="anatole-screen.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
export function ResearchTable({rows,fr}:{rows:Row[];fr:boolean}){
 const [cols,set]=useState<Col[]>(base),[saved,keep]=useState<Record<string,Col[]>>({});
 const [fail,warn]=useState(false),[count,more]=useState(45);
 const [options,show]=useState(false);
 const [axes,choose]=useState<Col[]>(["rsi_14","momentum_20d","volume","change_percent"]);
 const [days,period]=useState(20),[min,capital]=useState("");
 const [hover,inspect]=useState("");
 const label=(k:Col)=>names[k][fr?0:1];
 const val=(n:number|null,k:Col)=>display(n,fr?"fr-CA":"en-CA",["roe","earnings_growth","revenue_growth","change_percent","momentum_20d"].includes(k)?"%":k==="price"?"CAD":"")?.[0]??"—";
 useEffect(()=>{
   try{const cache=JSON.parse(localStorage.getItem(pref)||"null");
    const safe=(v:unknown):v is Col[]=>Array.isArray(v)&&v.length>0&&v.length<=keys.length&&v.every(k=>keys.includes(k));
    if(cache&&safe(cache.columns)){const known=Object.fromEntries(Object.entries(cache.models||{}).filter(([,v])=>safe(v))) as Record<string,Col[]>;queueMicrotask(()=>{set(cache.columns);keep(known)})}
   }catch{/* Default columns */}
 },[]);
 function apply(columns:Col[],models=saved){
   if(!columns.length)return;
   set(columns);keep(models);
   try{localStorage.setItem(pref,JSON.stringify({columns,models}));warn(false)}catch{warn(true)}
 }
 const values=(r:Row,k:Col)=>{
  if(k!=="momentum_20d"||days===20)return numeric(r,k);
  const a=r.closes||[],start=a.at(-days-1);
  return start&&start>0?100*(a[a.length-1]/start-1):null;
 };
 const dots=options?rows.map(r=>({r,v:axes.map(k=>values(r,k))})).filter(d=>d.v[0]!==null&&d.v[1]!==null&&(!min||d.r.cap_currency==="CAD"&&d.r.market_cap!=null&&Number(d.r.market_cap)>=Number(min)*1e6)):[];
 const bounds=axes.map((_,i)=>{const a=dots.flatMap(d=>d.v[i]===null?[]:[d.v[i]]);return [Math.min(...a),Math.max(...a)]});
 const scale=(n:number,i:number)=>{const [a,b]=bounds[i];return a===b ? .5 : (n-a)/(b-a)};
 const item=dots.find(d=>d.r.ticker===hover)||dots[0];
 const signalLabel=(value:Row["signal"])=>fr?value:({"Constructif":"Constructive","Fragile":"Fragile","Neutre":"Neutral","Momentum fort":"Strong momentum"} as Record<string,string>)[value||""]||value;
 const compact=new Intl.NumberFormat(fr?"fr-CA":"en-CA",{notation:"compact",maximumFractionDigits:1});
 const standard=cols.length===base.length&&cols.every((k,i)=>k===base[i]);
 return <section className="pro-screen">
 <div className="pro-panel">
 <details><summary>{fr?"Colonnes et modèles":"Columns and presets"}</summary>
 <div className="pro-row">{keys.map(k=><button key={k} aria-pressed={cols.includes(k)} onClick={()=>apply(cols.includes(k)?cols.filter(c=>c!==k):[...cols,k])}>{label(k)}</button>)}</div>
 <form className="pro-row" onSubmit={e=>{e.preventDefault();const name=String(new FormData(e.currentTarget).get("name")).trim();if(name)apply(cols,{...saved,[name]:cols});e.currentTarget.reset()}}>
 <input maxLength={40} required name="name" placeholder={fr?"Nom du modèle":"Preset name"}/><button>{fr?"Enregistrer":"Save"}</button>
 <button type="button" onClick={()=>apply(base)}>{fr?"Par défaut":"Default"}</button>
 {Object.entries(saved).map(([n,c])=><button type="button" key={n} onClick={()=>apply(c)}>{n}</button>)}
 </form>{fail&&<p role="status">{fr?"Stockage indisponible":"Storage unavailable"}</p>}
 </details>
 <details onToggle={e=>show(e.currentTarget.open)}><summary>{fr?"Dispersion":"Scatter plot"}</summary>
 {options&&<>
 <div className="pro-row">{axes.map((axis,i)=><label key={i}>{(fr?["X","Y","Taille","Couleur"]:["X","Y","Size","Colour"])[i]}
 <select value={axis} onChange={e=>choose(axes.map((v,j)=>i===j?e.target.value as Col:v))}>{fields.map(f=><option value={f} key={f}>{label(f)}</option>)}</select></label>)}
 <label>{fr?"Capitalisation min. · M CAD":"Min. cap · CAD M"}<input type="number" min="0" value={min} onChange={e=>capital(e.target.value)}/></label>
 <label>{fr?"Momentum · séances":"Momentum · sessions"}<select value={days} onChange={e=>period(+e.target.value)}>{[5,20,40,60].map(d=><option key={d}>{d}</option>)}</select></label></div>
 <p>{dots.length} / {rows.length} · {fr?"Univers et secteur selon les filtres. Ratios disponibles en cache uniquement. Gris ou point fin si couleur ou taille inconnue.":"Universe and sector follow the filters. Cached ratios only. Grey or small points indicate missing colour or size."}</p>
 {item&&<><output>{item.r.symbol} · {axes.map((k,i)=>(k==="momentum_20d"?"Mom. "+days:label(k))+" "+val(item.v[i],k)).join(" · ")}</output>
 <svg role="group" aria-label={fr?"Dispersion interactive":"Interactive scatter"} viewBox="0 0 700 300" style={{width:"100%",minHeight:180}}>
 <path d="M18 10V282H690" stroke="currentColor" fill="none"/>
 {dots.map(({r,v})=><a href={hr(r)} key={r.ticker} aria-label={r.symbol} onFocus={()=>inspect(r.ticker)} onPointerEnter={()=>inspect(r.ticker)}>
 <circle cx={36+scale(v[0]!,0)*628} cy={260-scale(v[1]!,1)*227} r={v[2]===null?4:6+10*scale(v[2],2)} fill={v[3]===null?"#8995a4":"hsl("+(210-185*scale(v[3],3))+" 72% 48%)"} fillOpacity=".8" stroke={item.r===r?"currentColor":"var(--panel)"}><title>{r.name}</title></circle></a>)}</svg>
 <small>{axes.slice(0,2).map((k,i)=>["X","Y"][i]+" "+bounds[i].map(v=>val(v,k)).join(" → ")).join(" · ")} · {fr?"Bleu → orange, valeur croissante":"Blue → orange, increasing"}</small></>}
 </>}
 </details>
 <div className="pro-row"><small>{fr?"Export des seuls indicateurs Anatole. Les cotes et données de tiers sont exclues.":"Export of Anatole indicators only. Quotes and third-party data excluded."}</small>
 <button onClick={()=>download(rows)}>CSV</button><button onClick={()=>window.print()}>PDF</button></div>
 </div>
 {standard?<section className="panel screener-table-wrap">
        <div className="screener-table-head"><span>{fr?"Titre":"Security"}</span><span>{fr?"Prix":"Price"}</span><span>{fr?"Jour":"Day"}</span><span>{fr?"Momentum 20j":"20d momentum"}</span><span>RSI</span><span>{fr?"Volume relatif":"Relative volume"}</span><span>Score</span><span>{fr?"Signal":"Signal"}</span></div>
        <div className="screener-rows">
          {rows.slice(0,count).map((item: Row) => (
            <Link prefetch={false} href={hr(item)} className="screener-row" key={item.ticker}>
              <div className="screener-name"><strong>{item.symbol}</strong><span>{item.name}</span><small>{item.sector}</small>{points(item)}</div>
              <strong>{val(item.price,"price")}</strong>
              <span className={item.change_percent >= 0 ? "positive" : "negative"}>{item.change_percent >= 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />}{item.change_percent.toFixed(2)} %</span>
              <span className={item.momentum_20d === null ? "" : item.momentum_20d >= 0 ? "positive" : "negative"}>{item.momentum_20d === null ? (fr?"N/D":"N/A") : `${item.momentum_20d.toFixed(2)} %`}</span>
              <span>{item.rsi_14?.toFixed(1) ?? "—"}</span>
              <span>{item.relative_volume === null ? (fr?"N/D":"N/A") : `${item.relative_volume.toFixed(2)}×`} <small>{compact.format(item.volume)}</small></span>
              <span className="score-pill">{item.score === null ? (fr?"N/D":"N/A") : item.score.toFixed(0)}</span>
              <span className={`signal-badge ${item.signal ? `signal-${item.signal.toLowerCase().replaceAll(" ", "-")}` : ""}`}>{item.signal ? signalLabel(item.signal) : (fr?"N/D":"N/A")}</span>
            </Link>
          ))}
          {!rows.length ? <div className="empty-filter"><Filter size={24} /><strong>{fr?"Aucun titre ne correspond aux filtres.":"No securities match these filters."}</strong><span>{fr?"Réduis le score minimum ou élargis les critères.":"Lower the minimum score or broaden the criteria."}</span></div> : null}
        </div>
      </section>:<div className="pro-panel"><div className="pro-matrix"><table><thead><tr><th>{fr?"Titre":"Security"}</th>{cols.map(k=><th key={k}>{label(k)}</th>)}</tr></thead>
 <tbody>{rows.slice(0,count).map(r=><tr key={r.ticker}><th><Link prefetch={false} href={hr(r)}><b>{r.symbol}</b> {r.name}<small>{r.sector} · {r.source}</small>{points(r)}</Link></th>
 {cols.map(k=><td key={k} data-label={label(k)}>{k==="signal"?signalLabel(r.signal):
 <details><summary>{val(numeric(r,k),k)}{k==="market_cap"?" "+(r.cap_currency||""):k==="relative_volume"?"×":""}</summary><small>{numeric(r,k)??"—"} · {["market_cap","roe","trailing_pe","earnings_growth","revenue_growth"].includes(k)?[r.ratios_source,r.ratios_at].join(" "):r.quote_as_of}</small></details>}</td>)}</tr>)}</tbody></table></div></div>}
 {count<rows.length&&<div className="pro-panel"><button onClick={()=>more(count+45)}>{fr?"Afficher plus":"Show more"}</button></div>}
 <div className="pro-print">{rows.map(r=><p key={r.ticker}>{r.symbol} · {r.score??"—"} · {r.signal||"—"}</p>)}</div>
 </section>
}
