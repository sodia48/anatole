import mapStyles from "@/components/cockpit/MarketHeatmap.module.css";
import contributionStyles from "@/components/cockpit/Contribution.module.css";
import { sectorNames } from "@anatole/shared/basket";
import { words } from "@/components/cockpit/labels";
import { Explore } from "@/components/EconomicLab";
import { CockpitClient } from "@/components/cockpit/CockpitClient";

export const dynamic = "force-dynamic";

export default function CockpitPage() {
  return <><Explore links={[]} markets="overview" /><CockpitClient mapStyles={mapStyles} ui={contributionStyles} sectors={sectorNames} words={words} templates={[
    ["Vue générale des marchés", "Market overview", "tape breadth map movers sectors rates"],
    ["Investisseur canadien", "Canadian investor", "watch rates map breadth sectors"],
    ["Investisseur en dividendes", "Dividend investor", "dividends watch rates"],
    ["Analyse fondamentale", "Fundamental analysis", "reports watch sectors movers"],
    ["Analyse technique", "Technical analysis", "chart movers map tape"],
    ["Matières premières", "Natural resources", "resources chart map sectors"],
    ["Macroéconomie canadienne", "Canadian macroeconomy", "rates breadth sectors map"],
    ["Suivi de portefeuille", "Portfolio tracking", "portfolio watch breadth movers"],
  ]} labels={{
    map: ["Carte du marché", "Market map"], movers: ["Palmarès", "Movers"],
    sectors: ["Secteurs", "Sectors"], tape: ["Cotations", "Ticker"],
    watch: ["Listes de surveillance", "Watchlists"], breadth: ["Participation", "Market breadth"],
    chart: ["Graphique", "Chart"], reports: ["Résultats", "Financial results"],
    rates: ["Taux Canada", "Canada rates"], dividends: ["Dividendes", "Dividends"],
    resources: ["Énergie et matériaux", "Energy and materials"], portfolio: ["Portefeuille", "Portfolio"],
  }} /></>;
}
