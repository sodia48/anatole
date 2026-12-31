import { commercialExample } from "./sales-demo";
import Workspace from "./Workspace";
import words from "./copy.json";
import { cash } from "./model";
import reference from "./reference.json";
import { pilot as demo, morning, template } from "./demo";
import { forms, labels } from "./schema";
import { studio, study, permutation } from "./example";
import wordsExecution from "./execution.json";
import "./workspace.css";
import "./execution.css";
import "./profile.css";
import "./desk.css";
import { House, ChartNoAxesCombined, CircleDollarSign, Sparkles, Copy, ChartLine, Columns3, Target, SquareCheck, UserRound, Menu } from "lucide-react";

// Icons are static and stay server-rendered. The local workspace handles all actions.
const icons = [House, ChartNoAxesCombined, CircleDollarSign, Sparkles, Copy, ChartLine, Columns3, Target, SquareCheck, UserRound]
  .map((Icon, i) => <Icon key={i} aria-hidden="true" size={21} strokeWidth={1.5} />);

// Localize only literal, built-in demo strings, including previously exported fixtures.
// Short, stable wire keys on fixed captions only. Human-readable names
// stay beside each call and in the source dictionary, verified by tests.
const executionCopy = Object.fromEntries(
  Object.entries(wordsExecution).map(([k, v]) => [k.split(" ")[0], v]),
);
const copy: Record<string, string[]> = Object.fromEntries(
  Object.entries(words).map(([k, v]) => [k.split(" ")[0], v]),
);
for (const [value, fr, en] of [
  ["Relancer le devis", "Relancer le devis", "Follow up on quote"],
  ["Examiner les conditions", "Examiner les conditions", "Review terms"],
  ["Valider le besoin", "Valider le besoin", "Confirm requirements"],
  ["Crédit au compte / Cleared funds", "Crédit au compte", "Cleared funds"],
  ["Accord écrit / Written extension", "Accord écrit", "Written extension"],
  ["Tirage confirmé / Confirmed draw", "Tirage confirmé", "Confirmed draw"],
  ["Bail / Lease · L22", "Bail · L22", "Lease · L22"],
  ["Démo / Demo", "Démo", "Demo"],
])
  copy["fixture:" + value] = [fr, en];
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
const track = ["gate", "todo", "owner", "follow", "state", "proof", "posted", "actual"];
const specific = {
  move: track,
  credit: ["asked", "approved", "repay", "interest", "liquid", ...track],
  asset: ["depreciation", "maintenance"],
  hire: ["count", "burden", "onboard"],
  sale: ["costDelta", "collect"],
};
// These are static public values and an explicitly fictitious example only.
const statements = [
  "revenue",
  "cost",
  "expenses",
  "net",
  "assets",
  "liabilities",
  "equity",
  "ar",
  "inv",
  "ap",
  "debt",
  "operatingCash",
  "capex",
];
const support = [
  ["loan", "Prêt", "loan"],
  ["wage", "Salaire", "wage"],
  ["support", "Expansion", "support"],
  ["grant", "Subvention", "grant"],
  ["tax", "Crédit fiscal", "tax"],
];
const stats = Object.fromEntries(
  reference.stats.map(({ code, zone, current, gross }) => [code + "-" + zone, { current, gross }]),
);
const data = { ...reference, stats };
const sampleBase = cash(demo);
const sample = {
  gap: sampleBase.gap,
  a: sampleBase.rows.map((r) => r.end),
  b: cash(demo, "high").rows.map((r) => r.end),
};
export default function Page() {
  return (
    <Workspace
      {...{
        icons,
        sources: [
          "https://open.canada.ca/data/en/dataset/3f9e1080-4a08-4c0f-ace7-1b94a1afd61d",
          "https://open.canada.ca/data/en/dataset/4e75337e-70d0-4ed7-92d1-3b85192ec6b1",
        ],
        menu: (
          <details className="desk-menu">
            <summary aria-label="Anatole · Menu">
              <b>A</b>
              <span>anatole<small>PME / PTI</small></span>
              <Menu size={19} strokeWidth={1.5} aria-hidden="true" />
            </summary>
          </details>
        ),
        examples: {
          sales: commercialExample(),
          book: studio(),
          study: study(),
          conflict: permutation(),
          words: { ...executionCopy, reviewJob: copy.reviewJob, reviewWhy: copy.reviewWhy },
        },
        statements,
        support,
        sample,
        copy,
        data,
        forms,
        labels,
        demo,
        morning,
        template,
        formulas,
        tabs,
        groups,
        specific,
      }}
    />
  );
}
