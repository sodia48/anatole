"use client";
import { useState, type FormEvent } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { cash, fields, fulfil, money, options, ratios, readFile, report, roles, validate, type Book, type Forms, type Row } from "./model";
import type reference from "./reference.json";

type Props={copy:Record<string,string[]>;data:typeof reference;forms:Forms;labels:Record<string,string>;demo:Book;template:string;formulas:Record<string,string>};
const empty:Book={version:1,demo:false,rows:[]};

function download(name:string,text:string){
  const url=URL.createObjectURL(new Blob([text],{type:name.endsWith(".json")?"application/json":"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.download="Anatole-confidentiel-"+name;a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
export default function PrivateWorkspace(props:Props){
  const {user}=useAccount();
  return <Workspace key={user?.id??"guest"} {...props}/>;
}
function Workspace({copy,data,forms,labels,demo,template,formulas}:Props){
  const fr=usePreferences().preferences.language==="fr",l=fr?0:1;
  const t=(a:string,b:string)=>fr?a:b;
  const word=(key:string)=>copy[key][l];
  const tr=(s:string)=>s.split("|")[l]??s;
  const label=(key:string)=>tr(labels[key]??key);
  const tabs=["Diagnostic financier|Financial checkup","Intelligence sectorielle|Industry intelligence","Financement|Financing","Simulateur stratégique|Strategy simulator","Partenaires 360|Partners 360"];
  const [tab,select]=useState(0),[book,set]=useState(empty),[editing,edit]=useState<Row|null>(null);
  const [preview,stage]=useState<Book|null>(null),[issue,warn]=useState("");
  const [plan,choose]=useState("low"),[month,months]=useState(false),[national,widen]=useState(false);
  const [need,filter]=useState(""),[category,categorySet]=useState("");
  const rows=(type:string)=>book.rows.filter(r=>r.type===type);
  const p=rows("profile")[0],currency=p?.currency||"CAD",na=fr?"N/D":"N/A";
  const format=(v:number|null,suffix="")=>v==null?na:v.toLocaleString(fr?"fr-CA":"en-CA",{maximumFractionDigits:2})+suffix;
  const dollars=(v:number|null)=>v==null?na:format(v/100," "+currency);
  const periods=rows("period").sort((a,b)=>b.to.localeCompare(a.to)),last=periods[0],results=last?ratios(last,periods[1]):null;
  const base=p?cash(book,"",month):null,view=tab===3&&p?cash(book,plan,month):base;
  const reset=()=>{warn("");stage(null);edit(null)};
  const move=(i:number)=>{reset();select(i);widen(false);filter("");categorySet("")};
  function invalid(e:unknown){warn(t("Vérifiez la saisie","Check input")+" · "+(e instanceof SyntaxError?"JSON":e instanceof Error?e.message:"?"))}
  function commit(b:Book){
    try{const next=validate(b,forms);set(next);reset();widen(false)}
    catch(e){invalid(e)}
  }
  function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!editing)return;
    const form=new FormData(e.currentTarget);
    const r:Row={type:editing.type,id:editing.id||String(form.get("id")??"").trim()};
    for(const [key] of fields(forms,r.type)){
      const v=form.getAll(key).join(",").trim();
      if(v)r[key]=v;
    }
    if(!editing.id&&book.rows.some(x=>x.id===r.id)){warn(word("duplicate_id"));return}
    if(r.type==="profile"&&p&&book.rows.length>1&&r.currency!==p.currency){warn(word("currency_locked_after"));return}
    commit({...book,rows:[...book.rows.filter(x=>x.id!==editing.id),r]});
  }
  const list=(type:string)=>rows(type).map(r=>r.id);
  function field([key,a,b,kind="text",req]:string[]){
    const v=editing?.[key]||"";
    const choices=kind==="partner"?list("partner"):kind==="target"?[...list("flow"),...list("order")]:null;
    const title=t(a,b)+(kind==="money"||kind==="positive"?" · "+currency:"")+(req?" *":"");
    if(kind==="roles")return <fieldset key={key}><legend>{title}</legend>{roles.map(role=><label key={role}><input type="checkbox" name={key} value={role} defaultChecked={v.split(",").includes(role)}/>{label(role)}</label>)}</fieldset>;
    return <label key={key}>{title}
      {choices||kind.includes(" ")?<select name={key} defaultValue={v} required={!!req}><option value="">—</option>
        {choices?choices.map(x=><option key={x}>{x}</option>):options(kind).map(x=><option key={x[0]} value={x[0]}>{(x[l+1]||x[0]).replaceAll("_"," ")}</option>)}</select>:
        <input name={key} defaultValue={v} type={kind==="date"?"date":"text"} inputMode={["money","positive","int"].includes(kind)?"decimal":"text"} required={!!req} maxLength={160}/>}
      </label>;
  }
  const open=(r:Row)=>{reset();edit(r);window.scrollTo(0,0)};
  const add=(type:string)=><button type="button" onClick={()=>open({type,id:"",...(type==="scenario"?{plan}:{})})}>＋ {label(type)}</button>;
  const modify=(r:Row)=><button onClick={()=>open(r)}>{t("Modifier","Edit")} · {r.id}</button>;
  function metric(title:string,v:string,sub?:string){
    return <article key={title}><small>{title}</small><strong>{v}</strong>{sub&&<small>{sub}</small>}</article>
  }
  const plans=options(fields(forms,"scenario")[0][3]);
  const benchmarks=data.stats.find(x=>x.code===p?.naics&&x.zone===(national?"CA":p?.province));
  const names:Record<string,string[]>=data.names;
  const rev=last?money(last.revenue):null;
  const comparable=p?.legal==="T2"&&currency==="CAD"&&rev!=null&&rev>=3000000&&rev<=500000000&&last?.from==="2024-01-01"&&last.to==="2024-12-31";
  const editProfile=()=>open(p??{id:"profile",type:"profile",currency:"CAD",resolution:"week"});
  const ctl=<div className="tools"><button onClick={editProfile}>{label("profile")}</button>
    <button onClick={()=>{reset();stage(demo)}}>{t("Démo fictive","Sample business")}</button>
    <details><summary>{t("Fichiers privés","Private files")}</summary>
    <p>{word("full_unencrypted_json")}</p>
    <button onClick={()=>download("modele.csv",template)}>{t("Modèle CSV","CSV template")}</button>
    {p&&<><button onClick={()=>download("PME-v1.json",JSON.stringify(book))}>{word("confidential_backup")}</button>
    <button onClick={()=>download("flux.csv",report(book,tab===3?plan:""))}>{word("confidential_cash_csv")}</button>
    <button onClick={()=>window.print()}>{t("Imprimer","Print")}</button>
    <button onClick={()=>{if(confirm(word("clear_this_workspace"))){move(0);set(empty)}}}>{t("Effacer","Clear")}</button></>}
    <label>{word("import_csv_or")}<input type="file" accept=".json,.csv" onChange={async e=>{
      const file=e.target.files?.[0];e.target.value="";reset();
      if(!file)return;
      try{if(file.size>500000)throw Error("500 KB");stage(readFile(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()),forms))}catch(error){invalid(error)}
    }}/></label></details></div>;
  return <div className="pme" data-testid="pme">
    <header><div><small>ANATOLE · {t("ESPACE LOCAL","LOCAL WORKSPACE")}</small><h1>{fr?"PME":"SME"} <span>{p?.name}</span></h1></div>{ctl}</header>
    <p className="privacy">{book.demo&&<b>{word("synthetic_demo")} · </b>}{word("prototype_fictional_data")}</p>
    {issue&&<p role="alert">{issue}</p>}
    {preview?<section><h2>{word("replacement_preview")}</h2>
      <p>{preview.demo?word("fictional_sample"):t("Fichier vérifié","Validated file")} · {preview.rows.length} {t("fiches","records")} · {preview.rows.find(x=>x.type==="profile")?.currency}</p>
      <div className="review">{preview.rows.map(r=><p key={r.id}><b>{label(r.type)} · {r.id}</b> {Object.entries(r).map(([k,v])=>k+" = "+v).join(" · ")}</p>)}</div>
      <button onClick={reset}>{t("Annuler","Cancel")}</button>
      <button className="primary" onClick={()=>{if(!p||confirm(word("replace_this_entire"))){move(0);commit(preview)}}}>{t("Confirmer","Confirm")}</button>
    </section>:editing?<form onSubmit={save} autoComplete="off" key={editing.id+editing.type}>
      <h2>{label(editing.type)}</h2>
      <p>{editing.type==="scenario"&&word("hiring_uses_the")}{word("required_blank_means")}</p>
      <div className="grid">{editing.type!=="profile"&&<label>ID *<input required name="id" readOnly={!!editing.id} defaultValue={editing.id} maxLength={48}/></label>}{fields(forms,editing.type).map(field)}</div>
      <div className="tools"><button className="primary">{t("Enregistrer","Save")}</button><button type="button" onClick={reset}>{t("Annuler","Cancel")}</button>
      {editing.id&&editing.type!=="profile"&&<button type="button" onClick={()=>{if(confirm(word("remove_this_record")))commit({...book,rows:book.rows.filter(x=>x.id!==editing.id)})}}>{t("Supprimer","Remove")}</button>}</div>
    </form>:<>
    <nav aria-label={fr?"PME":"SME"}>{tabs.map((s,i)=><button key={i} aria-pressed={tab===i} onClick={()=>move(i)}>{tr(s)}</button>)}</nav>
    {!p||!view||!base?<section className="start"><small>01 / 05</small><h2>{tr(tabs[tab])}</h2>
      <p>{word("build_a_week")}</p>
      <button className="primary" onClick={editProfile}>{t("Créer le profil","Create profile")}</button>
      <button onClick={()=>stage(demo)}>{t("Explorer la démo","Explore demo")}</button></section>:<>
    <p>{[p.province,p.naics,p.legal,p.staff&&p.staff+t(" personnes"," staff"),currency,p.openingDate+" → "+(p.through||na)].filter(Boolean).join(" · ")}</p>
    {(tab===0||tab===3)&&<>
      <section><header><h2>{tr(tabs[tab])}</h2><div className="tools">{tab===0?<>{add("flow")}{add("period")}</>:add("scenario")}</div></header>
        {tab===3&&<><div className="tools">{plans.map(x=><button aria-pressed={x[0]===plan} key={x[0]} onClick={()=>choose(x[0])}>{x[1+l]}</button>)}</div>
        {rows("scenario").filter(r=>r.plan===plan).map(r=><div className="entry" key={r.id}><span>{r.date} · {r.memo} · {r.target||dollars(money(r.amount))}
          {r.kind==="credit"&&<small>{word("requested_approved_assumed")} · {dollars(money(r.asked))} / {dollars(money(r.approved))} / {dollars(money(r.approved)!-money(r.amount)!)} · {r.repay?r.repay+" + "+dollars(money(r.interest)):word("before_interest_and")}</small>}</span>{modify(r)}</div>)}
        <p>{word("only_the_draw")}</p></>}
        <div className="grid">
        {metric(t("Point bas","Low point"),dollars(view.min),view.minDate||word("at_documented_closes"))}
        {metric(word("peak_funding_gap"),dollars(view.gap),t("Réserve","Floor")+" · "+dollars(view.threshold))}
        {metric(word("first_negative_period"),view.negative||"—",t("Sous réserve","Below floor")+" · "+(view.stress||"—"))}
        {last&&metric(t("Bénéfice net","Net income"),dollars(money(last.net)),last.to+" · "+last.source)}
        </div>
        <div className="tools"><button aria-pressed={!month} onClick={()=>months(false)}>{t("13 semaines","13 weeks")}</button><button aria-pressed={month} onClick={()=>months(true)}>{t("12 mois","12 months")}</button><button onClick={()=>move(2)}>{word("explore_financing")} →</button></div>
        <p>{p.resolution==="week"?word("weekly_flows_the"):word("endofday_minimum_intraday")} {word("balances_are_unknown")} {view.skipped>0&&<b>{word("undated_or_incomplete")} · {view.skipped}</b>}</p>
        <Curve axis={n=>dollars(n)} a={base.rows.map(r=>r.end)} b={view.rows.map(r=>r.end)} floor={view.threshold} title={word("cash_dashed_base")}/>
        <div className="scroll" tabIndex={0}><table><thead><tr>{[t("Début","Start"),t("Entrées","Receipts"),t("Sorties","Payments"),t("Base","Base"),...(tab===3?[t("Variante","Scenario"),"Δ "+t("encaisse","cash"),"Δ "+t("dette","debt")]:[])].map(k=><th key={k}>{k}</th>)}</tr></thead>
          <tbody>{view.rows.map((r,i)=><tr key={i} data-deficit={r.end!=null&&r.end<0}><th>{r.from}</th>{[r.incoming,r.outgoing,base.rows[i].end,...(tab===3?[r.end,r.end==null||base.rows[i].end==null?null:r.end-base.rows[i].end!,r.debt]:[])].map((v,j)=><td key={j}>{format(v==null?null:v/100)}</td>)}</tr>)}</tbody></table></div>
        <small>{currency} · {word("close_opening_receipts")} · {dollars(money(p.opening))}</small>
        <details><summary>{word("schedule_and_linked")}</summary>{view.flows.map((x,i)=><div className="entry" key={i}><span>{x.date} · {x.id} · {dollars(x.amount)}<small>{book.rows.find(r=>r.id===x.id)?.memo} · {book.rows.find(r=>r.id===x.id)?.status==="confirmed"?t("Confirmé","Confirmed"):t("Prévision","Forecast")}</small></span>{modify(book.rows.find(r=>r.id===x.id)!)}</div>)}</details>
      </section>
      {tab===0&&<section><h2>{word("financial_statements_and")}</h2>
      {periods.map(r=><div key={r.id} className="entry"><span>{r.from} → {r.to} · {r.source} · {dollars(money(r.revenue))}<small>{r.assets&&r.liabilities&&r.equity?word("balanced_statement"):word("balance_not_verifiable")}</small></span>{modify(r)}</div>)}
      {results?<><p>{last.id} · {word("na_for_missing")}</p>
      <div className="grid">{Object.entries(results).map(([k,v])=>metric(label(k),["working","even","free"].includes(k)?dollars(v):
        format(v,["growth","gross","net","op"].includes(k)?" %":["dso","dpo","dio","cycle"].includes(k)?t(" j"," d"):" ×"),tr(formulas[k])))}</div></>:<p>{word("enter_a_financial")}</p>}
      <button onClick={()=>move(1)}>{tr(tabs[1])} →</button></section>}
    </>}
    {tab===1&&<section><h2>{tr(tabs[1])}</h2><h3>{p.naics} · {names[p.naics]?.[l]||na}</h3>
    <p>{word("ised_fiscal_incorporated")}</p>
    <p>{word("public_extract_dated")}</p>
    {comparable&&results&&benchmarks?<><h3>{benchmarks.zone} · {last.id}</h3>
    {(["current","gross"] as const).map(k=><article key={k}><b>{label(k)}</b><strong>{format(results[k],k==="current"?" ×":" %")} / {format(benchmarks[k],k==="current"?" ×":" %")}</strong>
    <small>{word("business_group_gap")} · {format(results[k]==null?null:results[k]!-benchmarks[k],k==="current"?" ×":t(" pt"," pp"))}</small></article>)}</>:<p>{word("incompatible_or_missing")}</p>}
    {comparable&&names[p.naics]&&<button onClick={()=>widen(!national)}>{national?p.province:word("compare_explicitly_with")}</button>}
    <p><a href="https://open.canada.ca/data/en/dataset/3f9e1080-4a08-4c0f-ace7-1b94a1afd61d" rel="noreferrer" target="_blank">{word("ised_source_open")} ↗</a></p></section>}
    {tab===2&&<section><h2>{tr(tabs[tab])}</h2>
      <p>{word("peak_need_base")} · {dollars(base.gap)} / {dollars(cash(book,plan,month).gap)} · {plans.find(x=>x[0]===plan)?.[l+1]}</p>
      <p>{word("july_directory_check")}</p>
      <div className="tools"><label>{t("Besoin","Need")}<select value={need||p.goal||"all"} onChange={e=>filter(e.target.value)}><option value="all">{t("Tous","All")}</option>{options(fields(forms,"profile")[5][3]).map(x=><option key={x[0]} value={x[0]}>{x[l+1]}</option>)}</select></label>
      <label>{t("Soutien","Support")}<select value={category} onChange={e=>categorySet(e.target.value)}><option value="">{t("Tous","All")}</option>{["loan","wage","support","grant","tax"].map((x,i)=><option key={x} value={x}>{t(["Prêt","Salaire","Expansion","Subvention","Crédit fiscal"][i],x)}</option>)}</select></label></div>
      {data.programs.filter(x=>(!category||x.kind===category)&&((need||p.goal||"all")==="all"||x.purpose.includes(need||p.goal))).map(x=><article key={x.id}><small>{x.owner[l]} · {x.region} · {x.region!=="CA"&&p.province&&p.province!==x.region?t("Hors province","Outside province"):t("Non vérifié","Unverified")}</small><h3>{x.name[l]}</h3><p>{x.summary[l]}</p><a rel="noreferrer" target="_blank" href={x.url[l]}>{word("check_official_page")} {x.url[0]===x.url[1]?"(FR)":""} ↗</a></article>)}
      <p>{word("if_no_option")}</p>
      <a rel="noreferrer" target="_blank" href="https://open.canada.ca/data/en/dataset/4e75337e-70d0-4ed7-92d1-3b85192ec6b1">Business Benefits Finder · OGL ↗</a>
      <button onClick={()=>move(3)}>{tr(tabs[3])} →</button>
    </section>}
    {tab===4&&<><section><header><h2>{tr(tabs[4])}</h2><div className="tools">{add("partner")}{add("order")}</div></header>
    <p>{word("private_identities_independent")}</p>
    <div className="grid">{rows("partner").map(x=><article key={x.id}><small>{x.roles.split(",").map(label).join(" · ")}</small><h3>{x.name}</h3>
      <p>{x.need} {x.dated} {x.source}</p><p>{x.action} {x.owner} {x.follow} {x.state&&options(fields(forms,"partner").at(-1)![3]).find(i=>i[0]===x.state)?.[1+l].replaceAll("_"," ")}</p>{modify(x)}</article>)}</div></section>
      {rows("order").map(r=>{
        const q=fulfil(r),late=r.expected&&r.expected<new Date().toLocaleDateString("sv-SE")&&q.left!=null&&q.left>0;
        return <section key={r.id}><header><h3>{book.rows.find(x=>x.id===r.partner)?.name} · {r.sku} · {r.invoice}</h3>{modify(r)}</header>
          <small>{r.date} → {r.expected||na} · {late?t("En retard","Overdue"):q.left===0?t("Complète","Complete"):t("À suivre","Track delivery")}</small>
          <div className="grid">{metric(word("accepted_ordered"),format(q.accepted)+" / "+r.quantity+" "+r.unit,t("Solde","Remaining")+" "+format(q.left))}
          {metric(t("À expédier","To ship"),format(q.later),word("missing_rejected")+" "+format(q.short)+" / "+(r.rejected||na))}
          {metric(r.direction==="in"?t("À payer","Payable"):t("À recevoir","Receivable"),dollars(q.balance),dollars(money(r.amount))+" − "+dollars(money(r.paid))+" · "+(r.due||na))}
          {r.direction==="in"&&metric(word("potential_gross_need"),format(q.reorder," "+r.unit),word("demand_lead_time"))}</div>
        </section>})}<button onClick={()=>move(0)}>{tr(tabs[0])} →</button></>}
    </>}</>}
    <footer>{word("exploration_only_no")}</footer>
  </div>
}

function Curve({a,b,floor,title,axis}:{axis:(n:number)=>string;a:(number|null)[];b:(number|null)[];floor:number|null;title:string}){
  const vals=[...a,...b,floor,0].filter((x):x is number=>x!=null);
  const low=Math.min(...vals),top=Math.max(...vals);
  const x=(i:number)=>14+572*i/(a.length-1),y=(n:number)=>145-124*(n-low)/(top-low||1);
  const path=(values:typeof a)=>values.map((v,i)=>v==null?"":(values[i-1]==null?"M":"L")+x(i)+" "+y(v)).join(" ");
  if(!b.some(v=>v!=null))return null;
  return <figure><div className="scale"><span>{axis(top)}</span><span>{axis(low)}</span></div><svg viewBox="0 0 600 160" role="img" aria-label={title} fill="none" strokeWidth="3">
    <path stroke="currentColor" opacity=".45" d={"M14 "+y(0)+" H586"}/>
    {floor!=null&&<path stroke="#d98925" d={"M14 "+y(floor)+" H586"}/>}
    <path stroke="#479afe" d={path(b)}/>{b.map((v,i)=>v!=null&&<circle cx={x(i)} cy={y(v)} r={4} fill="#479afe" key={i}/>)}
    <path stroke="currentColor" strokeDasharray="6 6" strokeWidth="1.5" d={path(a)}/>
  </svg><figcaption>{title}</figcaption></figure>
}
