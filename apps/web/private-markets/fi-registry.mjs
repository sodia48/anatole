import {chip, download, escape as esc, palette, period, read, save, select, source, stat, table} from "./eco-utils.mjs";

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
const matured = (r, day) => r.maturity_date ? r.maturity_date<=day : r.maturity_month ? r.maturity_month<day.slice(0,7) : yearOf(r)<Number(day.slice(0,4));
const idOf = r => r.isin || r.cusip || r.series || [r.issue_year, r.maturity_year].filter(Boolean).join(" → ");
const labelDate = r => r.observed_at || r.checked_on || r.checked_at?.slice(0,10);
const names = {
  "Government of Canada": "Gouvernement du Canada", "Province of Ontario": "Ontario",
  "Province of New Brunswick": "Nouveau-Brunswick", "Province of Newfoundland and Labrador": "Terre-Neuve-et-Labrador",
  "City of Toronto": "Ville de Toronto", "City of Vancouver": "Ville de Vancouver", "City of Ottawa":"Ville d’Ottawa",
  "City of Winnipeg":"Ville de Winnipeg","City of Moncton":"Ville de Moncton",
  "Government of the Northwest Territories":"Gouvernement des Territoires du Nord-Ouest",
  "Province of Alberta":"Alberta", "Province of British Columbia":"Colombie-Britannique",
  "Province of Nova Scotia":"Nouvelle-Écosse", "Province of Prince Edward Island":"Île-du-Prince-Édouard",
  "Province of Saskatchewan":"Saskatchewan", "Province of Manitoba":"Manitoba"
};
function issuer(r, lang) {
  if (lang === "fr") return names[r.issuer] ?? r.issuer;
  return r.issuer === "Gouvernement du Québec" ? "Province of Quebec" : r.issuer;
}
function labels({t}) {
  return {
    federal:t("Fédéral","Federal"), provincial:t("Provinces","Provinces"),
    municipal:t("Municipalités","Municipalities"), corporate:t("Sociétés","Corporate"),
    provincial_agency:t("Organismes provinciaux","Provincial agencies"), territorial_agency:t("Organismes territoriaux","Territorial agencies"),
    territorial:t("Territoires","Territories"),serial:t("Remboursements échelonnés","Serial repayments"),range:t("Fourchette de taux","Rate range"),
    pooled:t("Financement regroupé","Pooled finance"), government:t("Administrations publiques","Government"),
    finance:t("Finance","Finance"), energy:t("Énergie","Energy"), telecom:t("Télécommunications","Telecom"),
    transport:t("Transport","Transport"), health:t("Santé","Health"), retail:t("Commerce","Retail"),
    industry:t("Industrie","Industrial"), real_estate:t("Immobilier","Real estate"),
    discount:t("Escompte","Discount"), inflation:t("Indexé","Indexed"), fixed_float:t("Fixe puis variable","Fixed to floating"),
    reset:t("Révisable","Reset"), step_up:t("Progressif","Step-up"), published:t("Taux publié","Published rate"),
    subordinated:t("Subordonné","Subordinated"), senior:t("Prioritaire","Senior"),
    bullet:t("Remboursement à l’échéance","Bullet"), amortizer:t("Amortissable","Amortizing"),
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
const date = (v,t) => period(v,t,false,"short");
const amount = ({lang},n,max,min=2) => (n===0?0:n).toLocaleString(lang+"-CA",
  n && Math.abs(n)<.5*10**-max ? {maximumSignificantDigits:2} :
  {minimumFractionDigits:min,maximumFractionDigits:max}).replace(/^-/, "−");
function cash(ctx, n, currency, precise = false) {
  if (!finite(n)) return "—";
  const {t} = ctx;
  const unit = currency || t("$ · devise non précisée", "$ · currency unspecified");
  if (precise || Math.abs(n) < 1e6) return amount(ctx,n,2,Number.isInteger(n)?0:2)+" "+unit;
  return (Math.abs(n)>=1e9 ? amount(ctx,n/1e9,3)+" "+t("G","B") : amount(ctx,n/1e6,3)+" M")+"\u00a0"+unit;
}
const pct = (ctx,n) => finite(n) ? amount(ctx,n,4)+ctx.t("\u00a0%","%") : "—";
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
    <p>${t("Données de la Banque du Canada regroupées par Anatole. Les originaux sont accessibles gratuitement auprès de la Banque.","Bank of Canada data grouped by Anatole. The original data are available free from the Bank.")}</p>
    <ul>${sources.map(r=>`<li>${link(r.key,r.official_url)} · ${esc(names[r.status])} · ${esc(r.count)} ${t("fiches","records")}
      ${r.observed_at ? ` · ${t("dernière observation","last observation")} ${esc(date(r.observed_at,t))}` : ""}
      ${r.checked_at ? ` · ${t("consulté le","checked on")} ${esc(date(r.checked_at.slice(0,10),t))} ${esc(r.checked_at.slice(11,16))} UTC` : r.checked_on ? " · "+esc(date(r.checked_on,t)) : ""}</li>`).join("")}</ul></details>`;
}
function pager(total, page, t) {
  const pages = Math.ceil(total / PAGE);
  if (pages < 2) return "";
  return `<nav class="br-pager" aria-label="Pagination"><button data-page="-1" ${!page?"disabled":""}>← ${t("Précédent","Previous")}</button>
    <span>${page+1} / ${pages}</span><button data-page="1" ${page+1>=pages?"disabled":""}>${t("Suivant","Next")} →</button></nav>`;
}
function when(r, ctx) {
  if (!labelDate(r)) return "";
  return (r.observed_at ? ctx.t("Au ","As of ") : ctx.t("Consulté le ","Checked on ")) + date(labelDate(r),ctx.t);
}
function details(items,title) {
  const cells=items.filter(([,v])=>v!=null && v!=="" && v!=="—").map(([k,v])=>
    `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
  return cells ? `${title?`<h4>${title}</h4>`:""}<dl class="br-details">${cells}</dl>` : "";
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
    if (!["issuer_level","issuer","jurisdiction","city","currency","sector","rating"].every(k=>!f[k] || f[k]===r[k])) return false;
    if(f.bond_type && f.bond_type!==r.bond_type && !(f.bond_type==="benchmark" && r.benchmark))return false;
    if(f.scope==="taps" && !r.reopenings)return false;
    if(f.scope==="balance" && !r.outstanding_amount)return false;
    if(f.scope==="matured" && !matured(r,day))return false;
    if (f.issue_year && Number(f.issue_year)!==r.issue_year) return false;
    if (!between(r.coupon_percent,f.coupon_min,f.coupon_max) || !between(yearOf(r),f.first_year,f.last_year)) return false;
    if (!between(finite(r.outstanding_amount) ? r.outstanding_amount/1e6 : null,f.min_amount,f.max_amount)) return false;
    const days = daysLeft(r,day);
    if (!between(days == null ? null : days/365.2425,f.min_term,f.max_term)) return false;
    const text = normalized([r.issuer,issuer(r,"fr"),issuer(r,"en"),r.borrower,r.isin,r.cusip,r.series,r.city,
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
    ${select("sector",t("Secteur","Sector"),choices(rows,"sector",all,codes),f.sector)}
    ${select("jurisdiction",t("Territoire","Jurisdiction"),wall ? options("CA AB BC MB NB NL NS NT NU ON PE QC SK YT".split(" "),all) : choices(rows,"jurisdiction",all),f.jurisdiction)}
    ${select("issuer",t("Émetteur","Issuer"),choices(rows,"issuer",all,issuerNames),f.issuer)}
    ${select("currency",t("Devise","Currency"),wall ? Object.fromEntries(unique(rows.map(r=>r.currency)).map(x=>[x,x])) : choices(rows,"currency",all),f.currency)}
    ${select("bond_type",t("Type de titre","Security type"),choices(rows,"bond_type",all,codes),f.bond_type)}`;
  const title = wall ? t("Mur des échéances","Maturity wall") : view==="sustainable" ? t("Obligations responsables","Sustainable finance") : t("Titres canadiens","Canadian securities");
  return `<section class="panel br-controls">${titleLine(wall?`<span translate="no">${title}</span>`:title,resetButton(t))}
    ${view==="registry"?`<div class="controls">${select("scope",t("Périmètre","Scope"),{
      active:t("Registre courant","Current register"), balance:t("Encours documenté","Reported outstanding"),
      matured:t("Échus","Matured"), taps:t("Avec réouvertures","With reopenings"), all:t("Registre et archives","Register and archives")
    },f.scope)}</div>`:""}
    ${wall?"":input("query",t("Recherche instantanée","Quick search"),f.query,"search",t("Émetteur, CUSIP, ISIN, ville ou échéance","Issuer, CUSIP, ISIN, city or maturity"))}
    <div class="controls">${common}</div>
    ${wall?`<div class="controls">
      ${select("years",t("Horizon","Horizon"),{"1":t("1 an","1 year"),"3":t("3 ans","3 years"),"5":t("5 ans","5 years"),"10":t("10 ans","10 years"),"20":t("20 ans","20 years"),"30":t("30 ans","30 years"),"200":t("Toutes les échéances","All maturities")},f.years)}
      ${select("stack",t("Empiler par","Stack by"),{issuer:t("Émetteur","Issuer"),sector:t("Secteur","Sector"),jurisdiction:t("Territoire","Jurisdiction")},f.stack)}
      ${select("scenario",t("Renouvellement","Refinancing"),scenarios(t),f.scenario)}
      ${f.scenario==="rate"?input("rate",t("Taux de renouvellement (%)","Refinancing rate (%)"),f.rate,"number","",-10):""}
      ${f.scenario==="custom"?input("shock",t("Variation (pb)","Change (bp)"),f.shock,"number","",-1000):""}
      </div><p class="muted">${t("Le scénario ne s’applique qu’à l’année choisie. Les encours ne sont jamais additionnés entre devises.","The scenario applies only to the selected year. Balances are never summed across currencies.")}</p>`:
      `<details><summary>${t("Filtres avancés","More filters")}</summary><div class="controls">
      ${select("city",t("Ville","City"),choices(rows,"city",all),f.city)}
      ${select("issue_year",year,choices(rows,"issue_year",all),f.issue_year || "")}
      ${rows.some(r=>r.rating)?select("rating",t("Note publiée à l’émission","Published rating at issue"),choices(rows,"rating",all),f.rating):""}
      ${input("coupon_min",t("Coupon min. (%)","Min. coupon (%)"),f.coupon_min,"number")}
      ${input("coupon_max",t("Coupon max. (%)","Max. coupon (%)"),f.coupon_max,"number")}
      ${input("first_year",t("Échéance dès","Maturity from"),f.first_year,"number","2027")}
      ${input("last_year",t("Échéance jusqu’en","Maturity through"),f.last_year,"number","2050")}
      ${input("min_term",t("Durée min. (ans)","Min. term (years)"),f.min_term,"number")}
      ${input("max_term",t("Durée max. (ans)","Max. term (years)"),f.max_term,"number")}
      ${input("min_amount",t("Encours min. (M)","Min. outstanding (M)"),f.min_amount,"number")}
      ${input("max_amount",t("Encours max. (M)","Max. outstanding (M)"),f.max_amount,"number")}
      </div><p class="muted">${t("Une durée résiduelle exige une date exacte. Choisir une devise pour comparer les montants. Les notes de crédit exigent un droit de diffusion.","Remaining term requires exact dates. Select a currency to compare amounts. Credit ratings require distribution rights.")}</p></details>`}
    </section>`;
}
const coupon = (ctx,r) => r.coupon_kind==="range"?pct(ctx,r.coupon_min)+" – "+pct(ctx,r.coupon_max):pct(ctx,r.coupon_percent);
const couponLabel = (t,r) => ["fixed_float","reset","step_up"].includes(r.coupon_kind)?t("Coupon initial","Initial coupon"):"Coupon";
const maturity = (t,r) => date(r.maturity_date || r.maturity_month || r.maturity_year,t);
function cardDetails(ctx,r,day) {
  const {t,fmt} = ctx;
  const days = daysLeft(r,day);
  const l=labels(ctx);
  const links = [link(t("Fiche officielle","Official record"),r.official_url)];
  if(r.terms_url)links.push(link(t("Modalités","Terms"),r.terms_url));
  if(r.balance_url)links.push(link(t("Encours au bilan","Balance sheet amount"),r.balance_url));
  if(r.benchmark_url)links.push(link(t("Références de la Banque du Canada","Bank of Canada benchmarks"),r.benchmark_url));
  if(r.yield_source && r.yield_source!==r.official_url)links.push(link(t("Résultats d’adjudication","Auction results"),r.yield_source));
  if(r.purchase_url)links.push(link(t("Achat historique","Historical purchase")+" · "+date(r.purchase_date,t),r.purchase_url));
  if (r.program_url) links.push(link(t("Programme","Programme"),r.program_url));
  if (r.report_url && r.report_url!==r.official_url) links.push(link(r.project==="telus"?t("Cadre et objectifs","Framework and targets"):t("Affectation des fonds","Allocation report"),r.report_url));
  const explanation = r.project ? project(ctx,r.project) : "";
  const unknown=t("N/D","N/A");
  const full=n=>cash(ctx,n,r.currency,true);
  return `<section class="br-pane">
    ${explanation?`<p>${esc(explanation)}</p>`:""}
    ${r.evidence==="CBPP" || r.evidence==="PBPP"?`<p>${t("Achat historique de la Banque du Canada. Le montant acheté ne donne pas l’encours actuel.","Historical Bank of Canada purchase. The amount bought does not establish today's balance.")}</p>`:""}
    ${r.pooled?`<p>${r.borrower?t("Seule la part de l’emprunteur est présentée.","Only the borrower’s share is shown."):t("Émission regroupée. Aucune ventilation par ville n’est déduite.","Pooled issue. No city allocation is inferred.")}</p>`:""}
    ${details([
      [t("Émetteur juridique","Legal issuer"),r.issuer],[t("Emprunteur final","Final borrower"),r.borrower || (r.pooled?unknown:null)],
      [t("Prêteur","Lender"),r.lender],
      [t("Catégorie","Category"),l[r.issuer_level]],[t("Territoire","Jurisdiction"),r.jurisdiction],[t("Secteur","Sector"),l[r.sector]],
      ["ISIN",r.isin],["CUSIP",r.cusip],[t("Série","Series"),r.series],
    ],t("Émetteur et titre","Issuer and security"))}
    ${details([
      [t("Émission","Issue"),date(r.issue_date,t) || r.issue_year],
      [t("Dernier règlement observé","Last settlement observed"),date(r.settlement_date,t)],
      [t("Échéance","Maturity"),maturity(t,r)],
      [t("Durée résiduelle","Remaining term"),days==null || days<=0 ? null : fmt(days/365.2425,2)+t(" ans"," years")],
      [t("Référence","Benchmark"),r.benchmark && r.benchmark+" · "+date(r.benchmark_date,t)+(r.benchmark_stale?t(" · à revérifier"," · recheck"):"")],
      [t("Type de taux","Rate type"),l[r.coupon_kind]],[t("Révision","Reset"),date(r.reset_date,t)],
      [t("Paiements par an","Payments per year"),r.frequency ? String(r.frequency)+(r.later_frequency?" → "+r.later_frequency:""):unknown],
      [t("Rang","Seniority"),l[r.seniority] || unknown],[t("Remboursement","Repayment"),l[r.repayment]],
      [t("Rappel possible dès","Callable from"),date(r.call_from,t)],
      [t("Conditions de rappel","Call terms"),r.call_type==="whole"?t("En totalité aux dates prévues","In whole on scheduled dates"):r.call_type==="regulatory"?t("Sous approbation réglementaire","Subject to regulatory approval"):r.call_type==="noncallable"?t("Non rachetable","Non-callable"):null],
    ],t("Dates et modalités","Dates and terms"))}
    ${details([
      [r.coupon_kind==="range"?t("Fourchette publiée","Reported range"):couponLabel(t,r),coupon(ctx,r)],
      [t("Rendement à l’émission","Issue yield"),finite(r.yield_percent)?pct(ctx,r.yield_percent):unknown],
      [t("Rendement de marché","Market yield"),finite(r.market_yield)?pct(ctx,r.market_yield):unknown],
      [t("Notation à l’émission","Rating at issuance"),r.rating?r.rating+" · "+date(r.rating_date,t):unknown],
    ],t("Coupon et rendements","Coupon and yields"))}
    ${details([
      [t("Devise","Currency"),r.currency],
      [t("Montant publié","Reported amount"),full(r.reported_amount)],
      [t("Émissions cumulées","Cumulative issuance"),full(r.issued_total)],
      [r.settlement_date?t("Montant de la tranche","Tranche amount"):t("Montant émis","Amount issued"),full(r.issue_amount)],
      [t("Encours déclaré","Reported outstanding"),full(r.outstanding_amount)],
      [t("Valeur comptable","Carrying amount"),full(r.carrying_value)],
      [t("Réouvertures observées","Observed reopenings"),r.reopenings],
      [t("Première détection","First detected"),date(r.first_seen_at,t)],
      [t("Dernière variation de l’encours","Latest change in balance"),r.balance_change?full(r.balance_change.delta)+" · "+date(r.balance_change.date,t):null],
      [t("Encours précédent","Prior balance"),r.balance_change?full(r.balance_change.before)+" · "+date(r.balance_change.prior_date,t):null],
    ],t("Émissions et encours","Issuance and balances"))}
    ${r.taps?.map(x=>`<span>${t("Réouverture","Reopening")} · ${esc(x.year)} · ${esc(full(x.amount))}</span>`).join("")||""}
    ${r.auction_count?`<div><button type="button" data-sales="${esc(r.isin)}" data-due="${esc(r.maturity_date)}">${t("Voir les adjudications","Show auctions")} (${esc(r.auction_count)})</button><div aria-live="polite"></div></div>`:""}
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
      <span><small>${couponLabel(t,r)}</small>${esc(coupon(ctx,r))}</span>
      <span><small>${matured(r,day)?t("Échu","Matured"):r.uncertain_maturity?t("Date à confirmer","Exact date unknown"):t("Échéance","Maturity")}</small>${esc(maturity(t,r))}</span>
      <span><small>${finite(r.outstanding_amount)?t("Encours","Outstanding"):finite(r.issue_amount)?t("Montant émis","Issued"):t("Montant publié","Reported amount")}</small>${esc(cash(ctx,r.outstanding_amount ?? r.issue_amount ?? r.reported_amount,r.currency))}</span>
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
  const boundary=String(last)+asOf.slice(4);
  const grouped = new Map();
  const seen = new Set();
  for (const r of rows) {
    const year = yearOf(r), amount = r.outstanding_amount;
    // For year-only observations the current year may already have settled.
    if (!currency || currency !== r.currency || !finite(amount) || amount<=0 ||
        !Number.isInteger(year) || year>last || year<first ||
        (r.maturity_date ? r.maturity_date<=asOf || r.maturity_date>boundary : year===first)) continue;
    const id = r.isin || r.cusip;
    if(id && seen.has(id)) continue;
    if(id) seen.add(id);
    const g = grouped.get(year) || {year,principal:0,known:0,coupons:0,dated:0,termAmount:0,rows:[]};
    g.principal += amount;
    g.rows.push(r);
    if(r.maturity_date){g.dated+=amount;g.termAmount+=amount*daysLeft(r,asOf)/365.2425;}
    // Discount bills and inflation-linked or floating coupons have incompatible
    // charges. Their principal remains in the wall but not the comparison.
    if (finite(r.coupon_percent) && (!r.coupon_kind || r.coupon_kind==="fixed") && !["bill","cash_bill","real_return"].includes(r.bond_type)) {
      g.known += amount;
      g.coupons += amount*r.coupon_percent/100;
    }
    grouped.set(year,g);
  }
  const total = [...grouped.values()].reduce((s,g)=>s+g.principal,0);
  return [...grouped.values()].sort((a,b)=>a.year-b.year).map(g=>({
    ...g, concentration:g.principal/total*100, weighted:g.known ? 100*g.coupons/g.known : null,
    term:g.dated?g.termAmount/g.dated:null,
    annual:g.principal*rate/100,
    change:g.known ? g.known*rate/100-g.coupons : null
  }));
}


const shocks=[-200,-100,-50,-25,0,25,50,100,200,300];
function scenarios(t) {
  const names=[t("Forte baisse","Sharp decline"),t("Baisse importante","Large decline"),t("Baisse modérée","Moderate decline"),
    t("Baisse limitée","Small decline"),t("Stabilité","Unchanged"),t("Hausse limitée","Small rise"),t("Hausse modérée","Moderate rise"),
    t("Hausse importante","Large rise"),t("Forte hausse","Sharp rise"),t("Choc majeur","Major shock")];
  return {...Object.fromEntries(shocks.map((x,i)=>["bp"+x,names[i]+" · "+(x>0?"+":"")+String(x).replace("-","−")+t(" pb"," bp")])),
    custom:t("Variation libre (pb)","Custom shift (bp)"),rate:t("Taux cible (%)","Target rate (%)")};
}

function shockValue(f){
  if(f.scenario==="rate")return null;
  const bp=f.scenario==="custom"?filterValue(f.shock):shocks.find(x=>"bp"+x===f.scenario);
  return finite(bp)&&bp>=-1000&&bp<=3000?bp:NaN;
}

export function simulateRollover(group,bp,target,revenue=null){
  const available=group.known>0;
  if(!available || (bp==null?!finite(target):!finite(bp)))return null;
  const delta=bp==null?group.known*target/100-group.coupons:group.known*bp/10000;
  return {principal:group.known,current:group.coupons,replacement:group.coupons+delta,
    change:delta,extra:Math.max(0,delta),saving:Math.max(0,-delta),balance:-delta,
    rate:bp==null?target:group.weighted+bp/100,
    revenue_share:finite(revenue)&&revenue>0?100*delta/revenue:null};
}

function summarize(ctx,rows,key){
  const amounts=new Map(), l=labels(ctx);
  for(const r of rows){
    const label=(key==="issuer"?issuer(r,ctx.lang):l[r[key]]||r[key])||ctx.t("Non classé","Unclassified");
    amounts.set(label,(amounts.get(label)||0)+r.outstanding_amount);
  }
  return [...amounts].sort((a,b)=>b[1]-a[1]);
}

function stackView(ctx,groups,peak,selected,f){
  const show=n=>cash(ctx,n,f.currency);
  const breakdown=summarize(ctx,groups.flatMap(x=>x.rows),f.stack);
  const keys=breakdown.map(([key])=>key);
  const color=key=>palette[keys.indexOf(key)%palette.length];
  const bars=groups.map(g=>{
    const text=`${g.year} · ${show(g.principal)} · ${pct(ctx,g.concentration)}`;
    const blocks=summarize(ctx,g.rows,f.stack).map(([label,amount])=>
      `<i title="${esc(label+" · "+show(amount))}" style="width:${100*amount/peak.principal}%;background:${color(label)}"></i>`).join("");
    return `<button data-wall-year="${g.year}" title="${esc(text)}" aria-label="${esc(text)}" aria-pressed="${g===selected}">
      <b>${g.year}</b><span class="br-meter">${blocks}</span><span>${esc(show(g.principal))}</span></button>`;
  }).join("");
  return `<div class="br-bars">${bars}</div><div class="legend">${keys.map(chip).join("")}</div>
    <div class="br-split">${summarize(ctx,selected.rows,f.stack).map(([label,value])=>
      `<div class="br-line"><span>${chip(label,keys.indexOf(label))}</span><b>${esc(show(value))} · ${esc(pct(ctx,100*value/selected.principal))}</b></div>`).join("")}</div>`;
}

function budgetBase(selected,currency,series) {
  const group=selected.rows[0];
  if(currency!=="CAD"||!["provincial","federal"].includes(group?.issuer_level)
      ||selected.rows.some(r=>r.issuer!==group.issuer))return null;
  const source=series.find(s=>s.key==="revenue"&&s.region===group.jurisdiction&&s.unit==="CAD");
  const point=source?.observations?.filter(p=>finite(p[1])&&p[1]>0&&Number(p[0])<=selected.year)
    .sort(([a],[b])=>Number(b)-Number(a))[0];
  return point?{year:point[0],value:point[1],url:source.source_url}:null;
}

function balances(ctx,all,f,day){
  const {t}=ctx;
  const cross=filterRegistry(all,{...f,currency:""},day);
  const byCurrency=unique(cross.map(x=>x.currency)).map(c=>{
    const amount=maturityWall(cross,day,c,f.years,0).reduce((s,g)=>s+g.principal,0);
    return amount?stat(c,cash(ctx,amount,c)):null;
  });
  const provinces=filterRegistry(all,{...f,issuer_level:"provincial",issuer:"",jurisdiction:"",city:""},day);
  const grouped=maturityWall(provinces,day,f.currency,f.years,0);
  const rows=summarize(ctx,grouped.flatMap(x=>x.rows),"issuer");
  return `<details><summary>${t("Par devise et par province","Currencies and provinces")}</summary>
    <p class="muted">${t("Même sélection, montants distincts sans conversion.","Same selection, separate balances without conversion.")}</p>
    <div class="stats">${byCurrency.join("")}</div>
    ${rows.length?`<p>${t("Comparaison des provinces dans la devise et sur l’horizon choisis. Le filtre géographique est levé pour cette comparaison.","Provinces compared in the selected currency and horizon, across all regions.")}</p>
      ${rows.map(([label,amount])=>`<div class="br-line"><span>${esc(label)}</span><b>${esc(cash(ctx,amount,f.currency))}</b></div>`).join("")}`:""}
    </details>`;
}

function fiscalPlans(ctx,series,f,day){
  const {t}=ctx;
  const plans=series.filter(s=>s.key==="maturity_plan"&&s.unit==="CAD"&&s.observations?.length);
  if(!plans.length)return "";
  const plan=plans.find(r=>r.region===f.plan) || plans.find(r=>r.region===f.jurisdiction) || plans[0];
  const from=Number(day.slice(0,4))+(day.slice(5)>"03-31"?1:0);
  const data=plan.observations.filter(([y,n])=>y>=from&&y<from+Number(f.years)&&finite(n));
  const top=Math.max(1,...data.map(p=>Math.abs(p[1])));
  return `<section class="panel br-plans">
      <h3>${t("Échéanciers budgétaires agrégés","Aggregate fiscal schedules")}</h3>
      <p class="muted">${t("Exercices clos en mars, en CAD. Chaque périmètre reste distinct et ne s’ajoute pas au mur des titres. Les coupons individuels ne sont pas publiés ici.","March fiscal year-ends in CAD. The schedules have different scopes and are not added to the securities wall. Individual coupons are not available here.")}</p>
      <div class="controls">${select("plan",t("Administration","Government"),Object.fromEntries(plans.map(p=>[p.region,p.region])),plan.region)}</div>
      <p>${link(plan["label_"+ctx.lang],plan.source_url)} · ${t("Solde au","Balance at")} ${esc(date(plan.as_of,t))} ${badge(ctx,plan)}</p>
      <p class="muted">${t("Une partie de l’exercice en cours peut déjà avoir été remboursée.","Current-year amounts may already be partially repaid.")}</p>
      ${data.map(([year,n])=>`<div class="br-fiscal"><span>${esc(year)}</span><meter min="0" max="${top}" value="${Math.abs(n)}"></meter><b>${esc(cash(ctx,n,"CAD"))}</b></div>`).join("") || noRows(t)}
      ${data.length?`<button type="button" data-plan="${esc(plan.region)}">${t("Exporter cet échéancier","Export this schedule")} CSV</button>`:""}
    </section>`;
}

function wallView(ctx,rows,f,day,all,series) {
  const {t,fmt} = ctx;
  const rate = filterValue(f.rate), bp=shockValue(f);
  if (Number.isNaN(bp) || (bp===null&&(rate==null || rate< -10 || rate>100))) return `<p role="alert">${t("Saisir un taux de −10 à 100 % ou une variation de −1 000 à +3 000 pb.","Enter a rate between −10 and 100% or a shift from −1,000 to +3,000 bp.")}</p>`;
  const groups = maturityWall(rows,day,f.currency,f.years,rate);
  const show = n => cash(ctx,n,f.currency);
  const count = groups.reduce((n,r)=>n+r.rows.length,0);
  const extra=fiscalPlans(ctx,series,f,day);
  if (!groups.length) return `<p role="status" class="notice">${t("Aucun encours vérifié à refinancer sur cet horizon. Les montants émis ne sont pas substitués aux encours.","No verified balances to refinance within this horizon. Issue amounts do not substitute for outstanding balances.")}</p>${extra}`;
  const total = groups.reduce((n,r)=>n+r.principal,0);
  const peak = groups.reduce((a,b)=>a.principal>=b.principal ? a : b);
  const selected = groups.find(g=>g.year===f.year) || peak;
  const base=budgetBase(selected,f.currency,series);
  const model=simulateRollover(selected,bp,rate,base?.value);
  const note = t("Nominal hors inflation. Sans date précise, l’année courante est exclue et la dernière année est retenue en entier. Les encours absents ou contradictoires sont exclus.",
    "Nominal values before inflation. Where only a year is known the current year is excluded and the last year included in full. Missing or conflicting balances are excluded.");
  return `<div class="stats">
    ${stat(t("Capital à échéance","Maturing principal"),show(total),t("Sur l’horizon choisi","Selected horizon"))}
    ${stat(t("Pic de refinancement","Peak refinancing"),peak.year,show(peak.principal))}
    ${stat(t("Concentration au pic","Peak concentration"),pct(ctx,peak.concentration))}
    ${stat(t("Titres retenus","Included securities"),`${count} / ${rows.length}`,t("Sélection filtrée","Filtered universe"))}
    </div><p class="muted">${note}</p>
    ${groups.some(g=>g.rows.some(r=>r.stale))?`<p class="notice">${t("Certaines échéances proviennent de bilans antérieurs. Vérifiez la date et la source des encours ci-dessous.","Some maturities come from older snapshots. Check balance dates and sources below.")}</p>`:""}
    <section class="viz br-viz">
    ${titleLine(t("Capital à refinancer par année","Refinancing by year"),downloadButton(t,count)+`<button type="button" data-expand>${t("Agrandir","Expand")}</button>`)}
    <div class="grid"><div>
      <p class="muted">${t("Sélectionnez une année pour en simuler le renouvellement.","Select a year to simulate its refinancing.")}</p>
      ${stackView(ctx,groups,peak,selected,f)}</div>
      <section class="br-pane br-scenario" aria-live="polite">
        <h3>${selected.year} · ${esc(scenarios(t)[f.scenario])}</h3>
        ${details([
          [t("Capital à échéance","Maturing principal"),show(selected.principal)],
          [t("Part du capital retenu","Share of selected principal"),pct(ctx,selected.concentration)],
          [t("Durée résiduelle pondérée (dates précises)","Weighted term (exact dates)"),selected.dated?fmt(selected.term,2)+t(" ans"," years")+" · "+show(selected.dated):null],
        ],t("Capital à refinancer","Principal to refinance"))}
        ${details([
          [t("Capital à coupon comparable","Principal with comparable coupon"),show(selected.known)],
          [t("Coupon moyen pondéré","Weighted coupon"),pct(ctx,selected.weighted)],
          [t("Coupons annuels connus","Known annual coupons"),show(model?.current)],
        ],t("Coupons fixes","Fixed coupons"))}
        ${details([
          [t("Taux moyen simulé","Simulated average rate"),pct(ctx,model?.rate)],
          [t("Nouvelle charge annuelle comparable","Comparable annual cost after renewal"),show(model?.replacement)],
          [t("Coût supplémentaire","Additional cost"),show(model?.extra)],
          [t("Économie potentielle","Potential savings"),show(model?.saving)],
          [t("Intérêts après renouvellement intégral au taux cible","Interest if fully rolled at target rate"),bp==null?show(selected.annual):null],
          [t("Incidence indicative sur le solde public","Indicative fiscal balance impact"),base?show(model?.balance):null],
          [t("Écart / revenus de référence","Change / reference revenue"),pct(ctx,model?.revenue_share)]
        ],t("Simulation annuelle","Annual simulation"))}
        ${model&&base?`<p>${link(t("Revenus","Revenue")+" · "+base.year+" · "+show(base.value),base.url)}. ${t("Référence historique, toutes choses égales par ailleurs.","Historical reference, all else held constant.")}</p>`:""}
        ${model&&model.rate<0?`<p class="notice">${t("Cette hypothèse conduit à un taux moyen négatif.","The assumed rate is negative.")}</p>`:""}
        <p class="muted">${t("Sur une année pleine après refinancement des échéances sélectionnées. Écart sur coupons fixes connus, hors bons à escompte, taux variables et titres indexés. Une variation de 100 pb vaut un point de pourcentage.",
         "Full-year effect after refinancing this year’s maturities. Changes apply to known fixed coupons only, excluding discount bills, variable rates and indexed bonds. A shift of 100 bp is one percentage point.")}</p>
        <details><summary>${selected.rows.length} ${t("titres à échéance","maturing securities")}</summary>
        ${selected.rows.map(r=>`<div class="br-line">${link(issuer(r,ctx.lang)+" · "+idOf(r),r.balance_url||r.official_url)}
          <span>${esc(show(r.outstanding_amount))} · ${esc(when(r,ctx))} ${badge(ctx,r)}</span></div>`).join("")}</details>
      </section>
    </div>${balances(ctx,all,f,day)}</section>${extra}`;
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
    const text = n && `${date(d,t)} · ${n} ${t("titres","securities")}`;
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
  return `<section class="panel br-controls">
    ${titleLine(t("Adjudications du Canada","Canada auctions"),resetButton(t))}
    <div class="controls">
    ${select("scope",t("Périmètre","Scope"),{active:t("Récentes et prévues","Recent and scheduled"),all:t("Archives depuis 1998","Archives since 1998")},f.scope)}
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
      <span><b>${esc(date(r.auction_date,t))}</b><small>${r.auction_time?esc(r.auction_time)+" ET":""}</small></span>
      <span>${esc(l[r.security_type])}${term}<small>${esc(r.isin)}</small></span>
      <span><small>${t("Échéance","Maturity")}</small>${esc(maturity(t,r))}</span>
      <span><small>${finite(r.awarded_amount)?t("Adjugé","Awarded"):t("Proposé","Offered")}</small>${esc(cash(ctx,r.awarded_amount??r.offered_amount,"CAD"))}</span>
      <span><small>${finite(r.average_yield)?t("Rendement moyen","Mean yield"):t("Taux d’adjudication","Allotment yield")}</small>${esc(pct(ctx,rate))}</span>
      <span><span class="br-chip">${esc(l[r.status])}</span>${badge(ctx,r)}</span></summary>
      <section class="br-pane">${details([
         [t("Annonce prévue des conditions","Scheduled details release"),date(r.announcement_date,t)],
         [t("Règlement","Settlement"),date(r.settlement_date,t)],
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
      <h3>${next ? esc(date(next.auction_date,t)+" · "+l[next.security_type]) : "—"}</h3>
      <strong class="br-clock" role="timer">${esc(countdown(ctx,next,Date.now()))}</strong>
      <p class="muted">${next ? esc(l[next.status]+" · "+(next.auction_time?next.auction_time+" ET":t("horaire non publié","time not published"))) : ""}</p>
      ${next?`<button data-day="${esc(next.auction_date)}" class="primary">${t("Voir cette date","View this date")}</button>`:""}
      ${last?`<small>${t("Dernier résultat disponible","Latest result available")} · ${esc(date(last.auction_date,t))}</small>
      <b>${esc(l[last.security_type])} · ${esc(cash(ctx,last.awarded_amount,"CAD"))}</b>`:""}
      <p class="muted">${t("Heures limites de soumission de Toronto. Dates provisoires susceptibles de changer. La source ne fournit pas systématiquement les deux montants.","Toronto bid deadlines. Tentative dates may change. The source does not always publish both amounts.")}</p>
    </div></div>
    ${titleLine(`<span role="status">${rows.length} ${t("titres","securities")}</span>`,
        (f.day?`<button data-day="">${esc(date(f.day,t))} ×</button>`:"")+select("order",t("Ordre","Order"),{
          next:t("Prochaines, puis résultats","Upcoming, then results"),"-auction_date":t("Plus récentes","Latest"),auction_date:t("Plus anciennes","Oldest"),
          "-average_yield":t("Rendement moyen","Average yield"),"-coverage_ratio":t("Couverture","Coverage")
        },f.order)+ downloadButton(t,rows.length))}
    ${cards || noRows(t)}${pager(rows.length,page,t)}`;
}

function exportRows(ctx,rows,f,day) {
  if(ctx.view==="wall") {
    const groups = maturityWall(rows,day,f.currency,f.years,Number(f.rate));
    const csv = [["year","currency","principal","concentration_percent","comparable_principal","weighted_coupon_percent","weighted_term_years","dated_balance","shift_bp","renewal_percent","comparable_annual_interest","comparable_renewed_interest","comparable_annual_change","count","as_of"]];
    for(const g of groups){
      const bp=shockValue(f), model=simulateRollover(g,bp,filterValue(f.rate));
      csv.push([g.year,f.currency,g.principal,g.concentration,g.known,g.weighted,g.term,g.dated,bp,model?.rate,model?.current,model?.replacement,model?.change,g.rows.length,day]);
    }
    return csv;
  }
  const keys=ctx.view==="auctions" ? [
    "security_type","isin","term","announcement_date","auction_date","auction_time","settlement_date","maturity_date","currency","offered_amount","awarded_amount","coupon_percent","average_yield","allotment_yield","coverage_ratio","status","stale","official_url"
  ] : [
    "issuer_level","issuer","borrower","pooled","sector","city","jurisdiction","isin","cusip","series","bond_type","issue_date","issue_year","settlement_date","maturity_date","maturity_month","maturity_year","currency","coupon_percent","coupon_kind","frequency","later_frequency","reset_date","seniority","call_from","yield_percent","yield_source","issue_amount","outstanding_amount","reported_amount","coupon_conflict","balance_conflict","rating","rating_date","benchmark","auction_count","reopenings","observed_at","checked_at","checked_on","stale","official_url","report_url"
  ];
  return [keys,...rows.map(r=>keys.map(k=>r[k]))];
}

async function showSales(ctx,button){
  const {t}=ctx;
  const container=button.nextElementSibling;
  if(container.querySelector("table")){
    container.hidden=!container.hidden;
    button.setAttribute("aria-expanded",String(!container.hidden));
    return;
  }
  button.disabled=true;
  container.textContent=t("Lecture des résultats…","Reading results…");
  const q=new URLSearchParams({isin:button.dataset.sales,maturity_date:button.dataset.due});
  const result=await ctx.api("/fixed-income/security?"+q);
  button.disabled=false;
  if(!result?.auctions?.length){container.textContent=t("Résultats indisponibles. Réessayez.","Results unavailable. Try again."); return;}
  button.setAttribute("aria-expanded","true");
  container.innerHTML=table([t("Adjudication","Auction"),t("Règlement","Settlement"),t("Adjugé","Awarded"),
    t("Encours avant","Before"),t("Encours après","After"),t("Rendement moyen","Average yield"),t("Rendement d’adjudication","Allotment yield")],
    result.auctions.map(r=>[link(date(r.auction_date,t),r.official_url),esc(date(r.settlement_date,t)),
      ...[r.awarded_amount,r.prior_amount,r.after_amount].map(n=>esc(cash(ctx,n,r.currency))),
      esc(pct(ctx,r.average_yield)),esc(pct(ctx,r.allotment_yield))]));
}

function coverage(ctx,c){
  const {t}=ctx;
  if(!c)return "";
  return `<div class="stats">${stat(t("Registre courant","Current register"),ctx.fmt(c.active_count),ctx.fmt(c.with_outstanding)+t(" encours publiés"," reported balances"))}
    ${stat(t("Échus","Matured"),ctx.fmt(c.history_count))}
    ${stat(t("Émetteurs, archives comprises","Issuers incl. archives"),ctx.fmt(c.issuers))}
    ${stat(t("Titres documentés","Documented issues"),ctx.fmt(c.unique_count),ctx.fmt(c.distinct_isins)+t(" ISIN distincts"," distinct ISINs"))}</div>
    <p class="muted">${c.uncertain_maturities?esc(ctx.fmt(c.uncertain_maturities))+t(" échéances à confirmer cette année. "," dates to confirm this year. "):""}${t("Un ISIN de bon peut être réutilisé après échéance. Les réouvertures sont regroupées par ISIN et échéance. Une date future ne prouve pas qu’un titre reste en circulation.","Bill ISINs may be reused after maturity. Reopenings are grouped by ISIN and maturity. Future maturity alone does not prove an issue is outstanding.")}</p>`;
}

export async function mount(root, ctx) {
  const {view,params} = ctx;
  const auctions = view==="auctions";
  const wall = view==="wall";
  const finance=wall?ctx.api("/canada/public-finance"):null;
  const response = await ctx.api(auctions ? "/fixed-income/auctions" : "/fixed-income/registry");
  const records = auctions ? response?.auctions : response?.issues;
  if(!Array.isArray(records)) throw new Error("missing issuer data");
  const live = view==="sustainable" ? records.filter(r=>themes.includes(r.bond_type)) : records;
  let all=live, series=[], archive, version=0;
  const day = response.as_of;
  const key = "anatole.fixed-income.v3."+view;
  const defaults = {currency:wall?"CAD":"", years:"10", rate:"4", scenario:"bp100", shock:"75",
    scope:"active",stack:"issuer",order:auctions?"next":"maturity"};
  const saved = read(key,{});
  let f = {...defaults,...(saved && typeof saved==="object"?saved:{})};
  const province = params?.get("region") || params?.get("province");
  if(province && /^[A-Z]{2}$/.test(province)) f={...defaults,jurisdiction:province,plan:province};
  if(params?.get("query") && !auctions) f={...defaults,query:params.get("query").slice(0,100)};
  if(auctions && params?.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(params.get("date")) && finite(dayNumber(params.get("date")))) f={...defaults,day:params.get("date")};
  let rows = [], page=0, month="", timer;
  function setup() {
    clearInterval(timer);
    root.innerHTML = `${view==="registry"?coverage(ctx,response.coverage):""}${auctions ? auctionControls(ctx,all,f):registryControls(ctx,all,f)}
      <div class="br-err" role="status"></div><section class="panel br-result"></section>${sourcePanel(response,ctx)}`;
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
      result.innerHTML = wall ? wallView(ctx,rows,f,day,all,series) : registryList(ctx,rows,f,day,page,all.length);
    }
  }
  async function scope(){
    const request=++version;
    let missing=false;
    if((view==="registry" && ["all","matured","taps"].includes(f.scope)) || (auctions && f.scope==="all")){
      if(!archive){
        root.querySelector(".br-err").textContent=ctx.t("Chargement des archives…","Loading archives…");
        const history=await ctx.api("/fixed-income/"+(auctions?"auctions":"registry")+"?history=true");
        if(request!==version)return;
        archive=auctions?history?.auctions:history?.issues;
      }
      if(!Array.isArray(archive)){missing=true;f.scope="active";all=live;}
      else all=auctions||f.scope==="matured"?archive:[...live,...archive];
    } else all=live;
    setup();draw();
    if(missing)root.querySelector(".br-err").textContent=ctx.t("Archives indisponibles. Sélection courante conservée.","Archives unavailable. Showing current data.");
  }
  function onEdit(event) {
    const control=event.target;
    const name=control.name;
    if(!name || (control.tagName==="SELECT")!==(event.type==="change"))return;
    f[name]=control.value;
    if(name==="jurisdiction")f.plan=f.jurisdiction;
    if(name!=="order") {f.day=""; month="";}
    page=0;
    save(key,f);
    if(name==="scope"){scope();return;}
    if(name==="scenario")setup();
    draw();
    if(name==="scenario"||name==="plan")root.querySelector("select[name="+name+"]")?.focus({preventScroll:true});
    if(name==="order")root.querySelector('[name="order"]')?.focus({preventScroll:true});
  }
  root.addEventListener("change",onEdit);
  root.addEventListener("input",onEdit);
  root.addEventListener("click",e=>{
    const button=e.target.closest("button");
    if (!button || button.disabled || !root.contains(button)) return;
    const d=button.dataset;
    if("sales" in d){showSales(ctx,button);return;}
    if("plan" in d){
      const s=series.find(x=>x.key==="maturity_plan"&&x.region===d.plan);
      if(s)download([["region","year_end","CAD","as_of","source"],...s.observations.map(([y,n])=>[s.region,y,n,s.as_of,s.source_url])],"Anatole-"+s.region+"-"+day);
      return;
    }
    if ("export" in d) {download(exportRows(ctx,rows,f,day),"Anatole-"+view+"-"+day);return;}
    let focus;
    if ("clear" in d) {
      f={...defaults}; month=""; page=0; version++; all=live; setup();focus="[data-clear]";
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
  if(f.scope!=="active")await scope();
  if(finance){
    const data=await finance;
    if(Array.isArray(data?.series)&&root.isConnected){series=data.series;draw();}
  }
}
