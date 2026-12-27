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
const { cash, money, ratios, fulfil, readFile, report, validate } = load("model");
const { forms } = load("schema");
const { demo, template } = load("demo");
const copy = () => structuredClone(demo);
const get = (b, id) => b.rows.find((x) => x.id === id);
const values = (b, name = "") =>
  cash(validate(b, forms), name)
    .rows.slice(0, 4)
    .map((x) => x.end / 100000);
test("13 weekly periods, opening 32k, 3 independent variants and no invented months", () => {
  const b = copy();
  assert.deepEqual(values(b), [28, 19, -7, 3]);
  assert.equal(cash(b).rows.length, 13);
  assert.deepEqual(values(b, "low"), [28, 12, -14, 3]);
  assert.deepEqual(values(b, "mid"), [28, 12, -6, 3]);
  assert.deepEqual(values(b, "high"), [28, 12, 0, 9]);
  const c = cash(b, "high");
  assert.equal(c.rows[2].debt, 600000);
  assert.equal(money(get(b, "L1").approved) - c.rows[2].debt, 600000);
  assert.equal(cash(b).gap, 700000);
  assert.equal(cash(b).negative, "2027-01-18");
  const m = cash(b, "", true);
  assert.equal(m.rows.length, 12);
  assert.equal(m.rows[0].end, 300000);
  assert.equal(m.rows[2].end, null);
  assert.deepEqual(b, demo);
  get(b, "L1").amount = "0";
  assert.deepEqual(values(b, "high"), [28, 12, -6, 3]);
  get(b, "L1").amount = "12001";
  assert.throws(() => validate(b, forms));
});
test("daily netting, private roles and a public namesake", () => {
  const b = copy();
  b.rows = b.rows.filter((x) => ["profile", "P1", "O3"].includes(x.id));
  const p = get(b, "profile");
  p.opening = "8000";
  p.resolution = "day";
  get(b, "P1").name = "BIP.UN";
  const o = get(b, "O3");
  Object.assign(o, { due: "2027-01-05", paid: "0" });
  b.rows.push({ ...o, id: "O5", invoice: "I5", direction: "out", amount: "6000", due: "2027-01-08" });
  validate(b, forms);
  assert.equal(cash(b).min, -200000);
  assert.deepEqual(cash(b).checkpoints, [
    { date: "2027-01-05", id: "O3", balance: -200000 },
    { date: "2027-01-08", id: "O5", balance: 400000 },
  ]);
  const shifted = structuredClone(b);
  shifted.rows.push({
    id: "shift",
    type: "scenario",
    kind: "move",
    plan: "mid",
    target: "O3",
    date: "2027-01-09",
    memo: "Test",
  });
  const scenario = cash(validate(shifted, forms), "mid");
  assert.equal(scenario.min, 400000);
  assert.equal(scenario.gap, 0);
  assert.equal(scenario.rows[0].end, 400000);
  assert.equal(cash(shifted).gap, 200000);
  assert.deepEqual(cash(shifted).flows, cash(b).flows);
  const unknown = structuredClone(b);
  delete get(unknown, "O3").due;
  assert.equal(cash(validate(unknown, forms)).skipped, 1);
  assert.equal(cash(unknown).flows.length, 1);
  assert.equal(cash(b).rows[0].end, 400000);
  p.opening = "10000";
  o.amount = "15000";
  get(b, "O5").amount = "10000";
  assert.equal(cash(b).gap, 500000);
  assert.equal(cash(b).minDate, "2027-01-05");
  assert.equal(cash(b).rows[0].end, 500000);
  p.resolution = "week";
  assert.equal(cash(b).gap, 0);
  assert.equal(cash(b).minDate, "");
  assert.deepEqual(cash(b).checkpoints, []);
});
test("order, deposit, rejected and missing deliveries never trigger cash", () => {
  const b = copy(),
    r = get(b, "O3");
  assert.equal(fulfil(r).left, 40);
  Object.assign(r, { received: "55", rejected: "5" });
  assert.deepEqual(fulfil(r), { accepted: 50, left: 50, later: 40, short: 5, balance: 700000, reorder: 17 });
  assert.equal(cash(b).flows.filter((x) => x.id === "O3").length, 1);
  assert.equal(cash(b).flows.find((x) => x.id === "O3").amount, -700000);
  delete r.stock;
  assert.equal(fulfil(r).reorder, null);
  delete r.due;
  assert.equal(cash(b).skipped, 1);
  assert(!cash(b).flows.some((x) => x.id === "O3"));
  b.rows.push({ ...r, id: "O5" });
  assert.throws(() => validate(b, forms));
});
test("accounting and true zero vs missing", () => {
  const b = copy(),
    r = get(b, "FY24"),
    g = ratios(r);
  assert.equal(g.gross, 40);
  assert.equal(g.op, 15);
  assert.equal(g.current, 1.5);
  assert.equal(g.cycle, null);
  r.cl = "0";
  r.revenue = "0";
  assert.equal(ratios(r).current, null);
  assert.equal(ratios(r).gross, null);
  r.equity = "10";
  assert.throws(() => validate(b, forms));
  delete r.equity;
  assert.equal(ratios(r).leverage, null);
  r.ar0 = "100";
  r.ar = "200";
  r.sales = "300";
  assert.equal(ratios(r).dso, 183);
});
test("explicit restore, idempotent replacement, hostile files and locales", () => {
  const raw = JSON.stringify(demo),
    b = readFile(raw, forms);
  assert.deepEqual(b, demo);
  assert.equal(JSON.stringify(readFile(JSON.stringify(b), forms)), raw);
  assert.equal(report(b, "").split("O3;").length, 2);
  for (const n of ["1 234,50", "1,234.50", "1234.50"]) assert.equal(money(n), 123450);
  assert.equal(money("0"), 0);
  assert.equal(money(""), null);
  for (const n of ["1,234", "1.234", "1e6", "Infinity", "123abc"]) assert.throws(() => money(n));
  assert.equal(readFile(template, forms).rows.length, 4);
  assert.equal(readFile(template.replaceAll(";", ","), forms).rows.length, 4);
  assert.equal(get(readFile(template.replace("32000", "32 000,00"), forms), "profile").opening, "32 000,00");
  for (const bad of [
    raw.replace("2027-01-04", "2027-02-30"),
    raw.replace("Atelier", "<iframe>"),
    raw.replace("P1", "lost"),
    raw.replace('"version":1', '"version":2'),
    raw.slice(0, -2),
    template + "\nprofile;profile;floor;7",
    template.replace("Atelier", "=cmd"),
    "x".repeat(500001),
  ])
    assert.throws(() => readFile(bad, forms));
  assert.equal(JSON.stringify(demo), raw);
});
test("2024 T2 pilot, exact geographies and no withheld cells", () => {
  const data = JSON.parse(readFileSync(new URL("../app/pme/reference.json", import.meta.url)));
  assert.equal(data.stats.length, 64);
  assert.equal(new Set(data.stats.map((x) => x.code + "-" + x.zone)).size, 64);
  assert(data.stats.every((x) => data.names[x.code] && x.current < 100 && x.gross <= 100));
  assert.equal(data.stats.find((x) => x.code === "311" && x.zone === "QC").gross, 39.1);
  assert(data.programs.every((x) => x.url.every((u) => u.startsWith("https://"))));
});

test("incremental hiring, equipment and repayment remain separate from accounting", () => {
  const b = copy();
  b.rows = b.rows.filter((x) => x.type !== "scenario");
  const s = { type: "scenario", date: "2027-01-18", plan: "mid", memo: "synthetic" };
  b.rows.push(
    { ...s, id: "Hire", kind: "hire", amount: "500", count: "2", burden: "50", onboard: "200" },
    { ...s, id: "Plant", kind: "asset", amount: "100000", maintenance: "250", depreciation: "15000" },
    {
      ...s,
      id: "Loan",
      kind: "credit",
      approved: "80000",
      amount: "60000",
      repay: "2027-01-25",
      interest: "500",
    },
  );
  const projected = cash(validate(b, forms), "mid");
  assert.equal(projected.rows[2].end, (-7000 - 1300 - 100000 - 250 + 60000) * 100);
  assert.equal(projected.rows[3].debt, 0);
  assert.equal(projected.rows[3].end, (3000 - 1300 - 100000 - 250 - 500) * 100);
  assert.deepEqual(values(b), [28, 19, -7, 3]);
});
test("calendar boundaries, unavailable balance, explicit credit and no missing coercion", () => {
  const b = copy();
  const p = get(b, "profile");
  delete p.opening;
  assert.equal(cash(b).gap, null);
  assert.equal(cash(b).rows[0].end, null);
  assert.equal(cash(b).rows[0].incoming, 1000000);
  assert.throws(() => money("1,200.50,1"));
  assert.throws(() => money("1,2,3.4"));
  const q = copy();
  get(q, "FY24").from = "2023-11-01";
  get(q, "FY24").to = "2024-10-31";
  assert.equal(ratios(get(validate(q, forms), "FY24")).growth, null);
});

test("monthly summary retains weekly troughs across month boundaries", () => {
  const b = copy(),
    summary = cash(b, "", true);
  assert.equal(summary.rows[0].end, 300000);
  assert.equal(summary.gap, 700000);
  assert.equal(summary.negative, "2027-01-18");
  assert.equal(cash(b, "low", true).gap, 1400000);
  assert.equal(cash(readFile(template, forms)).min, null);
  const c = {
    version: 1,
    demo: true,
    rows: [
      { ...get(b, "profile"), opening: "0", openingDate: "2027-01-29" },
      { ...get(b, "D1"), date: "2027-02-01" },
      { ...get(b, "R1"), date: "2027-02-06", amount: "19000" },
    ],
  };
  const monthly = cash(validate(c, forms), "", true);
  assert.equal(monthly.rows[1].end, 500000);
  assert.equal(monthly.negative, "2027-01-29");
  assert.equal(monthly.min, -1400000);
  get(c, "profile").through = "2027-02-01";
  assert.equal(cash(c, "", true).min, null);
});

// The original backup fixture remains unchanged. All new records are artificial.
const { ageing, effects, upgrade, comparablePeriods } = load("model");
const { pilot } = load("demo");
const scenario = (props) => ({
  type: "scenario",
  plan: "mid",
  id: "shock",
  date: "2027-01-18",
  memo: "test",
  ...props,
});
test("v1 remains readable, local upgrade is lossless and repeatable, v2 cannot impersonate v1", () => {
  const original = JSON.stringify(demo),
    b = upgrade(readFile(original, forms), forms);
  assert.equal(b.version, 2);
  assert.equal(b.format, "anatole-pme");
  assert.deepEqual(b.rows, demo.rows);
  assert.equal(JSON.stringify(demo), original);
  assert.deepEqual(readFile(JSON.stringify(upgrade(b, forms)), forms), b);
  assert.deepEqual(values(b), values(pilot));
  assert.deepEqual(values(pilot, "high"), [28, 12, 0, 9]);
  for (const v of [
    { ...b, format: "bad" },
    { ...b, version: 3 },
    { ...b, rows: [...b.rows, get(b, "P1")] },
    { ...b, rows: b.rows.filter((r) => r.id !== "P1") },
  ])
    assert.throws(() => readFile(JSON.stringify(v), forms));
  assert.deepEqual(fulfil(get(b, "O3")).balance, 700000);
  assert.equal(report(b, "").split(";CAD;-7000.00").length, 2);
});
test("sales on credit affect pre-tax profit before cash, without restating settled periods", () => {
  const b = upgrade(copy(), forms),
    last = JSON.stringify(cash(b));
  b.rows.push(scenario({ kind: "sale", amount: "-2000", costDelta: "-500", collect: "2027-01-28" }));
  const c = cash(validate(b, forms), "mid");
  assert.equal(c.rows[1].end, 1200000);
  assert.equal(c.rows[2].end, -550000);
  assert.equal(c.rows[3].end, 150000);
  assert.equal(effects(b, "mid", "2027-01-17"), 0);
  assert.equal(effects(b, "mid", "2027-01-24"), -150000);
  assert.equal(JSON.stringify(cash(b)), last);
  const s = get(b, "shock");
  for (const bad of [
    { collect: "2027-01-17" },
    { collect: "2027-02-29" },
    { costDelta: "" },
    { amount: "" },
    { date: "2026-01-01" },
  ])
    assert.throws(() => validate({ ...b, rows: [...b.rows.slice(0, -1), { ...s, ...bad }] }, forms));
  assert.throws(() => validate({ ...b, version: 1, format: undefined }, forms));
});
test("a documented zero differs from an unknown expense, interest and unclassified cash", () => {
  const b = upgrade(copy(), forms);
  b.rows.push(
    scenario({ kind: "asset", amount: "7500", maintenance: "0", depreciation: "500" }),
    scenario({ id: "hire", kind: "hire", amount: "1000", count: "2", burden: "20", onboard: "60" }),
    scenario({ id: "fixed", kind: "fixed", amount: "500" }),
    scenario({ id: "var", kind: "variable", amount: "250" }),
  );
  validate(b, forms);
  assert.equal(effects(b, "mid", "2027-01-24"), -335000);
  assert.equal(cash(b, "mid").rows[2].end, -1635000);
  assert.equal(effects(b, "high", "2027-02-28"), null);
  Object.assign(get(b, "L1"), { repay: "2027-01-25", interest: "100" });
  assert.equal(effects(b, "high", "2027-01-25"), -10000);
  assert.equal(cash(b, "high").rows[3].debt, 0);
  delete get(b, "shock").maintenance;
  assert.equal(effects(b, "mid", "2027-02-28"), null);
  b.rows.push(scenario({ id: "other", kind: "out", amount: "0" }));
  assert.equal(effects(b, "mid", "2027-02-28"), null);
});
test("ageing uses contractual date, due and estimated settlement never double count", () => {
  const b = structuredClone(pilot),
    o = get(b, "O3");
  assert.deepEqual(
    ageing(b).map((a) => a.sums),
    [
      [2000000, 0, 0, 0],
      [700000, 0, 0, 0],
    ],
  );
  o.due = "2026-12-20";
  assert.equal(cash(b).skipped, 1);
  assert.deepEqual(ageing(b)[1].sums, [0, 700000, 0, 0]);
  o.settle = "2027-01-22";
  assert.equal(cash(validate(b, forms)).skipped, 0);
  assert.equal(cash(b).flows.filter((f) => f.id === "O3").length, 1);
  assert.deepEqual(ageing(b)[1].sums, [0, 700000, 0, 0]);
  assert.equal(cash(b).rows[2].end, -700000);
  o.settle = "2027-01-01";
  assert.throws(() => validate(b, forms));
  delete o.paid;
  delete o.settle;
  delete o.due;
  assert.equal(ageing(b)[1].unknown, 1);
  assert.equal(ageing(b)[1].sums, null);
  assert.equal(fulfil(o).balance, null);
});
test("day and week trough date, full calendar leap years and incomplete statements", () => {
  const b = structuredClone(pilot),
    fy = get(b, "FY24"),
    prev = get(b, "FY23");
  assert.equal(comparablePeriods(fy, prev), true);
  assert.equal(ratios(fy, prev).growth, 100 / 9);
  assert.equal(ratios(fy).bfr, 7700000);
  assert.equal(cash(b).lowPeriod, "2027-01-18");
  assert.equal(cash(b, "", true).lowPeriod, "2027-01-18");
  delete fy.ar;
  assert.equal(ratios(fy).bfr, null);
  fy.from = "2024-02-01";
  assert.equal(ratios(fy, prev).growth, null);
  get(b, "profile").through = "2027-01-05";
  assert.equal(cash(b).lowPeriod, "");
});
test("10k less 3k paid, partial receipts, multiple roles and missing replenishment inputs", () => {
  const b = structuredClone(pilot),
    o = get(b, "O3");
  Object.assign(o, { shipped: "60", received: "55", rejected: "5" });
  validate(b, forms);
  assert.deepEqual(fulfil(o), { accepted: 50, left: 50, later: 40, short: 5, balance: 700000, reorder: 17 });
  for (const key of ["lead", "stock", "demand"]) {
    const r = { ...o };
    delete r[key];
    assert.equal(fulfil(r).reorder, null);
  }
  assert.equal(fulfil({ ...o, stock: "0" }).reorder, 35);
  assert.equal(cash(b).flows.filter((x) => x.id === "O3").length, 1);
  assert.throws(() => validate({ ...b, rows: [...b.rows, { ...o, id: "copy" }] }, forms));
});

test("daily postings stay grouped across leap day, week boundaries and the documented horizon", () => {
  const post = (id, date, direction, amount) => ({ type: "flow", id, date, direction, amount, memo: id });
  const book = validate(
    {
      version: 2,
      format: "anatole-pme",
      demo: true,
      rows: [
        {
          type: "profile",
          id: "profile",
          currency: "CAD",
          resolution: "day",
          opening: "10",
          openingDate: "2024-02-26",
          through: "2024-03-03",
          floor: "0",
        },
        post("next", "2024-03-04", "out", "50"),
        post("receipt", "2024-03-01", "in", "6"),
        post("payment", "2024-02-29", "out", "15"),
        post("credit", "2024-02-29", "in", "3"),
        post("last", "2024-03-03", "in", "0"),
        post("future", "2025-02-01", "in", "8"),
      ],
    },
    forms,
  );
  const weekly = cash(book);
  const monthly = cash(book, "", true);
  for (const result of [weekly, monthly]) {
    assert.equal(result.min, -200);
    assert.equal(result.minDate, "2024-02-29");
    assert.equal(result.checkpoints[0].id, "+");
    assert.deepEqual(
      result.rows.flatMap((period) => period.tx.map((x) => x.id)),
      ["payment", "credit", "receipt", "last", "next"],
    );
    assert.equal(result.rows[1].end, null);
    assert.equal(result.flows.at(-1).id, "future");
  }
  assert.equal(weekly.rows[0].end, 400);
  assert.equal(monthly.rows[0].end, -200);
  assert.equal(monthly.rows[1].before, -200);
});

const orderBook = () => {
  const book = copy();
  book.rows = book.rows.filter((r) => ["profile", "P1", "O3"].includes(r.id));
  return book;
};

test("PME | reject repeated order, invoice and named cash references without dropping rows", () => {
  for (const version of [1, 2]) {
    const b = version === 1 ? orderBook() : upgrade(orderBook(), forms);
    const o = get(b, "O3"),
      snapshot = JSON.stringify(b);
    for (const extra of [
      { ...o, id: "o3", invoice: "I33" },
      { ...o, id: "O5" },
      { ...o, id: "O5", invoice: "i3" },
      { type: "flow", id: "i3", date: o.due, memo: "Payment", direction: "out", amount: "7000" },
      { type: "flow", id: "M", date: o.due, memo: "i3", direction: "out", amount: "7 000,00" },
      { type: "flow", id: "M", date: "2027-01-26", memo: "O3", direction: "out", amount: "7000.00" },
    ]) {
      for (const rows of [
        [...b.rows, extra],
        [extra, ...b.rows],
      ]) {
        const bad = { ...b, rows };
        assert.throws(() => upgrade(bad, forms), /duplicate/);
        assert.throws(() => readFile(JSON.stringify(bad), forms), /duplicate/);
        const csv = [
          "type;id;field;value",
          ...rows.flatMap((r) =>
            Object.entries(r)
              .filter(([k]) => !["type", "id"].includes(k))
              .map(([k, v]) => [r.type, r.id, k, v].join(";")),
          ),
        ].join("\n");
        assert.throws(() => readFile(csv, forms), /duplicate/);
      }
    }
    assert.equal(JSON.stringify(b), snapshot);
    assert.equal(cash(b).flows.length, 1);
    assert.equal(report(b, "").split(";CAD;-7000.00").length, 2);
  }
});

test("PME | same invoice across partners or directions and common SKU are not duplicates", () => {
  const b = orderBook(),
    o = get(b, "O3");
  b.rows.push(
    { ...get(b, "P1"), id: "P2" },
    { ...o, id: "B", partner: "P2" },
    { ...o, id: "C", direction: "out" },
    { ...o, id: "D", invoice: "I-3" },
    { type: "flow", id: "E", date: o.due, amount: "7000", direction: "out", memo: "Supply I3.2" },
    { type: "flow", id: "F", date: o.due, amount: "7000", direction: "in", memo: "D" },
  );
  const restored = readFile(JSON.stringify(upgrade(b, forms)), forms);
  assert.deepEqual(
    cash(restored).flows.map((x) => x.amount),
    [-700000, -700000, 700000, -700000, -700000, 700000],
  );
});

test("PME | migrations reject an impossible move and a non-restorable UTF-8 book before committing", () => {
  const b = orderBook(),
    o = get(b, "O3");
  o.date = "2027-01-05";
  o.paid = "0";
  b.rows.push({
    type: "scenario",
    kind: "move",
    plan: "mid",
    date: "2027-01-04",
    target: o.id,
    id: "M",
    memo: "Test",
  });
  assert.throws(() => readFile(JSON.stringify(b), forms), /target/);
  b.rows.at(-1).date = o.date;
  assert.deepEqual(readFile(JSON.stringify(upgrade(b, forms)), forms).rows, b.rows);
  const big = orderBook(),
    value = "é".repeat(160);
  for (let i = 0; i < 496; i++)
    big.rows.push({ ...get(big, "P1"), id: "L" + i, name: value, need: value, source: value, owner: value });
  const raw = JSON.stringify(big);
  assert.ok(raw.length < 500000 && Buffer.byteLength(raw) > 500000);
  assert.throws(() => upgrade(big, forms), /size/);
  assert.throws(() => readFile(raw, forms), /size/);
});
