import Workspace from "./Workspace";
import copy from "./copy.json";
import data from "./reference.json";
import { pilot as demo, template } from "./demo";
import { forms, labels } from "./schema";
import "./workspace.css";

const formulas = {
  bfr: "Clients + stocks − fournisseurs|Receivables + inventory − payables",
  growth: "Revenus / exercice précédent de même durée − 1|Revenue / preceding equal-length period − 1",
  gross: "(Revenus − coût des ventes) / revenus|(Revenue − cost of sales) / revenue",
  op: "(Marge brute en $ − charges) / revenus|(Gross profit − expenses) / revenue",
  net: "Résultat net / revenus|Net income / revenue",
  current: "Actif courant / passif courant|Current assets / current liabilities",
  quick: "(Actif courant − stocks) / passif courant|(Current assets − inventory) / current liabilities",
  working: "Actif courant − passif courant|Current assets − current liabilities",
  assetsDebt: "Dette financière / actif total|Financial debt / total assets",
  leverage: "Dette financière / capitaux propres|Financial debt / equity",
  coverage: "Résultat d’exploitation / intérêts|Operating income / interest",
  dso: "Clients moyens × jours / ventes à crédit|Average receivables × days / credit sales",
  dpo: "Fournisseurs moyens × jours / achats à crédit|Average payables × days / credit purchases",
  dio: "Stocks moyens × jours / coût des ventes|Average inventory × days / cost of sales",
  cycle: "DSO + DIO − DPO",
  even: "Coûts fixes / (1 − coûts variables / revenus)|Fixed costs / (1 − variable costs / revenue)",
  free: "Flux d’exploitation − immobilisations|Operating cash − capital outlays",
};
const tabs = [
  "Diagnostic financier|Financial checkup",
  "Intelligence sectorielle|Industry intelligence",
  "Financement|Financing",
  "Simulateur stratégique|Strategy simulator",
  "Partenaires 360|Partners 360",
];
const groups = {
  profile: ["name", "currency"],
  period: ["from", "revenue", "assets", "ar0", "fixed"],
  order: ["partner", "shipped", "amount", "stock"],
  partner: ["name", "need", "action"],
};
const specific = {
  credit: ["asked", "approved", "repay", "interest"],
  asset: ["depreciation", "maintenance"],
  hire: ["count", "burden", "onboard"],
  sale: ["costDelta", "collect"],
};
export default function Page() {
  return <Workspace {...{ copy, data, forms, labels, demo, template, formulas, tabs, groups, specific }} />;
}
