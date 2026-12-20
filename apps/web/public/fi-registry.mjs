import {download, escape as esc, read, save, select, source, stat} from "./eco-utils.mjs";

const DAY = 86400000;
const PAGE = 18;
const themes = ["green", "social", "sustainable", "linked"];
const finite = Number.isFinite;
const normalized = value => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[-‐‑]/g, " ");
const unique = list => [...new Set(list.filter(Boolean))].sort();
const link = (title, url) => source(url, title);
const yearOf = row => row.maturity_year ?? Number(row.maturity_date?.slice(0,4));
const dayNumber = day => Date.parse(day + "T00:00:00Z") / DAY;
const daysLeft = (row, asOf) => row.maturity_date ? dayNumber(row.maturity_date) - dayNumber(asOf) : null;
const idOf = r => r.isin || r.cusip || r.series || [r.issue_year, r.maturity_year].filter(Boolean).join(" → ");
const labelDate = r => r.observed_at || r.checked_at?.slice(0,10);
const names = {
  "Government of Canada": "Gouvernement du Canada", "Province of Ontario": "Ontario",
  "Province of New Brunswick": "Nouveau-Brunswick", "Province of Newfoundland and Labrador": "Terre-Neuve-et-Labrador",
  "City of Toronto": "Ville de Toronto", "City of Vancouver": "Ville de Vancouver"
};
function issuer(r, lang) {
  if (lang === "fr") return names[r.issuer] ?? r.issuer;
  return r.issuer === "Gouvernement du Québec" ? "Province of Quebec" : r.issuer;
}
function labels({t}) {
  return {
    federal:t("Fédéral","Federal"), provincial:t("Provinces","Provinces"),
    municipal:t("Municipalités","Municipalities"), corporate:t("Sociétés","Corporate"),
    fixed:t("Taux fixe","Fixed rate"), benchmark:t("Référence","Benchmark"), bond:t("Obligation","Bond"),
    real_return:t("Rendement réel","Real return"), bill:t("Bon du Trésor","Treasury bill"),
    ultra_long:t("Très long terme","Ultra-long bond"), cash_bill:t("Bon de gestion de trésorerie","Cash management bill"),
    green:t("Verte","Green"), social:t("Sociale","Social"), sustainable:t("Durable","Sustainability"),
    linked:t("Liée à des objectifs","Sustainability-linked"),
    upcoming:t("Appel confirmé","Confirmed tender"), tentative:t("Provisoire","Tentative"),
    result:t("Résultat","Result"), pending:t("En attente du résultat","Awaiting results"),
    available:t("Source consultée","Retrieved"), stale:t("Données antérieures","Older data"),
    archive:t("Archives","Archive"), unavailable:t("Indisponible","Unavailable")
  };
}
function project({t}, key) {
  return ({
    ca_green:t("Programme fédéral · énergie propre et transports propres.", "Federal programme · clean energy and transportation."),
    on_green:t("Programme ontarien · métro léger Eglinton Crosstown et infrastructures ferroviaires.", "Ontario programme · Eglinton Crosstown LRT and rail infrastructure."),
    to_social:t("Programme municipal · logements abordables et accessibilité du réseau TTC.", "City programme · affordable housing and TTC accessibility."),
    to_green:t("Programme municipal · signalisation du réseau TTC et transports durables.", "City programme · TTC signalling and sustainable transportation."),
    van_green:t("Obligation verte inaugurale de Vancouver. La fiche décrit les conditions d’émission.", "Vancouver’s inaugural green bond. The term sheet describes issuance terms."),
    ia:t("Produit affecté notamment au logement abordable, aux bâtiments verts et à l’éolien. Taux fixe initial jusqu’au 25 février 2027, puis variable.", "Allocations include affordable housing, green buildings and wind power. Initial fixed rate until February 25, 2027, then floating."),
    telus:t("Objectif de réduction de 46 % des émissions directes et liées à l’énergie achetée entre 2019 et 2030. Coupon initial susceptible de majoration. Le produit sert au refinancement.", "Target of a 46% cut in Scope 1 and 2 emissions from 2019 to 2030. Initial coupon subject to a step-up. Proceeds used for refinancing.")
  })[key] ?? "";
}
function cash(ctx, n, currency, precise = false) {
  if (!finite(n)) return "—";
  const {t,fmt} = ctx;
  const unit = currency || t("$ · devise non précisée", "$ · currency unspecified");
  if (precise || Math.abs(n) < 1e6) return `${fmt(n,2)} ${unit}`;
  return Math.abs(n) >= 1e9 ? `${fmt(n/1e9,3)} ${t("G","B")} ${unit}` : `${fmt(n/1e6,3)} M ${unit}`;
}
const pct = (ctx,n) => finite(n) ? ctx.fmt(n,4) + " %" : "—";
function input(name,label,value,type = "text",hint = "",min = 0) {
  return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(hint)}" ${type==="number" ? `step="any" min="${min}"` : 'maxlength="100"'}></label>`;
}
function options(values, all, names = {}) {
  return {"":all,...Object.fromEntries(values.map(v=>[v,names[v] || v]))};
}
function choices(all, key, allLabel, names = {}) {
  return options(unique(all.map(x=>x[key])), allLabel, names);
}
function resetButton(t) {
  return `<button type="button" data-clear>${t("Réinitialiser","Reset")}</button>`;
}
function sourcePanel(data, ctx) {
  const {t} = ctx;
  const names = labels(ctx);
  const sources = data.sources || [];
  const stale = sources.filter(r=>r.status === "stale" || r.status === "unavailable");
  const intro = stale.length
    ? t("Actualisation partielle pour ", "Partial refresh for ") + stale.map(r=>r.key).join(", ")
    : t("Sources et dates de référence", "Sources and reference dates");
  return `<details class="br-sources"><summary>${esc(intro)} · ${sources.length} ${t("sources","sources")}</summary>
    <ul>${sources.map(r=>`<li>${link(r.key,r.official_url)} · ${esc(names[r.status])} · ${esc(r.count)} ${t("fiches","records")}
      ${r.observed_at ? ` · ${t("dernière observation","last observation")} ${esc(r.observed_at)}` : ""}
      ${r.checked_at ? ` · ${t("consulté le","checked on")} ${esc(r.checked_at.slice(0,16).replace("T"," "))} UTC` : ""}</li>`).join("")}</ul></details>`;
}
function pager(total, page, t) {
  const pages = Math.ceil(total / PAGE);
  if (pages < 2) return "";
  return `<nav class="br-pager" aria-label="Pagination"><button data-page="-1" ${!page?"disabled":""}>← ${t("Précédent","Previous")}</button>
    <span>${page+1} / ${pages}</span><button data-page="1" ${page+1>=pages?"disabled":""}>${t("Suivant","Next")} →</button></nav>`;
}
function when(r, ctx) {
  if (!labelDate(r)) return "";
  return (r.observed_at ? ctx.t("Au ","As of ") : ctx.t("Consulté le ","Checked on ")) + labelDate(r);
}
function details(items) {
  return `<dl class="br-details">${items.filter(([,v])=>v!=null && v!=="" && v!=="—").map(([k,v])=>
    `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
}
function badge(ctx, row) {
  return row.stale ? `<small class="br-flag">${ctx.t("Archives · à revérifier","Archived · recheck")}</small>` : "";
}
function downloadButton(t,count) {
  return `<button type="button" data-export ${!count?"disabled":""}>${t("Exporter","Export")} CSV ↓</button>`;
}
function titleLine(title, actions) {
  return `<div class="br-title"><h3>${title}</h3><div class="controls">${actions}</div></div>`;
}
function filterValue(x) {
  return x !== "" && x != null && finite(Number(x)) ? Number(x) : null;
}
function between(value, min, max) {
  return (filterValue(min) == null || (finite(value) && value >= Number(min))) &&
    (filterValue(max) == null || (finite(value) && value <= Number(max)));
}

export function filterRegistry(rows, f, day) {
  const terms = normalized(f.query).trim().split(/\s+/);
  return rows.filter(r=>{
    if (!["issuer_level","issuer","jurisdiction","city","currency","bond_type","rating"].every(k=>!f[k] || f[k]===r[k])) return false;
    if (f.issue_year && Number(f.issue_year)!==r.issue_year) return false;
    if (!between(r.coupon_percent,f.coupon_min,f.coupon_max) || !between(yearOf(r),f.first_year,f.last_year)) return false;
    if (!between(finite(r.outstanding_amount) ? r.outstanding_amount/1e6 : null,f.min_amount,f.max_amount)) return false;
    const days = daysLeft(r,day);
    if (!between(days == null ? null : days/365.2425,f.min_term,f.max_term)) return false;
    const text = normalized([r.issuer,issuer(r,"fr"),issuer(r,"en"),r.isin,r.cusip,r.series,r.city,
      r.jurisdiction,r.currency,r.maturity_date,yearOf(r),r.issue_year].join(" "));
    return terms.every(part=>text.includes(part));
  });
}

function registryControls(ctx, rows, f) {
  const {t,view} = ctx;
  const wall = view === "wall";
  const all = t("Tous","All");
  const codes = labels(ctx);
  const issuerNames = Object.fromEntries(rows.map(r=>[r.issuer,issuer(r,ctx.lang)]));
  const year = t("Année d’émission","Issue year");
  const common = `${select("issuer_level",t("Émetteurs","Issuer group"),choices(rows,"issuer_level",all,codes),f.issuer_level)}
    ${select("jurisdiction",t("Territoire","Jurisdiction"),choices(rows,"jurisdiction",all),f.jurisdiction)}
    ${select("issuer",t("Émetteur","Issuer"),choices(rows,"issuer",all,issuerNames),f.issuer)}
    ${select("currency",t("Devise","Currency"),wall ? Object.fromEntries(unique(rows.map(r=>r.currency)).map(x=>[x,x])) : choices(rows,"currency",all),f.currency)}
    ${select("bond_type",t("Type de titre","Security type"),choices(rows,"bond_type",all,codes),f.bond_type)}`;
  const title = wall ? t("Mur des échéances","Maturity wall") : view==="sustainable" ? t("Obligations responsables","Sustainable finance") : t("Titres canadiens","Canadian securities");
  return `<section class="panel br-controls">${titleLine(title,resetButton(t))}
    ${wall?"":input("query",t("Recherche instantanée","Quick search"),f.query,"search",t("Émetteur, CUSIP, ISIN, ville ou échéance","Issuer, CUSIP, ISIN, city or maturity"))}
    <div class="controls">${common}</div>
    ${wall?`<div class="controls">
      ${select("years",t("Horizon","Horizon"),{"5":t("5 ans","5 years"),"10":t("10 ans","10 years"),"20":t("20 ans","20 years"),"100":t("Toutes les échéances","All maturities")},f.years)}
      ${input("rate",t("Taux de renouvellement (%)","Refinancing rate (%)"),f.rate,"number","",-10)}
      </div><p class="muted">${t("Taux hypothétique modifiable, appliqué uniquement aux montants retenus à leur échéance.","Adjustable illustrative rate applied only to selected balances as they mature.")}</p>`:
      `<details><summary>${t("Filtres avancés","More filters")}</summary><div class="controls">
      ${select("city",t("Ville","City"),choices(rows,"city",all),f.city)}
      ${select("issue_year",year,choices(rows,"issue_year",all),f.issue_year || "")}
      ${select("rating",t("Note publiée à l’émission","Published rating at issue"),choices(rows,"rating",all),f.rating)}
      ${input("coupon_min",t("Coupon min. (%)","Min. coupon (%)"),f.coupon_min,"number")}
      ${input("coupon_max",t("Coupon max. (%)","Max. coupon (%)"),f.coupon_max,"number")}
      ${input("first_year",t("Échéance dès","Maturity from"),f.first_year,"number","2027")}
      ${input("last_year",t("Échéance jusqu’en","Maturity through"),f.last_year,"number","2050")}
      ${input("min_term",t("Durée min. (ans)","Min. term (years)"),f.min_term,"number")}
      ${input("max_term",t("Durée max. (ans)","Max. term (years)"),f.max_term,"number")}
      ${input("min_amount",t("Encours min. (M)","Min. outstanding (M)"),f.min_amount,"number")}
      ${input("max_amount",t("Encours max. (M)","Max. outstanding (M)"),f.max_amount,"number")}
      </div><p class="muted">${t("Une durée résiduelle exige une date exacte. Choisir une devise pour comparer les montants. Seules les notes publiées à l’émission sont proposées.","Remaining term requires exact dates. Select a currency to compare amounts. Only ratings published at issuance are shown.")}</p></details>`}
    </section>`;
}
function cardDetails(ctx,r,day) {
  const {t,fmt} = ctx;
  const days = daysLeft(r,day);
  const links = [link(t("Fiche officielle","Official record"),r.official_url)];
  if (r.program_url) links.push(link(t("Programme","Programme"),r.program_url));
  if (r.report_url && r.report_url!==r.official_url) links.push(link(r.project==="telus"?t("Cadre et objectifs","Framework and targets"):t("Affectation des fonds","Allocation report"),r.report_url));
  const explanation = r.project ? project(ctx,r.project) : "";
  return `<section class="br-pane">
    ${explanation?`<p>${esc(explanation)}</p>`:""}
    ${details([
      ["ISIN",r.isin],["CUSIP",r.cusip],[t("Série","Series"),r.series],
      [t("Émission","Issue"),r.issue_date || r.issue_year],[t("Dernier règlement observé","Last settlement observed"),r.settlement_date],
      [t("Durée résiduelle","Remaining term"),days==null ? null : fmt(days/365.2425,2)+t(" ans"," years")],
      [r.settlement_date?t("Montant de la tranche","Tranche amount"):t("Montant émis","Amount issued"),cash(ctx,r.issue_amount,r.currency,true)],
      [t("Encours déclaré","Reported outstanding"),cash(ctx,r.outstanding_amount,r.currency,true)],
      [t("Rendement à l’émission","Issue yield"),pct(ctx,r.yield_percent)],
      [t("Notation à l’émission","Rating at issuance"),r.rating && r.rating+" · "+r.rating_date],
    ])}
    ${r.coupon_conflict || r.balance_conflict ? `<p class="notice">${r.coupon_conflict ?
      t("Coupons contradictoires sur les tranches. Coupon écarté.","Inconsistent tranche coupons. Coupon excluded.") :
      t("Montants contradictoires pour le même ISIN. Encours écarté.","Conflicting balances for this ISIN. Principal excluded.")}</p>` : ""}
    <div class="legend">${links.join(" · ")}</div>
  </section>`;
}

function sorted(rows, key) {
  const sortable = key.replace(/^-/, "");
  const value = r=> sortable==="maturity" ? (r.maturity_date ?? String(r.maturity_year)) : r[sortable];
  const direction = key.startsWith("-") ? -1 : 1;
  return [...rows].sort((a,b)=>{
    const x=value(a), y=value(b);
    if (x==null || y==null) return Number(x==null)-Number(y==null);
    return (typeof x==="number" ? x-y : String(x).localeCompare(String(y))) * direction;
  });
}

function registryList(ctx,rows,f,day,page,total) {
  const {t} = ctx;
  const l = labels(ctx);
  const first = page*PAGE;
  const cards = rows.slice(first,first+PAGE).map(r=>`<details class="br-security">
      <summary><span><b>${esc(issuer(r,ctx.lang))}</b><small>${esc(idOf(r))}</small></span>
      <span><span class="br-chip">${esc(l[r.bond_type])}</span><small>${esc(r.currency || t("Devise non publiée","Currency not stated"))}</small></span>
      <span><small>${r.coupon_kind?t("Coupon initial","Initial coupon"):"Coupon"}</small>${esc(pct(ctx,r.coupon_percent))}</span>
      <span><small>${t("Échéance","Maturity")}</small>${esc(r.maturity_date || r.maturity_year)}</span>
      <span><small>${finite(r.outstanding_amount)?t("Encours","Outstanding"):t("Montant émis","Issued")}</small>${esc(cash(ctx,r.outstanding_amount ?? r.issue_amount,r.currency))}</span>
      <span><small>${esc(when(r,ctx))}</small>${badge(ctx,r)}</span>
      </summary>${cardDetails(ctx,r,day)}
    </details>`).join("");
  const order = {
    maturity:t("Échéance croissante","Earliest maturity"), "-maturity":t("Échéance décroissante","Latest maturity"),
    "-coupon_percent":t("Coupon décroissant","Highest coupon"),issuer:t("Émetteur","Issuer"),
    "-issue_year":t("Année d’émission récente","Latest issue year")
  };
  if(f.currency) order["-outstanding_amount"]=t("Encours décroissant","Largest balance");
  return `${titleLine(`<span role="status">${rows.length} / ${total} ${t("titres","securities")}</span>`,
      select("order",t("Trier par","Sort by"),order,f.order)+downloadButton(t,rows.length))}
    <p class="muted">${ctx.view==="sustainable" ? t("Projets présentés à l’échelle du programme. Ouvrez une fiche pour accéder aux rapports disponibles.","Projects are shown at programme level. Open a record for available reports.") : t("Couverture partielle. Le coupon et le rendement à l’émission ne mesurent pas le rendement de marché.","Partial coverage. Coupon and issue yield do not measure current market yield.")}</p>
    ${cards || noRows(t)}${pager(rows.length,page,t)}`;
}
function noRows(t) {
  return `<p role="status" class="notice">${t("Aucun titre vérifié avec ces critères.","No verified security matches these filters.")}</p>`;
}

export function maturityWall(rows, asOf, currency, horizon, rate) {
  const first = Number(asOf.slice(0,4));
  const last = first + Number(horizon);
  const grouped = new Map();
  const seen = new Set();
  for (const r of rows) {
    const year = yearOf(r), amount = r.outstanding_amount;
    // For year-only observations the current year may already have settled.
    if (!currency || currency !== r.currency || !finite(amount) || amount<=0 ||
        !Number.isInteger(year) || year>last || year<first ||
        (r.maturity_date ? r.maturity_date<=asOf : year===first)) continue;
    const id = r.isin || r.cusip;
    if(id && seen.has(id)) continue;
    if(id) seen.add(id);
    const g = grouped.get(year) || {year,principal:0,known:0,coupons:0,rows:[]};
    g.principal += amount;
    g.rows.push(r);
    // Discount bills and inflation-linked or floating coupons have incompatible
    // charges. Their principal remains in the wall but not the comparison.
    if (finite(r.coupon_percent) && !r.coupon_kind && !["bill","cash_bill","real_return"].includes(r.bond_type)) {
      g.known += amount;
      g.coupons += amount*r.coupon_percent/100;
    }
    grouped.set(year,g);
  }
  const total = [...grouped.values()].reduce((s,g)=>s+g.principal,0);
  return [...grouped.values()].sort((a,b)=>a.year-b.year).map(g=>({
    ...g, concentration:g.principal/total*100, weighted:g.known ? 100*g.coupons/g.known : null,
    annual:g.principal*rate/100,
    change:g.known ? g.known*rate/100-g.coupons : null
  }));
}

function wallView(ctx,rows,f,day) {
  const {t} = ctx;
  const rate = filterValue(f.rate);
  if (rate==null || rate< -10 || rate>100) return `<p role="alert">${t("Saisir un taux entre −10 et 100 %.","Enter a rate between −10% and 100%.")}</p>`;
  const groups = maturityWall(rows,day,f.currency,f.years,rate);
  const show = n => cash(ctx,n,f.currency);
  const count = groups.reduce((n,r)=>n+r.rows.length,0);
  if (!groups.length) return `<p role="status" class="notice">${t("Aucun encours vérifié à refinancer sur cet horizon. Les montants émis ne sont pas substitués aux encours.","No verified balances to refinance within this horizon. Issue amounts do not substitute for outstanding balances.")}</p>`;
  const total = groups.reduce((n,r)=>n+r.principal,0);
  const peak = groups.reduce((a,b)=>a.principal>=b.principal ? a : b);
  const selected = groups.find(g=>g.year===f.year) || peak;
  const bars = groups.map(g=>{
    const text = `${g.year} · ${show(g.principal)} · ${pct(ctx,g.concentration)}`;
    return `<button data-wall-year="${g.year}" title="${esc(text)}" aria-label="${esc(text)}" aria-pressed="${g===selected}">
        <b>${g.year}</b><span class="br-meter"><i style="width:${100*g.principal/peak.principal}%"></i></span>
        <span>${esc(show(g.principal))}</span></button>`;
  }).join("");
  const current = t("Coupons annuels connus","Known annual coupons");
  const phrase = t("Intérêts annuels après renouvellement","Annual interest after refinancing");
  const note = t("Le capital retenu est le nominal publié, hors ajustement d’inflation. Les titres de l’année en cours sans date exacte, les encours inconnus et les montants contradictoires sont exclus.",
    "Uses published face amounts before inflation adjustment. Missing balances, conflicting amounts and current-year securities without exact dates are excluded.");
  return `<div class="stats">
    ${stat(t("Capital à échéance","Maturing principal"),show(total),t("Sur l’horizon choisi","Selected horizon"))}
    ${stat(t("Pic de refinancement","Peak refinancing"),peak.year,show(peak.principal))}
    ${stat(t("Concentration au pic","Peak concentration"),pct(ctx,peak.concentration))}
    ${stat(t("Titres retenus","Included securities"),`${count} / ${rows.length}`,t("Sélection filtrée","Filtered universe"))}
    </div><p class="muted">${note}</p>
    <section class="viz br-viz">
    ${titleLine(t("Capital à refinancer par année","Refinancing by year"),downloadButton(t,count)+`<button type="button" data-expand>${t("Agrandir","Expand")}</button>`)}
    <div class="grid"><div>
      <p class="muted">${t("Sélectionnez une année pour en simuler le renouvellement.","Select a year to simulate its refinancing.")}</p>
      <div class="br-bars">${bars}</div></div>
      <section class="br-pane br-scenario" aria-live="polite">
        <h3>${selected.year} · ${t("Hypothèse","Assumption")} ${esc(pct(ctx,rate))}</h3>
        ${details([
          [t("Capital concerné","Affected principal"),show(selected.principal)],
          [t("Part du capital retenu","Share of selected principal"),pct(ctx,selected.concentration)],
          [phrase,show(selected.annual)],
          [t("Capital à coupon comparable","Principal with comparable coupon"),show(selected.known)],
          [t("Coupon moyen pondéré","Weighted coupon"),pct(ctx,selected.weighted)],
          [current,selected.known?show(selected.coupons):null],
          [t("Intérêts après renouvellement à périmètre égal","Like-for-like renewed interest"),selected.known?show(selected.known*rate/100):null],
          [t("Variation annuelle à périmètre égal","Like-for-like annual change"),show(selected.change)]
        ])}
        <p class="muted">${t("Seule cette année est refinancée en totalité au taux saisi. L’écart compare uniquement les coupons fixes connus, hors bons à escompte, taux variables et obligations indexées.",
         "Only this year is fully refinanced at the entered rate. The change compares known fixed coupons only, excluding discount bills, variable rates and indexed bonds.")}</p>
        <details><summary>${selected.rows.length} ${t("titres à échéance","maturing securities")}</summary>
        ${selected.rows.map(r=>`<div class="br-line">${link(issuer(r,ctx.lang)+" · "+idOf(r),r.official_url)}
          <span>${esc(show(r.outstanding_amount))} ${badge(ctx,r)}</span></div>`).join("")}</details>
      </section>
    </div></section>`;
}

const toDate = value=>new Date(value+"T12:00:00Z");
const iso = date=>date.toISOString().slice(0,10);
function torontoDay(now) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Toronto",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  return ["year","month","day"].map(k=>parts.find(v=>v.type===k).value).join("-");
}
export function tenderDeadline(auction) {
  const clock = auction.auction_time;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock) || !auction.auction_date) return null;
  const local = Date.parse(auction.auction_date+"T"+clock+":00Z");
  if (!finite(local)) return null;
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Toronto", timeZoneName:"shortOffset"}).formatToParts(local);
  const offset = /^GMT([+-]\d+)$/.exec(parts.find(p=>p.type==="timeZoneName")?.value || "");
  return offset ? local-Number(offset[1])*3600000 : null;
}
export function nextTender(rows,now) {
  const day = torontoDay(now);
  return rows.filter(r=>r.status!=="result" && r.auction_date>=day)
    .map(r=>({...r,deadline:tenderDeadline(r)}))
    .filter(r=>r.deadline==null || r.deadline>now)
    .sort((a,b)=>a.auction_date.localeCompare(b.auction_date) || (a.deadline??Infinity)-(b.deadline??Infinity))[0];
}
function countdown(ctx, row, now) {
  if (!row) return ctx.t("Aucune date à venir dans la sélection","No upcoming date in selection");
  if (row.deadline==null) {
    const days = dayNumber(row.auction_date)-dayNumber(torontoDay(now));
    return days>0 ? `${days} ${ctx.t("j · heure à confirmer","d · time unconfirmed")}` : ctx.t("Aujourd’hui · heure à confirmer","Today · time unconfirmed");
  }
  const seconds = Math.max(0, Math.ceil((row.deadline-now)/1000));
  const clock = [Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,"0")).join(":");
  return seconds ? `${Math.floor(seconds/86400)} ${ctx.t("j","d")} ${clock}` : ctx.t("Heure limite atteinte","Bid deadline reached");
}
function shiftMonth(month,delta) {
  const d=toDate(month+"-01");
  d.setUTCMonth(d.getUTCMonth()+delta);
  return iso(d).slice(0,7);
}
function calendar(ctx,items,month,selected) {
  const {t} = ctx;
  const locale = ctx.lang+"-CA";
  const first = toDate(month+"-01");
  const weekdays = Array.from({length:7},(_,i)=>new Date(Date.UTC(2024,0,i+1)).toLocaleDateString(locale,{weekday:"short",timeZone:"UTC"}));
  const days = new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  const title = first.toLocaleString(locale,{month:"long",year:"numeric",timeZone:"UTC"});
  const byDay = new Map();
  for (const r of items) byDay.set(r.auction_date, (byDay.get(r.auction_date)||0)+1);
  const cells = Array.from({length:days},(_,i)=>{
    const d = month+"-"+String(i+1).padStart(2,"0");
    const n = byDay.get(d);
    const text = `${d} · ${n} ${t("titres","securities")}`;
    return n ? `<button data-day="${esc(d)}" title="${esc(text)}" aria-label="${esc(text)}" aria-pressed="${selected===d}">${i+1}<small>${n}</small></button>` : `<span>${i+1}</span>`;
  });
  return `<div class="br-cal">
      <div class="br-title"><button data-month="-1" aria-label="${t("Mois précédent","Previous month")}">←</button><strong>${esc(title)}</strong>
      <button data-month="1" aria-label="${t("Mois suivant","Next month")}">→</button></div>
      <div class="br-week">${weekdays.map(w=>`<small>${esc(w)}</small>`).join("")}${"<span></span>".repeat((first.getUTCDay()+6)%7)}
      ${cells.join("")}</div>
      <p class="muted">${t("Le chiffre sous la date indique le nombre de titres. Sélectionnez le jour pour filtrer.","The count under each date shows the number of securities. Select a day to filter.")}</p></div>`;
}
function auctionControls(ctx, rows, f) {
  const {t}=ctx;
  const l=labels(ctx);
  const all=t("Tous","All");
  return `<section class="panel">
    ${titleLine(t("Adjudications du Canada","Canada auctions"),resetButton(t))}
    <div class="controls">
    ${select("security_type",t("Type de titre","Security"),choices(rows,"security_type",all,l),f.security_type)}
    ${select("status",t("État","Status"),choices(rows,"status",all,l),f.status)}
    ${select("term",t("Terme","Term"),choices(rows,"term",all),f.term)}
    ${input("start",t("À partir du","From"),f.start,"date")}
    ${input("end",t("Jusqu’au","Through"),f.end,"date")}
    </div></section>`;
}

function auctionView(ctx,filtered,rows,f,page,next,month) {
  const {t,fmt} = ctx;
  const l = labels(ctx);
  const last = filtered.filter(r=>r.status==="result").sort((a,b)=>b.auction_date.localeCompare(a.auction_date))[0];
  const cards = rows.slice(page*PAGE,(page+1)*PAGE).map(r=>{
    const term = r.term ? " · "+esc(r.term) : "";
    const rate = r.average_yield ?? r.allotment_yield;
    return `<details class="br-security"><summary>
      <span><b>${esc(r.auction_date)}</b><small>${r.auction_time?esc(r.auction_time)+" ET":""}</small></span>
      <span>${esc(l[r.security_type])}${term}<small>${esc(r.isin)}</small></span>
      <span><small>${t("Échéance","Maturity")}</small>${esc(r.maturity_date)}</span>
      <span><small>${r.awarded_amount?t("Adjugé","Awarded"):t("Proposé","Offered")}</small>${esc(cash(ctx,r.awarded_amount??r.offered_amount,"CAD"))}</span>
      <span><small>${finite(r.allotment_yield)?t("Taux d’adjudication","Allotment yield"):t("Rendement moyen","Mean yield")}</small>${esc(pct(ctx,rate))}</span>
      <span><span class="br-chip">${esc(l[r.status])}</span>${badge(ctx,r)}</span></summary>
      <section class="br-pane">${details([
         [t("Annonce prévue des conditions","Scheduled details release"),r.announcement_date],
         [t("Règlement","Settlement"),r.settlement_date],
         ["Coupon",pct(ctx,r.coupon_percent)],
         [t("Proposé","Offered"),cash(ctx,r.offered_amount,"CAD",true)],
         [t("Adjugé","Awarded"),cash(ctx,r.awarded_amount,"CAD",true)],
         [t("Couverture","Bid-to-cover"),finite(r.coverage_ratio)?fmt(r.coverage_ratio,3)+" ×":null],
      ])}
      ${link(t("Banque du Canada · données CSV","Bank of Canada · CSV"),r.official_url)}
      ${r.schedule_url?link(t("Calendrier · CSV","Schedule · CSV"),r.schedule_url):""}</section></details>`;
  }).join("");
  return `<div class="grid br-auction">
    ${calendar(ctx,filtered,month,f.day)}
    <div class="br-pane"><small>${t("Prochaine adjudication de la sélection","Next auction in selection")}</small>
      <h3>${next ? esc(next.auction_date+" · "+l[next.security_type]) : "—"}</h3>
      <strong class="br-clock" role="timer">${esc(countdown(ctx,next,Date.now()))}</strong>
      <p class="muted">${next ? esc(l[next.status]+" · "+(next.auction_time?next.auction_time+" ET":t("horaire non publié","time not published"))) : ""}</p>
      ${next?`<button data-day="${esc(next.auction_date)}" class="primary">${t("Voir cette date","View this date")}</button>`:""}
      ${last?`<small>${t("Dernier résultat disponible","Latest result available")} · ${esc(last.auction_date)}</small>
      <b>${esc(l[last.security_type])} · ${esc(cash(ctx,last.awarded_amount,"CAD"))}</b>`:""}
      <p class="muted">${t("Heures limites de soumission de Toronto. Dates provisoires susceptibles de changer. La source ne fournit pas systématiquement les deux montants.","Toronto bid deadlines. Tentative dates may change. The source does not always publish both amounts.")}</p>
    </div></div>
    ${titleLine(`<span role="status">${rows.length} ${t("titres","securities")}</span>`,
        (f.day?`<button data-day="">${esc(f.day)} ×</button>`:"")+select("order",t("Ordre","Order"),{
          next:t("Prochaines, puis résultats","Upcoming, then results"),"-auction_date":t("Plus récentes","Latest"),auction_date:t("Plus anciennes","Oldest"),
          "-average_yield":t("Rendement moyen","Average yield"),"-coverage_ratio":t("Couverture","Coverage")
        },f.order)+ downloadButton(t,rows.length))}
    ${cards || noRows(t)}${pager(rows.length,page,t)}`;
}

function exportRows(ctx,rows,f,day) {
  if(ctx.view==="wall") {
    const groups = maturityWall(rows,day,f.currency,f.years,Number(f.rate));
    const csv = [["year","currency","principal","concentration_percent","comparable_principal","weighted_coupon_percent","renewal_percent","annual_cost","comparable_annual_change","count","as_of"]];
    for(const g of groups) csv.push([g.year,f.currency,g.principal,g.concentration,g.known,g.weighted,Number(f.rate),g.annual,g.change,g.rows.length,day]);
    return csv;
  }
  const keys=ctx.view==="auctions" ? [
    "security_type","isin","term","announcement_date","auction_date","auction_time","settlement_date","maturity_date","currency","offered_amount","awarded_amount","coupon_percent","average_yield","allotment_yield","coverage_ratio","status","stale","official_url"
  ] : [
    "issuer_level","issuer","city","jurisdiction","isin","cusip","series","bond_type","issue_date","issue_year","settlement_date","maturity_date","maturity_year","currency","coupon_percent","coupon_kind","yield_percent","issue_amount","outstanding_amount","coupon_conflict","balance_conflict","rating","rating_date","observed_at","checked_at","stale","official_url","report_url"
  ];
  return [keys,...rows.map(r=>keys.map(k=>r[k]))];
}

export async function mount(root, ctx) {
  const {view,params} = ctx;
  const auctions = view==="auctions";
  const wall = view==="wall";
  const response = await ctx.api(auctions ? "/fixed-income/auctions" : "/fixed-income/registry");
  const records = auctions ? response?.auctions : response?.issues;
  if(!Array.isArray(records)) throw new Error("missing issuer data");
  const all = view==="sustainable" ? records.filter(r=>themes.includes(r.bond_type)) : records;
  const day = response.as_of;
  const key = "anatole.fixed-income.v3."+view;
  const defaults = {currency:wall?"CAD":"", years:"10", rate:"4", order:auctions?"next":"maturity"};
  const saved = read(key,{});
  let f = {...defaults,...(saved && typeof saved==="object"?saved:{})};
  const province = params?.get("region") || params?.get("province");
  if(province && all.some(x=>x.jurisdiction===province)) f={...defaults,jurisdiction:province};
  if(params?.get("query") && !auctions) f={...defaults,query:params.get("query").slice(0,100)};
  if(auctions && params?.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(params.get("date")) && finite(dayNumber(params.get("date")))) f={...defaults,day:params.get("date")};
  let rows = [], page=0, month="", timer;
  function setup() {
    clearInterval(timer);
    root.innerHTML = `${auctions ? auctionControls(ctx,all,f):registryControls(ctx,all,f)}<section class="panel br-result"></section>${sourcePanel(response,ctx)}`;
    for(const select of root.querySelectorAll("select")) f[select.name]=select.value;
    for(const input of root.querySelectorAll("input")) f[input.name]=input.value;
  }
  function draw() {
    clearInterval(timer);
    const result = root.querySelector(".br-result");
    if (auctions) {
      const filtered = all.filter(r=> (!f.term || r.term===f.term) && (!f.security_type || r.security_type===f.security_type)
        && (!f.status || r.status===f.status) && (!f.start || r.auction_date>=f.start) && (!f.end || r.auction_date<=f.end));
      const next = nextTender(filtered, Date.now());
      if(!month) month=(f.day || next?.auction_date || filtered.at(-1)?.auction_date || day).slice(0,7);
      const subset = filtered.filter(r=>!f.day || f.day===r.auction_date);
      rows = f.order === "next" ?
        [...sorted(subset.filter(x=>x.status!=="result"),"auction_date"), ...sorted(subset.filter(x=>x.status==="result"),"-auction_date")] :
        sorted(subset,f.order);
      result.innerHTML = auctionView(ctx,filtered,rows,f,page,next,month);
      if(next) {
        const clock = root.querySelector(".br-clock");
        timer = setInterval(()=>{
          if(!clock.isConnected){ clearInterval(timer); return; }
          if(next.deadline!=null && Date.now()>=next.deadline) { draw(); return; }
          clock.textContent=countdown(ctx,next,Date.now());
        },next.deadline==null ? 60000 : 1000);
      }
    } else {
      if(f.order==="-outstanding_amount" && !f.currency) f.order="maturity";
      rows=sorted(filterRegistry(all,f,day),f.order);
      result.innerHTML = wall ? wallView(ctx,rows,f,day) : registryList(ctx,rows,f,day,page,all.length);
    }
  }
  function onEdit(event) {
    const control=event.target;
    const name=control.name;
    if(!name || (control.tagName==="SELECT")!==(event.type==="change"))return;
    f[name]=control.value;
    if(name!=="order") {f.day=""; month="";}
    page=0;
    save(key,f);
    draw();
    if(name==="order")root.querySelector('[name="order"]')?.focus({preventScroll:true});
  }
  root.addEventListener("change",onEdit);
  root.addEventListener("input",onEdit);
  root.addEventListener("click",e=>{
    const button=e.target.closest("button");
    if (!button || button.disabled || !root.contains(button)) return;
    const d=button.dataset;
    if ("export" in d) {download(exportRows(ctx,rows,f,day),"Anatole-"+view+"-"+day);return;}
    let focus;
    if ("clear" in d) {
      f={...defaults}; month=""; page=0; setup();focus="[data-clear]";
    } else if("page" in d) {
      page=Math.max(0,Math.min(Math.ceil(rows.length/PAGE)-1,page+Number(d.page)));
      focus=".br-security summary";
    } else if ("wallYear" in d){
      f.year=Number(d.wallYear);
      focus="[data-wall-year][aria-pressed=true]";
    } else if ("month" in d){
      month=shiftMonth(month,Number(d.month));
      focus=`[data-month="${d.month}"]`;
    } else if ("day" in d) {
      f.day=f.day===d.day?"":d.day;
      if(d.day) month=d.day.slice(0,7);
      page=0;
      focus=d.day?`[data-day="${d.day}"]`:"[data-month='1']";
    } else return;
    save(key,f);
    draw();
    if(focus)root.querySelector(focus)?.focus({preventScroll:!("page" in d)});
  });
  setup();
  draw();
}
