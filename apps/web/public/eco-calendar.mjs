import {escape as esc, download, read, save, select, source, stat} from "./eco-utils.mjs";

const finite = Number.isFinite;
const areaCodes = ["QC","ON","BC","AB","MB","SK","NS","NB","PE","NL","YT","NT","NU"];
const fold = x=>String(x||"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const valid = d=>/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
const prefix = (date,n)=>String(date??"").slice(0,n);
const toronto = new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"America/Toronto"});
function stamp(time) {
  const d=new Date(time);
  if(!time || !Number.isFinite(d.valueOf())) return {};
  const p=Object.fromEntries(toronto.formatToParts(d).map(x=>[x.type,x.value]));
  return {day:`${p.year}-${p.month}-${p.day}`,clock:`${p.hour}:${p.minute}`};
}
function regions(t) {
  return {CA:t("Canada · fédéral","Canada · federal"),US:t("États-Unis","United States"),QC:t("Québec","Quebec"),ON:"Ontario",
    BC:t("Colombie-Britannique","British Columbia"),AB:"Alberta",MB:"Manitoba",SK:"Saskatchewan",NS:t("Nouvelle-Écosse","Nova Scotia"),
    NB:t("Nouveau-Brunswick","New Brunswick"),PE:t("Île-du-Prince-Édouard","Prince Edward Island"),
    NL:t("Terre-Neuve-et-Labrador","Newfoundland and Labrador"),YT:"Yukon",NT:t("Territoires du Nord-Ouest","Northwest Territories"),NU:"Nunavut"};
}
function topics(t) {
  return {central:t("Banques centrales","Central banks"),auctions:t("Adjudications","Auctions"),inflation:"Inflation",
    gdp:t("PIB et activité","GDP and activity"),labour:t("Marché du travail","Labour market"),housing:t("Immobilier","Housing"),
    budget:t("Budgets","Budgets"),update:t("Mises à jour budgétaires","Fiscal updates"),other:t("Autres publications","Other releases")};
}
function topic(title) {
  const x=fold(title);
  if(/taux directeur|interest rate announcement|monetary policy|politique monetaire|boc|banque du canada|bank of canada/.test(x))return "central";
  if(/consumer price|prix a la consommation|inflation|\bcpi\b|\bipc\b/.test(x))return "inflation";
  if(/march[e] du travail|labour|emploi|employment|chomage|salaire|wage/.test(x))return "labour";
  if(/construction|logement|real estate|rental|home|house price|housing|batir|building|immobili/.test(x))return "housing";
  if(/\bpib\b|\bgdp\b|produit interieur|domestic product/.test(x))return "gdp";
  if(/fiscal update|mise a jour|fiscal outlook|point sur la situation/.test(x))return "update";
  if(/budget/.test(x))return "budget";
  return "other";
}
function eventTitles(t) {
  return {fed:t("Décision de politique monétaire · FOMC","FOMC monetary policy decision"),
    budget:t("Présentation du budget","Budget presentation"),update:t("Mise à jour économique et financière","Fiscal and economic update"),
    rental:t("Rapport sur le marché locatif","Rental Market Report"),mortgage:t("Rapport sur le secteur hypothécaire résidentiel","Residential Mortgage Industry Report"),
    outlook:t("Perspectives du marché de l’habitation","Housing Market Outlook"),starts:t("Mises en chantier","Housing starts"),
    supply:t("Rapport sur l’offre de logements","Housing Supply Report")};
}
export function calendarRows(data,t) {
  const events=[];
  const titles=eventTitles(t);
  const place=regions(t);
  const degraded=(data.base?.source_statuses||[]).filter(x=>["unavailable","stale","partial"].includes(x.status)).map(x=>fold(x.source));
  for(const r of data.base?.events||[]) {
    const {day,clock}=stamp(r.starts_at);
    if(!valid(day))continue;
    const provider = fold(r.source);
    const boc = provider.includes("banque du canada") || provider.includes("bank of canada");
    const label = boc ? t("Banque du Canada","Bank of Canada") :
      provider.includes("statistique canada") ? t("Statistique Canada","Statistics Canada") : r.source;
    const key=topic(r.title);
    events.push({day,clock,regions:r.regions?.length?r.regions:["CA"],title:r.title,
      category:key==="other" && boc?"central":key,provider:label,url:r.url,id:r.id,
      stale:degraded.some(x=>x.includes(provider)||provider.includes(x))});
  }
  for(const r of data.publications?.events||[]) {
    if(!valid(r.day)||!(r.kind in titles))continue;
    const fiscal=["budget","update"].includes(r.kind);
    events.push({day:r.day,regions:[r.region],category:fiscal?r.kind:r.kind==="fed"?"central":"housing",
      title:titles[r.kind]+(fiscal?" · "+place[r.region]:""),url:r.url,
      provider:fiscal?place[r.region]:r.kind==="fed"?"Federal Reserve":t("SCHL","CMHC"),
      tentative:r.tentative,stale:r.stale});
  }
  for(const r of data.province?.upcoming_events||[]) {
    const {day,clock}=stamp(r.starts_at);
    if(!valid(day)) continue;
    events.push({day,clock:r.time_is_estimated?"":clock,regions:[r.region],title:r.title,
      category:topic(r.title),provider:r.source,url:r.source_url,id:r.id});
  }
  // One bid deadline can have multiple lines. Preserve their separate terms
  // and identifiers in the linked details rather than repeating the event.
  const kinds = {bond:t("Obligations nominales","Nominal bonds"),bill:t("Bons du Trésor","Treasury bills"),
    real_return:t("Obligations à rendement réel","Real return bonds"),cash_bill:t("Bons de gestion de trésorerie","Cash management bills"),
    ultra_long:t("Obligations à très long terme","Ultra-long bonds")};
  const auctions = new Map();
  for(const a of data.auctions?.auctions||[]) {
    if(!valid(a.auction_date))continue;
    const key = [a.auction_date,a.auction_time,a.security_type].join("/");
    if(!auctions.has(key))auctions.set(key,{day:a.auction_date,clock:a.auction_time,regions:["CA"],category:"auctions",
      provider:t("Banque du Canada","Bank of Canada"),url:a.official_url,title:kinds[a.security_type]||topics(t).auctions,
      terms:new Set(),stale:a.stale,tentative:a.status==="tentative"});
    if(a.term)auctions.get(key).terms.add(a.term);
  }
  for(const row of auctions.values()) {
    if(row.terms.size)row.title+=" · "+[...row.terms].join(", ");
    events.push(row);
  }
  // StatCan already resolves duplicate channels. Keep the distinct release IDs
  // for same-day publications with identical titles and different reference periods.
  const found=new Set();
  return events.filter(row=>{
    const key=[row.day,row.clock||"",row.regions.join(","),row.id || fold(row.title),fold(row.provider)].join("/");
    if(found.has(key))return false;
    found.add(key);
    return true;
  }).sort((a,b)=>a.day.localeCompare(b.day)||(a.clock||"99").localeCompare(b.clock||"99"));
}

function dayDistance(from,to) {return (Date.parse(to)-Date.parse(from))/86400000;}
export function dailyReaction(history,day) {
  if(!valid(day))return null;
  const idx=history.findIndex(pair=>pair[0]===day);
  if(idx<1)return null;
  const [previous,old]=history[idx-1];
  const current=history[idx][1];
  const distance=dayDistance(previous,day);
  if(!valid(previous)||distance<1 ||distance>7||!finite(old)||!finite(current))return null;
  return {previous,change:Math.round((current-old)*10000)/100};
}

function indicators(t) {
  return {
    Employment:[t("Emploi","Employment"),t("Une progression de l’emploi peut soutenir la demande des ménages.","Job gains can support household demand."),t("personnes","people")],
    Unemployment:[t("Taux de chômage","Unemployment rate"),t("Une hausse peut traduire un marché du travail moins tendu ou une participation accrue.","A rise can reflect a softer labour market or increased participation."),"%"],
    RealGDP:[t("PIB réel","Real GDP"),t("Le niveau annualisé décrit la production en volume. La variation compare deux trimestres consécutifs.","The annualized level measures output in volume terms. The change compares consecutive quarters.")],
    Housing:[t("Mises en chantier","Housing starts"),t("Ces projets peuvent accroître l’offre future. Les mises en chantier ne sont pas des logements livrés.","These projects may expand future supply. Starts differ from completed homes."),t("unités","units")],
    Prices:[t("Prix des logements neufs","New house prices"),t("Cet indice renseigne sur le marché du neuf. Il ne mesure pas les reventes.","This index covers new homes and excludes resales."),t("points d’indice","index points")],
    Consumption:[t("Consommation réelle","Real consumption"),t("Les volumes de consommation éclairent le dynamisme de la demande intérieure.","Consumption volumes provide insight into domestic demand.")],
    Investment:[t("Investissement privé","Private investment"),t("Les dépenses en capital peuvent modifier les capacités de production futures.","Capital spending can affect future production capacity.")],
    Retail:[t("Commerce de détail en volume","Retail sales volume"),t("Les ventes au détail éclairent les achats de biens, une partie de la consommation.","Retail activity captures goods purchases, one part of consumption.")],
    Insolvencies:[t("Insolvabilités","Insolvencies"),t("Ces dossiers signalent des tensions financières. Un seul mois ne définit pas une tendance.","These filings signal financial stress. A single month does not establish a trend."),t("dossiers","filings")],
    CPI:[t("Inflation sur douze mois","Year-over-year inflation"),t("Un ralentissement du taux peut coexister avec des prix encore en hausse.","Slower inflation can coexist with rising prices."),"%"]
  };
}

export function newsRows(data,t,today) {
  const rows=[];
  const info=indicators(t);
  const rates=data.rates?.series || {};
  const all={...data.macro?.series,CPI:rates.CPI};
  for (const [name,s] of Object.entries(all)) {
    if (!s || !info[name] || !finite(s.latest) || !valid(s.date) || s.date>today)continue;
    const [title,meaning,unit]=info[name];
    const frequency=s.frequency==="quarterly"?3:1;
    const prev=new Date(s.date.slice(0,7)+"-01T00:00:00Z");
    prev.setUTCMonth(prev.getUTCMonth()-frequency);
    const prior=(s.history||[]).find(pair=>prefix(pair[0],7)===isoMonth(prev));
    const previous=finite(prior?.[1])?prior[1]:null;
    const publication=valid(s.published_at)?s.published_at:null;
    if(publication && publication>today)continue;
    const reaction=publication ? dailyReaction(rates["10Y"]?.history||[],publication) : null;
    rows.push({name,title,meaning,category:topic(title),date:s.date,publication,
      value:s.latest,previous,previousDate:prior?.[0],unit:unit || s.unit,quarterly:frequency===3,
      change:previous==null ? null : s.latest-previous,
      stale:s.freshness==="stale",provider:s.source,url:s.url,reaction,reactionUrl:rates["10Y"]?.url});
  }
  for(const decision of data.decisions?.decisions?.slice(0,5)||[]) {
    if(!valid(decision.date)||decision.date>today||!finite(decision.rate))continue;
    const move=decision.change_bps;
    rows.push({name:"policy",title:t("Taux directeur","Policy rate"),category:"central",value:decision.rate,
      meaning:t("Les prêts à taux variable peuvent réagir rapidement. Les taux fixes dépendent aussi du marché obligataire.","Variable-rate loans can respond quickly. Fixed rates also depend on bond markets."),
      date:decision.date,publication:decision.date,unit:"%",change:finite(move)?move/100:null,
      previous:finite(move)?decision.rate-move/100:null,url:decision.url || data.decisions.url,
      provider:t("Banque du Canada","Bank of Canada"),stale:data.decisions.freshness==="stale",
      reaction:finite(decision.reaction_bps?.["10Y"]) && decision.previous?.["10Y"] ?
        {change:decision.reaction_bps["10Y"],previous:decision.previous["10Y"]}:null,
      reactionUrl:data.decisions.reaction_url});
  }
  // Only final weighted-average yields for like nominal tenors. The price,
  // coupon and real-return allotment yield are not substitutes.
  const byTerm=new Map();
  for(const sale of data.auctions?.auctions||[]){
    if(sale.status!=="result"||sale.security_type!=="bond"||!valid(sale.auction_date)||
       sale.auction_date>today||!finite(sale.average_yield)||!/^(2|3|5|7|10|30)Y$/.test(sale.term))continue;
    const grouped=byTerm.get(sale.term)||[];
    grouped.push(sale);
    byTerm.set(sale.term,grouped);
  }
  for(const [term,group] of byTerm){
    group.sort((a,b)=>b.auction_date.localeCompare(a.auction_date));
    const current=group[0];
    const other=group.find(r=>r.auction_date<current.auction_date);
    const publication=current.auction_date;
    if(dayDistance(publication,today)>180)continue;
    const years=term.slice(0,-1);
    rows.push({name:"auction",category:"auctions",date:publication,publication,
      title:t("Rendement moyen à l’adjudication · "+years+" ans","Average auction yield · "+years+" years"),
      value:current.average_yield,unit:"%",previous:other?.average_yield,previousDate:other?.auction_date,
      change:other?current.average_yield-other.average_yield:null,provider:t("Banque du Canada","Bank of Canada"),
      meaning:t("Même terme nominal, titres possiblement différents. Un rendement plus élevé peut accroître le coût des nouvelles émissions.",
        "Same nominal tenor, possibly different securities. A higher yield may raise the cost of new borrowing."),
      url:current.official_url,stale:Boolean(current.stale||other?.stale),
      reaction:dailyReaction(rates["10Y"]?.history||[],publication),reactionUrl:rates["10Y"]?.url});
  }
  return rows.sort((a,b)=>(b.publication||b.date).localeCompare(a.publication||a.date));
}

function sectors(name,t){
  if(name==="auction"||name==="policy")return t("Finances publiques, banques et crédit immobilier","Public finance, banks and mortgage lending");
  if(name==="Housing"||name==="Prices")return t("Construction et immobilier","Construction and real estate");
  if(name==="CPI"||name==="Retail"||name==="Consumption")return t("Commerce et biens de consommation","Retail and consumer goods");
  if(name==="Unemployment"||name==="Employment")return t("Emploi, services et commerce","Labour, services and retail");
  if(name==="Insolvencies")return t("Crédit et services financiers","Credit and financial services");
  return t("Industrie, services et investissement","Industry, services and investment");
}
function isoMonth(date) {return date.toISOString().slice(0,7);}
function signed(n,fmt) {return (n>0?"+":"")+fmt(n,3);}
function observationDate(date,t,quarterly=false) {
  if(!date || !/^\d{4}-\d{2}(-\d{2})?$/.test(date))return date;
  if(quarterly)return t("T","Q")+Math.ceil(Number(date.slice(5,7))/3)+" "+date.slice(0,4);
  const day=date.length===10;
  const instant=new Date(date+(day?"":"-01")+"T00:00:00Z");
  if(!finite(instant.getTime()))return date;
  return instant.toLocaleDateString(t("fr-CA","en-CA"),{
    timeZone:"UTC",month:"long",year:"numeric",day:day?"numeric":undefined
  });
}
function describeRelease(r,ctx) {
  const {t,fmt}=ctx;
  const billions=r.unit==="CAD2017";
  const unit=billions?t("G$ de 2017","B 2017 CAD"):r.unit;
  const value=n=>finite(n)?fmt(n/(billions?1e9:1),3)+" "+unit:"—";
  const direction=r.change>0?t("Hausse","Increase"):r.change<0?t("Baisse","Decrease"):t("Stable","Unchanged");
  const length=["policy","auction"].includes(r.name)?10:7;
  const reference=observationDate(r.date.slice(0,length),t,r.quarterly);
  return `<article class="panel">
    <div class="legend">${source(r.url,r.provider)} ${r.publication ? t("Publié le ","Released ")+esc(observationDate(r.publication,t)) : t("Date de diffusion non précisée","Release date unavailable")} ${r.stale?t(" · données en cache à revérifier"," · cached data to recheck"):""}</div>
    <h3>${esc(r.title)} · ${esc(reference)}</h3>
    <div class="stats">${stat(t("Observation","Observation"),value(r.value))}
      ${finite(r.previous)?stat(t("Précédent","Previous"),value(r.previous),observationDate(prefix(r.previousDate,length),t,r.quarterly)):""}
      ${finite(r.change)?stat(direction,signed(r.change/(billions?1e9:1),fmt)+" "+(r.unit==="%"?t("point(s) de %","pp"):unit)):""}
    </div>
    <p>${esc(r.meaning)}</p>
    <small>${t("Secteurs à suivre","Sectors to watch")} · ${esc(sectors(r.name,t))}</small>
    ${r.reaction ? `<p>${source(r.reactionUrl,t("Rendement fédéral à 10 ans","10-year Canada yield"))} · <strong>${signed(r.reaction.change,fmt)} ${t("pb","bp")}</strong>
     ${t("du","from")} ${esc(observationDate(r.reaction.previous,t))} ${t("au","to")} ${esc(observationDate(r.publication,t))}.</p>`:""}
    ${r.name==="auction"?`<a href="/taux-obligations/marches?view=auctions&amp;date=${esc(r.publication)}">${t("Voir les résultats","See results")} →</a>`:
    `<a href="/canada/observatoire?view=transmission">${t("Explorer les liens avec les taux","Explore relationships with interest rates")} →</a>`}
    </article>`;
}

export function visibleEvents(records, filters, today) {
  const {category,window,region,start,end,text}=filters;
  const list=records.filter(row=>
    (!category || row.category===category) &&
    (!region || row.regions.includes(region)) &&
    (!start || row.day>=start) && (!end || row.day<=end) &&
    (!text || fold([row.provider,row.title].join(" ")).includes(fold(text))) &&
    (window==="past" ? row.day<today : (window==="all" || row.day>=today)) &&
    (window!=="30" || dayDistance(today,row.day)<=30));
  return window==="past" ? list.reverse() : list;
}
function calendarView(events,t) {
  const places=regions(t), keys=topics(t);
  let last;
  return events.map(r=>{
    const h=r.day!==last ? `<h3>${esc(observationDate(r.day,t))}</h3>`:"";
    last=r.day;
    const link=r.category==="auctions" ? `<a href="/taux-obligations/marches?view=auctions&amp;date=${esc(r.day)}">${t("Voir les adjudications","View auctions")} →</a>`:"";
    return `${h}<article class="stat">
      <div class="legend">${r.clock ? `<b>${esc(r.clock)} ET</b> · ` : ""}${esc(keys[r.category])} · ${esc(r.regions.map(x=>places[x]||x).join(", "))}
      ${r.tentative?t(" · provisoire"," · tentative"):""}${r.stale?t(" · à revérifier"," · recheck"):""}</div>
      <b>${esc(r.title)}</b><div class="legend">${source(r.url,r.provider)} ${link}</div>
      </article>`;
  }).join("");
}

export async function mount(root,ctx) {
  const {view,t,lang,api,params}=ctx;
  const isNews=view==="news";
  const storageKey="anatole.economic.lab.calendar-v3";
  const defaults={window:"future",region:"",category:"",start:"",end:"",text:""};
  const requested=params?.get("region");
  const filters={...defaults,...read(storageKey,{})};
  if(requested && Object.hasOwn(regions(t),requested))Object.assign(filters,defaults,{region:requested,window:"all"});
  const day=stamp(Date.now()).day;
  const payload={};
  const labels=topics(t);
  let visible=[],page=0;
  const baseQueries=isNews ? {
    macro:"/canada/economic-series",rates:"/fixed-income/rates",decisions:"/fixed-income/decisions",auctions:"/fixed-income/auctions"
  }:{
    base:"/discovery/calendar?lang="+lang,publications:"/fixed-income/publications",auctions:"/fixed-income/auctions"
  };
  const pending = new Set(Object.keys(baseQueries));
  if (isNews) {
    root.innerHTML=`<section class="panel">
      <h2>${t("Les publications en contexte","Economic releases in context")}</h2>
      <p class="muted">${t("Variations entre périodes consécutives. Les mouvements des taux le jour de la publication ne prouvent pas un lien causal. Aucun consensus de marché vérifié n’est disponible.",
      "Changes compare consecutive periods. Same-day yield moves do not establish causation. No verified market consensus is available.")}</p>
      <div class="controls">${select("topic",t("Indicateur","Indicator"),{"":t("Tous","All"),policy:t("Taux directeur","Policy rate"),auction:t("Adjudications","Auctions"),...Object.fromEntries(Object.entries(indicators(t)).map(([k,v])=>[k,v[0]]))},"")}
      <button data-export>${t("Exporter","Export")} CSV ↓</button><a href="/canada/observatoire?view=calendar">${t("Calendrier","Calendar")} →</a></div></section>
      <div data-status role="status"></div><div class="grid" data-publications></div>`;
  } else {
    root.innerHTML=`<section class="panel">
      <div class="controls">
        ${select("region",t("Région","Region"),{"":t("Toutes","All"),...regions(t)},filters.region)}
        ${select("category",t("Thème","Topic"),{"":t("Tous","All"),...labels},filters.category)}
        ${select("window",t("Période","Window"),{future:t("À venir","Upcoming"),"30":t("30 prochains jours","Next 30 days"),past:t("Passés","Past"),all:t("Toutes les dates","All dates")},filters.window)}
      </div>
      <div class="controls">
        <label>${t("Du","From")}<input type="date" name="start" value="${esc(filters.start)}"></label>
        <label>${t("Au","Through")}<input type="date" name="end" value="${esc(filters.end)}"></label>
        <label>${t("Recherche","Search")}<input type="search" name="text" value="${esc(filters.text)}" maxlength="90"></label>
        <button data-reset>${t("Réinitialiser","Reset")}</button><button data-export>${t("Exporter","Export")} CSV ↓</button>
      </div>
      <p class="muted">${t("Heure de Toronto si publiée. Les jours affichés sans heure n’ont pas d’horaire confirmé. Les annonces budgétaires archivées ne sont pas extrapolées aux années suivantes.",
       "Toronto time when published. Dates without a time have no confirmed hour. Archived budget dates are not projected into later years.")}</p>
      <a href="/canada/observatoire?view=news">${t("Décrypter les publications","Explore release analysis")} →</a>
    </section>
    <div data-status role="status"></div><section class="panel" data-publications></section>`;
  }
  const regionControl=root.querySelector('[name="region"]');
  const list=root.querySelector("[data-publications]");
  const status=root.querySelector("[data-status]");
  const size=18;
  function draw() {
    if (isNews) {
      const chosen=root.querySelector('[name="topic"]').value;
      visible=newsRows(payload,t,day).filter(r=>!chosen || chosen===r.name);
    } else {
      visible=visibleEvents(calendarRows(payload,t),filters,day);
    }
    const failed=Object.keys(payload).filter(k=>!payload[k] && k!=="province");
    const missing=Object.values(payload.publications?.sources||{}).some(status=>status!=="available");
    const incomplete=failed.length || missing || payload.province===null ||
       payload.auctions?.sources?.some(r=>r.status!=="available") || payload.base?.source_statuses?.some(r=>r.status==="unavailable");
    const feedback=pending.size?t("Chargement des autres sources…","Loading more sources…"):incomplete?
       t("Couverture partielle. Certaines sources ne sont pas à jour.","Partial coverage. Some sources have not refreshed."):"";
    status.innerHTML=`<span class="muted">${visible.length} ${isNews?t("publications","releases"):t("événements","events")} · ${esc(day)} ${esc(feedback)}</span>`;
    root.querySelector("[data-export]").disabled=!visible.length;
    const pages=Math.ceil(visible.length/size);
    page=Math.max(0,Math.min(page,pages-1));
    if(!visible.length){
      list.innerHTML=pending.size ? "" : `<p class="notice">${t("Aucune observation vérifiée pour ces critères.","No verified observations for this selection.")}</p>`;
      return;
    }
    list.innerHTML=isNews?visible.map(row=>describeRelease(row,ctx)).join("") : calendarView(visible.slice(page*size,(page+1)*size),t) +
      (pages>1?`<div class="controls"><button data-next="-1" ${page===0?"disabled":""}>← ${t("Précédent","Previous")}</button>
       <span>${page+1} / ${pages}</span><button data-next="1" ${page>=pages-1?"disabled":""}>${t("Suivant","Next")} →</button></div>`:"");
  }
  let serial=0;
  async function loadProvince() {
    const revision=++serial;
    delete payload.province;
    pending.delete("province");
    if(!areaCodes.slice(0,10).includes(filters.region)){ draw(); return; }
    pending.add("province");
    draw();
    const extra=await api(`/discovery/provincial-calendar?lang=${lang}&region=${filters.region}`);
    if(revision!==serial)return;
    payload.province=extra;
    pending.delete("province");
    draw();
  }
  root.addEventListener("input",e=>{
    page=0;
    if (isNews){draw();return;}
    const el=e.target;
    if (!Object.hasOwn(defaults,el.name))return;
    filters[el.name]=el.value;
    if((el.name==="start"||el.name==="end") && el.value){
      filters.window="all";
      root.querySelector('[name="window"]').value="all";
    }
    save(storageKey,filters);
    if(el===regionControl)void loadProvince();
    else draw();
  });
  root.addEventListener("click",e=>{
    const b=e.target.closest("button");
    if(!b || b.disabled)return;
    if(b.dataset.next){
      page+=Number(b.dataset.next);
      draw();
      list.querySelector("a")?.focus();
    }
    if("reset" in b.dataset){
      Object.assign(filters,defaults);
      save(storageKey,filters);
      root.querySelectorAll("[name]").forEach(el=>{if(Object.hasOwn(defaults,el.name))el.value=defaults[el.name];});
      page=0;
      void loadProvince();
    }
    if("export" in b.dataset) {
      const rows=isNews ? [["indicator","period","release","unit","value","previous","change","10y_move_bp","stale","source"],
        ...visible.map(r=>[r.title,r.date,r.publication,r.unit,r.value,r.previous,r.change,r.reaction?.change,r.stale,r.url])] :
        [["date","time_ET","title","regions","category","provider","tentative","stale","source"],
        ...visible.map(r=>[r.day,r.clock,r.title,r.regions.join("|"),labels[r.category],r.provider,r.tentative,r.stale,r.url])];
      download(rows,"Anatole-"+view+"-"+day);
    }
  });
  const provinceTask=isNews?null:loadProvince();
  draw();
  await Promise.all([provinceTask,...Object.entries(baseQueries).map(async ([key,path])=>{
    payload[key]=await api(path);
    pending.delete(key);
    draw();
  })]);
}
