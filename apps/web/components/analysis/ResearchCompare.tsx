"use client";
import {useState,useEffect,useRef} from "react";
import {listing,selectResearch} from "@/lib/research";
import {display} from "@/components/institutions/display";

const windowNames=["1mo","3mo","6mo","ytd","1y","3y","5y","10y","max","custom"];
const choices=[
 ["^GSPTSE","TSX"],["^GSPC","S&P 500"],["^IXIC","Nasdaq"],["XIU.TO","XIU"],["VFV.TO","VFV"],
 ["BOC:POLICY","Taux directeur","Policy rate"],["BOC:10Y","Canada 10 ans","Canada 10Y"],["BOC:2Y","Canada 2 ans","Canada 2Y"],
 ["BOC:CPI","IPC annuel","CPI YoY"],["BOC:MORTGAGE","Hypothèque 5 ans","Mortgage 5Y"],["BOC:PRIME","Taux préférentiel","Prime"],
 ["CL=F","WTI"],["BZ=F","Brent"],["GC=F","Or","Gold"],["CADUSD=X","CAD/USD"]
];
const ink=["#2787e1","#13a58f","#dc8122","#ba6ac8","#b36358"];
type Series={symbol:string;rate:boolean;as_of:string;first:string;last:string;source:string;unit:string;stale:boolean;change:number;vol:number|null;drawdown:number;points:[string,number,number|null][]};
type Result={series:Series[];samples:number;observations:number;frequency:string;periods:string[];matrix:(number|null)[][]};
type ResponseData={result:Result|null;missing:string[]};
type Config={symbols:string[];window:string;start:string;end:string};
const store="anatole:cross-market:1";
function code(x:string){return choices.find(c=>c[0]===x)?.[0]||listing(x)}
function favorites():Config[]{
 try{
  const rows=JSON.parse(localStorage.getItem(store)||"[]");
  return Array.isArray(rows)?rows.filter(x=>Array.isArray(x?.symbols)&&x.symbols.length<=5&&x.symbols.every((s:unknown)=>typeof s==="string"&&code(s))&&windowNames.includes(x.window)&&typeof x.start==="string"&&typeof x.end==="string").slice(0,10):[];
 }catch{return []}
}

export default function ResearchCompare({symbols,range,fr}:{symbols:string[];range:string;fr:boolean}){
 const locale=fr?"fr-CA":"en-CA";
 const [query,setQuery]=useState<Config>(()=>({symbols:[...new Set([...symbols.slice(0,1).map(code),"^GSPTSE","BOC:10Y"])],window:range,start:"",end:""}));
 const [value,setValue]=useState<{key:string;data:ResponseData}|null>(null);
 const [saved,setSaved]=useState(favorites);
 const [error,setError]=useState(false),[loading,busy]=useState(false),[unsaved,setUnsaved]=useState(false);
 const [at,move]=useState<number|null>(null),[pair,inspect]=useState([0,1]);
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 const token=JSON.stringify(query);
 const available=token===value?.key?value.data:null;
 const result=available?.result;
 function update(next:Config){
  controller.current?.abort();busy(false);setError(false);setQuery(next);
 }
 async function run(){
  controller.current?.abort();
  const current=new AbortController();controller.current=current;busy(true);setError(false);
  try{
   const res=await fetch("/api/anatole/api/v1/analysis/cross-market",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...query,start:query.window==="custom"?query.start:null,end:query.window==="custom"?query.end:null}),signal:current.signal});
   if(!res.ok)throw Error();
   const data:ResponseData=await res.json();
   if(!current.signal.aborted){
    if(!data.result&&available?.result)setError(true);
    else {setValue({key:token,data});move(null);inspect([0,1])}
    selectResearch({period:query.window,benchmark:query.symbols.find(s=>s.startsWith("^"))});
   }
  }catch{if(!current.signal.aborted)setError(true)}
  finally{if(!current.signal.aborted)busy(false)}
 }
 function persist(next:Config[]){
   try{localStorage.setItem(store,JSON.stringify(next));setSaved(next);setUnsaved(false)}catch{setUnsaved(true)}
 }
 const valid=query.symbols.length>=2&&new Set(query.symbols).size===query.symbols.length&&query.symbols.every(code)&&(query.window!=="custom"||query.start&&query.end>query.start);
 const title=(s:string)=>{const option=choices.find(c=>c[0]===s);return option?.[fr?1:2]||option?.[1]||s};
 const num=(v:number|null,unit="")=>display(v,locale,unit)?.[0]??"—";
 const levels=result?.series.flatMap(r=>r.points.flatMap(p=>p[2]===null?[]:[p[2]]))??[];
 const low=Math.min(100,...levels),hi=Math.max(100,...levels),last=(result?.periods.length??1)-1;
 const y=(v:number)=>12+(hi-v)*203/(hi-low||1),x=(i:number)=>i*760/Math.max(1,last);
 const cursor=at??last;
 const frequency=(f:string)=>fr?({daily:"jours",weekly:"semaines",monthly:"mois"} as Record<string,string>)[f]:({daily:"days",weekly:"weeks",monthly:"months"} as Record<string,string>)[f];
 const exact=(n:number|null,unit="")=>n===null?"—":<details><summary title={String(n)}>{num(n)} {unit}</summary><small>{n.toLocaleString(locale,{maximumFractionDigits:20})} {unit}</small></details>;
 return <div className="pro-panel" data-cross-market="">
  <strong>{fr?"Marchés et économie":"Markets and economy"} · 100</strong>
  <div className="pro-row">{query.symbols.map((s,i)=><button key={i} type="button" onClick={()=>update({...query,symbols:query.symbols.filter((_,j)=>j!==i)})} aria-label={(fr?"Retirer ":"Remove ")+s}>{title(s)} ×</button>)}</div>
  <form className="pro-row" onSubmit={e=>{e.preventDefault();const c=code(String(new FormData(e.currentTarget).get("listing")).trim().toUpperCase());if(c&&query.symbols.length<5&&!query.symbols.includes(c)){update({...query,symbols:[...query.symbols,c]});e.currentTarget.reset()}}}>
   <input name="listing" placeholder="RY.TO · US:AAPL" required aria-label={fr?"Symbole à comparer":"Comparison symbol"} maxLength={24}/><button disabled={query.symbols.length===5}>{fr?"Ajouter":"Add"}</button>
   <select aria-label={fr?"Ajouter un repère":"Add a series"} value="" disabled={query.symbols.length>=5} onChange={e=>update({...query,symbols:[...query.symbols,e.target.value]})}><option value="" disabled>{fr?"Indice, taux, matière…":"Index, rate, commodity…"}</option>{choices.map(([c])=><option disabled={query.symbols.includes(c)} key={c} value={c}>{title(c)}</option>)}</select>
   <button type="button" onClick={()=>update({...query,symbols:symbols.map(code).filter(Boolean)})}>{fr?"Reprendre le groupe":"Use current group"}</button>
  </form>
  <div className="pro-row">
   <select value={query.window} aria-label={fr?"Fenêtre":"Window"} onChange={e=>update({...query,window:e.target.value})}>{windowNames.map((c,i)=><option value={c} key={c}>{(fr?["1 mois","3 mois","6 mois","Début année","1 an","3 ans","5 ans","10 ans","MAX","Sur mesure"]:windowNames)[i]}</option>)}</select>
   {query.window==="custom"&&<><label>{fr?"Début":"From"}<input type="date" value={query.start} onChange={e=>update({...query,start:e.target.value})}/></label><label>{fr?"Fin":"To"}<input type="date" value={query.end} onChange={e=>update({...query,end:e.target.value})}/></label></>}
   <button type="button" disabled={!valid||loading} aria-pressed={!!result} onClick={run}>{loading?"…":fr?"Comparer les séries":"Compare series"}</button>
   <button disabled={!valid} onClick={()=>persist([query,...saved.filter(c=>JSON.stringify(c)!==token)].slice(0,10))}>{fr?"Enregistrer":"Save"}</button>
  </div>
  {saved.length>0&&<div className="pro-row"><select aria-label={fr?"Favoris locaux":"Local favorites"} value="" onChange={e=>update(saved[Number(e.target.value)])}><option disabled value="">{fr?"Favoris locaux":"Local favorites"}</option>{saved.map((q,i)=><option value={i} key={i}>{q.symbols.join(" · ")} / {q.window} {q.window==="custom"&&q.start+" – "+q.end}</option>)}</select><button disabled={!saved.some(c=>JSON.stringify(c)===token)} onClick={()=>persist(saved.filter(c=>JSON.stringify(c)!==token))}>{fr?"Retirer des favoris":"Remove favorite"}</button></div>}
  {unsaved&&<p role="status">{fr?"Stockage local indisponible":"Local storage unavailable"}</p>}
  {error&&<p role="alert">{fr?"Mise à jour impossible. Toute série affichée provient du dernier calcul.":"Update failed. Displayed values are from the last calculation."}</p>}
  {!!available?.missing.length&&<p>{fr?"Séries indisponibles":"Unavailable series"} · {available.missing.join(", ")}</p>}
  {available&&!result&&<p>{fr?"Pas assez de dates communes.":"Insufficient common dates."}</p>}
  {result&&<>
   <h3>{fr?"Évolution en base 100":"Indexed change"} · {result.observations} {frequency(result.frequency)}</h3>
   <div className="pro-key">{result.series.map((s,i)=><span key={s.symbol} style={{borderColor:ink[i]}}>{title(s.symbol)} · {num(s.points[cursor][2])}</span>)}</div>
   <div className="pro-plot">
   <div className="pro-scale">{(hi===low?[hi]:[hi,(hi+low)/2,low]).map(v=><span key={v}>{num(v)}</span>)}</div>
   <svg role="img" aria-label={fr?"Séries en base 100":"Indexed series"} viewBox="-4 0 768 230" preserveAspectRatio="none" style={{height:260,width:"100%",touchAction:"pan-y"}} onPointerMove={e=>{const b=e.currentTarget.getBoundingClientRect();move(Math.min(last,Math.max(0,Math.round((e.clientX-b.left)/b.width*last))))}}>
    {[hi,(hi+low)/2,low].map((v,i)=><path key={i} d={"M0 "+y(v)+"h760"} stroke="currentColor" opacity=".16"/>)}
    <path d={"M0 "+y(100)+"h760"} stroke="currentColor" strokeDasharray="3 4"/>
    {result.series.map((r,j)=><path key={r.symbol} d={r.points.map((p,i)=>p[2]===null?"":(i?"L":"M")+x(i)+" "+y(p[2])).join(" ")} vectorEffect="non-scaling-stroke" fill="none" strokeWidth="2.5" stroke={ink[j]}/>)}
    <path d={"M"+x(cursor)+" 0V230"} stroke="currentColor"/>
   </svg>
   <div className="pro-dates"><span>{result.periods[0]}</span><span>{result.periods[last]}</span></div>
   <input aria-label={fr?"Date commune":"Common date"} style={{width:"100%"}} type="range" min={0} max={last} value={cursor} onChange={e=>move(Number(e.target.value))}/></div>
   <strong>{result.periods[cursor]}</strong>
   <div className="pro-matrix"><table><thead><tr>{(fr?["Série","Observation","Niveau","Base 100","Variation","Vol. annualisée","Recul max."]:["Series","Observed","Level","Index","Change","Annual vol.","Max decline"]).map(h=><th key={h}>{h}</th>)}</tr></thead>
   <tbody>{result.series.map((r,j)=>{const p=r.points[cursor];return <tr key={r.symbol}><th style={{borderLeft:"4px solid "+ink[j]}}>{title(r.symbol)}</th><td>{p[0]}</td><td>{exact(p[1],r.unit)}</td><td>{exact(p[2])}</td>{[r.change,r.vol,r.drawdown].map((v,i)=><td key={i}>{exact(v,r.rate?(fr?"pb":"bp"):"%")}</td>)}</tr>})}</tbody></table></div>
   <h3>{fr?"Corrélations":"Correlations"} · {result.samples} {fr?"variations":"changes"}</h3>
   <div className="pro-matrix"><table><thead><tr><th/><>{result.series.map(s=><th key={s.symbol}>{title(s.symbol)}</th>)}</></tr></thead><tbody>{result.matrix.map((row,i)=><tr key={i}><th>{title(result.series[i].symbol)}</th>{row.map((v,j)=><td key={j}><button aria-pressed={pair[0]===i&&pair[1]===j} onClick={()=>inspect([i,j])}>{num(v)}</button></td>)}</tr>)}</tbody></table></div>
   <output>{pair.map(i=>title(result.series[i].symbol)).join(" ↔ ")} · {result.matrix[pair[0]][pair[1]]?.toLocaleString(locale,{maximumFractionDigits:16})??"—"}</output>
   <p>{fr?"Dernière observation par période commune, en devises natives, sans conversion ni réinvestissement. Corrélation de Pearson des rendements de cours et variations en pb pour les taux, au moins 20 intervalles. Les écarts longs sont exclus. La corrélation ne prouve pas la causalité.":"Last observation per common period. Native currency, no conversion or reinvestment. Pearson on price returns and rate changes in bp, at least 20 intervals. Long gaps excluded. Correlation does not imply causation."}</p>
   {result.series.map(s=><div key={s.symbol}><small>{title(s.symbol)} · {s.source} · {s.first} → {s.last} {s.stale&&(fr?" · ancien":" · stale")}</small></div>)}
  </>}
 </div>
}
