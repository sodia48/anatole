import { Suspense, type ReactNode } from "react";
import "./ratewatch.css";

type Query = { meeting?:string; detail?:string };
type Event = {date:string; at:string; url:string; report:boolean; phase:string; source:string};
type Direction = "cut" | "hold" | "hike";
type Vector = (number|null)[];
type Forecast = {provider:string; published:string; observed:string; expires:string; url:string; method:string;
  meeting:string; p?:Vector; bounds?:number[]; prior?:number; rate?:number; move?:number; direction?:Direction;
  previous?:Direction; withdrawn?:boolean; assumptions?:string; version:number};
type Metric = {metric:string; lag:number; n:number; total:number; value:number; provider:string; rank?:number};
type Change = {changed:boolean; delta:Vector|null; observed:string|null};
type Data = {
  surprises:{provider:string;surprise:number}[]; target:number|null; checked?:string; freshness:string; upcoming:Event[]; meeting:Event|null; minimum:number; start:string;
  last?:{date:string; old:number; rate:number; change_bps:number; direction:Direction; url:string; effective:string};
  panel:{n:number; probability_count:number; counts:number[]; shares:Vector|null; mean:Vector|null;
    leaders:Direction[]; market_leaders:Direction[]; rows:Forecast[]; history:Forecast[]; market:Forecast|null;
    missing:{provider:string;status:string}[]; as_of:string};
  survey:{quarter:number; year:string; published:string; url:string; values:Record<string,number[]>};
  trajectory:{date:string; rate:number|null; method:string|null}[];
  changes:Record<string,Record<string,Change>>; sources:Record<string,string>;
  track:{records:{provider:string; observed:string; meeting:string; lag:number; vote?:Direction; outcome:Direction;
    expected?:number;actual:number; surprise?:number;url:string}[]; metrics:Metric[]};
};
const url="/taux-obligations/marches?view=decisions";
const policy="https://www.bankofcanada.ca/core-functions/monetary-policy/key-interest-rate/";
const t=(fr:ReactNode,en:ReactNode)=><><span lang="fr-CA" className="el-fr">{fr}</span><span lang="en-CA" className="el-en">{en}</span></>;
const signs={cut:t("Baisse","Cut"),hold:t("Maintien","Hold"),hike:t("Hausse","Hike")};
const directions=Object.keys(signs) as Direction[];
const none=t("Indisponible","Unavailable");
const low=t("Couverture insuffisante","Insufficient coverage");
const next=t("Prochaine annonce","Next announcement");
const names={market:t("Marché","Market"),shares:t("Part des institutions","Share of institutions"),mean:t("Probabilités moyennes","Mean probabilities")};
const num=(n:number|null|undefined,d=2,unit=" %")=>{
  if(n==null||!Number.isFinite(n)) return "—";
  const fmt=(language:string)=>n.toLocaleString(language+"-CA",{maximumFractionDigits:d,minimumFractionDigits:unit===" %"&&d===2?2:0});
  return t(fmt("fr")+unit,fmt("en")+(unit===" %"?"%":unit));
};
const bp=(n?:number|null)=>n==null?"—":<>{n>0?"+":""}{num(n,2,"")}{t(" pb"," bp")}</>;
function stamp(value:string,brief=false) {
  const isDay=value.length===10;
  const date=new Date(value+(isDay?"T12:00:00Z":""));
  const fmt=(lang:string)=>date.toLocaleString(lang+"-CA",{timeZone:"America/Toronto",
    day:"numeric",month:brief?"short":"long",year:brief?undefined:"numeric",
    ...(!isDay&&!brief?{hour:"numeric",minute:"2-digit",timeZoneName:"short"} as const:{})});
  return <time dateTime={value}>{t(fmt("fr"),fmt("en"))}</time>;
}
function headline(choices:Direction[]){
  return choices.length>1?t("Avis partagés","Split views"):choices.length?signs[choices[0]]:low;
}
function Survey({data}:{data:Data}) {
  const s=data.survey, m=data.meeting!.date.slice(0,7);
  const quarter=Math.ceil(Number(m.slice(5))/3);
  const monthly=s.values[m];
  const row=monthly??s.values[m.slice(0,4)+"-Q"+quarter];
  return <section className="rw-survey">
    <div><h3>{t("Enquête de la Banque du Canada","Bank of Canada survey")}</h3>
    <small><a href={s.url}>{t("T","Q")}{s.quarter} {s.year} · {stamp(s.published)}</a>
    {row&&<> · {row[3]} {t("réponses","responses")}</>}</small></div>
    {row?<div className="rw-trio">{[t("25ᵉ centile","25th percentile"),t("Médiane","Median"),t("75ᵉ centile","75th percentile")].map((name,i)=>
      <div key={i}><small>{name}</small><strong>{num(row[i])}</strong></div>)}</div>:<p>{t("Aucune donnée mensuelle pour cette date.","No monthly estimate for this date.")}</p>}
    <small>{row&&!monthly?<>{t("T","Q")}{quarter} {m.slice(0,4)} · {t("Horizon trimestriel uniquement. Aucune estimation pour le mois ou la décision.","Quarterly horizon only. No estimate for the month or meeting.")}</>:t("Taux cible prévu pour le mois sélectionné. Cette enquête trimestrielle est indépendante des votes et des probabilités.","Target rate expected for the selected month. This quarterly survey is separate from votes and probabilities.")}</small>
  </section>;
}
function Matrix({data}:{data:Data}){
  const a=data.panel, market=a.market;
  const rows = [["market",market?.p],["shares",a.shares],["mean",a.mean]] as const;
  return <section className="rw-box">
    <div className="rw-row"><h3>{t("Scénarios de décision","Decision scenarios")}</h3>
      <small>{a.rows.length? <>{t("Institutions couvertes","Institutions covered")} · {a.rows.length}</>:t("Aucune institution admissible","No eligible institutions")}</small></div>
    <div className="rw-grid" role="table" aria-label="RateWatch">
      <div role="row"><b role="columnheader">{t("Mesure","Measure")}</b>{directions.map(k=><b key={k} role="columnheader">{signs[k]}</b>)}</div>
      {rows.map(([key,values])=><div role="row" key={key}><span role="rowheader">{names[key]}
        <small>{key==="market"?market?.method.toUpperCase()??t("Aucun flux autorisé","No licensed feed"):
          key==="shares"?a.n+" "+(a.n===1?"vote":"votes"):a.probability_count+" distributions"}</small></span>
        {values?values.map((value,i)=><span role="cell" key={i}><strong>{value===null?t("Exclu","Excluded"):num(value,1)}</strong>
          {key==="shares"&&<small>{a.counts[i]} / {a.n}</small>}
          {value!==null&&key==="market"&&market?.bounds&&<small>{bp(market.bounds.find(x=>Math.sign(x)===i-1))}</small>}
        </span>):<span className="rw-empty" role="cell" aria-colspan={3}>{key==="market"?none:low}</span>}</div>)}
    </div>
    {market&&<p><a href={market.url}>{market.provider}</a> · {stamp(market.observed)} · {bp(market.move)} · {num(market.rate)} · {market.assumptions}
      {market.p&&market.bounds&&market.prior!=null&&<> · {t("Taux conditionnels","Conditional rates")} {market.bounds.map(x=>num(market.prior!+x/100)).map((x,i)=><span key={i}> {x}</span>)}</>}</p>}
    {a.leaders.length===1&&a.market_leaders.length===1&&a.leaders[0]!==a.market_leaders[0]&&<p>{t("Divergence marché / institutions","Market / panel divergence")} · {headline(a.market_leaders)} / {headline(a.leaders)}</p>}
    {a.rows.length>0&&<div className="rw-table"><table data-mobile-scroll=""><thead><tr><th>Source</th><th>{t("Avis","Call")}</th><th>{t("Taux","Rate")}</th><th>{t("Variation","Move")}</th><th>{t("Baisse / maintien / hausse","Cut / hold / hike")}</th><th>{t("Avis précédent","Previous call")}</th><th>{t("Expiration","Expiry")}</th></tr></thead>
      <tbody>{a.rows.map(x=><tr key={x.provider}><th><a href={x.url}>{data.sources?.[x.provider]??x.provider}</a><br/>{stamp(x.published)}</th>
        <td>{x.direction?signs[x.direction]:"—"}</td><td>{num(x.rate)}</td><td>{bp(x.move)}</td><td>{x.p?.map((n,i)=><span key={i}> {num(n,1)} </span>)??"—"}</td>
        <td>{x.previous?signs[x.previous]:"—"}</td><td>{stamp(x.expires)}</td></tr>)}</tbody></table></div>}
    {a.missing.map(x=><small key={x.provider}>{x.provider} · {x.status==="withdrawn"?t("Retrait","Withdrawn"):x.status==="expired"?t("Périmé","Expired"):t("Conflit","Conflict")}</small>)}
    <div className="rw-row"><small>{t("Modèle Anatole · échantillon insuffisant","Anatole model · insufficient sample")}</small>
      <a href="https://www.m-x.ca/en/trading/tools/canadian-interest-rate-expectations">{t("Voir la Bourse de Montréal","View Montréal Exchange")} ↗</a></div>
  </section>;
}
function Method({data}:{data:Data}){
  return <details className="rw-box"><summary>{t("Méthode, couverture et sources","Method, coverage and sources")}</summary>
    <p>{t("Seuil par mesure","Minimum for each measure")} · {data.minimum} {t("institutions indépendantes. Une voix par institution et par réunion. Les votes sont des avis directionnels. Seules les distributions complètes totalisant 100 % entrent dans la moyenne, à poids égal.","independent institutions. One vote per institution and meeting. Votes represent directions. Only complete distributions adding up to 100% enter the equally weighted mean.")}</p>
    <p>{t("Les prévisions vérifiées sont saisies après revue des droits. L’arrêté intervient à l’heure prévue ou dès la publication si elle est anticipée. Un retard ne signifie pas un maintien.","Verified forecasts are entered after a rights review. The cutoff is the scheduled time or actual release if earlier. A delay does not imply a hold.")}</p>
    <p>{t("Le marché exige une cotation CORRA autorisée et ajustée. Deux issues adjacentes documentées sont nécessaires pour convertir un mouvement moyen en probabilités. La troisième issue est alors exclue par hypothèse.","Market estimates require licensed, adjusted CORRA pricing. A mean move can yield probabilities only under two documented adjacent outcomes. The third outcome is excluded by assumption.")}</p>
    <p>{t("Heure de Toronto. Dernière vérification du calendrier","Toronto time. Calendar last checked")} · {data.checked?stamp(data.checked):none} · {t("Arrêté","As of")} {stamp(data.panel.as_of)}</p>
    <p>{t("Recherche économique externe, hors panel","External research, outside the panel")} · <a href="https://economics.td.com/ca-weekly-bottom-line">TD ↗</a> · <a href="https://www.scotiabank.com/content/dam/scotiabank/sub-brands/scotiabank-economics/english/documents/the-global-week-ahead/globalweekahead20261218.pdf">Scotia (PDF) ↗</a></p>
    <a href={policy}>{t("Source gratuite · Banque du Canada, présentation adaptée","Free source · Bank of Canada, adapted presentation")}</a> · <a href="https://www.bluegamma.io/central-banks/central-bank-interest-rate-forecasts/the-bank-of-canada-interest-rate-forecast">BlueGamma ↗</a>
  </details>;
}
function PathChart({data}:{data:Data}) {
  const rows=data.trajectory.map(e=>({...e,v:data.survey.values[e.date.slice(0,7)]}));
  const known=rows.flatMap(r=>[r.rate,...(r.v?.slice(0,3)??[])]).filter((n):n is number=>n!=null);
  if(!known.length) return <p>{none}</p>;
  const lo=Math.floor(Math.min(...known)*4-1)/4,hi=Math.ceil(Math.max(...known)*4+1)/4;
  const x=(i:number)=>65+485*i/Math.max(1,rows.length-1),y=(v:number)=>22+154*(hi-v)/(hi-lo);
  return <>
    <p>{t("Taux cible par date (%) · niveau attendu, distinct du mouvement de la décision. Les traits verticaux relient les 25ᵉ et 75ᵉ centiles de l’enquête.","Target rate by date (%) · expected level, separate from the decision move. Vertical lines span the survey’s 25th and 75th percentiles.")}</p>
    <div className="rw-table" tabIndex={0} role="region" aria-label="RateWatch">
      <svg aria-hidden="true" viewBox="0 0 585 216" className="rw-chart">
        {[lo,(lo+hi)/2,hi].map(n=><g key={n}><line x1="55" y1={y(n)} x2="570" y2={y(n)} stroke="currentColor" opacity=".18"/><text x="47" textAnchor="end" y={y(n)+4}>{n.toFixed(2)}%</text></g>)}
        {rows.map((s,i)=><g key={s.date}>
          <text x={x(i)} y="200" textAnchor="middle">{s.date.slice(2,7)}</text>
          {s.v&&<><line x1={x(i)} x2={x(i)} y1={y(s.v[0])} y2={y(s.v[2])} stroke="currentColor" strokeWidth="3" opacity=".5"/>
            <circle cx={x(i)} cy={y(s.v[1])} r="5" fill="currentColor"/></>}
          {s.rate!=null&&<rect x={x(i)-5} y={y(s.rate)-5} width="10" height="10" fill="var(--blue)"/>}
        </g>)}
      </svg>
    </div>
    <div className="rw-table" role="region" tabIndex={0} aria-label="P25 · P50 · P75">
      <table data-mobile-scroll=""><thead><tr><th>Date</th><th>P25</th><th>● {t("Médiane","Median")}</th><th>P75</th><th>n</th><th>■ {names.market}</th></tr></thead>
      <tbody>{rows.map(s=><tr key={s.date}><th>{stamp(s.date)}</th>{[0,1,2].map(i=><td key={i}>{num(s.v?.[i])}</td>)}<td>{s.v?.[3]??"—"}</td><td>{num(s.rate)} {s.method}</td></tr>)}</tbody></table>
    </div>
  </>;
}

function History({data}:{data:Data}){
  return <section id="rw-more" className="rw-box">
    <h3>{t("Trajectoire attendue","Expected path")}</h3><PathChart data={data}/>
    <h3>{t("Évolution en points de pourcentage","Change in percentage points")}</h3>
    <div className="rw-table"><table data-mobile-scroll=""><thead><tr><th>{t("Horizon","Horizon")}</th>{Object.values(names).map((name,i)=><th key={i}>{name}</th>)}</tr></thead>
      <tbody>{[1,7,30].map(day=><tr key={day}><th>{day===1?"24 h":day} {day>1?t("jours","days"):null}</th>
        {Object.keys(names).map(k=>{const item=data.changes[day][k];return <td key={k}>
          {item.delta?item.delta.map((d,i)=><div key={i}>{signs[directions[i]]} {d!=null&&d>0?"+":""}{num(d,2,"")}</div>):"—"}
          {item.observed&&<small>{stamp(item.observed)}</small>}{item.changed&&<small>{t("Panel modifié","Panel changed")}</small>}
        </td>})}</tr>)}</tbody></table></div>
    <details><summary>{t("Révisions","Revisions")} · {data.panel.history.length}</summary>
      {data.panel.history.map(x=><p key={x.provider+x.version}><a href={x.url}>{x.provider}</a> · {stamp(x.published)} · v{x.version} · {x.withdrawn?t("Retrait","Withdrawal"):x.direction?signs[x.direction]:null} {num(x.rate)} {x.p?.map((n,i)=><span key={i}> {num(n,1)} </span>)}</p>)}
    </details>
    <h3>{t("Prévu / réalisé","Forecast vs actual")}</h3>
    <p>{t("Suivi prospectif depuis le","Prospective tracking since")} {stamp(data.start)}. {t("Rang après huit décisions documentées par source à horizon égal, avec au moins deux sources.","Ranks require eight covered decisions per source at the same horizon and two qualifying sources.")}</p>
    {!data.track.records.length?<p>{t("Aucune prévision archivée avant publication. Surprise indisponible.","No forecast archived before release. Surprise unavailable.")}</p>:
      <div className="rw-table"><table data-mobile-scroll=""><thead><tr><th>Source</th><th>Date</th><th>{t("Jours avant","Days before")}</th><th>{t("Prévu","Forecast")}</th><th>{t("Réalisé","Actual")}</th><th>Surprise</th></tr></thead>
        <tbody>{data.track.records.map((x,i)=><tr key={i}><th><a href={x.url}>{x.provider}</a> · {stamp(x.observed)}</th><td>{x.meeting}</td><td>{x.lag}</td><td>{x.vote&&signs[x.vote]} {num(x.expected)}</td><td>{signs[x.outcome]} {num(x.actual)}</td><td>{bp(x.surprise)}</td></tr>)}</tbody></table>
        {data.track.metrics.map((x,i)=><p key={i}>{x.provider} · {x.lag*24} h · {x.metric==="hit"?<>{t("Précision","Accuracy")} {num(100*x.value)}</>:x.metric==="mae"?<>MAE {bp(x.value)}</>:<>Brier {num(x.value,3,"")}</>} · {x.n}/{x.total} {x.rank&&" · #"+x.rank}</p>)}</div>}
  </section>;
}
function Actions({event,target}:{event:Event;target:number|null}){
  return <section className="rw-box">
    <details><summary>{t("Simuler une variation de taux","Simulate a rate move")}</summary>
      <p>{t("Choisissez séparément les variations du taux client et des rendements. Aucun transfert automatique de la décision. Calcul local en CAD.","Choose the changes in the client rate and yields independently. No automatic transmission. Local calculation in CAD.")}</p>
      <div data-sim={target??""} className="rw-inputs">
        {[[t("Décision (pb)","Decision (bp)"),-500,500],[t("Prêt ($)","Mortgage ($)"),1,1e9],[t("Taux (%)","Rate (%)"),0,50],[t("Années","Years"),1,50],[t("Taux client (pb)","Client rate (bp)"),-500,500],[t("Obligations ($)","Bonds ($)"),1,1e9],[t("Duration modifiée","Modified duration"),0,100],[t("Rendement (pb)","Yield (bp)"),-500,500]].map(([name,min,max],i)=><label key={i}>{name}<input type="number" min={Number(min)} max={Number(max)} step={i===3?1:"any"} required/></label>)}
      </div>
      <p>{t("Cible simulée","Simulated target")} <b data-target=""/><br/>{t("Écart de mensualité · composition semestrielle","Monthly payment change · semiannual compounding")} <b data-effect=""/><br/>DV01 · {t("écart de valeur estimé au premier ordre","first-order estimated change")} <b data-effect=""/></p>
      <p>{t("Pour un portefeuille obligataire, utiliser la valeur totale et la duration pondérée connues. Les positions sans duration ne peuvent pas être estimées.","For a bond portfolio use known total value and weighted duration. Positions with no duration cannot be estimated.")}</p>
      <div className="rw-row"><a href="/canada/observatoire?view=renewal">{t("Hypothèque","Mortgage")}</a><a href="/taux-obligations/marches?view=risk">{t("Obligations","Bonds")}</a><a href="/canada/observatoire?view=portfolio">{t("Portefeuille","Portfolio")}</a></div>
    </details>
    <details><summary>{t("Alertes locales","Local alerts")}</summary>
      <p>{t("Sur cet appareil, garder cette vue ouverte. Alerte lors de la confirmation, du changement de scénario dominant des institutions ou du franchissement du seuil sélectionné.","Keep this view open on this device. Alerts on confirmation, a change of the leading panel scenario or crossing the selected threshold.")}</p>
      <div className="rw-inputs" data-alert={event.date}>
        <label>{names.shares}<select>{directions.map(key=><option key={key} value={key}>{key==="hold"?"Maintien / Hold":key==="cut"?"Baisse / Cut":"Hausse / Hike"}</option>)}</select></label>
        <label>{t("Seuil (%)","Threshold (%)")}<input type="number" min="1" max="100" step="any" required/></label>
        <button type="button" data-arm="">{t("Activer","Enable")}</button><button type="button" data-off="" hidden>{t("Désactiver","Disable")}</button>
      </div>
      <span data-status="" role="status"/><a href="/canada/observatoire?view=alerts">{t("Alertes macro","Macro alerts")}</a>
    </details>
  </section>;
}
const link=(e:Event,detail=false)=>url+"&meeting="+e.date+(detail?"&detail=1#rw-more":"#ratewatch");
const fallback=<div className="rw-fallback"><a href={policy}>RateWatch · {t("Calendrier officiel de la Banque du Canada","Official Bank of Canada calendar")} ↗</a></div>;

async function Card({query={},compact=false}:{query?:Query;compact?:boolean}){
  const details=!compact&&query.detail==="1";
  const params=new URLSearchParams({watch:"true",details:String(details)});
  if(typeof query.meeting==="string"&&/^\d{4}-\d\d-\d\d$/.test(query.meeting))params.set("meeting",query.meeting);
  const base=(process.env.ANATOLE_API_URL||process.env.NEXT_PUBLIC_API_URL||process.env.NEXT_PUBLIC_API_BASE_URL||"https://anatole-api.onrender.com").replace(/\/+$/,"");
  let data:Data;
  try{
    const res=await fetch(base+"/api/v1/fixed-income/decisions?"+params,{cache:"no-store",signal:AbortSignal.timeout(8000)});
    if(!res.ok)return fallback;
    data=await res.json();
  }catch{return fallback}
  if(!data?.meeting||!data.panel)return fallback;
  const {meeting:m,upcoming,last,panel:a}=data,first=upcoming[0].date===m.date;
  const pending=t("En attente du communiqué","Awaiting statement");
  return <section className={"rw"+(compact?" rw-short":"")} id="ratewatch" translate="no" aria-label="Anatole RateWatch"
    data-rw={m.at} data-next={upcoming[0].at} data-seen={last?.date}>
    <div className="rw-row"><h2><span>RateWatch</span> · {t("Annonces à venir","Upcoming announcements")}</h2>
      <a href={m.url}>{t("Banque du Canada","Bank of Canada")} ↗</a></div>
    {!compact&&<div className="rw-dates">{upcoming.slice(0,8).map((e,i)=><a href={link(e)} key={e.date} aria-current={m.date===e.date?"date":undefined}>
      {stamp(e.date,true)}<small>{i===0?next:e.report?t("Avec rapport","With report"):t("Décision","Decision")}</small></a>)}</div>}
    {!compact&&query.meeting&&query.meeting!==m.date&&<p role="status">{t("Date absente du calendrier à venir. Prochaine annonce affichée.","Date is no longer scheduled. Showing next announcement.")}</p>}
    <div className="rw-hero"><div><small>{first?next:t("Annonce sélectionnée","Selected announcement")}</small>
      <strong>{stamp(m.at)}</strong>
      {m.report&&<div>{t("Avec rapport sur la politique monétaire","With Monetary Policy Report")}</div>}
      <span role="timer" data-timer="">{m.phase==="pending"?pending:null}</span></div>
      <div><small>{t("Taux en vigueur","Current target")}</small><strong>{num(data.target)}</strong>
      {last&&<a href={last.url}>{stamp(last.date,true)} · {signs[last.direction]} {bp(last.change_bps)}</a>}</div></div>
    {data.freshness!=="delayed"&&<p role="status">{t("Dernier état connu. Vérifier le calendrier officiel.","Last known state. Check the official schedule.")}</p>}
    {compact?<div className="rw-row"><span>{names.shares} · {headline(a.leaders)} {a.leaders.length===1&&num(Math.max(...(a.shares??[]).map(v=>v??0)),1)}</span>
      <a href={link(m)}>{t("Ouvrir les scénarios","View scenarios")} →</a></div>:<>
      <Matrix data={data}/><Survey data={data}/>
      {last&&<div className="rw-row rw-last"><span>{t("Dernière décision","Last decision")} · <a href={last.url}>{stamp(last.date)}</a></span>
        <strong>{num(last.old)} → {num(last.rate)} · {bp(last.change_bps)}</strong>
        <span>{t("En vigueur le","Effective")} {stamp(last.effective)}</span>
        <span>Surprise · {data.surprises.length?data.surprises.map(x=><span key={x.provider}>{data.sources[x.provider]??x.provider} {bp(x.surprise)} </span>):none}</span></div>}
      <Method data={data}/>
      {details?<History data={data}/>:<a className="rw-open" href={link(m,true)}>{t("Trajectoire, variations et historique","Path, changes and track record")} →</a>}
      <Actions event={m} target={data.target}/>
      {upcoming.length>8&&<details><summary>{t("Autres dates","More dates")}</summary>{upcoming.slice(8).map(e=><p key={e.date}><a href={link(e)}>{stamp(e.date)}</a></p>)}</details>}
    </>}
    <script async type="module" src="/fi-ratewatch.mjs"/>
  </section>;
}

export function RateWatch(props:{query?:Query;compact?:boolean}) {
  return <Suspense fallback={<div className="rw-fallback" role="status">RateWatch…</div>}><Card {...props}/></Suspense>;
}
