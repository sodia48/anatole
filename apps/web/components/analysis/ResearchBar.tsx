"use client";

import Link from "next/link";
import {usePathname,useRouter,useSearchParams} from "next/navigation";
import {useEffect,useState} from "react";
import {usePreferences} from "@/components/providers/PreferencesProvider";
import {useAssistantContext} from "@/components/assistant/AssistantContextProvider";
import {listing, key, short, period, previousResearch, type Research} from "@/lib/research";
import "./research.css";

const bank = new Set(["NA","RY","BMO","TD","CM","BNS"]);
const province:Record<string,string>={NA:"QC",VNP:"QC","BBD-B":"QC",CNQ:"AB"};
const routes=["/","/cockpit","/focus/","/comparateur","/institutions","/actualites","/screener","/alertes","/insiders","/portefeuille","/etf","/taux-obligations","/canada","/watchlist"];

export function ResearchBar(){
 const path=usePathname(),params=useSearchParams(),router=useRouter();
 const {preferences}=usePreferences(),{openAssistant}=useAssistantContext();
 const fr=preferences.language==="fr";
 const [state,setState]=useState<Research>({symbol:""});
 const [edit,setEdit]=useState(false);
 const [invalid,setInvalid]=useState(false);
 const [locked,setLocked]=useState("");
 const focus=path.match(/^\/focus\/([^/]+)/)?.[1];
 const inst=path.startsWith("/institutions");
 const security=params.get("security") || (inst?params.get("q"):null);
 // A CUSIP, company name or unqualified ticker is not a TSX listing.
 const unresolved=inst && !!security && !/^(US:|INTL:)|[.](TO|V|NE|CN)$/i.test(security);
 const explicit=listing(focus?focus.replace(/%3a/ig,":").replace(/^TSX:([A-Z0-9-]+)$/i,"$1.TO"):unresolved?"":security || (path==="/comparateur"?params.get("symbols")?.split(",")[0]:""));
 const range=period(params.get("period"));
 const peers=(params.get("symbols")||"").split(",").map(listing).filter(Boolean).slice(0,5).join(",");
 const benchmark=listing(params.get("benchmark"));
 useEffect(()=>{
   function refresh(event?:Event){
     const detail=(event as CustomEvent<Partial<Research>>|undefined)?.detail;
     const saved=previousResearch();
     const symbol=listing(detail?.symbol)||explicit||saved.symbol;
     const record:Research=symbol===saved.symbol?saved:{symbol,period:saved.period};
     const profile=document.getElementById("research-profile")?.dataset;
     if(profile && explicit===symbol){
       record.name=profile.name;record.exchange=profile.exchange;record.currency=profile.currency;
       record.sector=profile.sector;record.industry=profile.industry;
     }
     if(detail?.name)record.name=detail.name;
     if(detail?.sector)record.sector=detail.sector;
     if(range||period(detail?.period))record.period=period(detail?.period)||range;
     if(peers||detail?.peers)record.peers=detail?.peers??peers;
     if(benchmark||listing(detail?.benchmark))record.benchmark=listing(detail?.benchmark)||benchmark;
     if(saved.locked&&symbol!==saved.symbol){
       if(!explicit)return;
       setLocked(saved.symbol);
     }else{
       try{sessionStorage.setItem(key,JSON.stringify(record))}catch{}
       setLocked("");
     }
     setState({...record});setEdit(false);setInvalid(false);
   }
   const task=setTimeout(()=>refresh(),0);
   window.addEventListener("anatole:research",refresh);
   return ()=>{clearTimeout(task);window.removeEventListener("anatole:research",refresh)};
 },[path,explicit,range,peers,benchmark]);
 if(!routes.some(route=>path===route||route!=="/"&&path.startsWith(route.endsWith("/")?route:route+"/")))return null;
 const code=explicit||state.symbol, active=code===state.symbol?state:{symbol:code};
 if(!code || inst && security && !explicit)return null;
 const raw=short(code),base="/focus/"+encodeURIComponent(code);
 const compare=active.peers?.split(",").map(listing).filter(Boolean)??[];
 const group=compare.includes(code)&&compare.length>=2?compare:[code,...(code.endsWith(".TO")&&bank.has(raw)?["RY.TO","TD.TO","NA.TO"].filter(x=>x!==code).slice(0,2):["^GSPTSE"])];
 function go(href:string,fields:Record<string,string>={}){
   const q=new URLSearchParams({security:code,...fields});
   if(active.period)q.set("period",active.period);
   if(active.benchmark)q.set("benchmark",active.benchmark);
   if(!q.has("symbols")&&compare.length>=2)q.set("symbols",compare.join(","));
   return href+"?"+q;
 }
 const prov=code.endsWith(".TO")?province[raw]:undefined;
 const links=[
   [fr?"Graphique":"Chart",go(base,{view:"chart"})],
   [fr?"Fondamentaux":"Financials",go(base,{view:"financials"})],
   ["Institutions",go("/institutions")],
   [fr?"Écosystème":"Ecosystem",go(base,{view:"ecosystem"})],
   [fr?"Comparer":"Compare",go("/comparateur",{symbols:group.map(short).join(",")})],
   [fr?"Actualités":"News",go("/actualites")],
   ["Canada 360",go("/canada",prov?{region:prov}:{})],
   [fr?"Taux":"Rates",go("/taux-obligations/marches",{view:"curve"})],
   [fr?"Fonds":"Funds",go("/etf",{lang:fr?"fr":"en"})],
   [fr?"Initiés":"Insiders",go("/insiders")],
   [fr?"Portefeuille":"Portfolio",go("/portefeuille")]
 ];
 const label=Array.from(new Set([active.exchange,active.sector,active.currency,prov].filter(Boolean))).join(" · ");
 return <nav className="pro-bar" aria-label={fr?"Recherche interconnectée":"Connected research"}>
  <div className="pro-identity">
   <button type="button" aria-label={fr?"Retour au module précédent":"Previous module"} onClick={()=>router.back()}>←</button>
   <button className="pro-name" type="button" aria-expanded={edit} onClick={()=>setEdit(v=>!v)}>
     <strong>{code}{active.name?" · "+active.name:""} ⌄</strong>{label&&<small>{label}</small>}
   </button>
   <button type="button" aria-pressed={!!active.locked} onClick={()=>{
     const next={...active,locked:!active.locked};setState(next);setLocked("");
     try{sessionStorage.setItem(key,JSON.stringify(next))}catch{}
   }}>{active.locked?(fr?"Épinglé":"Pinned"):(fr?"Épingler":"Pin")}</button>
  </div>
  {locked&&<small>{fr?"Titre épinglé conservé":"Pinned listing retained"} · {locked}</small>}
  {edit&&<form key={code} onSubmit={e=>{
   e.preventDefault();const input=String(new FormData(e.currentTarget).get("ticker")).trim();
   if(inst && input) {
     setEdit(false);
     router.push("/institutions?security="+encodeURIComponent(input));
     return;
   }
   const next=listing(input);
   if(!next){setInvalid(true);return}
   setEdit(false);router.push("/focus/"+encodeURIComponent(next)+"?view=chart");
  }}>
   <input name="ticker" defaultValue={code} aria-label={fr?"Symbole et marché":"Listing symbol"} maxLength={24}/>
   <button type="submit">{fr?"Changer de titre":"Change listing"}</button>
   <small>NA.TO · US:AAPL · INTL:BMW.DE{invalid&&(fr?" — symbole invalide":" — invalid symbol")}</small>
  </form>}
  <div className="pro-links">{links.map(([name,url])=><Link key={name} prefetch={false} href={url}>{name}</Link>)}
    <button type="button" onClick={()=>openAssistant({surface:"stock",symbol:raw,symbols:[raw],instrument_type:"stock",metadata:{company:active.name||code},portfolio_scope:{authorized:false,position_count:0}})}>Assistant</button>
  </div>
 </nav>;
}
