"use client";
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
  return <section className="smartMatch" data-testid="smart-match-banking"><h2>{pick(language,"Comptes — données officielles","Accounts — official data")}</h2>
    <p>{pick(language,"Couverture partielle. Conditions et admissibilité à confirmer auprès du fournisseur.","Partial coverage. Confirm terms and eligibility with the provider.")}</p>
    {data?<ShoppingSourceStatus data={data} language={language} busy={busy} onRefresh={()=>{setBusy(true);setError(false);setAttempt(a=>a+1);}}/>:null}
    {!data&&!error?<p role="status">{pick(language,"Vérification des sources…","Checking sources…")}</p>:null}
    {error?<p role="alert">{pick(language,"Le service de comparaison des comptes est momentanément indisponible.","Account comparison is temporarily unavailable.")} <button onClick={()=>{setBusy(true);setError(false);setAttempt(a=>a+1);}}>{pick(language,"Réessayer","Retry")}</button></p>:null}
    {data?.offers.some(p=>(p.excluded_provinces??[]).includes(String(answers.province)))?<p>{pick(language,"Certaines offres ne sont pas accessibles dans votre province et sont exclues.","Some offers are unavailable in your province and have been excluded.")}</p>:null}
    {data&&Object.values(data.sources).every(status=>status==="unavailable")?<p role="status" data-testid="bank-sources-unavailable">{pick(language,"Sources bancaires indisponibles. Aucune offre vérifiée disponible.","Bank sources unavailable. No verified offer available.")}</p>:data&&!products.length?<p role="status">{pick(language,"Aucune offre vérifiée disponible pour ce besoin.","No verified offer available for this need.")}</p>:null}
    {data&&products.length<2?<p>{pick(language,"Comparaison insuffisante : moins de deux offres pour ce besoin.","Insufficient comparison: fewer than two offers for this need.")}</p>:null}
    {data&&(!answers.branch_need||(category==="savings"&&typeof answers.average_balance!=="number"))?<p>{pick(language,"Informations utilisateur manquantes : précisez votre besoin de succursale et votre solde pour personnaliser les calculs.","Missing user information: specify branch needs and balance to personalize calculations.")}</p>:null}
    <label>{pick(language,"Priorité de comparaison","Comparison priority")} <select value={priority} onChange={e=>setPriority(e.target.value)}><option value="fit">{pick(language,"Correspondance","Fit")}</option><option value="fee">{pick(language,"Frais mensuels","Monthly fees")}</option><option value="rate">{pick(language,"Intérêts estimés","Estimated interest")}</option></select></label>
    <div className="smartMatchGrid">{(all?assessed:assessed.slice(0,3)).map(row=><article key={row.p.id}><InstitutionIdentity name={row.p.institution}/><h3>{row.p.name}</h3>
      <p className="smartMatchMetric">{pick(language,"Frais mensuels","Monthly fees")}: {money(row.p.monthly_fee)}</p><p className="smartMatchMetric">{pick(language,"Taux annuel de base publié","Published annual base rate")}: {row.p.annual_rate===null?pick(language,"N/D","N/A"):`${row.p.annual_rate} %`}</p>
      <p className="smartMatchEstimate">{pick(language,"Frais annuels de tenue de compte","Annual account maintenance fees")}: {money(row.annualFees)}. {pick(language,"Intérêts annuels simples estimés","Estimated simple annual interest")}: {money(row.annualInterest)}.</p>
      <p>{row.score===null?pick(language,"Score non calculable : critères ou comparables insuffisants.","Score unavailable: insufficient criteria or peers."):`${row.score}/100`}</p>
      <p>{row.p.status==="stale"?pick(language,"Donnée périmée — exclue du classement","Stale data — excluded from ranking"):pick(language,"Page officielle vérifiée","Official page checked")} · {row.p.fetched_at.slice(0,10)}</p>
      <ul className="smartMatchReasons">
        <li>{row.p.monthly_fee===0?pick(language,"Aucuns frais mensuels publiés.","No published monthly fee."):row.p.monthly_fee===null?pick(language,"Frais mensuels non documentés.","Monthly fees are undocumented."):pick(language,"Frais présentés sans promotion de bienvenue.","Fees shown without welcome promotions.")}</li>
        <li>{row.p.annual_rate!==null?pick(language,"Taux de base publié ; bonus exclus.","Published base rate; bonuses excluded."):row.p.unlimited_transactions?pick(language,"Opérations courantes illimitées publiées.","Published unlimited everyday transactions."):pick(language,"Conditions des opérations à confirmer.","Transaction terms require confirmation.")}</li>
      </ul>
      <p className="smartMatchTradeoff">{pick(language,"Frais spéciaux et admissibilité à confirmer.","Confirm special fees and eligibility.")}</p>
<details><summary>{pick(language,"Voir les conditions","View terms")}</summary><p>{pick(language,row.p.conditions_fr,row.p.conditions_en)}</p><p>{row.completeness}% {pick(language,"des critères documentés","of criteria documented")}</p><p>{pick(language,"Solde et taux constants, hors impôt, promotions et frais spéciaux. Score chèques : frais 60 %, accès 40 %. Score épargne : taux 70 %, frais 20 %, accès 10 %. Donnée essentielle manquante : aucun score.","Constant balance and rate, excluding tax, promotions and special fees. Chequing score: fees 60%, access 40%. Savings score: rate 70%, fees 20%, access 10%. Missing essential data: no score.")}</p></details>
      <a href={row.p.source_url} target="_blank" rel="noopener noreferrer">{pick(language,"Source officielle","Official source")}</a> <button aria-pressed={selected.includes(row.p.id)} onClick={()=>setSelected(old=>old.includes(row.p.id)?old.filter(id=>id!==row.p.id):[...old.slice(-2),row.p.id])}>{pick(language,"Comparer","Compare")}</button>
    </article>)}</div>
    {assessed.length>3?<button onClick={()=>setAll(v=>!v)}>{pick(language,all?"Réduire":"Voir toutes les offres",all?"Show less":"See all offers")}</button>:null}
    {selected.length>1?<div><h3>{pick(language,"Votre comparaison","Your comparison")}</h3>{assessed.filter(r=>selected.includes(r.p.id)).map(r=><p key={r.p.id}>{r.p.institution} · {money(r.annualFees)} {pick(language,"de frais annuels connus","known annual fees")} · {money(r.annualInterest)} {pick(language,"d’intérêts estimés","estimated interest")}</p>)}</div>:null}
    <button type="button" aria-expanded={gics} onClick={()=>setGics(value=>!value)}>{pick(language,"Explorer les CPG","Explore GICs")}</button>
    {gics ? <ShoppingPublishedRecommendations category="gic" answers={answers} language={language} /> : null}
  </section>;
}
