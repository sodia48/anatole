import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import * as display from "../../../packages/shared/src/financial-display.ts";
import * as chart from "../../../packages/shared/src/focus-chart.ts";
import { pick } from "../lib/i18n.ts";

// Exercise the actual chart props without a browser, fetching or exporting private UI helpers.
const source = readFileSync(new URL("../components/stock/FocusFundamentals.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source + "\nexport { StatementCharts, FinancialTable, Fundamentals };", {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});
function charts(language) {
  const modules = {
    "react/jsx-runtime": jsx, "react": { useState: initial => [initial === null ? 0 : []] },
    "@anatole/shared/financial-display": display, "@anatole/shared/focus-chart": chart,
    "@/lib/i18n": { pick }, "./FocusSeriesChart": { FocusSeriesChart: "chart" },
    "@/components/providers/PreferencesProvider": { usePreferences: () => ({ preferences: { language } }) },
    "./FocusViewMode": { useFocusMode: () => ["charts"] }, "./FundamentalEvidence": { exact: String },
  };
  const api = {};
  new Function("require", "exports", outputText)(id => modules[id] ?? {}, api);
  return api;
}
function findChart(node) {
  if (node?.type === "chart") return node.props;
  if (Array.isArray(node)) return node.map(findChart).find(Boolean);
  if (node?.props) return findChart(node.props.children);
}

const filing = { source_name: "SEC EDGAR CompanyFacts XBRL", source_type: "sec_edgar_xbrl", filed_at: "2026-02-03" };
const row = { source: filing, period_end: "2025-12-31", currency: "CAD", gross_profit: 20, total_revenue: 80,
  gross_margin: 25, eps_growth_yoy: 0, free_cash_flow: 0 };
for (const language of ["fr", "en"]) {
  const fr = language === "fr";
  const calculation = fr ? "Calcul Anatole" : "Anatole calculation";
  const unknown = fr ? "provenance à vérifier" : "provenance to verify";
  const { StatementCharts, FinancialTable, Fundamentals } = charts(language);
  const props = { language, frequency: "annual", currency: "CAD", view: "margins" };
  test(`derived charts and table drilldown never inherit the filing · ${language}`, () => {
    const data = { ...props, rows: [row] };
    const grouped = findChart(StatementCharts(data));
    const line = findChart(FinancialTable(data));
    assert.doesNotMatch(grouped.title, /publi|published/i);
    assert.deepEqual(line.periodSources, [calculation + " · " + unknown]);
    assert.deepEqual(grouped.series[0].sources, line.periodSources);
    assert.deepEqual(grouped.series[4].sources, line.periodSources);
    assert.deepEqual(grouped.series[4].values, [0]);
    const mixed = { ...row, field_sources: { gross_profit: { source_name: "Issuer A" }, total_revenue: filing } };
    const [evidence] = findChart(FinancialTable({ ...props, rows: [mixed] })).periodSources;
    assert.ok(evidence.startsWith(calculation));
    assert.match(evidence, /Issuer A .*SEC EDGAR/);
    const inherited = { ...mixed, calculated_fields: ["gross_profit"] };
    assert.deepEqual(findChart(FinancialTable({ ...props, rows: [inherited] })).periodSources, line.periodSources);
    mixed.field_sources.total_revenue = null;
    assert.deepEqual(findChart(FinancialTable({ ...props, rows: [mixed] })).periodSources, line.periodSources);
  });
  test(`published vs calculated, explicit null and mixed periods · ${language}`, () => {
    const summary = rows => findChart(Fundamentals({ snapshot: { annual_financials: rows, metrics: {} } }));
    assert.match(summary([row]).title, /publi/i);
    const derived = { ...row, period_end: "2026-12-31", calculated_fields: ["free_cash_flow","total_debt"],
      total_debt: 45, field_sources: { total_revenue: null, free_cash_flow: filing, total_debt: filing } };
    const mixed = summary([derived, row]);
    assert.doesNotMatch(mixed.title, /publi/i);
    const [reported, computed] = mixed.series.find(s => s.id === "fcf").sources;
    assert.match(reported, /^SEC EDGAR ·/);
    assert.equal(computed, calculation + " · " + unknown);
    const balance = findChart(StatementCharts({ ...props, view: "balance", rows: [derived] }));
    assert.deepEqual(balance.series.find(s => s.id === "total_debt").sources, [computed]);
    assert.equal(mixed.series[0].sources[1], fr ? "Source non précisée" : "Source unspecified");
    derived.field_sources.free_cash_flow = null;
    assert.equal(summary([derived]).series.find(s => s.id === "fcf").sources[0], calculation + " · " + unknown);
  });
}
