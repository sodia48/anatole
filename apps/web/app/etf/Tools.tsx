"use client";

import { useEffect, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAssistantContext } from "@/components/assistant/AssistantContextProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import s from "./funds.module.css";

// A streamed input must not accept edits before its React handlers attach.
const subscribe = () => () => {};
function useReady() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

export function Workspace({children, en}: {children: ReactNode; en: boolean}) {
  const {preferences:{language},hydrated} = usePreferences();
  const router = useRouter();
  const [busy, start] = useTransition();
  useEffect(() => {
    // A history restore can bypass both the CDN and the HTTP cache.
    const restore = (event: PageTransitionEvent | PopStateEvent) => {
      if (location.pathname === "/etf" && (!("persisted" in event) || event.persisted)) {
        document.querySelector("main")?.setAttribute("hidden", "");
        location.reload();
      }
    };
    addEventListener("pageshow", restore);
    addEventListener("popstate", restore);
    return () => { removeEventListener("pageshow", restore); removeEventListener("popstate", restore); };
  }, []);
  useEffect(() => {
    if (hydrated && en !== (language === "en")) {
      const url = new URL(location.href);
      url.searchParams.set("lang", language);
      router.replace(url.pathname + url.search, {scroll:false});
    }
  }, [hydrated, language, en, router]);
  return <main className={s.page} aria-busy={busy} onSubmit={e => {
    const form = e.target as HTMLFormElement;
    if (!form.hasAttribute("data-filter")) return;
    e.preventDefault();
    const query = new URLSearchParams();
    new FormData(form).forEach((v,k) => { if (v) query.set(k,String(v)); });
    start(() => router.push("/etf?" + query, {scroll:false}));
  }}>{children}</main>;
}

export function Ask({code, etf, label}:{code:string; etf:boolean; label:string}) {
  const {openAssistant, publish} = useAssistantContext();
  useEffect(() => () => publish({}), [publish, code]);
  return <button className={s.action} onClick={()=>openAssistant({
    surface:etf?"etf":"other", route:"/etf", instrument_type: etf?"etf":"unknown",
    symbol:etf?code:undefined, symbols:etf?[code]:[], metadata:etf?{}:{view:"fund:"+code},
  })}>{label}</button>;
}

type Labels = {amount:string; growth:string; years:string; fee:string; gross:string; net:string; impact:string; invalid:string};
export function Simulator({fee, labels:l, locale, currency}:{fee?:number; labels:Labels; locale:string; currency:string}) {
  const hydrated=useReady();
  const [values,set] = useState(["","","10", fee?.toString() ?? ""]);
  const [amount,growth,years,cost]=values.map(Number);
  const ready=values.every(v=>v!==""&&Number.isFinite(Number(v))) && amount>0 && amount<=1e10 &&
    Math.abs(growth)<=100 && Number.isInteger(years) && years>0 && years<=60 && cost>=0 && cost<100;
  const gross=amount*(1+growth/100)**years;
  const net=gross*(1-cost/100)**years;
  const format=new Intl.NumberFormat(locale,{style:"currency",currency,maximumFractionDigits:0});
  return <>
    <div className={s.fields}>{[l.amount,l.growth,l.years,l.fee].map((label,i)=>
      <label key={label}>{label}<input disabled={!hydrated} type="number" step={i===2?1:"any"} value={values[i]}
        onChange={e=>{const value=e.target.value; set(previous=>previous.map((v,j)=>i===j?value:v));}}/></label>)}</div>
    <output className={s.values}>{ready ? [l.gross,l.net,l.impact].map((k,i)=>
      <span key={k}>{k}<strong>{format.format([gross,net,gross-net][i])}</strong></span>) : l.invalid}</output>
  </>;
}

export function Threshold({code, value, labels:l, field}:{code:string;value?:number;labels:string[];field:string}) {
  const key="anatole:funds:watch:v1:"+code+":"+field;
  const [limit,set]=useState<string>();
  const [saved,save]=useState("");
  const [error,fail]=useState(false);
  useEffect(()=>{
    try { const found=localStorage.getItem(key)??"";queueMicrotask(()=>{set(found);save(found);}); }
    catch {queueMicrotask(()=>{set("");fail(true);});}
  },[key]);
  function change(v:string){
    try { if(v) localStorage.setItem(key,v); else localStorage.removeItem(key); save(v);set(v);fail(false); }
    catch {fail(true);}
  }
  return <div className={s.fields}>
    <label>{l[0]}<input type="number" min="0" step="any" disabled={limit===undefined} value={limit??""} onChange={e=>set(e.target.value)} /></label>
    <button className={s.action} disabled={!limit||!(Number(limit)>0)||!Number.isFinite(Number(limit))} onClick={()=>change(limit??"")}>{l[1]}</button>
    {saved && <button className={s.action} onClick={()=>change("")}>{l[2]}</button>}
    <output>{error?l[3]:saved?l[value==null?4:value>=Number(saved)?5:6]+" · "+saved:""}</output>
  </div>;
}

type HistoryProps = {
  dates:string[];lines:Record<string,number[]>;locale:string;currency:string;colors:string[];
  label:string;dateLabel:string;children:ReactNode;
};

export function HistoricalCapital({dates,lines,locale,currency,colors,label,dateLabel,children}:HistoryProps){
  const ready=useReady();
  const [capital,set]=useState("10000");
  const [day,move]=useState("");
  const end=dates.length-1;
  const i=Math.min(end,Number(day||end));
  const amount=Number(capital);
  const format=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
  return <figure className={s.chart}>
    <div className={s.fields}>
      <label>{label} · {currency}<input type="number" disabled={!ready} min="0.01" max="10000000000" step="any" value={capital} onChange={e=>set(e.target.value)}/></label>
      <strong>{dates[i]}</strong>
    </div>
    <div className={s.plot}>{children}
      <i style={{left:100*i/end+"%"}}/>
      <input disabled={!ready} type="range" min={0} max={end} value={i} aria-label={dateLabel} aria-valuetext={dates[i]} onChange={e=>move(e.target.value)}/>
    </div>
    <output className={s.values}>{Object.entries(lines).map(([code,values],index)=>
      <span key={code} style={{borderColor:colors[index]}}>{code} · {format.format((values[i]-1)*100)} %
        <strong>{amount>0&&amount<=1e10?format.format(amount*values[i])+" "+currency:"—"}</strong>
      </span>)}</output>
  </figure>;
}
