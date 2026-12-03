import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../lib/mortgage-smart-match.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const engine = {};
new Function("exports", outputText)(engine);

const base = { institution: "Bank", name_fr: "Fixe", name_en: "Fixed", apr: null, rate_type: "fixed", term_months: 60,
  max_amortization_years: 25, insured_only: false, provinces: null, stages: ["purchase"], eligibility_fr: "", eligibility_en: "",
  fees_fr: null, fees_en: null, prepayment_fr: null, prepayment_en: null, source_url: "https://example.org", fetched_at: "2026-11-30T00:00:00Z", status: "current" };
const a = { ...base, id: "a", nominal_rate: 5.1 };
const b = { ...base, id: "b", nominal_rate: 4.8 };
const answers = { province: "QC", mortgage_stage: "purchase", loan_amount: 300000, amortization: "25", rate_comfort: "certainty" };

test("Canadian semiannual compounding matches the official 5% illustration", () => {
  const result = engine.mortgageEstimate(300000, 5, 25, 60);
  assert.ok(Math.abs(result.monthly - 1744.81) < 0.05);
  assert.ok(Math.abs(result.interest - 70211.42) < 10);
  assert.ok(result.balance > 0);
  assert.equal(engine.mortgageEstimate(300000, 0, 25, 60), null);
});

test("published rate ranks two comparable products without using a fit percentage", () => {
  const result = engine.mortgageOrder([a, b], answers, "atleast20", 60, "rate", "fixed");
  assert.equal(result.winner?.id, "b");
  assert.deepEqual(result.sorted.map((item) => item.id), ["b", "a"]);
  assert.ok(result.estimates.get("b").interest < result.estimates.get("a").interest);
});

test("equal, stale, missing and non-comparable offers never produce a winner", () => {
  assert.equal(engine.mortgageOrder([a, { ...b, nominal_rate: a.nominal_rate }], answers, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, { ...b, status: "stale" }], answers, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, { ...b, nominal_rate: null }], answers, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, { ...b, term_months: 36 }], answers, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, { ...b, provinces: ["ON"] }], answers, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, b], { ...answers, mortgage_stage: "refinance" }, "atleast20", 60, "rate", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, b], answers, "unknown", 60, "rate", "fixed").winner, null);
});

test("cost and flexibility do not crown a winner without verified fees and privileges", () => {
  assert.equal(engine.mortgageOrder([a, b], answers, "atleast20", 60, "cost", "fixed").winner, null);
  assert.equal(engine.mortgageOrder([a, b], answers, "atleast20", 60, "flexibility", "fixed").winner, null);
});

test("changing preferences changes eligible offers and variable scenario", () => {
  const insured = { ...b, id: "insured", insured_only: true, rate_type: "variable" };
  assert.deepEqual(engine.mortgageOrder([a, insured], answers, "under20", 60, "rate", "variable").sorted.map((item) => item.id), ["insured"]);
  const low = engine.mortgageEstimate(300000, 3.8, 25, 60, true);
  const high = engine.mortgageEstimate(300000, 5.8, 25, 60, true);
  assert.ok(low.monthly < high.monthly);
});

test("insured offer respects the lender's property price cap without guessing a purchase price", () => {
  const insured = { ...b, id: "insured", insured_only: true, max_property_value: 1_000_000 };
  assert.equal(engine.eligibleMortgage(insured, { ...answers, loan_amount: 750000 }, "under20", 60), true);
  assert.equal(engine.eligibleMortgage(insured, { ...answers, loan_amount: 900000 }, "under20", 60), false);
  assert.equal(engine.eligibleMortgage(insured, answers, "unknown", 60), false);
});

test("match score uses documented components and configurable weights", () => {
  const documented = { ...a, apr: 5.15, fees_fr: "APR assumptions", fees_en: "APR assumptions",
    prepayment_percent: 10, prepayment_source_url: "https://example.org/prepayment" };
  const result = engine.mortgageFit(documented, [documented, b], answers, "atleast20", 60);
  assert.equal(result.completeness, 100);
  assert.ok(result.score >= 80 && result.score <= 100);
  assert.equal(result.components.flexibility, 50);
  const weighted = engine.mortgageFit(documented, [documented, b], answers, "atleast20", 60,
    { cost: 20, profile: 30, flexibility: 40, disclosure: 10 });
  assert.ok(weighted.score < result.score);
  assert.throws(() => engine.mortgageFit(documented, [documented], answers, "atleast20", 60,
    { cost: 50, profile: 30, flexibility: 20, disclosure: 10 }));
});

test("unknown down payment, missing disclosure and stale rates cannot earn a precise score", () => {
  const documented = { ...a, apr: 5.15, fees_fr: "APR assumptions", fees_en: "APR assumptions",
    prepayment_percent: 10, prepayment_source_url: "https://example.org/prepayment" };
  assert.equal(engine.mortgageFit(documented, [documented], answers, "unknown", 60).score, null);
  assert.equal(engine.mortgageFit(a, [a], answers, "atleast20", 60).score, null);
  assert.equal(engine.mortgageFit({ ...documented, status: "stale" }, [documented], answers, "atleast20", 60).score, null);
  assert.ok(engine.mortgageFit(a, [a], answers, "atleast20", 60).completeness < 100);
});
