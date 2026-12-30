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
  "./research": load("research.ts", { "server-only": {}, "./fund-number": load("fund-number.ts", {}) }),
  "./Tools": { Workspace: "main" },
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
