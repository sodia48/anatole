import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(file, overrides) {
  const source = readFileSync(new URL("../app/etf/" + file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  new Function("require", "exports", outputText)((id) => overrides[id] ?? require(id), exports);
  return exports;
}

const modules = {
  "@/components/analysis/EconomicContext": { HeldBy: "aside" },
  "@/components/EconomicLab": load("../../components/EconomicLab.tsx", {
    "./eco.css": {}, "./LabPanel": load("../../components/LabPanel.tsx", {
      "@/components/providers/AccountProvider": { useAccount: () => ({ user: null }) },
    }),
  }),
  "./research": load("research.ts", { "server-only": {} }),
  "./Tools": {
    Workspace: "main", Ask: () => null, Simulator: () => null, Threshold: () => null,
    HistoricalCapital: ({ children }) => children,
  },
  "./EtfMap": { default: "div" },
  "./funds.module.css": { default: {} },
  "next/link": { default: ({ children }) => children },
};
const views = load("Views.tsx", modules);
const page = load("page.tsx", { ...modules, "./Views": views }).default;

function comparisonProps(node) {
  if (node?.type === views.Compare) return node.props;
  if (Array.isArray(node)) return node.map(comparisonProps).find(Boolean);
  if (node?.props) return comparisonProps(node.props.children);
}

test("a directory outage does not lose the five selected funds or block their comparison", async (t) => {
  const codes = ["TDB900", "TDB437", "ATL500", "ATL279", "RBF266"];
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    const { pathname, searchParams } = new URL(url);
    requests.push(pathname.split("/").at(-1));
    if (!pathname.endsWith("/compare")) return { ok: false, status: 503 };
    assert.equal(searchParams.get("selected"), codes.join(","));
    assert.equal(searchParams.get("window"), "3y");
    return { ok: true, json: async () => ({ items: codes.map(code => ({
      code, kind: "mutual", currency: "CAD", manager: "Test", name: code, document_only: true,
    })) }) };
  });
  const tree = await page({ searchParams: Promise.resolve({
    view: "compare", window: "3y", selected: [...codes, "RBF607"].join(","),
  }) });
  assert.deepEqual(requests, ["compare", "funds"]);
  const props = comparisonProps(tree);
  assert.deepEqual(props.selected, []);
  const output = renderToStaticMarkup(await views.Compare(props));
  assert.match(output, /Comparer · 5\/5/);
  for (const code of codes) assert.ok(output.includes(code + " ↗"));
  assert.doesNotMatch(output, /RBF607/);
  assert.equal(requests.length, 2);
});

test("reported figures remain dated per field, with missing figures distinct from zero", async (t) => {
  const fund = {
    kind: "mutual", code: "TEST0", manager: "Synthetic", currency: "CAD", name: "Demo",
    source_url: "https://fund.example/series", as_of: "2025-01-31",
    nav: 123.9876, nav_date: "2025-01-30", mer_pct: 0, management_fee_pct: 0,
    returns: { ytd: -2.5 }, returns_date: "2025-01-20",
    coverage: {
      nav: { status: "stale", as_of: "2025-01-30", source_url: "https://fund.example/nav" },
      mer_pct: { status: "available", as_of: "2024-06-30", source_url: "https://fund.example/mer" },
      management_fee_pct: { status: "available", as_of: "2024-06-01" },
      risk: { status: "not_supplied" },
      returns: { status: "stale", as_of: "2025-01-20" },
    },
  };
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.cache, "no-store");
    return { ok: true, json: async () => ({ fund, metrics: {}, points: [] }) };
  });
  const state = { code: fund.code, window: "max" };
  const details = renderToStaticMarkup(await views.AnalysisView({ state, en: false }));
  const comparison = renderToStaticMarkup(await views.Compare({
    state, selected: [fund], en: false, comparison: Promise.resolve({ items: [fund] }),
  }));
  for (const output of [details, comparison]) {
    assert.match(output, /123,9876 CAD/);
    assert.match(output, /href="https:\/\/fund.example\/nav"/);
    assert.match(output, /href="https:\/\/fund.example\/mer"/);
    for (const stamp of ["2025-01-30", "2025-01-20", "2024-06-30", "2024-06-01"]) {
      assert.ok(output.includes('dateTime="' + stamp + '"'));
    }
    assert.match(output, /Périmé/);
    assert.match(output, /Non fourni · Risque/);
    assert.match(output, /0 %/);
    assert.match(output, /YTD<strong>-2,5 %/);
    assert.doesNotMatch(output, /<svg/);
  }
  assert.match(comparison, /Rendements publiés hors comparaison/);
});

test("incomplete or single-point histories do not render a simulated curve", async () => {
  const fund = { kind: "mutual", code: "TEST1", currency: "CAD",
    coverage: { risk: { status: "rights_pending" } } };
  const curve = { basis: "nav", dates: ["2025-01-06"], lines: { TEST1: [1] } };
  const output = renderToStaticMarkup(await views.Compare({
    state: { window: "1y" }, en: true, selected: [fund],
    comparison: Promise.resolve({ items: [fund], curves: [curve, { ...curve, dates: ["2025-01-06", "2025-01-07"] }] }),
  }));
  assert.match(output, /Redistribution pending approval · Risk/);
  assert.match(output, /No comparable observations/);
  assert.doesNotMatch(output, /<svg/);
});
