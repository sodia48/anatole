"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import type { AnatoleLanguage } from "@/lib/i18n";
import { FocusChart } from "./FocusChart";
import {nativeHistory,type History} from "./chart/native";
import {day, sessions, simulate,type Order} from "./replay";

type Result=ReturnType<typeof simulate>&{currency:string;name:string;source:string};
const stamp=()=>day(Math.floor(Date.now()/1000));

export default function FocusReplay({symbol,account,language,close}:{
  symbol:string;account:string;language:AnatoleLanguage;close:()=>void
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const t=(fr:string,en:string)=>language==="fr"?fr:en;
  const key="anatole:replay:1:"+account+":"+symbol;
  const [feed,setFeed]=useState<History>();
  const [failed,fail]=useState(false);
  const [saved,save]=useState<Result>();
  const [message,notify]=useState("");
  const [start,begin]=useState(-1);
  const [cursor,seek]=useState(0);
  const [running,play]=useState(false);
  const [speed,rate]=useState(700);
  const [capital,initial]=useState(10000);
  const [fee,charge]=useState(0);
  const [qty,quantity]=useState(1);
  const [orders,order]=useState<Order[]>([]);
  const [index,benchmark]=useState(new Map<string,number>());
  const [name,choose]=useState("^GSPTSE");
  const bars=useMemo(()=>feed?sessions(feed,stamp()):[],[feed]);
  const last=bars.length-1;
  const active=start>=0;
  const visible=useMemo(()=>bars.slice(start,cursor+1),[bars,start,cursor]);
  const bar=bars[cursor];

  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    const controller=new AbortController(),signal=controller.signal;
    const timer=setTimeout(()=>{
      try{
        const value=JSON.parse(localStorage.getItem(key)||"null");
        if(value?.trades&&value?.dips)save(value);
      }catch{}
      nativeHistory(symbol,signal).then(data=>{
        if(sessions(data,stamp()).length<2)throw Error();
        if(!signal.aborted)setFeed(data);
      }).catch(()=>{if(!signal.aborted)fail(true);});
    },0);
    return ()=>{clearTimeout(timer);controller.abort();el.close();};
  },[symbol,key]);

  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController(),signal=controller.signal;
    nativeHistory(name,signal).then(data=>{
      if(!signal.aborted)benchmark(new Map(data.points.filter(p=>p.close>0).map(p=>[day(p.time),p.close])));
    }).catch(()=>{});
    return ()=>controller.abort();
  },[active,name]);

  useEffect(()=>{
    if(!running||cursor>=last)return;
    const timer=setTimeout(()=>{
      if(document.hidden)play(false);else seek(cursor+1);
      if(cursor+1>=last)play(false);
    },speed);
    return ()=>clearTimeout(timer);
  },[running,cursor,last,speed]);

  const result=useMemo(()=>active&&feed?{
    ...simulate(visible,index,orders,capital,fee),name,currency:feed.currency,source:feed.source,
  }:undefined,[visible,capital,fee,index,orders,active,feed,name]);

  const fmt=(n:number,d=2)=>n.toLocaleString(language+"-CA",{maximumFractionDigits:d});
  const report=(r:Result)=>{
    const row=(label:string,n:number|null,pct=false)=><div><dt>{label}</dt>
      <dd title={n===null?"":String(pct?n*100:n)}>{n===null?"—":fmt(pct?n*100:n,4)+(pct?" %":"")}</dd></div>;
    return <section className="fr-report">
      <h3>{r.start} – {r.end} · {r.currency}</h3>
      <dl>
        {row(t("Capital initial","Starting capital"),r.initial)}
        {row(t("Valeur finale","End value"),r.value)}
        {row(t("Rendement","Return"),r.total,true)}
        {row(t("Annualisé","Annualized"),r.annual,true)}
        {row(t("Volatilité","Volatility"),r.volatility,true)}
        {row(t("Recul maximal","Max drawdown"),r.worst,true)}
        {row(r.name,r.benchmark,true)}
        {row(t("Liquidités","Cash"),r.cash)}{row(t("Titres","Shares"),r.held)}
        {row("Transactions",r.count)}{row(t("Réussite","Win rate"),r.hit,true)}
        {row(t("Gain moyen","Avg gain"),r.gain)}{row(t("Perte moyenne","Avg loss"),r.loss)}
        {row(t("Frais","Fees"),r.fees)}
      </dl>
      <p>{r.source} · {r.benchmark===null?t("Indice indisponible aux deux bornes.","Index unavailable for matching endpoints."):t("Indice de prix aux mêmes dates.","Price index for the same dates.")}</p>
      {r.trades.map(x=><p key={x.time}>{day(x.time)} · {x.units>0?"+":""}{fmt(x.units,6)} × {fmt(x.price,6)} {r.currency}
        {!x.filled?t(" · Refusé"," · Rejected"):x.profit!==null?" · P/L "+fmt(x.profit):""}</p>)}
      {r.dips.map(x=><p key={x.trough}>{x.peak&&day(x.peak)} ↘ {day(x.trough)} ({fmt(x.depth*100,4)} %) ↗ {x.recovery?day(x.recovery):t("En cours","Ongoing")}</p>)}
    </section>;
  };

  const pending=orders.find(d=>d.at===bar?.time);
  function submit(units:number){
    play(false);
    order([...orders.filter(d=>d.at!==bar.time),...units?[{at:bar.time,units}]:[]]);
  }
  const valid=qty>0&&Number.isSafeInteger(qty)&&cursor<last;
  const button=(text:string,fn:()=>void,disabled=false)=><button disabled={disabled} onClick={fn}>{text}</button>;
  return <dialog ref={dialog} className="fp-replay" onCancel={close} aria-label={t("Relecture historique","Historical replay")}>
    <header><h2>{symbol} · {t("Simulation historique","Historical simulation")}</h2>
      {button(t("Quitter","Exit"),close)}</header>
    <p>{t("Simulation locale sans levier. Ordre à la clôture, exécution à la prochaine ouverture observée.","Simulated only, no margin. Orders placed at close fill at the next observed open.")}</p>
    {failed?<p role="alert">{t("Historique natif insuffisant.","Insufficient native history.")}</p>:!feed?<p role="status">{t("Chargement…","Loading…")}</p>:!active?
      <form onSubmit={e=>{
        e.preventDefault();
        const i=bars.findIndex(b=>day(b.time)>=String(new FormData(e.currentTarget).get("start")));
        if(i>=0&&i<last){begin(i);seek(i);order([]);benchmark(new Map());notify("");}
      }}>
        <label>{t("Date de départ","Start date")}<input required type="date" name="start" min={day(bars[0].time)} max={day(bars[last-1].time)} defaultValue={day(bars[Math.max(0,last-252)].time)}/></label>
        <label>Capital · {feed.currency}<input type="number" required min=".01" step=".01" value={capital} onChange={e=>initial(+e.target.value)}/></label>
        <label>{t("Frais par ordre","Fee per fill")} · {feed.currency}<input required type="number" min="0" step=".01" value={fee} onChange={e=>charge(+e.target.value)}/></label>
        <label>{t("Indice","Index")}<select value={name} onChange={e=>choose(e.target.value)}><option value="^GSPTSE">S&amp;P/TSX</option><option value="^GSPC">S&amp;P 500</option></select></label>
        <button className="fp-primaryButton">{t("Démarrer","Start")}</button>
        {saved&&<details><summary>{t("Dernier bilan sauvegardé","Last saved report")}</summary>{report(saved)}</details>}
      </form>:result&&<>
      <div className="fr-controls">
        <strong>{day(bar.time)} · {fmt(bar.close,6)} {feed.currency}</strong>
        {button(t("Recul","Back"),()=>{play(false);order(orders.filter(o=>o.at<bars[cursor-1].time));seek(cursor-1);},cursor<=start)}
        {button(running?"Pause":t("Lecture","Play"),()=>play(!running),cursor>=last)}
        {button(t("Avance","Next"),()=>{play(false);seek(cursor+1);},cursor>=last)}
        <select aria-label={t("Vitesse","Speed")} value={speed} onChange={e=>rate(+e.target.value)}>
          {[.5,1,2,4,8].map(f=><option key={f} value={700/f}>{f}×</option>)}
        </select>
        {button(t("Réinitialiser","Reset"),()=>{play(false);begin(-1);})}
      </div>
      <div className="fr-controls">
        <label>{t("Quantité","Quantity")}<input type="number" min="1" value={qty} onChange={e=>quantity(+e.target.value)}/></label>
        {button(t("Acheter","Buy"),()=>submit(qty),!valid)}
        {button(t("Vendre","Sell"),()=>submit(-qty),!valid||qty>result.held)}
        {pending&&button(t("Annuler ","Cancel ")+pending.units,()=>submit(0))}
        <span>{fmt(result.held,6)} {t("titres","shares")} · {fmt(result.cash)} {feed.currency}</span>
      </div>
      <FocusChart candles={visible} quote={{symbol,currency:feed.currency,source:feed.source,delayed:false}}
        chartType="candles" timeframe="1D" indicators={[]} language={language} loading={false} refreshing={false} error={null}
        fundamentalMarkers={result.trades.filter(x=>x.filled).map(x=>({time:x.time,title:x.units>0?"B":"S",id:String(x.time),kind:"corporate_event",source:"PAPER",detail:String(x.units)}))}/>
      <div className="fr-controls">
        {button(t("Enregistrer le bilan","Save report"),()=>{
          play(false);
          try{localStorage.setItem(key,JSON.stringify(result));save(result);notify(t("Bilan sauvegardé sur cet appareil.","Report saved on this device."));}
          catch{notify(t("Stockage indisponible.","Storage unavailable."));}
        })}
        {message&&<span role="status">{message}</span>}
      </div>
      {report(result)}
    </>}
    <details><summary>{t("Méthode et limites","Method and limits")}</summary>
      <p>{t("Clôtures en devise native, hors dividendes. Fractionnements appliqués, fractions conservées. Séances absentes ignorées. Recul = annulation des ordres ultérieurs. Un ordre remplaçable par séance. Succès par vente au coût moyen net de frais. Volatilité échantillonnale sur 252 séances. Annualisation après un an.",
      "Native prices, no dividends. Reported splits applied, fractions retained. Missing sessions skipped. Back cancels later decisions. One replaceable order per session. Wins by sale, average cost net of fees. Sample volatility scaled to 252 sessions. Annualized after a year.")}</p>
    </details>
  </dialog>;
}
