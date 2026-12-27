import { test } from "node:test";
import a from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const modules = new Map();
function load(name) {
  if (!modules.has(name)) {
    const src = readFileSync(new URL("../app/pme/" + name + ".ts", import.meta.url), "utf8");
    const data = {};
    const { outputText } = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    modules.set(name, data);
    new Function("exports", "require", outputText)(data, load);
  }
  return modules.get(name);
}
const E = load("./engine"),
  F = load("./example"),
  M = load("./model"),
  C = load("./crm");
const { forms } = load("./schema");
const base = F.studio(),
  plan = F.example();
const relation = { type: "partner", id: "R", roles: "customer,prospect,supplier", name: "Orbe" };
const quote = {
  type: "deal",
  id: "D",
  partner: "R",
  stage: "quote",
  name: "Série Atlas",
  amount: "25000",
  currency: "CAD",
  action: "Confirmer le devis",
  follow: "2027-06-11",
  owner: "Sam",
};
const won = { ...quote, stage: "won" };
const order = {
  type: "order",
  id: "ORD",
  partner: "R",
  offer: "D",
  sku: "A",
  direction: "out",
  quantity: "100",
  unit: "u",
  date: "2027-06-07",
  amount: "10000",
  paid: "3000",
  invoice: "FACT-12",
  due: "2027-06-15",
  expected: "2027-06-11",
  shipped: "60",
  received: "60",
  rejected: "0",
};
const touch = {
  type: "touch",
  id: "N",
  partner: "R",
  channel: "call",
  dated: plan.date,
  name: "Relance convenue",
};
const book = (...rows) => M.upgrade({ ...base, rows: [...base.rows, relation, ...rows] }, forms);
const again = (b, p = plan) => E.restore(E.exportLocal(b, p), forms);

test("PME CRM | pipeline in cents, no invented probability or FX, missing versus zero", () => {
  const deals = [
    quote,
    { ...quote, currency: "USD", amount: "1234.01" },
    { ...quote, amount: "0" },
    { ...quote, amount: undefined },
    { ...quote, stage: "lost" },
    won,
  ];
  const x = C.pipeline(deals);
  a.equal(x.missing, 1);
  a.deepEqual(
    [...x.sums],
    [
      ["CAD", 2500000],
      ["USD", 123401],
    ],
  );
  a.deepEqual([...C.pipeline([deals[2]]).sums], [["CAD", 0]]);
  a.equal(C.pipeline([deals[3]]).sums.size, 0);
  a.throws(() => book({ ...quote, amount: "-1" }));
  for (const stage of ["lead", "talk", "quote", "won", "lost"]) {
    const b = book({ ...quote, stage });
    a.deepEqual(M.cash(b), M.cash(base));
    a.equal(
      C.followups(b.rows).some((x) => x.item.id === quote.id),
      !["won", "lost"].includes(stage),
    );
  }
});

test("PME CRM | one explicit order only, one deposit, one invoice, partial delivery has no cash effect", () => {
  const b = book(won, order);
  a.equal(M.fulfil(order).left, 40);
  const flows = M.cash(b).flows.filter((x) => x.id === "ORD");
  a.deepEqual(flows, [{ date: "2027-06-15", amount: 700000, id: "ORD", loan: 0 }]);
  a.deepEqual(M.cash(b), M.cash(book(won, { ...order, shipped: "100", received: "100" })));
  a.deepEqual(
    C.followups([order]).map((x) => x.why),
    ["delivery", "receivable"],
  );
  a.throws(() => book(quote, order), /crmLink/);
  a.throws(() => book({ ...won, currency: "USD" }, order), /crmLink/);
  for (const bad of [{ partner: "P1" }, { direction: "in" }, { offer: "missing" }])
    a.throws(() => book(won, { ...order, ...bad }), /crmLink/);
  a.throws(() => book(won, order, { ...order, id: "ORD2", invoice: "ALT" }), /crmLink/);
  a.throws(() =>
    book(won, order, {
      type: "flow",
      id: "SRC",
      memo: "FACT-12",
      direction: "in",
      date: order.due,
      amount: "7000",
    }),
  );
});

test("PME CRM | consent, normalized identity, notes, strict chronology and duplicate checks", () => {
  a.throws(() => book({ ...relation, id: "B", name: "Cime", alias: "X" }), /aliasConsent/);
  a.throws(() => book(quote, { ...quote, id: "D2", name: "série  ATLAS" }), /crmDuplicate/);
  a.throws(() => book(touch, { ...touch, id: "N2" }), /crmDuplicate/);
  a.throws(() => book({ ...quote, partner: "BAD" }), /partner/);
  a.throws(() => book({ ...quote, loss: "conditions" }), /crmAction/);
  a.throws(() => book({ ...quote, follow: "" }));
  a.throws(() => again(book({ ...touch, dated: "2027-06-08" })), /crmDate/);
  a.throws(() => again(book({ ...quote, job: "missing" })), /link/);
  const b = book({ ...quote, stage: "lost", loss: "conditions" }, touch);
  a.deepEqual(again(b).book, b);
});

test("PME CRM | priority is stable, due first then commitments, no implied task date", () => {
  const last = { ...quote, id: "last", follow: "2027-06-06" };
  const today = { ...quote, id: "now", follow: plan.date };
  const tomorrow = { ...quote, id: "next", follow: "2027-06-08" };
  const list = [
    quote,
    tomorrow,
    today,
    order,
    { ...relation, action: "Fini", follow: "2027-06-01", state: "done" },
    last,
  ];
  a.deepEqual(
    C.followups(list).map((x) => x.item.id),
    ["last", "now", "next", "ORD", "D", "ORD"],
  );
  a.deepEqual(C.followups([relation, { ...quote, action: undefined, follow: undefined }]), []);
  a.equal(list.at(-1), last);
});

test("PME CRM | goal progress and real capacity, no auto-assignment or changed reservation", () => {
  const b = book(quote);
  const p = E.decide(E.decide(plan, b, "M1", "offer", "S"), b, "M1", "accept");
  const sam = p.people.find((x) => x.id === "S");
  a.equal(E.progress(p.goals[0]), 0.4);
  a.equal(E.capacity(sam, p.date, p.jobs).free, 400);
  a.equal(
    E.match(
      p,
      p.jobs.find((x) => x.id === "M2"),
      sam,
    ).reason,
    "hours",
  );
  const propose = (r, effort = 600) => C.proposal(p, r, "G1", "CRM", effort);
  for (const r of [
    won,
    { ...quote, job: "M2" },
    { ...quote, follow: "2027-06-06" },
    { ...quote, follow: "2027-06-12" },
  ])
    a.equal(propose(r), undefined);
  a.equal(propose(quote, 0), undefined);
  a.equal(E.match(p, propose(quote), sam).reason, "hours");
  const j = propose(quote, 400);
  a.equal(E.match(p, j, sam).reason, "");
  a.equal(j.person, "");
  const next = E.amend(p, b, j);
  a.equal(j.status, "proposal");
  a.equal(E.capacity(sam, p.date, next.jobs).free, 400);
  const withTask = book({ ...quote, job: j.id });
  a.deepEqual(again(withTask, next), { book: withTask, plan: next });
});

test("PME CRM | v1 v2 v4 read without mutation, v5 idempotent, no downgrade or broken links", () => {
  const legacy = load("./demo").demo;
  for (const x of [legacy, base]) a.deepEqual(E.restore(JSON.stringify(x), forms).book.rows, x.rows);
  a.equal(JSON.parse(E.exportLocal(base, plan)).version, 4);
  a.deepEqual(again(base).book, base);
  const b = book(won, order, touch);
  const raw = E.exportLocal(b, plan);
  a.equal(JSON.parse(raw).version, 5);
  const round = E.restore(raw, forms);
  a.equal(E.exportLocal(round.book, round.plan), raw);
  a.throws(() => E.restore(JSON.stringify(b), forms), /version/);
  a.throws(() => E.restore(JSON.stringify({ ...JSON.parse(raw), version: 4 }), forms), /version/);
  a.throws(() => E.restore(raw.replace('"partner":"R"', '"partner":"BAD"'), forms));
  a.equal(E.exportLocal(round.book, round.plan), raw);
});
