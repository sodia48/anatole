import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(name) {
  const src = readFileSync(new URL("../app/pme/" + name + ".ts", import.meta.url), "utf8");
  const data = {};
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function("exports", outputText)(data);
  return data;
}
const { cash, brief, validate, fulfil, readFile, report } = load("model");
const { forms } = load("schema");
const { morning } = load("demo");
const fresh = () => structuredClone(morning);
const row = (b, id) => b.rows.find((x) => x.id === id);
const daily = (b) => brief(validate(b, forms));
const roll = (c) => [c.first, c.end, c.min, c.debt];
const key = (c) => c.legs.map((x) => x.id).join("");

test("J18/J25 in cents, including next-day collection, combined floor and debt", () => {
  const b = fresh(),
    d = daily(b);
  assert.deepEqual([d.first, d.end, d.late.legs[0].date], ["2027-01-19", "2027-01-26", "2027-01-20"]);
  const base = 1800000 - 2200000 - (1100000 - 300000),
    end = base + 1000000;
  assert.deepEqual(roll(d.baseline), [base, end, base, 0]);
  const cases = Object.fromEntries(d.choices.map((c) => [key(c), roll(c)]));
  assert.deepEqual(cases, {
    A: [-200000, -200000, -200000, 0],
    B: [-400000, -200000, -400000, 0],
    AB: [600000, -200000, -200000, 0],
    C: [-700000, 300000, -700000, 500000],
  });
  assert.deepEqual(d.choices.map(key), ["AB", "A", "B", "C"]);
  assert.equal(cases.AB[2] - base, 1000000);
  assert.deepEqual(roll(d.late), [base, end, base, 0]);
  assert.deepEqual(b, morning);
  assert.equal(cash(b).flows.length, 3);
  assert.equal(fulfil(row(b, "BC-08")).left, 40);
  assert.equal(fulfil(row(b, "BC-08")).reorder, null);
  row(b, "BC-08").rejected = "5";
  assert.deepEqual(roll(daily(b).baseline), [base, end, base, 0]);
});
test("No invented headroom, no double draw, no interest silently ignored at repayment", () => {
  const b = fresh(),
    r = row(b, "C");
  r.amount = "0";
  assert.equal(daily(b).bucket.draw, undefined);
  assert.equal(cash(b, "high").min, -1200000);
  r.amount = "5000";
  delete r.liquid;
  assert.equal(daily(b).bucket.draw, undefined);
  r.liquid = "4999.99";
  assert.equal(daily(b).bucket.draw, undefined);
  Object.assign(r, { liquid: "5000", repay: "2027-01-26", interest: "10.25" });
  assert.deepEqual(roll(daily(b).choices.find((c) => key(c) === "C")), [-700000, -201025, -700000, 0]);
  r.liquid = "5000.01";
  assert.throws(() => daily(b), /approved/);
});
test("Unknown inputs, weekly frequency, missing dates and unverified options", () => {
  for (const [id, field] of [
    ["profile", "opening"],
    ["profile", "through"],
    ["BC-10", "due"],
  ]) {
    const b = fresh();
    delete row(b, id)[field];
    if (field === "due") {
      assert.throws(() => daily(b), /target/);
      b.rows = b.rows.filter((r) => r.id !== "A");
    }
    assert.equal(daily(b), undefined);
  }
  const b = fresh();
  row(b, "profile").resolution = "week";
  assert.equal(daily(b), undefined);
  row(b, "profile").resolution = "day";
  row(b, "profile").opening = "0";
  assert.equal(daily(b).baseline.min, -3000000);
  for (const x of b.rows) delete x.gate;
  assert.deepEqual(daily(b).choices, []);
});
test("Same invoice shifted in different plans remains one event; missing evidence and broken links rejected", () => {
  const b = fresh();
  b.rows.push({ ...row(b, "A"), id: "D", plan: "high" });
  assert.deepEqual(daily(b).choices.map(key), ["AB", "A", "B", "C"]);
  row(b, "D").plan = "low";
  assert.throws(() => daily(b), /target/);
  row(b, "D").target = "ghost";
  assert.throws(() => daily(b), /target/);
});
test("Proposed to documented to done: owner and proof, true zero, private restore, no ledger mutation", () => {
  const b = fresh(),
    r = row(b, "A"),
    csv = report(b, "");
  Object.assign(r, { state: "proposed", todo: "Check receipt", follow: "2027-01-15" });
  assert.throws(() => daily(b), /track/);
  r.owner = "Ops";
  daily(b);
  r.state = "decided";
  daily(b);
  r.state = "documented";
  assert.throws(() => daily(b), /evidence/);
  r.proof = "TEST-01";
  daily(b);
  r.state = "done";
  assert.throws(() => daily(b), /evidence/);
  r.actual = "0";
  r.posted = "2027-01-20";
  daily(b);
  const restore = (x) => readFile(JSON.stringify(x), forms);
  assert.deepEqual(restore(restore(b)), b);
  assert.equal(report(b, ""), csv);
  assert.equal(daily(b).baseline.first, -1200000);
  assert.equal(daily(b).late.first, -1200000);
  assert.throws(() => daily({ ...b, version: 1, format: undefined }));
});
