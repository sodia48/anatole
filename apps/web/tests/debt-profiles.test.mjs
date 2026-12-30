import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(relative, overrides = {}) {
  const source = readFileSync(new URL(relative, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  new Function("require", "exports", outputText)((id) => overrides[id] ?? require(id), exports);
  return exports;
}
const formatting = load("../lib/debt-profile-format.ts");
const directory = load("../lib/fixed-income-directory.ts");
const charts = load("../app/taux-obligations/Charts.tsx", { "@/components/fixed-income/FixedIncomeClient.module.css": { default: {} } });
const Page = load("../app/taux-obligations/page.tsx", {
  "@/components/EconomicLab": load("../components/EconomicLab.tsx", {
    "./eco.css": {}, "./LabPanel": load("../components/LabPanel.tsx", {
      "@/components/providers/AccountProvider": { useAccount: () => ({ user: null }) },
    }),
  }),
  "./Charts": charts,
  "../../public/anatole-bonds.mjs": await import("../public/anatole-bonds.mjs"),
  "@/lib/debt-profile-format": formatting,
  "@/lib/fixed-income-directory": directory,
  "@/components/fixed-income/FixedIncomeClient.module.css": { default: {} },
}).default;
const quality = { status: "limited", freshness: "unavailable", observed_at: null };
const base = { coverage: "limited", borrowing_program_amount: null, debt_outstanding: null,
  average_term: null, recent_issues: [], green_social_sustainable_program: null, quality,
  source_urls: ["https://www.finances.gouv.qc.ca/investor_relations/"] };
const rich = { coverage: "partial", quality: { ...quality, status: "partial" } };
async function render(t, tab, rows) {
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => rows }));
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ tab }) }));
  assert.match(html, /href="\/canada\/observatoire\?view=finance"/);
  return html;
}

test("debt amounts use locale, millions/billions and at most two decimals", () => {
  assert.equal(formatting.formatDebtAmount(23_465_000_000, "fr"), "23,47 G CAD");
  assert.equal(formatting.formatDebtAmount(23_465_000_000, "en"), "23.47 B CAD");
  assert.equal(formatting.formatDebtAmount(251_000_000, "fr"), "251 M CAD");
  assert.equal(formatting.formatDebtAmount(600_000_000, "en", "USD"), "600 M USD");
});

test("province SSR renders only available facts and stably sorts richer profiles first", async (t) => {
  const rows = [
    { ...base, code: "YT", name: "Yukon" },
    { ...base, ...rich, code: "QC", name: "Québec", borrowing_program_amount: 23_465_000_000, fiscal_year: "2026-27",
      quality: { ...rich.quality, freshness: "delayed", observed_at: "2026-06-29T00:00:00Z" } },
    { ...base, ...rich, code: "ON", name: "Ontario", borrowing_program_amount: 46_200_000_000 },
    { ...base, code: "NU", name: "Nunavut" },
  ];
  const html = await render(t, "provinces", rows);
  assert.ok(html.indexOf("Québec") < html.indexOf("Ontario") && html.indexOf("Ontario") < html.indexOf("Yukon"));
  assert.ok(html.indexOf("Yukon") < html.indexOf("Nunavut"));
  assert.match(html, /23,47 G CAD/);
  assert.match(html, /46,2 G CAD/);
  assert.match(html, /2026-06-29/);
  assert.match(html, /Source officielle vérifiée; profil chiffré non encore structuré\./);
  assert.match(html, /Official source verified; structured numeric profile not yet available\./);
  assert.doesNotMatch(html, /N\/D|N\/A|Dette en cours|Terme moyen|Dernière émission/);
  assert.equal((html.match(/target="_blank"/g) ?? []).length, 4);
});

test("municipal SSR shows Toronto, Vancouver and Quebec facts without zero or missing-data rows", async (t) => {
  const rows = [
    { ...base, slug: "montreal", city: "Montréal", province: "QC" },
    { ...base, ...rich, slug: "toronto", city: "Toronto", province: "ON", recent_issues: [
      { issue_amount: 450_000_000, currency: "CAD", settlement_date: "2026-04-17", coupon_percent: 4.5, maturity_date: "2055-03-11" },
    ] },
    { ...base, ...rich, slug: "vancouver", city: "Vancouver", province: "BC", bond_programs: ["Green Bond Program", "General Debenture Program"] },
    { ...base, ...rich, slug: "quebec", city: "Québec", province: "QC", borrowing_program_amount: 251_000_000, fiscal_year: "2026" },
  ];
  const html = await render(t, "municipalities", rows);
  assert.ok(html.indexOf("Toronto") < html.indexOf("Montréal"));
  assert.match(html, /450 M CAD/);
  assert.match(html, /251 M CAD/);
  assert.match(html, /Green Bond Program · General Debenture Program/);
  assert.match(html, /Source officielle vérifiée; aucune donnée obligataire structurée exploitable pour le moment\./);
  assert.doesNotMatch(html, /N\/D|N\/A/);
  const sourceOnly = html.slice(html.lastIndexOf("<article"));
  assert.doesNotMatch(sourceOnly, /Émissions vérifiées|Dette en cours|Programme d’emprunt/);
});

test("unavailable sources are not labelled verified and model-like markup stays escaped", async (t) => {
  const html = await render(t, "provinces", [{ ...base, code: "QC", name: "<script>alert(1)</script>",
    coverage: "unavailable", quality: { ...quality, status: "unavailable" } }]);
  assert.match(html, /Live profile data temporarily unavailable; consult the official source/);
  assert.doesNotMatch(html, /Source officielle vérifiée|<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("published issue yield is labelled at issuance and never inferred from coupon", async (t) => {
  const html = await render(t, "provinces", [{ ...base, ...rich, code: "NL", name: "Newfoundland and Labrador",
    recent_issues: [{ issue_date: "2026-09-28", coupon_percent: 3.25, yield_percent: 3.862,
      yield_source: "https://investorrelations.gov.nl.ca/", currency: "CAD", issue_amount: 600_000_000 }] }]);
  assert.match(html, /Rendement publié à l’émission/);
  assert.match(html, /3,862 %/);
  assert.doesNotMatch(html, /spread|Rendement marché/);
});

test("the selected period trims Valet padding and clamps month ends", () => {
  const rows = ["2024-02-28","2024-02-29","2024-03-01","2024-03-31"].map(observed_at => ({observed_at}));
  assert.deepEqual(charts.periodRows(rows,"1M"), rows.slice(1));
  assert.deepEqual(charts.periodRows(rows,"1D"), rows.slice(-2));
  assert.deepEqual(charts.periodRows(rows,"1W"), rows.slice(-1));
});

test("Canada draws the full window, leaves gaps and paginates all six tenors", async t => {
  const observations = Array.from({length: 16}, (_, i) => ({
    observed_at: "2026-09-" + String(i+1).padStart(2,"0"),
    yields_percent: { "2Y": 0, "3Y": 1, "5Y": 2, "7Y": -0.1, ...(i !== 7 && {"10Y":3+i/100}), Long:4 },
  }));
  const points = Object.entries(observations.at(-1).yields_percent).map(([tenor, latest]) =>
    ({tenor, latest, observed_at: "2026-09-16", bp_change: 1, freshness: "delayed"}));
  t.mock.method(globalThis,"fetch", async url => ({ok:true, json:async () =>
    url.endsWith("/curve") ? {points,marketable_averages:[],spread_2s10s_bps:315} : {observations}}));
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({period:"1M", p:"2"})}));
  assert.equal((html.match(/<svg/g) ?? []).length,2);
  assert.match(html,/d="M[^"]+M/);
  assert.match(html,/stroke-dasharray/);
  assert.match(html,/\+15 pb/);
  assert.match(html,/0,00 %/);
  assert.match(html,/-0,10 %/);
  assert.equal((html.match(/<td>/g) ?? []).length, 4 * 6);
  assert.doesNotMatch(html,/NaN|Infinity/);
});

test("missing federal sources show a message and keep navigation", async t => {
  t.mock.method(globalThis,"fetch", async () => ({ok:false}));
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
  assert.match(html,/Historique temporairement indisponible/);
  assert.match(html,/period=10Y/);
  assert.doesNotMatch(html,/<svg|NaN|Infinity|0,00 %/);
});

test("an issuance yield never appears as a market quotation", async t => {
  const html = await render(t, "issues", {quality, issues: [{issuer:"NL", coupon_percent:3.25,
    yield_percent:3.862, yield_source:"https://investorrelations.gov.nl.ca/", issue_date:"2026-09-28"}]});
  assert.match(html,/Rendement à l’émission/);
  assert.match(html,/2026-09-28/);
  assert.equal((html.split("<tbody>")[1].match(/3,862 %/g) ?? []).length,1);
  assert.match(html,/<td>—<\/td>/);
});

test("fixed-coupon repricing at par, zero yield, negative yields and zero coupon", async () => {
  const { valueBond } = await import("../public/anatole-bonds.mjs");
  const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7);
  near(valueBond(10000, 4, 5, 4).price,10000);
  near(valueBond(10000, 4, 5, 0).price,12000);
  near(valueBond(10000, 0, 1, 6).price,10000/1.03**2);
  near(valueBond(10000, 0, 1, 6).duration,1/1.03);
  assert.ok(valueBond(10000, 0, 1, -1).price > 10000);
  assert.equal(valueBond(10000, 1, 0.25, 2),null);
  assert.equal(valueBond(NaN, 1, 1, 2),null);
  assert.equal(valueBond(100, 5, 2, 3).interest,2.5);
});

test("CSV emits signed same-day spreads and preserves missing observations", async () => {
  const { toCSV } = await import("../public/anatole-bonds.mjs");
  assert.equal(toCSV([["2026-01-01",3,2],["2026-01-02",null,0]],["2Y","10Y"]),
    "Date,2Y (%),10Y (%),10Y-2Y (bp)\r\n2026-01-01,3,2,-100\r\n2026-01-02,,0,");
});

test("discounted cash flows match the annuity formula and the numerical price sensitivity", async () => {
  const { scenario, valueBond } = await import("../public/anatole-bonds.mjs");
  const price = y => 200 * (1 - (1 + y / 2) ** -10) / (y / 2) + 10000 / (1 + y / 2) ** 10;
  const modified = (price(0.0399) - price(0.0401)) / (0.0002 * price(0.04));
  assert.ok(Math.abs(valueBond(10000, 4, 5, 4).duration - modified) < 1e-6);
  const after = valueBond(10000, 4, 5, 4.5);
  assert.ok(Math.abs(after.price - price(0.045)) < 1e-8);
  const { labels } = scenario(10000, 4, 5, 3.101, 50);
  assert.deepEqual(labels.get("rate"), ["3,60 %", "3.60 %"]);
  const exact = scenario(10000, 4, 5, 3.101, 50, true);
  assert.deepEqual(exact.labels.get("rate"), ["3,601 %", "3.601 %"]);
  assert.equal(labels.get("gain")[1], labels.get("move50")[1]);
});

test("issue pagination retains combined search filters and the last valid page", async t => {
  const issues = Array.from({ length: 13 }, (_, i) => ({issuer: "Bond " + i}));
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => ({quality, issues}) }));
  const searchParams = Promise.resolve({ tab: "issues", province: "ON", query: "Toronto 2036", p: "90" });
  const html = renderToStaticMarkup(await Page({ searchParams }));
  assert.match(html, /province=ON&amp;query=Toronto\+2036&amp;p=1#emissions/);
  assert.match(html, /Bond 12/);
  assert.doesNotMatch(html, /Bond 11/);
});

test("insufficient history has no orphaned scrubber", () => {
  const html=renderToStaticMarkup(charts.HistoryChart({rows:[
    {observed_at:"2026-01-02",yields_percent:{"2Y":2}},
    {observed_at:"2026-01-03",yields_percent:{"10Y":3}},
  ],tenor:"2Y",compare:"10Y"}));
  assert.doesNotMatch(html,/data-scrub|data-cursor/);
});

test("simulator has server-rendered results and CSV includes the selected pair", async t => {
  const html=await render(t,"simulator",[]);
  assert.match(html,/data-result="price"/);
  assert.match(html,/10,000.00/);
  const {toCSV}=await import("../public/anatole-bonds.mjs");
  assert.match(toCSV([["2026-02-02",3,2,4]],["2Y","5Y","10Y"],["5Y","2Y"]),/5Y-2Y \(bp\)\r\n2026-02-02,3,2,4,100,-100/);
});
