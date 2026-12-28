import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as layout from "../public/focus-chart-layout.mjs";

const source = readFileSync(new URL("../components/stock/FocusSeriesChart.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});

function render(language, forecast) {
  // Render the real component with the local layout loaded and the last point selected.
  const state = [{}, { index: 1, locked: true }, 640, layout, false];
  const modules = {
    "react/jsx-runtime": jsx, "./FocusSeriesChart.module.css": { default: {} },
    react: { useState: () => [state.shift()], useEffect() {}, useRef: () => ({}),
      useCallback: fn => fn, useSyncExternalStore: () => null },
  };
  const api = {};
  new Function("require", "exports", outputText)(id => modules[id], api);
  const tree = api.FocusSeriesChart({
    title: "Fixture", unit: "percent", language, forecast, periods: ["2024-12-31", "2025-12-31"],
    series: [
      { id: "calc", label: "Ratio", values: [2, 0], sources: ["Anatole", "Anatole"] },
      { id: "est", label: "Consensus", values: [1, 3], nature: "estimate" },
    ],
  });
  return renderToStaticMarkup(tree);
}

for (const language of ["fr", "en"]) {
  test(`neutral observation tooltip and distinct estimates · ${language}`, () => {
    const estimate = language === "fr" ? "Estimation" : "Estimate";
    const html = render(language, false);
    assert.ok(html.includes("<small>Observations · "));
    assert.ok(html.includes("<strong>Ratio</strong><small>Observation</small>"));
    assert.ok(html.includes(`<strong>Consensus</strong><small>${estimate}</small>`));
    assert.ok(html.includes("Source: Anatole"));
    const projected = render(language, true);
    assert.ok(projected.includes(language === "fr" ? "Prévisions / consensus" : "Forecasts / consensus"));
    assert.ok(projected.includes(`<strong>Ratio</strong><small>${estimate}</small>`));
    assert.equal(projected.includes("<small>Observation</small>"), false);
  });
}
