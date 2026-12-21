"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { SourcePayload } from "./ShoppingSourceStatus";
import { InstitutionIdentity } from "./ShoppingInstitutionIdentity";
import { pick } from "@/lib/i18n";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";
import { bankComparison, type BankProduct } from "@/lib/bank-product-comparison";
const ShoppingSourceStatus = dynamic(() => import("./ShoppingSourceStatus").then(module => module.ShoppingSourceStatus));
type Payload = SourcePayload & { offers: BankProduct[]; sources: Record<string, string> };
const ShoppingPublishedRecommendations = dynamic(() => import("./ShoppingPublishedRecommendations").then(module => module.ShoppingPublishedRecommendations));
export function ShoppingBankRecommendations({answers, language}: {answers: ShoppingAnswers; language: "fr" | "en"}) {
  const words = usePageCopy("ShoppingBankRecommendations", language);
  const [data,setData]=useState<Payload|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [all,setAll]=useState(false);
  const [gics,setGics]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [priority,setPriority]=useState("fit");
  const [restored,setRestored]=useState(false);
  useEffect(()=>{
    let cancelled=false;
    queueMicrotask(()=>{
    if(cancelled)return;
    try {
      const saved=JSON.parse(sessionStorage.getItem("anatole:bank-comparison:v1")??"null");
      if(saved && Array.isArray(saved.selected)) setSelected(saved.selected.filter((id:unknown)=>typeof id==="string").slice(0,3));
      if(["fit","fee","rate"].includes(saved?.priority)) setPriority(saved.priority);
    } catch { /* Storage is optional; comparison remains usable. */ }
    setRestored(true);
    });
    return ()=>{cancelled=true;};
  },[]);
  useEffect(()=>{
    if(!restored)return;
    try { sessionStorage.setItem("anatole:bank-comparison:v1",JSON.stringify({selected,priority})); } catch { /* Private browsing may deny storage. */ }
  },[selected,priority,restored]);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/anatole/api/v1/shopping/bank-products",{signal:controller.signal,cache:"no-store"})
      .then(async r=>{if(!r.ok)throw new Error("api");const body=await r.json();if(!Array.isArray(body.offers)||!body.sources)throw new Error("payload");return body as Payload;})
      .then(body=>{if(!controller.signal.aborted)setData(body);})
      .catch(()=>{if(!controller.signal.aborted)setError(true);})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[attempt]);
  const category=answers.banking_goal==="savings"?"savings":"chequing";
  const products=(data?.offers??[]).filter(p=>p.categories.includes(category) && !(p.excluded_provinces??[]).includes(String(answers.province)));
  const assessed=products.map(p=>({p,...bankComparison(p,products,answers)})).sort((a,b)=>priority==="fee" ? (a.annualFees??Infinity)-(b.annualFees??Infinity) : priority==="rate" ? (b.annualInterest??-Infinity)-(a.annualInterest??-Infinity) : (b.score??-1)-(a.score??-1));
  const money=(n:number|null)=>n===null?pick(language,"N/D","N/A"):new Intl.NumberFormat(language==="fr"?"fr-CA":"en-CA",{style:"currency",currency:"CAD",maximumFractionDigits:2}).format(n);
  return <section className="smartMatch" data-testid="smart-match-banking"><h2>{words.accounts_official_data}</h2>
    <p>{words.partial_coverage_confirm}</p>
    {data?<ShoppingSourceStatus data={data} language={language} busy={busy} onRefresh={()=>{setBusy(true);setError(false);setAttempt(a=>a+1);}}/>:null}
    {!data&&!error?<p role="status">{words.checking_sources}</p>:null}
    {error?<p role="alert">{words.account_comparison_is} <button onClick={()=>{setBusy(true);setError(false);setAttempt(a=>a+1);}}>{words.retry}</button></p>:null}
    {data?.offers.some(p=>(p.excluded_provinces??[]).includes(String(answers.province)))?<p>{words.some_offers_are}</p>:null}
    {data&&Object.values(data.sources).every(status=>status==="unavailable")?<p role="status" data-testid="bank-sources-unavailable">{words.bank_sources_unavailable}</p>:data&&!products.length?<p role="status">{words.no_verified_offer}</p>:null}
    {data&&products.length<2?<p>{words.insufficient_comparison_fewer}</p>:null}
    {data&&(!answers.branch_need||(category==="savings"&&typeof answers.average_balance!=="number"))?<p>{words.missing_user_information}</p>:null}
    <label>{words.comparison_priority} <select value={priority} onChange={e=>setPriority(e.target.value)}><option value="fit">{words.fit}</option><option value="fee">{words.monthly_fees}</option><option value="rate">{words.estimated_interest}</option></select></label>
    <div className="smartMatchGrid">{(all?assessed:assessed.slice(0,3)).map(row=><article key={row.p.id}><InstitutionIdentity name={row.p.institution}/><h3>{row.p.name}</h3>
      <p className="smartMatchMetric">{words.monthly_fees}: {money(row.p.monthly_fee)}</p><p className="smartMatchMetric">{words.published_annual_base}: {row.p.annual_rate===null?pick(language,"N/D","N/A"):`${row.p.annual_rate} %`}</p>
      <p className="smartMatchEstimate">{words.annual_account_maintenance}: {money(row.annualFees)}. {words.estimated_simple_annual}: {money(row.annualInterest)}.</p>
      <p>{row.score===null?words.score_unavailable_insufficient:`${row.score}/100`}</p>
      <p>{row.p.status==="stale"?words.stale_data_excluded:words.official_page_checked} · {row.p.fetched_at.slice(0,10)}</p>
      <ul className="smartMatchReasons">
        <li>{row.p.monthly_fee===0?words.no_published_monthly:row.p.monthly_fee===null?words.monthly_fees_are:words.fees_shown_without}</li>
        <li>{row.p.annual_rate!==null?words.published_base_rate:row.p.unlimited_transactions?words.published_unlimited_everyday:words.transaction_terms_require}</li>
      </ul>
      <p className="smartMatchTradeoff">{words.confirm_special_fees}</p>
<details><summary>{words.view_terms}</summary><p>{pick(language,row.p.conditions_fr,row.p.conditions_en)}</p><p>{row.completeness}% {words.of_criteria_documented}</p><p>{words.constant_balance_and}</p></details>
      <a href={row.p.source_url} target="_blank" rel="noopener noreferrer">{words.official_source}</a> <button aria-pressed={selected.includes(row.p.id)} onClick={()=>setSelected(old=>old.includes(row.p.id)?old.filter(id=>id!==row.p.id):[...old.slice(-2),row.p.id])}>{words.compare}</button>
    </article>)}</div>
    {assessed.length>3?<button onClick={()=>setAll(v=>!v)}>{pick(language,all?"Réduire":"Voir toutes les offres",all?"Show less":"See all offers")}</button>:null}
    {selected.length>1?<div><h3>{words.your_comparison}</h3>{assessed.filter(r=>selected.includes(r.p.id)).map(r=><p key={r.p.id}>{r.p.institution} · {money(r.annualFees)} {words.known_annual_fees} · {money(r.annualInterest)} {words.estimated_interest_1}</p>)}</div>:null}
    <button type="button" aria-expanded={gics} onClick={()=>setGics(value=>!value)}>{words.explore_gics}</button>
    {gics ? <ShoppingPublishedRecommendations category="gic" answers={answers} language={language} /> : null}
  </section>;
}
