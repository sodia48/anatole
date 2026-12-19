import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import ts from "typescript";

function load(relative) {
  const source = readFileSync(new URL(relative, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  new Function("exports", outputText)(exports);
  return exports;
}
const math = load("../lib/conseil12-math.ts");
const shopping = load("../lib/shopping-cost.ts");

test("shopping catalog retains all sourced records and optional fields", () => {
  const categories = ["credit_card", "banking", "mortgage", "student_loan", "personal_loan", "auto_insurance", "life_insurance", "tax"];
  const rows = categories.flatMap((category) => JSON.parse(readFileSync(new URL(`../public/shopping/${category}.json`, import.meta.url), "utf8")));
  assert.equal(rows.length, 70);
  assert.equal(createHash("sha256").update(JSON.stringify(rows)).digest("hex"), "a551152ab3879a4bd67d453e63a9f23fa9a733ac024a47bbdeaabc0ad84ad1c2");
  assert.ok(rows.every((row) => row.verifiedAt === "2026-09-24" && row.sourceUrl.startsWith("https://")));
  assert.ok(rows.every((row) => row.annualFee !== undefined && row.sourceNoteEn !== undefined));
  assert.equal(rows.find((row) => row.name === "RBC Cash Back Mastercard")?.annualFee, 0);
});

test("Conseil 12 projections respect the entered horizon and zero return", () => {
  assert.equal(math.futureValue(10000, 250, 24, 0), 16000);
  assert.deepEqual(math.projectionPoints(10000, 250, 2, 0), [10000, 13000, 16000]);
  assert.ok(math.futureValue(10000, 250, 24, 3) > 16000);
});

test("early debt payment lowers interest and rejects non-amortizing terms", () => {
  const base = math.debtProjection(10000, 12, 500);
  const early = math.debtProjection(10000, 12, 500, 2000);
  assert.ok(base && early);
  assert.ok(early.interest < base.interest);
  assert.ok(early.months < base.months);
  assert.equal(math.debtProjection(10000, 12, 50), null);
});

test("shopping cost is absent when a required published rate is missing", () => {
  const card = { category: "credit_card", annualFee: 120, purchaseRate: null };
  assert.deepEqual(shopping.twelveMonthCost(card, { balance_behavior: "carry", carried_balance: 1000 }), { amount: null, basis: "unavailable" });
  assert.deepEqual(shopping.twelveMonthCost(card, { balance_behavior: "full" }), { amount: 120, basis: "fee" });
  assert.deepEqual(shopping.twelveMonthCost({ ...card, purchaseRate: 20 }, { balance_behavior: "carry", carried_balance: 1000 }), { amount: 320, basis: "fee_and_interest" });
  assert.deepEqual(shopping.twelveMonthCost({ category: "banking", monthlyFee: 5 }, {}), { amount: 60, basis: "fee" });
});
