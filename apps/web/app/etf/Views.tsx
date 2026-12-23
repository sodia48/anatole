import Link from "next/link";
import type { ReactNode } from "react";
import { Ask, Simulator, Threshold, HistoricalCapital } from "./Tools";
import { load, local, pathFor, type Analysis, type Field, type Fund, type Query, type Weight, type Directory, type Managed, type Curve } from "./research";
import s from "./funds.module.css";

type Props={state:Query; en:boolean};

const fieldNames:Record<Field,[string,string]>={
  nav:["VL","NAV"],mer_pct:["RFG","MER"],management_fee_pct:["Frais de gestion","Management fee"],
  risk:["Risque","Risk"],returns:["Rendements","Returns"],
  nav_history:["Historique de VL","NAV history"],calendar_returns:["Rendements civils","Calendar returns"],
};

// Dates belong to individual observations. Never date a figure from the directory entry.
export function FieldDate({fund,field,en}:{fund:Fund;field:Field;en:boolean}){
  const info=fund.coverage?.[field];
  const date=field==="nav"?fund.nav_date:field==="returns"?fund.returns_date:info?.as_of;
  if(!date)return null;
  const caption=fieldNames[field][en?1:0];
  const url=info?.source_url;
  const time=<time dateTime={date}>{date}</time>;
  return <small className={s.stamp}>
    {url?.startsWith("https://")?<a href={url} target="_blank" rel="noopener noreferrer"
      aria-label={caption+" · "+fund.code+" · "+date+" ↗"}>{time} ↗</a>:time}
    {info?.status==="stale"&&(en?" · Outdated":" · Périmé")}
  </small>;
}

export function CoveragePanel({data,en}:{data:NonNullable<Directory["coverage"]>;en:boolean}){
  const {t}=local(en);
  const fields=Object.keys(fieldNames) as Field[];
  return <details className={s.block}>
    <summary>{t("Couverture des données","Data coverage")} · {data.series} {t("séries","series")} · {data.dated} UTC</summary>
    <p>{t("Catalogue complet par devise. Les délais indicatifs de 4 jours pour la VL, 45 pour les rendements et 400 pour le risque et les frais ne garantissent pas la dernière édition.",
      "Full directory by currency. The 4-day NAV, 45-day return and 400-day risk and fee windows do not guarantee the latest edition.")}</p>
    <div className={s.coverage}>{Object.entries(data.by_currency).map(([unit,group])=>
      <table data-mobile-scroll key={unit}><caption>{unit} · {group.series} {t("séries","series")}</caption>
        <thead><tr><th scope="col">{t("Champ","Field")}</th><th scope="col">{t("État des séries","Series status")}</th></tr></thead>
        <tbody>{fields.map(k=>{
          const counts=group.fields[k];
          return counts&&<tr key={k}><th scope="row">{fieldNames[k][en?1:0]}</th><td>
            {(["available","stale","historical","not_supplied","rights_pending","unavailable"] as const).map(status=>
              counts[status]>0&&<span key={status}><b>{counts[status]} / {group.series}</b>{" "}{{
                available:t("Dans le délai","Within window"),stale:t("Périmé","Outdated"),
                historical:t("Historique","Historical"),not_supplied:t("Non fourni","Not supplied"),
                rights_pending:t("Droits non établis","Rights unconfirmed"),unavailable:t("Inaccessible","Unavailable"),
              }[status]}</span>)}
          </td></tr>;
        })}</tbody>
      </table>)}</div>
  </details>;
}

export function Gaps({fund,en}:{fund:Fund;en:boolean}){
  if(!fund.coverage)return null;
  const fields=Object.keys(fieldNames) as Field[];
  return <>{(["rights_pending","not_supplied","unavailable"] as const).map(status=>{
    const missing=fields.filter(key=>fund.coverage?.[key]?.status===status);
    if(!missing.length)return null;
    const reason=status==="unavailable"?(en?"Source unavailable":"Source inaccessible"):status==="rights_pending"?(en?"Redistribution pending approval":"Diffusion en attente d’autorisation")
      :(en?"Not supplied":"Non fourni");
    return <small key={status} className={s.stamp}>{reason} · {missing.map(key=>fieldNames[key][en?1:0]).join(", ")}</small>;
  })}</>;
}

export function Source({fund:f,en}:{fund:Fund;en:boolean}){
  const date=f.as_of?" · "+f.as_of:"";
  if(!f.source_url?.startsWith("https://")){
    const reference=f.kind==="mutual"
      ?(en?`Search for ${f.code} on ${f.manager}’s website`:`Recherchez ${f.code} sur le site de ${f.manager}`)
      :f.source_name||f.manager;
    return <small>{reference}{date}</small>;
  }
  const label=f.document_only?(en?"Fund document":"Document du fonds")+" · "+f.code
    :f.source_name||(en?"Official source":"Source officielle");
  return <a className={s.textLink} href={f.source_url} target="_blank" rel="noopener noreferrer">
    {label}{date} ↗</a>;
}

function Parameters({state:p,en,pair=false}:Props&{pair?:boolean}){
  const {t}=local(en);
  return <form data-filter="" action="/etf" className={s.fields}>
    {Object.entries(p).filter(([k])=>!["window","other","rate"].includes(k)).map(([k,v])=>
      <input key={k} type="hidden" name={k} value={v}/>)}
    <label>{t("Période","Period")}<select name="window" defaultValue={p.window||"1y"}>
      {["ytd","1mo","3mo","6mo","1y","3y","5y","10y","max"].map((v,i)=><option key={v} value={v}>
        {[t("Depuis janvier (YTD)","Year to date"),t("1 mois","1 month"),t("3 mois","3 months"),t("6 mois","6 months"),
          t("1 an","1 year"),t("3 ans","3 years"),t("5 ans","5 years"),t("10 ans","10 years"),"MAX"][i]}</option>)}
    </select></label>
    {pair&&<>
      <label>{t("Fonds de référence (code)","Reference fund (code)")}<input name="other" maxLength={15} defaultValue={p.other} placeholder="XIC"/></label>
      <label>{t("Hypothèse sans risque (%/an)","Risk-free assumption (%/yr)")}<input name="rate" min="-10" max="100" type="number" step="any" defaultValue={p.rate}/></label>
    </>}
    <button className={s.action}>{t("Appliquer","Apply")}</button>
  </form>;
}

export function loadComparison(state:Query){
  return state.selected ? load<{items:Fund[];curves?:Curve[];stale?:boolean}>("/compare",{
    selected:state.selected, window:state.window||"1y",
  }) : null;
}

export async function Compare({state:p,en,selected,comparison=loadComparison(p)}:Props&{
  selected:Fund[]; comparison?:ReturnType<typeof loadComparison>;
}){
  const {t,pct,number,label,nd}=local(en);
  const result=await comparison;
  const items=result?.items??selected.map((f):Fund=>f.kind==="etf"?f:{
    kind:f.kind, code:f.code, series:f.series, name:f.name, manager:f.manager, currency:f.currency,
    category:f.category, source_url:f.source_url, document_only:true,
  });
  const mutual=items.some(r=>r.kind==="mutual");
  const anyETF=items.some(r=>r.kind==="etf");
  const dated=(r:Fund,k:Field,v:string)=><>{v}{v!==nd&&<FieldDate fund={r} field={k} en={en}/>}</>;
  const nonComparable=items.filter(f=>f.published_return==null&&Object.keys(f.returns||{}).length);
  const rows:[string,(f:Fund)=>ReactNode,boolean?][]=[
    [t("Gestionnaire","Manager"),r=>r.manager],
    [t("Série","Series"),r=>r.series||"ETF"],
    [t("Devise","Currency"),r=>r.currency],
    [t("Catégorie","Category"),r=>label(r.category)],
    [t("Variation du cours ETF","ETF price change"),r=>pct(r.price_change)+(r.start?" · "+r.start+" – "+r.end:""),anyETF],
    [t("VL par part","NAV per unit"),r=>dated(r,"nav",number(r.nav,r.currency)),mutual],
    [t("Variation de la VL","NAV change"),r=>pct(r.nav_change)+(r.start&&r.nav_change!=null?" · "+r.start+" – "+r.end:""),mutual],
    [t("Variation annualisée hors distributions","Annualized change excluding distributions"),r=>pct(r.annualized_change)],
    [t("RFG","MER"),r=>dated(r,"mer_pct",pct(r.mer_pct))],
    [t("Frais de gestion","Management fee"),r=>dated(r,"management_fee_pct",pct(r.management_fee_pct))],
    [t("Minimum initial","Initial minimum"),r=>number(r.minimum,r.currency)],
    [t("Risque publié","Reported risk"),r=>dated(r,"risk",label(r.risk))],
    [t("Rendement net publié","Published net return"),r=>dated(r,"returns",pct(r.published_return)),mutual],
    [t("Rendement total cumulé","Cumulative total return"),r=>pct(r.published_cumulative),mutual],
    [t("Actif du fonds","Fund assets"),r=>number(r.assets,r.currency)+(r.assets_date?" · "+r.assets_date:"")],
    [t("Principales positions","Top holdings"),r=>r.holdings?.length?[r.holdings_date,...r.holdings.map(h=>h.name+" "+pct(h.weight_pct))].join(" · "):nd,mutual],
    [t("Années civiles · rendement total net","Calendar years · net total return"),r=>r.kind==="mutual"?annual(r,pct,nd):"—",mutual],
    [t("Années civiles · cours ETF hors distributions","Calendar years · ETF price excluding distributions"),r=>r.kind==="etf"?annual(r,pct,nd):"—",anyETF],
    [t("Distributions","Distributions"),r=>label(r.distributions)],
    [t("Indice","Benchmark"),r=>r.benchmark||nd],
    [t("Conditions","Terms"),r=>(en?r.conditions_en:r.conditions_fr)||nd],
  ];
  return <section className={s.block}>
    <div className={s.head}><h2>{t("Comparer","Compare")} · {items.length}/5</h2>
      {items.length<5&&<Link className={s.primary} href={pathFor(p,{view:"screen"})} prefetch={false}>{t("Ajouter un fonds","Add a fund")}</Link>}</div>
    {items.length>0?<><Parameters state={p} en={en}/>
      <p>{t("Les rendements nets incluent les frais du fonds et le réinvestissement des distributions. Sur plusieurs années, ils sont annualisés. La variation du cours ETF est cumulative, hors distributions.","Net returns include fund expenses and reinvested distributions. Multi-year net returns are annualized. ETF price changes are cumulative and exclude distributions.")}</p>
      <p>{t("Une date ou une devise différente rend les rendements non comparables. N/D indique une base incompatible ou une donnée absente.","Returns require matching dates and currencies. N/A indicates incompatible or unavailable data.")}</p>
      {items.some(f=>f.document_only)&&<p className={s.notice}>{t("Fiches documentaires uniquement pour","Official documents only for")} {items.filter(f=>f.document_only).map(f=>f.code).join(", ")}. {t("Les chiffres sans autorisation de diffusion restent N/D. Consultez la source de chaque série.","Figures not cleared for redistribution are N/A. Check each series’ official source.")}</p>}
      {result?.stale&&<p role="status">{t("Données des fonds communs inaccessibles.","Mutual fund data unavailable.")}</p>}
      {result&&<Histories curves={result.curves} en={en}/>}
      {!result&&<p role="status">{t("Historique indisponible.","History unavailable.")}</p>}
      {!!nonComparable.length&&<details>
        <summary>{t("Rendements publiés hors comparaison","Published returns outside the comparison")}</summary>
        <p>{t("La période, la date ou la devise ne concorde pas pour toutes les séries.","Periods, dates or currencies do not match for all series.")}</p>
        {nonComparable.map(f=><div key={f.code}><b>{f.code} · {f.currency}</b>
          <FieldDate fund={f} field="returns" en={en}/><Returns fund={f} en={en}/></div>)}
      </details>}
      <div className={s.table} tabIndex={0} role="region" aria-label={t("Tableau comparatif","Comparison table")}>
      <table data-mobile-scroll><thead><tr><th scope="col">{t("Indicateur","Metric")}</th>
        {items.map((r,i)=><th scope="col" key={r.code}>
          <Link prefetch={false} className={s.textLink} href={pathFor(p,{view:"analysis",code:r.code,other:items[i?0:1]?.code||""})}>{r.code} ↗</Link>
          <div>{r.name}</div>
          <Link className={s.choice} prefetch={false} scroll={false} href={pathFor(p,{selected:items.filter(f=>f.code!==r.code).map(f=>f.code).join(",")})}>{t("Retirer","Remove")}</Link>
        </th>)}</tr></thead><tbody>
          <tr><th scope="row">Source</th>{items.map(f=><td key={f.code}><Source fund={f} en={en}/><Gaps fund={f} en={en}/></td>)}</tr>
          {rows.filter(([, ,visible])=>visible!==false).map(([key,render])=><tr key={key}><th scope="row">{key}</th>{items.map(f=><td key={f.code}>{render(f)}</td>)}</tr>)}
        </tbody></table></div></>:<p>{t("Sélectionnez jusqu’à cinq séries ou ETF dans le screener.","Select up to five series or ETFs from the screener.")}</p>}
  </section>;
}

function annual(f:Fund,pct:(v:number)=>string,nd:string){
  return Object.entries(f.calendar_returns||{}).map(([yr,v])=>yr+" · "+pct(v)).join(" / ")||nd;
}

function Returns({fund,en}:{fund:Fund;en:boolean}){
  const {t,pct}=local(en);
  if(!Object.keys(fund.returns||{}).length)return null;
  return <div className={s.values}>{Object.entries(fund.returns||{}).map(([k,v])=>
    <span key={k}>{k==="ytd"?"YTD":k.replace("y",t(k==="1y"?" an":" ans","y"))}<strong>{pct(v)}</strong></span>)}</div>;
}

function Breakdown({rows,title,nd}:{rows?:Weight[];title:string;nd:string}){
  return <div><h3>{title}</h3>{rows?.length?rows.map((r,i)=><div key={i} className={s.weight}>
    <span>{r.name}</span><b>{r.weight_pct.toFixed(2)} %</b>
    <meter min={0} max={100} value={r.weight_pct} aria-label={r.name}/>
  </div>):nd}</div>;
}

export async function AnalysisView({state:p,en}:Props){
  const {t,label,number,pct,locale,nd}=local(en);
  const query:Query={window:p.window||"1y"};
  if(p.other)query.other=p.other.trim().toUpperCase();
  if(p.rate)query.rate=p.rate;
  const data=await load<Analysis>("/"+p.code+"/analysis",query);
  if(!data)return <section className={s.block} role="alert">
    <h2>{t("Analyse indisponible","Analysis unavailable")}</h2>
    <p>{t("Vérifiez les codes et les paramètres ou réessayez plus tard.","Check codes and inputs or try again later.")}</p>
    <Parameters en={en} state={p} pair/>
    <Link className={s.textLink} href={pathFor(p,{view:"screen"})}>{t("Retour au screener","Back to screener")}</Link>
  </section>;
  const {fund:f,metrics:m,points,overlap:o}=data;
  const etf=f.kind==="etf", code=f.code;
  const selected=(p.selected||"").split(",").filter(Boolean);
  const last=points.at(-1);
  const fields=(rows:[string,string,Field?][])=> <div className={s.values}>{rows.map(([k,v,key])=>
    <span key={k}>{k}<strong>{v}</strong>{key&&v!==nd&&<FieldDate fund={f} field={key} en={en}/>}</span>)}</div>;
  const fee=t("RFG (%)","MER (%)");
  const show=(v?:string)=>v||nd;
  const stale=f.stale;
  const value=etf?last?.value:f.nav;
  return <>
    <section className={s.block}>
      <div className={s.head}><div><small>{f.manager} · {code} · {f.series?t("Série ","Series ")+f.series:"ETF"} · {f.currency}</small>
        <h2>{f.name}</h2><p>{label(f.category)}</p></div>
        <div className={s.actions}>
          <Ask code={code} etf={etf} label={t("Demander à Anatole","Ask Anatole")}/>
          {etf&&<Link prefetch={false} className={s.action} href={"/etf/"+code}>{t("Fiche ETF ↗","ETF details ↗")}</Link>}
          {(selected.length<5||selected.includes(code))&&<Link className={s.primary} prefetch={false}
            href={pathFor(p,{view:"compare",selected:[...new Set([...selected,code])].join(",")})}>{t("Comparer","Compare")}</Link>}
        </div></div>
      {stale&&!etf&&<p role="status">{t("Données de la série inaccessibles.","Series data unavailable.")}</p>}
      {stale&&etf&&<p className={s.notice}>{t("Données historiques conservées. Vérifiez les dates avant utilisation.","Historical observations retained. Check dates before use.")}</p>}
      {fields([[etf?t("Dernière clôture","Last close"):t("Valeur liquidative","NAV"),number(value,f.currency),etf?undefined:"nav"],
        ...(etf?[[t("Valorisation","Valuation date"),show(last?.date)] as [string,string]]:[]),
        [t("RFG","MER"),pct(f.mer_pct),"mer_pct"],
        [t("Frais de gestion","Management fee"),pct(f.management_fee_pct),"management_fee_pct"],
        [t("Risque publié","Published risk"),label(f.risk),"risk"]])}
      <p>{t("Les frais de gestion sont compris dans le RFG. Les dates concernent chaque mesure.","Management fees are included in the MER. Dates apply to each measure.")}</p>
      <div><Source fund={f} en={en}/><Gaps fund={f} en={en}/></div>
      <details><summary>{t("Conditions, actif et distributions","Terms, assets and distributions")}</summary>
        {fields([[t("Minimum initial","Initial minimum"),number(f.minimum,f.currency)],[t("Actif du fonds","Fund assets"),number(f.assets,f.currency)],
          [t("Actif au","Assets as of"),show(f.assets_date)],["Distributions",label(f.distributions)],[t("Indice","Benchmark"),show(f.benchmark)]])}
        <p>{show(en?f.conditions_en:f.conditions_fr)}</p>
      </details>
      {!!f.siblings?.length&&<div className={s.actions}><b>{t("Autres séries","Other series")}</b>
        {f.siblings.filter(x=>x.code!==code).map(x=>{
          const group=[...new Set([...selected,code,x.code])];
          return group.length>5?<span key={x.code}>{x.code} · {t("Retirez un fonds pour comparer","Remove a fund to compare")}</span>:
            <Link prefetch={false} className={s.choice} key={x.code}
              href={pathFor(p,{view:"compare",selected:group.join(",")})}>{t("Comparer avec","Compare with")} {x.code} · {x.series} · {x.currency}</Link>;
        })}</div>}
    </section>
    <section className={s.block}><h2>{t("Historique et risque","History and risk")}</h2>
      <Parameters state={p} en={en} pair/>
      <p>{f.basis==="total_return"?t("Rendement total","Total return"):etf?t("Clôtures de marché hors distributions","Market closes excluding distributions"):t("Valeurs liquidatives par part hors distributions","Unit NAV excluding distributions")} · {number(points.length)} {t("observations","observations")} · {f.history_source||f.manager}</p>
      <Histories curves={data.curves} en={en}/>
      {points.length>1&&<p>{points[0].date} · {number(points[0].value,f.currency)} → {last?.date} · {number(last?.value,f.currency)}</p>}
      {etf&&!!Object.keys(f.calendar_returns||{}).length&&<div className={s.values}>
        {Object.entries(f.calendar_returns||{}).map(([year,v])=><span key={year}>{year}<strong>{pct(v)}</strong></span>)}
      </div>}
      {fields([[t("Variation cumulée","Cumulative change"),pct(m.return_pct)],[t("Variation annualisée","Annualized change"),pct(m.annualized_return_pct)],[t("Volatilité annuelle","Annual volatility"),pct(m.volatility_pct)],
        [t("Repli maximal","Maximum drawdown"),pct(m.max_drawdown_pct)],["Sharpe",number(m.sharpe)],["Sortino",number(m.sortino)]])}
      {data.benchmark&&<>
        <h3>{t("Référence","Reference")} · {data.benchmark}</h3>
        {fields([[t("Bêta","Beta"),number(m.beta)],["Alpha",pct(m.alpha_pct)],[t("Corrélation","Correlation"),number(m.correlation)],
          [t("Covariance annualisée","Annualized covariance"),number(m.covariance)],[t("Chevauchement observé","Observed overlap"),pct(o?.overlap_pct)]])}
        <p>{m.benchmark_start_date?m.benchmark_start_date+" – "+m.benchmark_end_date:t("Séries non alignées ou insuffisantes.","Insufficient or incompatible time series.")}</p>
        {o?.overlap_pct!=null?<><p>{t("Poids couverts","Weights covered")} · {pct(o.left_coverage_pct)} / {pct(o.right_coverage_pct)}. {o.partial?t("Chevauchement partiel, sans extrapolation.","Partial overlap without extrapolation."):""}</p>
          {o.common?.length>0&&<Breakdown title={t("Positions communes","Common holdings")} nd={nd} rows={o.common}/>}</>:
          <p>{t("Seules les positions vérifiables à la même date sont comparables.","Holdings must have the same verified date.")}</p>}
      </>}
      <details><summary>{t("Méthode et limites","Method and limits")}</summary>
        <p>{t("Les ratios exigent au moins 60 variations quotidiennes, 52 hebdomadaires ou 36 mensuelles. Le taux sans risque est une hypothèse explicite pour Sharpe, Sortino et alpha. Une comparaison nécessite la même devise et la même base.","Ratios require at least 60 daily, 52 weekly or 36 monthly returns. Sharpe, Sortino and alpha require an explicit risk-free rate. Comparisons require matching currency and basis.")}</p>
      </details>
      {!etf&&<><h3>{t("Rendements nets publiés","Published net returns")}</h3>
        {!Object.keys(f.returns||{}).length&&!Object.keys(f.calendar_returns||{}).length?<p>{nd}</p>:<>
          <FieldDate fund={f} field="returns" en={en}/>
          <p>{t("Distributions réinvesties. Périodes de plus d’un an annualisées. Aucune seconde déduction du RFG.","Distributions reinvested. Annualized beyond one year. No further MER deduction.")}</p>
          <Returns fund={f} en={en}/>
          <div className={s.values}>{Object.entries(f.calendar_returns||{}).map(([k,v])=><span key={k}>{k}<strong>{pct(v)}</strong></span>)}</div>
        </>}</>}
    </section>
    <section className={s.block}>
      <h2>{t("Composition publiée","Published portfolio")} · {show(f.holdings_date)}</h2>
      <p>{t("Les extraits de portefeuille peuvent être partiels. Les poids ne sont pas ramenés à 100 %.","Portfolio excerpts can be partial. Weights are not rescaled to 100%.")}</p>
      {f.composition_source&&<p>{f.composition_source}</p>}
      <div className={s.columns}><Breakdown title={t("Positions","Holdings")} rows={f.holdings} nd={nd}/>
        <Breakdown title={t("Secteurs","Sectors")} rows={f.sectors} nd={nd}/>
        <Breakdown title={t("Géographie","Geography")} rows={f.geography} nd={nd}/></div>
    </section>
    <section className={s.block}><h2>{t("Impact des frais","Fee impact")}</h2>
      <p>{t("Simulation locale à rendement brut constant. Le RFG est appliqué une fois par an au solde après croissance, hors fiscalité et versements. N’utilisez pas un rendement net publié.","Local scenario with constant gross growth. MER applied once a year after growth. No taxes or contributions. Do not enter a published net return.")}</p>
      <Simulator key={code+"-"+f.mer_pct+"-"+f.coverage?.mer_pct?.status} locale={locale} currency={f.currency}
        fee={f.coverage?.mer_pct?.status==="available"?f.mer_pct:undefined} labels={{
        amount:t("Montant initial","Initial amount")+" · "+f.currency,growth:t("Rendement brut (%)","Gross return (%)"),fee,
        years:t("Années (1–60)","Years (1–60)"),gross:t("Sans frais","Without fees"),net:t("Après frais","After fees"),
        impact:t("Écart cumulé","Compounded difference"),invalid:t("Saisissez des hypothèses valides.","Enter valid assumptions.")}}/>
    </section>
    <section className={s.block}><h2>{t("Alertes locales","Local alerts")}</h2>
      <p>{t("Seuils conservés sur cet appareil et vérifiés à chaque ouverture de cette fiche. Aucune notification en arrière-plan.","Thresholds stay on this device and are checked when this page opens. No background notifications.")}</p>
      {([["value",etf?t("Clôture","Close"):t("VL","NAV"),stale||(!etf&&f.coverage?.nav?.status!=="available")?undefined:value],
        ["mer",fee,f.coverage?.mer_pct?.status==="available"?f.mer_pct:undefined]] as const).map(([key,field,value])=>
        <Threshold key={code+key} field={key} value={value} code={code} labels={[field+" ≥",t("Enregistrer","Save"),t("Retirer","Remove"),
          t("Stockage indisponible","Storage unavailable"),t("En attente d’une valeur","Awaiting data"),t("Seuil atteint","Threshold met"),t("Sous le seuil","Below threshold")]}/>)}
    </section>
  </>;
}

const palette=["#158ce5","#c7751a","#169c85","#a36dde","#cd637b"];

function Histories({curves,en}:{curves?:Curve[];en:boolean}){
  const {t,pct,locale}=local(en);
  const observed=curves?.filter(c=>c.dates.length>=2&&Object.keys(c.lines).length>0&&
    Object.values(c.lines).every(line=>line.length===c.dates.length&&line.every(Number.isFinite)));
  if(!observed?.length)return <p>{t("Pas d’historique comparable pour cette période. Essayez MAX ou consultez la source.","No comparable observations for this period. Try MAX or check the source.")}</p>;
  return <>{observed.map(c=>{
    const values=Object.values(c.lines).flat();
    const low=Math.min(...values),high=Math.max(...values),span=high-low||1;
    const y=(v:number)=>145-(v-low)/span*138;
    const annual=c.basis==="calendar_total";
    const title=annual?t("Années civiles · distributions réinvesties","Calendar years · distributions reinvested"):
      c.basis==="nav"?t("VL hors distributions","NAV excluding distributions"):
      c.basis==="total_return"?t("Rendement total","Total return"):t("Cours hors distributions","Prices excluding distributions");
    return <div key={c.basis+c.currency+Object.keys(c.lines).join(",")} className={s.history}>
      <div className={s.head}><h3>{title}</h3><small>{c.dates[0]} → {c.dates.at(-1)} · {c.observations} {annual?t("an(s)","year(s)"):t("observations","observations")}</small></div>
      {c.partial&&<p className={s.notice}>{t("Période partielle. Les résultats portent uniquement sur les dates affichées.","Partial period. Results cover only the dates shown.")}</p>}
      <p>{annual?t("Capitalisation aux fins d’années publiées uniquement, distributions réinvesties. Aucun point quotidien déduit.","Compounded only at published year ends with reinvested distributions. No daily values inferred."):
        t("Variation sur les dates observées, sans conversion de devise. La période effective peut être plus courte que la fenêtre demandée.","Change on observed dates without currency conversion. Actual coverage may be shorter than requested.")}</p>
      <HistoricalCapital dates={c.dates} lines={c.lines} locale={locale} currency={c.currency} colors={palette}
        label={t("Capital simulé","Simulated capital")} dateLabel={t("Date observée","Observation date")}>
        <svg role="img" aria-label={title} viewBox="0 0 800 150" preserveAspectRatio="none">
          <line x1={0} x2={800} y1={y(1)} y2={y(1)} stroke="currentColor" strokeDasharray="4 5" opacity=".5"/>
          {Object.entries(c.lines).map(([code,line],index)=><polyline key={code}
            points={line.map((r,i)=>[Math.round(800*i/(line.length-1)),Number(y(r).toFixed(1))].join(",")).join(" ")}
            fill="none" stroke={palette[index]} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>)}
        </svg>
      </HistoricalCapital>
      {Object.entries(c.references||{}).map(([name,ref])=>
        <small key={name}>{ref.kind==="etf"?"ETF":t("Indice","Benchmark")} · {name} · {ref.source_url?.startsWith("https://")
          ?<a className={s.textLink} href={ref.source_url} target="_blank" rel="noopener noreferrer">{ref.source_name||"Source"} ↗</a>
          :ref.source_name||t("Voir la source du fonds","See fund source")}</small>)}
      <small>{t("Amplitude affichée","Displayed range")} · {pct((low-1)*100)} — {pct((high-1)*100)}. {t("Sans versement, fiscalité ni seconde déduction de frais.","No deposits, taxes or additional fee deduction.")}</small>
    </div>;
  })}</>;
}

export async function ManagedPortfolios({en}:{en:boolean}){
  const {t}=local(en);
  const response=await load<{items:Managed[]}>("/managed",{});
  return <section className={s.block}>
    <h2>{t("Portefeuilles gérés","Managed portfolios")} · Wealthsimple</h2>
    <p>{t("Ces mandats de gestion sont distincts des ETF cotés et des fonds communs. Le tarif du service dépend du compte et le RFG des placements dépend de la composition.","These accounts are separate from listed ETFs and mutual funds. The service fee depends on your account and the underlying MER depends on the allocation.")}</p>
    <div className={s.cards}>{response?.items.map(r=><article key={r.name_en}>
      <small>Wealthsimple · {r.verified_at}</small>
      <h3>{en?r.name_en:r.name_fr}</h3>
      <p>{en?r.conditions_en:r.conditions_fr}</p>
      <details><summary>{t("Service et frais des fonds","Service and fund costs")}</summary>
        <p><b>{t("Gestion du compte","Account management")}</b> · {en?r.service_fee_en:r.service_fee_fr}</p>
        <p><b>{t("RFG sous-jacent","Underlying MER")}</b> · {en?r.underlying_mer_en:r.underlying_mer_fr}</p>
      </details>
      <div className={s.actions}>{[[en?r.source_url:r.source_url_fr,t("Mandat","Portfolio")],[en?r.fees_url:r.fees_url_fr,t("Frais","Costs")]].map(([url,label])=>
        <a key={label} className={s.textLink} href={url} rel="noopener noreferrer" target="_blank">{label} ↗</a>)}</div>
    </article>)??<p>{t("Détails indisponibles.","Details currently unavailable.")}</p>}</div>
  </section>;
}
