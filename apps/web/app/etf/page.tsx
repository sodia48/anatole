import { HeldBy } from "@/components/analysis/EconomicContext";
import { Explore } from "@/components/EconomicLab";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import EtfMap from "./EtfMap";
import { Workspace } from "./Tools";
import { AnalysisView, Compare, loadComparison, ManagedPortfolios, Source, readings } from "./Views";
import { load, local, pathFor, type Directory, type Query } from "./research";
import s from "./funds.module.css";

const SHORT_GROUP_LABELS:
  Record<string, string> = {
    "Obligations et liquidités":
      "Obligations",
    "Marché américain": "États-Unis",
    "Marché canadien": "Canada",
    "International et émergents":
      "International",
    "Revenu amélioré et options":
      "Revenu / options",
    "Finance et dividendes":
      "Finance",
    "Portefeuilles tout-en-un":
      "Tout-en-un",
    "Immobilier, infrastructures et services publics":
      "Immobilier / infra",
    "Matériaux et métaux":
      "Matériaux",
    "Consommation et santé":
      "Conso. / santé",
    "Technologie et innovation":
      "Technologie",
    "Actifs numériques et matières premières":
      "Actifs numériques",
    "Énergie et ressources":
      "Énergie",
  };

const keys=["kind","q","manager","category","max_mer","currency","risk","offset","sort","selected","code","other","window","rate","view","lang"];
const filterKeys=keys.slice(0,9);
const views=["home","screen","compare","managers","analysis"];
const symbol=/^[A-Z0-9.-]{1,15}$/;

export default async function FundsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const raw=await searchParams;
  const p:Query={};
  for(const key of keys){
    const value=raw[key];
    if(typeof value==="string"&&value.trim())p[key]=value.trim().slice(0,90);
  }
  const en=p.lang==="en", {t,label,nd,currency}=local(en);
  const {pct,money}=readings(en);
  const emphasize=(v:ReactNode)=>typeof v==="string"?<b>{v}</b>:v;
  const view=views.includes(p.view)?p.view:"home";
  const kind=["mutual","etf"].includes(p.kind)?p.kind:"all";
  const code=p.code?.toUpperCase();
  const ids=[...new Set((p.selected||"").toUpperCase().split(",").filter(x=>symbol.test(x)))].slice(0,5);
  p.selected=ids.join(",");
  const base={lang:en?"en":"fr",kind,selected:p.selected};
  const search={...base,view:"screen"};
  const go=(changes:Query)=>pathFor(p,changes);
  function link(url:string,body:ReactNode,current=false,cls=s.action){
    return <Link scroll={false} prefetch={false} href={url} aria-current={current?"page":undefined} className={cls}>{body}</Link>;
  }
  const names=[t("Vue d’ensemble","Overview"),"Screener",t("Comparateur","Compare"),t("Gestionnaires","Managers"),t("Analyse","Analysis")];
  const dir:Query={...base,limit:view==="home"?"9":"12"};
  delete dir.lang;
  if(view==="screen") for(const k of filterKeys)if(p[k])dir[k]=p[k];
  if(view==="home" && kind==="all")dir.kind="mutual";
  // The URL already contains the validated selection. A directory outage
  // must not prevent the independent comparison endpoint from responding.
  const comparison=view==="compare"?loadComparison(p):null;
  const data=await load<Directory>("",dir);
  const offset=Number(dir.offset)||0;
  const selected=data?.selected||[];
  const heading=t("Fonds","Funds");
  const compare=(id:string)=>{
    const active=ids.includes(id);
    const url=go({selected:(active?ids.filter(x=>x!==id):[...ids,id]).join(",")});
    return active||ids.length<5?link(url,active?t("✓ Retirer","✓ Remove"):t("+ Comparer","+ Compare"),false,s.choice)
      :<span className={s.note}>{t("Limite de 5","5 selected")}</span>;
  };
  const open=(id:string)=>go({view:"analysis",code:id,other:"",rate:""});
  const rows=(data?.items??[]).map(r=><article key={r.code} className={s.row}>
    <div><span className={s.badge}>{r.code}</span> <small>{r.manager}</small>
      {link(open(r.code),r.name,false,s.title)}
      <small>{r.kind==="etf"?"ETF":t("Série ","Series ")+(r.series||nd)} · {r.currency?.trim()||nd} · {label(r.category)}</small>
    </div>
    <div className={s.summary}>{r.kind==="mutual"?<><div>{t("VL","NAV")} {emphasize(money(r.nav,r.currency))}</div>
      <div>{t("RFG","MER")} {emphasize(pct(r.mer_pct))}</div>
      {r.nav_date&&<small>{t("VL au ","NAV as of ")+r.nav_date}</small>}
      <Source fund={r} en={en}/></>:link("/etf/"+r.code,t("Fiche ETF ↗","ETF details ↗"),false,s.textLink)}</div>
    <div className={s.actions}>{compare(r.code)}{link(open(r.code),t("Analyser","Analyze"))}</div>
  </article>);
  return <Workspace en={en}>
    {typeof raw.security==="string"&&<Suspense fallback={<p aria-busy="true">…</p>}><HeldBy security={raw.security} en={en}/></Suspense>}
    <Explore markets="compare" links={["funds"]} />
    <header className={s.hero} data-compact={view!=="home"}>
      <div><div className={s.kicker}>{t("Recherche de fonds","Fund research")}</div><h1>{heading}</h1>
        <p>{t("Comparez les séries, les frais et les placements sur une même période.","Explore series, fees and investments over the same period.")}</p></div>
      {data&&<div className={s.stats}>{[[data.etfs,"ETF"],[data.mutual_funds,t("fonds communs","mutual funds")],[data.series,t("séries","series")]].map(([v,k])=><span key={k}><b>{v}</b>{k}</span>)}</div>}
    </header>
    <div className={s.toolbar}>
      <nav className={s.types} aria-label={t("Type de fonds","Fund type")}>
        {["all","etf","mutual"].map((k,i)=><span key={k}>{link(pathFor(base,{kind:k,view:["compare","analysis"].includes(view)?"screen":view}),
          [t("Tous les fonds","All funds"),"ETF",t("Fonds communs de placement","Mutual funds")][i],k===kind)}</span>)}
      </nav>
      <nav className={s.tabs} aria-label={t("Outils de recherche","Research tools")}>
        {views.map((v,i)=><span key={v}>{link(go({view:v}),names[i]+(v==="compare"&&ids.length?" ("+ids.length+")":""),view===v)}</span>)}
      </nav>
    </div>
    {!data&&<div role="alert" className={s.notice}>{t("Répertoire indisponible. Vérifiez les filtres ou réessayez.","Directory unavailable. Check the filters or retry.")} {link(pathFor(base,{}),t("Revenir à l’accueil","Overview"))}</div>}
    {data?.stale&&<p role="status" className={s.notice}>{t("Mise à jour indisponible. Dernier lot valide conservé.","Update unavailable. Last verified data retained.")}</p>}
    {!!ids.length&&view!=="compare"&&<div className={s.tray}>
      {ids.map(id=><span key={id}>{link(go({selected:ids.filter(x=>x!==id).join(",")}),id+" ×",false,s.choice)}</span>)}
      {link(go({view:"compare"}),t("Comparer","Compare")+" · "+ids.length+"/5",false,s.primary)}
    </div>}
    {view==="home"&&<>
      {kind!=="etf"&&data&&<section className={s.block}>
        <div className={s.head}><h2>{t("Explorer les fonds communs","Explore mutual funds")}</h2>
          {link(pathFor(search,{kind:"mutual"}),t("Toutes les séries →","All series →"),false,s.textLink)}</div>
        <p>{t("Sélection partielle. Valeur liquidative (VL) datée, généralement quotidienne. Les cours des ETF évoluent en séance.","Partial directory. Dated net asset values (NAV) are generally daily. ETF prices move intraday.")}</p>
        <div className={s.cards}>{data.items.filter((f,i,list)=>list.findIndex(other=>other.manager===f.manager)===i).slice(0,3).map(f=><article key={f.code}>
          <small>{f.manager} · {f.code} · {t("Série","Series")} {f.series}</small>
          {link(open(f.code),f.name,false,s.title)}
          <div className={s.actions}><Source fund={f} en={en}/>{compare(f.code)}</div>
        </article>)}</div>
      </section>}
      {kind!=="mutual"&&<EtfMap labels={SHORT_GROUP_LABELS} copy={{
        mapTitle:t("Carte des ETF canadiens", "Canadian ETF map"),
        loading:t("Chargement…", "Loading…"),
        delayed:t("Cours de séance · délai possible", "Intraday prices · may be delayed"),
        placeholder:t("Ticker, secteur, fournisseur ou exposition", "Ticker, sector, provider, or exposure"),
        find:t("Rechercher un ETF", "Search ETFs"),
        sector:t("SECTEUR", "SECTOR"),
        sectors:t("Tous les secteurs", "All sectors"),
        provider:t("FOURNISSEUR", "PROVIDER"),
        all:t("Tous", "All"),
        last:t("Les dernières données chargées restent affichées.", "The latest loaded data remains visible."),
        sync:t("Répertoire éditorial Anatole et cotations publiques potentiellement différées. Dernière synchronisation", "Anatole editorial directory and potentially delayed public quotes. Last sync"),
        pending:t("en cours", "in progress"),
        eyebrow:t("CARTE DES ETF", "ETF MAP"),
        etfs:t("ETF canadiens", "Canadian ETFs"),
        empty:t("Aucun ETF n’est disponible pour la carte.", "No ETF is available for the map."),
        legend:t("ETF affichés · couleur selon la variation · taille proportionnelle sur ordinateur.", "ETFs shown · colour reflects change · size is proportional on desktop."),
        group:t("Regroupement", "Grouping"),
        groupLabel:t("Regroupement de la carte des ETF", "ETF map grouping"),
        full:t("Vue complète", "Full view"),
        expand:t("Touchez un groupe pour l’agrandir", "Select a group to expand it"),
        exact:t("Valeurs exactes de la carte","Exact map values"),
        noCurrency:currency(),
        awaiting:t("Cotation en attente","Quote pending"),
        lag:t("différé", "delayed"),
      }}/>}
    </>}
    {view==="screen"&&data&&<section className={s.block}>
      <div className={s.head}><h2>{t("Screener de fonds","Fund screener")} · {data.total}</h2>
        {link(pathFor(search,{}),t("Réinitialiser","Reset"),false,s.textLink)}</div>
      <form action="/etf" data-filter="" className={s.fields} key={JSON.stringify(dir)}>
        {Object.entries(search).map(([k,v])=><input type="hidden" key={k} name={k} value={v}/>)}
        <label className={s.wide}>{t("Fonds, série ou code","Fund, series or code")}<input type="search" maxLength={90} name="q" defaultValue={p.q} placeholder="XIC, RBC, TDB900…"/></label>
        {([["manager",names[3],data.managers.map(m=>m.name)],["category",t("Catégorie","Category"),data.categories],
          ["currency",t("Devise","Currency"),["CAD","USD"]],["risk",t("Risque","Risk"),["low","low_medium","medium","medium_high","high"]]] as const).map(([k,title,list])=>
          <label key={k}>{title}<select name={k} defaultValue={p[k]}><option value="">{t("Tous","All")}</option>
            {list.map(value=><option key={value} value={value}>{label(value)}</option>)}</select></label>)}
        <label>{t("RFG maximal (%)","Maximum MER (%)")}<input name="max_mer" type="number" min="0" max="100" step="any" defaultValue={p.max_mer}/></label>
        <label>{t("Trier par","Sort by")}<select name="sort" defaultValue={p.sort}>
          <option value="name">{t("Nom","Name")}</option><option value="code">Code</option><option value="mer">{t("RFG croissant","MER ascending")}</option></select></label>
        <button className={s.primary}>{t("Appliquer","Apply")}</button>
      </form>
      <p>{t("Les filtres chiffrés excluent les données absentes. Les documents officiels font foi pour chaque série.","Numeric filters exclude missing values. Refer to each series’ official documents.")}</p>
      {rows.length?rows:<p role="status">{t("Aucun résultat pour ces critères.","No matches for these filters.")}</p>}
      <div className={s.actions}>{offset>0&&link(go({offset:String(Math.max(0,offset-12))}),t("← Précédent","← Previous"))}
        {offset+12<data.total&&link(go({offset:String(offset+12)}),t("Suivant →","Next →"))}</div>
    </section>}
    {view==="managers"&&data&&<section className={s.block}>
      <h2>{names[3]} · {data.managers.length}</h2>
      <p>{t("Marques et fournisseurs du répertoire partiel. Les séries sont comptées séparément.","Brands and providers in our partial directory. Each series counts separately.")}</p>
      <div className={s.cards}>{data.managers.map(m=><article key={m.name}>
        {link(pathFor(search,{manager:m.name}),m.name+" →",false,s.title)}
        <small>{m.etfs} ETF · {m.series} {t("séries","series")}</small>
      </article>)}</div></section>}
    {(view==="home"||view==="managers")&&kind==="all"&&<Suspense fallback={null}><ManagedPortfolios en={en}/></Suspense>}
    <Suspense fallback={<p role="status">{t("Préparation des données…","Preparing data…")}</p>} key={JSON.stringify(p)}>
      {view==="compare"&&<Compare state={p} selected={selected} comparison={comparison} en={en}/>}
      {view==="analysis"&&(symbol.test(code||"")?<AnalysisView state={{...p,code}} en={en}/>:
        <section className={s.block}><h2>{t("Choisissez un fonds à analyser","Choose a fund to analyze")}</h2>
          <div className={s.actions}>{selected.map(f=><span key={f.code}>{link(open(f.code),f.code)}</span>)}
            {link(pathFor(search,{}),t("Trouver un fonds","Find a fund"),false,s.primary)}</div></section>)}
    </Suspense>
  </Workspace>;
}
