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
  M = load("./model"),
  C = load("./crm");
const { forms } = load("./schema");

const { commercialExample } = load("./sales-demo");
const { book: b, plan: p } = commercialExample();
const row = (id) => b.rows.find((x) => x.id === id);
const q = row("A"),
  o = row("O"),
  renewal = row("K"),
  lead = row("P");
const copy = (id, changes) => ({ ...b, rows: b.rows.map((r) => (r.id === id ? { ...r, ...changes } : r)) });
const again = (book) => E.restore(E.exportLocal(book, p), forms);
test("Sales | explicit order slice and one payment balance, no cash from signed or potential quotes", () => {
  a.deepEqual(again(b), { book: b, plan: p });
  a.equal(M.money(q.amount) - M.money(o.amount), 1500000);
  a.equal(C.customerMargin([]), null);
  a.equal(C.customerMargin([o, { ...o, direct: "12000" }]), 160000);
  a.equal(C.customerMargin([o, { ...o, direct: "" }]), null);
  a.equal(C.margin(o), 360000);
  a.equal(M.fulfil(o).left, 40);
  const flows = M.cash(b).flows;
  a.deepEqual(
    flows.filter((x) => x.id === "O").map((x) => [x.date, x.amount]),
    [["2027-06-15", 700000]],
  );
  a.deepEqual(
    M.cash({ ...b, rows: b.rows.filter((x) => !["contract", "deal"].includes(x.type)) }).flows,
    flows,
  );
  a.deepEqual(M.cash(copy("O", { received: "75" })).flows, flows);
  a.equal(C.margin({ ...o, direct: "0" }), 1000000);
  a.equal(C.margin({ ...o, direct: "12000" }), -200000);
  a.equal(C.margin({ ...o, direct: "" }), null);
  a.equal(C.margin({ ...o, basis: "" }), null);
  for (const patch of [{ basis: "" }, { direct: "" }, { direct: "-1" }])
    a.throws(() => again(copy("O", patch)));
  a.throws(() => again({ ...b, rows: [...b.rows, { ...o, id: "DUP", invoice: "DUP-2" }] }), /crmLink/);
  const unknown = copy("O", { paid: "", due: "", direct: "", basis: "" });
  a.equal(M.fulfil(again(unknown).book.rows.find((x) => x.id === "O")).balance, null);
  a.ok(!M.cash(unknown).flows.some((x) => x.id === "O"));
});
test("Sales | as-of, undisclosed and genuine zero, denominator by close month and channel/team, currency split", () => {
  const deals = b.rows.filter((x) => x.type === "deal");
  const closed = C.closing(
    [
      ...deals,
      { ...q, origin: "Web-B" },
      { ...q, squad: "Orion-B" },
      { ...q, closed: "2027-05-31" },
      { ...q, closed: "" },
      { ...q, currency: "USD", amount: "0" },
      { ...q, amount: "" },
    ],
    p.date,
  );
  a.equal(closed.start, "2027-06-01");
  a.equal(closed.unknown, 1);
  a.equal(closed.groups.length, 3);
  const g = closed.groups[0];
  a.deepEqual([g.wins, g.count, g.totals.missing], [3, 4, 1]);
  a.deepEqual(
    [...g.totals.sums],
    [
      ["CAD", 2500000],
      ["USD", 0],
    ],
  );
  a.deepEqual([...C.pipeline(deals).sums], [["CAD", 2500000]]);
  a.throws(() => again(copy("A", { closed: "2027-06-08" })), /crmDate/);
  a.throws(() => again(copy("P", { closed: p.date })), /crmDate/);
});
test("Sales | renewal and earlier close win over a later follow-up, no closed quote instruction or auto-release", () => {
  const queue = C.followups(b.rows);
  a.deepEqual(
    queue.slice(0, 2).map((x) => [x.item.id, x.date, x.why]),
    [
      ["P", p.date, "crmFuture"],
      ["K", "2027-06-08", "renew"],
    ],
  );
  a.ok(!C.followups(copy("K", { state: "done" }).rows).some((x) => x.item.id === "K"));
  a.throws(() => again({ ...b, rows: [...b.rows, { ...renewal, id: "COPY" }] }), /crmDuplicate/);
  for (const key of ["owner", "follow", "name", "action", "state", "partner"])
    a.throws(() => again(copy("K", { [key]: "" })));
  const sam = p.people.find((x) => x.id === "S");
  for (const stage of ["lost", "won"]) {
    const closed = { ...q, stage };
    a.equal(C.followups([closed]).length, 0);
    a.equal(C.proposal(p, closed, "G1", "CRM", 600), undefined);
  }
  a.equal(E.progress(p.goals[0]), 0.4);
  a.equal(E.capacity(sam, p.date, p.jobs).free, 400);
  const job = C.proposal(p, lead, "G1", "CRM", 600);
  a.equal(E.match(p, job, sam).reason, "hours");
  a.equal(E.match(p, job, p.people[0]).reason, "");
  a.equal(job.person, "");
  const proposed = E.amend(p, b, { ...job, mode: "fixed", amount: 24000, source: "C-240" });
  a.equal(E.cost(proposed.jobs.at(-1), b).value, 24000);
  a.equal(E.capacity(sam, p.date, proposed.jobs).free, 400);
  a.equal(p.jobs.length, 5);
});
test("Sales | v6 immutable round trip, no downgrade or unwrapped commercial field", () => {
  const raw = E.exportLocal(b, p);
  a.equal(JSON.parse(raw).version, 6);
  for (const version of [1, 2, 3, 4, 5, 7, "6"])
    a.throws(() => E.restore(JSON.stringify({ ...JSON.parse(raw), version }), forms));
  a.throws(() => E.restore(JSON.stringify(b), forms));
  const copy = again(b);
  a.equal(E.exportLocal(copy.book, copy.plan), raw);
});
test("Sales | every short label matches its named source in both locales", () => {
  const file = (n) => readFileSync(new URL("../app/pme/" + n, import.meta.url), "utf8");
  const dict = JSON.parse(file("execution.json"));
  const seen = new Set(),
    keys = new Set();
  for (const k in dict) {
    const key = k.split(" ")[0];
    a.ok(!keys.has(key));
    keys.add(key);
  }
  for (const n of ["Execution.tsx", "Profile.tsx"])
    for (const [, id, name] of file(n).matchAll(/"(~\d+)"\s*\/\*\s*(ui\w+)\s*\*\//g)) {
      const k = id + " " + name;
      a.ok(dict[k]?.length === 2 && dict[k].every(Boolean), k);
      seen.add(k);
    }
  a.deepEqual(seen, new Set(Object.keys(dict).filter((k) => k.startsWith("~"))));
});

const office = (book = b, study = p) => {
  const base = M.cash(book);
  return C.priorities(
    book,
    study,
    C.followups(book.rows),
    base,
    !base.skipped && base.min !== null && book.rows[0].resolution === "day",
  );
};
test("Desk | a single dated invoice supports the what-if, no duplicate or implied payment", () => {
  const raw = E.exportLocal(b, p);
  const { tasks, preview } = office();
  a.deepEqual(
    tasks.slice(0, 3).map((x) => x.item.id),
    ["P", "K", "O"],
  );
  a.equal(tasks.filter((x) => x.item.id === "O").length, 1);
  a.equal(M.cash(b).min, 70000);
  a.equal(M.cash(b).gap, 30000);
  a.equal(preview.day, "2027-06-10");
  a.equal(preview.trial.min, 120000);
  a.equal(preview.trial.lowPeriod, "2027-06-09");
  a.equal(preview.late.gap, 30000);
  a.equal(office(copy(b.rows[0].id, { through: "2027-06-10" })).preview.late, null);
  a.equal(preview.trial.gap, 0);
  a.equal(preview.trial.flows.filter((f) => f.id === "O").length, 1);
  a.equal(preview.trial.flows.find((f) => f.id === "O").amount, 700000);
  a.equal(preview.trial.rows.at(-1).end, M.cash(b).rows.at(-1).end);
  a.equal(E.exportLocal(b, p), raw);
  a.deepEqual(again(preview.after), { book: copy("O", { settle: preview.day }), plan: p });
  a.equal(office(preview.after).preview, null);
  a.equal(M.cash(copy("O", { settle: "2027-06-11" })).gap, 30000);
});
test("Desk | no invented cash, no silent substitution for absent dates, costs or quantities", () => {
  for (const x of [
    copy("O", { invoice: "" }),
    copy("O", { paid: "10000" }),
    copy("O", { due: "" }),
    copy("O", { due: "2027-06-08" }),
    copy("O", { date: "2027-06-11" }),
    copy("O", { paid: "", due: "" }),
  ])
    a.equal(office(x).preview, null);
  for (const profile of [{ opening: "" }, { floor: "" }, { resolution: "week" }, { through: "2027-06-09" }]) {
    a.equal(office(copy(b.rows[0].id, profile)).preview, null);
  }
  a.equal(office(b, { ...p, date: "2027-06-11" }).preview, null);
  a.equal(C.margin({ ...o, direct: "" }), null);
  a.equal(M.fulfil({ ...o, rejected: "" }).left, null);
  a.equal(office(copy("P", { amount: "50000", currency: "USD" })).preview.trial.min, 120000);
});
test("Desk | past due task entered last beats future records; completed renewal falls away", () => {
  const z = structuredClone(p);
  const job = {
    ...z.jobs.find((j) => j.id === "M4"),
    id: "NEW",
    source: "INT-NEW",
    title: "Urgent",
    start: "2027-06-03",
    end: "2027-06-04",
  };
  z.jobs.push(job);
  const doc = E.restore(E.exportLocal(b, z), forms);
  const list = office(doc.book, doc.plan).tasks;
  a.equal(list[0].item.id, "NEW");
  a.equal(list[0].why, "late");
  a.ok(!office(copy("K", { state: "done" })).tasks.some((x) => x.item.id === "K"));
  a.equal(z.jobs.at(-1).id, "NEW");
});
test("Desk | static captions are uniquely mapped; field & error keys are preserved", () => {
  const file = (n) => readFileSync(new URL("../app/pme/" + n, import.meta.url), "utf8");
  const keys = JSON.parse(file("copy.json")),
    calls = file("Workspace.tsx");
  const tags = new Set(Object.keys(keys).map((k) => k.split(" ")[0]));
  a.equal(tags.size, Object.keys(keys).length);
  const used = new Set();
  for (const [, id, name] of calls.matchAll(/\btext\.(\w+)\s*\/\*\s*(\w+)\s*\*\//g)) {
    const k = id + " " + name;
    a.ok(keys[k]?.length === 2 && keys[k].every(Boolean), k);
    used.add(k);
  }
  a.deepEqual(used, new Set(Object.keys(keys).filter((k) => k.includes(" "))));
  for (const [, id] of calls.matchAll(/\btext\.(\w+)\b/g)) a.ok(tags.has(id), id);
});
