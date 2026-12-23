import type { ReactNode } from "react";
import "./eco.css";
import { LabPanel } from "./LabPanel";

const views = {
  finance: ["Finances publiques", "Public finances"],
  map: ["Carte du Canada", "Canada map"],
  province: ["Profils régionaux", "Regional profiles"],
  compare: ["Comparateur", "Compare regions"],
  transmission: ["Taux et économie", "Rates and economy"],
  index: ["Santé économique", "Economic health"],
  monitor: ["Ralentissement", "Slowdown monitor"],
  shock: ["Scénarios", "Scenarios"],
  calendar: ["Calendrier élargi", "Expanded calendar"],
  news: ["Décryptage", "Release analysis"],
  alerts: ["Alertes macro", "Macro alerts"],
  quality: ["Qualité des données", "Data quality"],
  focus: ["Focus macro", "Macro Focus"],
  portfolio: ["Sensibilité macroéconomique", "Macro sensitivity"],
  renewal: ["Renouvellement hypothécaire", "Mortgage renewal"],
  shopping: ["Repères bancaires", "Banking benchmarks"],
  curve: ["Évolution de la courbe des taux", "Yield curve history"],
  heatmap: ["Carte thermique", "Heatmap"],
  international: ["International", "International"],
  decisions: ["Politique monétaire", "Monetary policy"],
  real: ["Inflation et taux réels", "Inflation and real yields"],
  spreads: ["Écarts", "Spreads"],
  registry: ["Recherche obligataire", "Bond search"],
  auctions: ["Adjudications", "Auctions"],
  sustainable: ["Finance durable", "Sustainable debt"],
  wall: ["Mur des échéances", "Maturity wall"],
  ladder: ["Échelle obligataire", "Bond ladder"],
  income: ["Revenus", "Income"],
  risk: ["Risque et DV01", "Risk and DV01"],
  funds: ["FNB obligataires", "Bond ETFs"],
} as const;

type View = keyof typeof views;
const Canada: View[] = ["finance","map","province","compare","transmission","index","monitor","shock","calendar","news","alerts"];
const bonds: View[] = ["curve","heatmap","international","spreads","real","decisions","registry","auctions","sustainable","wall","ladder","income","risk","funds"];
const tools: View[] = ["focus","portfolio","renewal","shopping"];
const text = (fr:ReactNode,en:ReactNode) => <><span className="el-fr">{fr}</span><span className="el-en">{en}</span></>;
function item(key:View, active?:View, extra?:string) {
  const path = bonds.includes(key) ? "/taux-obligations/marches" : "/canada/observatoire";
  return <a key={key} data-tool={key} translate={["curve","wall","decisions"].includes(key)?"no":undefined} href={path+"?view="+key+(extra||"")} aria-current={active===key?"page":undefined}>
    {text(views[key][0],views[key][1])}
  </a>;
}

const privateTools = {
  overview: ["Marchés privés", "Private Markets"],
  news: ["Bulletin des marchés privés", "Private markets digest"],
  deals: ["Financements privés", "Private deals"],
  network: ["Réseau d’investisseurs", "Investor network"],
  radar: ["Radar pré-IPO", "Pre-IPO radar"],
  watch: ["Suivi des entreprises", "Company watchlist"],
  map: ["Investissements par région", "Investment by region"],
  compare: ["Comparateur public et privé", "Public and private comparison"],
} as const;

export function Explore({links,extra,markets}:{links:View[];extra?:string;markets?:keyof typeof privateTools}) {
  return <div className="eco-access">
    {links.map(k=>item(k,undefined,extra))}
    {markets && <a href={markets === "map" ? "/canada/observatoire?view=map&layer=private" : "/marches-prives?view="+markets}>
      {text(privateTools[markets][0],privateTools[markets][1])}
    </a>}
  </div>;
}

export async function EconomicLab({searchParams,bond=false}:{searchParams:Promise<{view?:string; meeting?:string; detail?:string}>;bond?:boolean}) {
  const requested=(await searchParams).view;
  const view:View=requested && Object.hasOwn(views,requested)?requested as View:bond?"curve":"finance";
  const RateWatch=view==="decisions"?(await import("./fixed-income/RateWatch")).RateWatch:null;
  const isRates=bonds.includes(view);
  const group=isRates?bonds:tools.includes(view)?tools:Canada;
  const other=isRates?["finance","map","transmission","calendar","alerts"] as View[]:["curve","registry","wall","auctions"] as View[];
  return <div className="eco-lab" data-canada={!bond && !isRates ? "" : undefined} data-economic={view}>
    <header>
      <div className="eco-trail"><a href="/canada">Canada 360</a> / <a href="/taux-obligations">{text("Taux & Obligations","Rates & Bonds")}</a></div>
      <h1 translate={["curve","wall","decisions"].includes(view)?"no":undefined}>{text(views[view][0], views[view][1])}</h1>
      <nav aria-label="Outils / Tools">{group.map(k=>item(k,view))}</nav>
    </header>
    {RateWatch&&<RateWatch query={await searchParams}/>}
    <LabPanel key={view} alerts={view==="alerts"}>
      <div className="panel" role="status">{text("Chargement des observations…","Loading observations…")}</div>
    </LabPanel>
    <footer>
      <h2>{text("Explorer aussi","Explore more")}</h2>
      <div className="eco-access">{[...other,...(group===tools?Canada:tools)].map(k=>item(k,view))}{item("quality",view)}<a href="/canada#assistant">{text("Assistant Canada","Canada Assistant")}</a></div>
    </footer>
    <script type="module" async src="/eco-lab.mjs"/>
  </div>;
}
