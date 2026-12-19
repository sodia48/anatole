import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const code = ts.transpileModule(readFileSync(new URL("../lib/published-product-comparison.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const engine = {}; new Function("exports", code)(engine);
const a = { id: "a", institution: "A", category: "credit_card", annual_fee: 0, annual_rate: 20.95, term_months: null, pricing: "published", status: "current" };
const b = { ...a, id: "b", institution: "B", annual_rate: 21.99 };
const profile = { balance_behavior: "carry", carried_balance: 2000 };

test("card score describes known borrowing cost, never unmeasured rewards", () => {
  assert.equal(engine.publishedEstimate(a, profile), 419);
  assert.equal(engine.publishedScore(a, [a,b], profile), 100);
  assert.equal(engine.publishedScore(b, [a,b], profile), 95);
  assert.equal(engine.publishedEstimate(a, { balance_behavior: "full" }), 0);
  assert.equal(engine.publishedScore(a, [a,b], { balance_behavior: "full" }), null);
  assert.equal(engine.publishedEstimate(a, {}), null);
  assert.equal(engine.publishedEstimate(a, { ...profile, carried_balance: -1 }), null);
});

test("quotes, stale values and missing fees never yield a cost or score", () => {
  assert.equal(engine.publishedEligible({ ...a, excluded_provinces: ["QC"] }, { province: "QC" }), false);
  assert.equal(engine.publishedEligible({ ...a, excluded_provinces: ["QC"] }, { province: "ON" }), true);
  for (const product of [{ ...a, pricing: "quote" }, { ...a, status: "stale" }, { ...a, annual_fee: null }]) {
    assert.equal(engine.publishedEstimate(product, profile), null);
    assert.equal(engine.publishedScore(product, [product,b], profile), null);
  }
});

test("GIC comparison preserves maturity, issuer diversity, and annual interest basis", () => {
  const gic = { ...a, category: "gic", annual_fee: null, annual_rate: 3.7, term_months: 12 };
  const sameIssuer = { ...gic, id: "a24", term_months: 24, annual_rate: 4.05 };
  const competitor = { ...gic, id: "b12", institution: "B" };
  const answers = { average_balance: 10000 };
  assert.equal(engine.publishedEstimate(gic, answers), 370);
  assert.equal(engine.publishedScore(gic, [gic,sameIssuer], answers), null);
  assert.equal(engine.publishedScore(gic, [gic,competitor], answers), 100);
  assert.equal(engine.publishedEstimate(gic, {}), null);
  const stale = { ...competitor, status: "stale", annual_rate: 25 };
  assert.equal(engine.orderPublished([stale,gic], answers, "rate")[0].p.id, gic.id);
});
