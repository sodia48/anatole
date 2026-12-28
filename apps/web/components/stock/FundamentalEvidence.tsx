"use client";

import { evidenceValue, filingDay, filingURL } from "@anatole/shared/financial-display";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { FundamentalDiagnostic, FundamentalMeasure, FundamentalObservation } from "@anatole/shared/fundamental-intelligence";
import { usePreferences } from "@/components/providers/PreferencesProvider";

type Labels = { label_fr: string; label_en: string };
type Source = { source_type?:string|null; source_name:string; source_url?:string|null; filed_at?:string|null; form?:string|null; revised?:boolean; confidence:string };
type Term = Labels & { value:number; unit:string|null; native_currency?:string|null; source?:Source|null; period_end:string; calculated?:boolean };
type Proof = { equation?:string|null; terms?:Term[] };
type Change = Labels & Proof & { key:string; kind:string; value:number; unit:string };
type Research = FundamentalDiagnostic & {
  changes?: Change[]; annual_count?: number; quarter_count?: number; official_count?: number;
  valuations?: { key:string; value:number; count:number; percentile:number|null; start:string; end:string }[];
};
type Language = "fr" | "en";
const label = (item:Labels, lang:Language) => lang==="fr" ? item.label_fr : item.label_en;
export const exact = (v:number, lang:Language) => Number.isFinite(v) ? v.toLocaleString(lang+"-CA",{maximumSignificantDigits:17}) : missing(lang);
const missing = (lang:Language) => lang==="fr" ? "N/D" : "N/A";
const unit = (u:string|null, lang:Language) => u==="shares" ? (lang==="fr"?"actions":"shares") : u ?? missing(lang);

export function Evidence({title,children,proof,method,result}: {
  title:string;children:ReactNode;proof:Proof;method?:string;result:string;
}) {
  const [open,setOpen]=useState(false);
  const lang=usePreferences().preferences.language;
  const fr=lang==="fr";
  const terms=proof.terms??[];
  const equation=proof.equation?.replace(/[A-D]/g, k => {
    const term=terms[k.charCodeAt(0)-65];
    return term ? exact(term.value,lang) : k;
  });
  return <>
    <button type="button" className="fd-proof" aria-haspopup="dialog" onClick={()=>setOpen(true)}
      aria-label={title+" · "+result}>{children}</button>
    {open && createPortal(<dialog ref={node=>{if(node&&!node.open)node.showModal();}} className="fd-dialog" aria-label={title} onClose={()=>setOpen(false)}>
      <form method="dialog"><strong>{title}</strong><button aria-label={fr?"Fermer":"Close"}>×</button></form>
      <b>{result}</b>
      {method && <p>{method}</p>}
      {equation && <p className="fd-equation">{equation} = {result}</p>}
      {terms.map(({source:s,...term},i)=><section key={i}>
        <strong>{label(term,lang)} · {exact(term.value,lang)} {unit(term.unit,lang)}</strong>
        <div>{fr?"Clôture":"Period end"} · {filingDay(term.period_end,lang)}
          {term.native_currency && term.native_currency!==term.unit ? " · "+(fr?"Devise d’origine ":"Original currency ")+term.native_currency : ""}
          {term.calculated ? fr?" · calculé":" · calculated":""}</div>
        {s && filingURL(s.source_url) ? <a href={s.source_url!} target="_blank" rel="noopener noreferrer">{s.source_name} ↗</a>
          : s?.source_name ?? (fr?"Source non précisée":"Source unspecified")}
        <div>{s?.source_type && s.source_type+" · "}{s?.form && s.form+" · "}{fr?"Dépôt":"Filed"} · {filingDay(s?.filed_at,lang)}
          {s?.confidence==="secondary" ? fr?" · secondaire":" · secondary":""}</div>
        {s?.revised && <strong>{fr?"Valeur modifiée entre dépôts":"Value changed between filings"}</strong>}
        {s?.form?.endsWith("/A") && <div>{fr?"Dépôt modifié":"Amended filing"}</div>}
      </section>)}
    </dialog>,document.body)}
  </>;
}

export function MeasureValue({measure,point,children,language}:{measure:FundamentalMeasure;point?:FundamentalObservation;children:ReactNode;language:Language}) {
  if(!point || !Number.isFinite(point.value))return children;
  const proof=point as FundamentalObservation & Proof;
  return <Evidence title={label(measure,language)} proof={proof}
    result={exact(point.value,language)+" "+(point.unit==="percent"?"%":point.unit==="ratio"?"×":point.currency??missing(language))}
    method={language==="fr"?measure.method_fr:measure.method_en}>{children}</Evidence>;
}

export function ResearchBrief({report,language:lang}:{report:Research;language:Language}) {
  const fr=lang==="fr";
  const changes=report.changes??[];
  const date=report.source_generated_at?.slice(0,16).replace("T"," ")??missing(lang);
  // The text export retains the existing five significant digits and its original distribution rules.
  const exportText=(item:Change)=> !Number.isFinite(item.value) ? missing(lang) : (item.value>0?"+":"")+item.value.toLocaleString(lang+"-CA",{maximumSignificantDigits:5})+" "+item.unit;
  const status=(kind:string)=>kind==="strength"?(fr?"Force":"Strength"):kind==="vulnerability"?(fr?"Vigilance":"Watch"):"Observation";
  const method=fr?"Écarts pondérés. Seuil dette +20 % sur un an hors banques et assurances. Les actions moyennes ne prouvent pas une émission. pp = points de pourcentage.":
    "Weighted changes. Debt threshold +20% YoY excluding banks and insurers. Average shares do not prove issuance. pp = percentage points.";
  const save=()=>{
    const urls=new Set([...changes.flatMap(x=>x.terms?.map(t=>t.source?.source_url)??[]),
      ...report.measures.map(m=>m.observations[0]?.source_url)].filter(s=>s?.startsWith("https://")));
    const body=["Anatole Intelligence",report.name+" · "+report.ticker,date,
      ...changes.map(c=>status(c.kind)+" · "+label(c,lang)+" · "+c.terms?.map(t=>t.period_end.slice(0,10)).join(" / ")+
        (c.terms?.every(t=>t.source?.confidence==="official")?" · "+exportText(c):"")),
      ...report.findings.map(item=>fr?item.text_fr:item.text_en),method,
      fr?"Données secondaires non reproduites. Aucune recommandation.":"Secondary figures omitted. Not investment advice.",
      ...urls].join("\n\n");
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([body],{type:"text/plain;charset=utf-8"}));
    a.download="Anatole-"+report.ticker+".txt";a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  return <section className="fd-research" data-testid="financial-research">
    <header><h3>Anatole Intelligence</h3><button type="button" onClick={save}>{fr?"Télécharger la fiche":"Download brief"} ↓</button></header>
    <p className="fd-muted">{fr?"Instantané":"Snapshot"} · {date} · {report.measures.filter(m=>m.observations.length).length}/{report.measures.filter(m=>m.status!=="not_applicable").length} {fr?"mesures":"measures"}
      {report.annual_count!=null && (fr?` · ${report.annual_count} exercices · ${report.quarter_count} trimestres · ${report.official_count} périodes officielles`:
        ` · ${report.annual_count} years · ${report.quarter_count} quarters · ${report.official_count} official periods`)}</p>
    {changes.length ? <>{changes.map(item=><div key={item.key} data-kind={item.kind}>
      <small>{status(item.kind)}</small><span>{label(item,lang)}<small>{filingDay(item.terms?.[0]?.period_end,lang)}</small></span>
      {Number.isFinite(item.value) ? <Evidence title={label(item,lang)} proof={item} result={exact(item.value,lang)+" "+item.unit}>
        {evidenceValue(item.value,item.unit,lang,true)}
      </Evidence> : missing(lang)}
    </div>)}<p className="fd-muted">{method}</p></> : <p className="fd-muted">{fr?"Historique comparable insuffisant.":"Insufficient comparable history."}</p>}
    {!!report.valuations?.length && <details><summary>{fr?"Multiples et percentiles observés":"Observed multiples and percentiles"}</summary>
      <p>{fr?"Rang moyen des ex æquo, 5 à 252 jours observés sur ce serveur.":"Midrank for ties, 5–252 days observed on this server."}</p>
      {report.valuations.map(v=><div key={v.key}>{v.key} · <details><summary>{evidenceValue(v.value,"ratio",lang)}</summary>{exact(v.value,lang)} ×</details> · {v.start} → {v.end} ({v.count})
        {v.percentile!=null && " · P"+v.percentile.toLocaleString(lang+"-CA",{maximumFractionDigits:1})}</div>)}
    </details>}
  </section>;
}
