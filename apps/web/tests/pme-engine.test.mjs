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
  { forms } = load("./schema"),
  { demo, pilot, template } = load("./demo");
const b = F.studio(),
  s = F.example,
  job = (p, k = "M1") => p.jobs.find((i) => i.id === k);
const assign = (p, k, id) => E.decide(E.decide(p, b, k, "offer", id), b, k, "accept");
const match = (p, k, id) =>
  E.match(
    p,
    job(p, k),
    p.people.find((i) => i.id === id),
  );
const free = (p, id) =>
  E.capacity(
    p.people.find((i) => i.id === id),
    "2027-06-07",
    p.jobs,
  ).free;
const doc = (p) => E.exportLocal(b, p);
const put = (p, fn) => {
  const q = structuredClone(p);
  fn(q);
  return E.validate(q, b);
};
test("Reported relative change is not a probability or a count of tasks", () => {
  const p = s(),
    g = p.goals[0];
  a.equal(E.progress(g), 0.4);
  a.equal(E.certified(g), false);
  for (const m of [{ baseline: null }, { actual: null }, { target: g.baseline }])
    a.equal(E.progress({ ...g, ...m }), null);
  a.equal(E.progress({ ...g, baseline: 500, target: 300, actual: 350 }), 0.75);
  a.equal(E.progress({ ...g, actual: 12100000 }), 1.05);
  a.equal(E.certified({ ...g, actual: g.target }), false);
  a.equal(E.certified({ ...g, measured: g.horizon, actual: g.target }), true);
  a.throws(() => put(p, (q) => (q.goals[0].measured = "2027-06-30")));
  a.throws(() => put(p, (q) => (q.goals[0].unit = "USD")));
  a.throws(() => put(p, (q) => (q.goals[0].source = "")));
  a.throws(() => put(p, (q) => (q.goals[0].measured = "2027-05-30")));
});
test("Voluntary skills, optional skill, already committed time and unknown calendar", () => {
  const p = s();
  a.equal(free(p, "A"), 600);
  a.equal(free(p, "J"), null);
  a.deepEqual(
    ["A", "S", "N", "J"].map((i) => match(p, "M1", i).reason),
    ["hours", "", "skills", "unknown"],
  );
  a.equal(match(p, "M2", "N").reason, "");
  a.equal(match(p, "M4", "N").missing.length, 2);
  a.equal(E.issue(p, job(p, "M4")), "gap");
  a.equal(E.solve(p).state, "notEvaluated");
  for (const id of ["A", "J", "N"]) a.throws(() => E.decide(p, b, "M1", "offer", id));
  const bare = put(p, (q) => (q.people[1].skills = ["CRM"]));
  a.equal(match(bare, "M1", "S").reason, "");
});
test("No reservation on proposal or refusal. Accept rechecks commitments; release and cancellation explicit", () => {
  const p = s(),
    q = E.decide(p, b, "M1", "offer", "S");
  a.equal(free(q, "S"), 1200);
  a.equal(free(E.decide(q, b, "M1", "refuse"), "S"), 1200);
  const r = E.decide(q, b, "M1", "accept");
  a.equal(free(r, "S"), 400);
  a.equal(match(r, "M2", "S").reason, "hours");
  a.throws(() => E.decide(assign(q, "M2", "S"), b, "M1", "accept"), /fit/);
  a.throws(() => E.amend(r, b, { ...job(r), effort: 1100 }), /locked/);
  for (const cmd of ["release", "cancel"]) a.equal(free(E.decide(r, b, "M1", cmd), "S"), 1200);
  a.equal(free(r, "S"), 400);
  a.equal(free(p, "S"), 1200);
});
test("Skill correction, overload and withdrawal flag the existing reservation, no replacement or ghost profile", () => {
  const p = assign(s(), "M1", "S"),
    sam = p.people[1];
  const update = (extra) => E.personUpdate(p, b, { ...sam, ...extra });
  const w = update({ consent: false });
  a.deepEqual(w.people[1], { id: "S", consent: false, alias: "", role: "", skills: [], weeks: [] });
  a.ok(!doc(w).includes("Sam"));
  a.throws(() => E.personUpdate(w, b, sam));
  for (const [q, msg] of [
    [w, "unconfirmed"],
    [update({ weeks: [F.week(p.date, 7)] }), "hours"],
    [update({ skills: ["prospecting"] }), "skills"],
  ]) {
    a.equal(job(q).person, "S");
    a.equal(E.issue(q, job(q)), msg);
    a.throws(() => E.decide(q, b, "M1", "start"));
    a.equal(E.issue(q, job(q, "M3")), "waiting");
  }
});
test("Week capacity includes subwindows, fractional hours, outside work, missing values, elapsed days", () => {
  const p = s(),
    person = p.people[1];
  person.weeks[0].busy[0] = 41;
  const r = { ...job(p), end: p.date, effort: 200 };
  a.equal(E.match(p, r, person).free, 199);
  a.equal(E.match(p, r, person).reason, "hours");
  person.weeks[0].busy[0] = 40;
  a.equal(E.match(p, r, person).reason, "");
  const first = assign(E.amend(p, b, r), "M1", "S");
  a.equal(E.match(first, { ...r, id: "M2", effort: 1 }, person).reason, "hours");
  a.equal(free(first, "S"), 960);
  person.weeks[0].busy[0] = null;
  a.equal(E.match(p, r, person).reason, "unknown");
  a.equal(E.gate({ ...p, date: "2027-06-08" }, job(p)), "elapsed");
  a.throws(() => put(p, (q) => (job(q).end = "2027-06-12")));
});
test("Planned predecessor != completed milestone, no proof without start, no progress or cash posting", () => {
  const p = s();
  a.equal(E.gate(p, job(p, "M3")), "waiting");
  const q = assign(assign(p, "M1", "S"), "M3", "S");
  a.equal(E.issue(q, job(q, "M3")), "pendingGate");
  a.throws(() => E.decide(q, b, "M3", "start"), /waiting/);
  a.throws(() => E.decide(q, b, "M1", "finish", "", "x", q.date));
  const active = E.decide(q, b, "M1", "start");
  a.throws(() => E.decide(active, b, "M1", "finish", "", "", q.date));
  const later = put(active, (r) => (r.date = "2027-06-14"));
  a.throws(() => E.decide(later, b, "M3", "start"));
  const done = E.decide(later, b, "M1", "finish", "", "T-01", "2027-06-11");
  a.equal(job(E.decide(done, b, "M3", "start"), "M3").status, "active");
  a.equal(free(done, "S"), 400);
  a.deepEqual(done.goals, p.goals);
  a.deepEqual(E.projection(done, b, done.goals[0]), E.projection(p, b, p.goals[0]));
});
test("Reject cycles across tasks and goals, block unmet goal", () => {
  a.throws(() => put(s(), (p) => (job(p).needs = ["M3"])), /cycle/);
  a.throws(() => put(s(), (p) => (p.goals[0].requires = ["G1"])), /cycle/);
  const r = put(s(), (p) => {
    p.goals.push({ ...p.goals[0], id: "G2" });
    p.goals[0].requires = ["G2"];
  });
  a.equal(E.gate(r, job(r)), "waitingGoal");
});
test("Unique global allocation; human lock can rule it out; unknown, blocked or exhausted never claimed feasible", () => {
  const p = F.permutation(),
    before = doc(p);
  a.deepEqual(E.solve(p), { state: "possible", witness: { M1: "S", M5: "A" }, unique: true });
  a.equal(E.solve({ ...p, jobs: [...p.jobs].reverse() }).unique, true);
  a.equal(E.solve(p, 1).state, "notEvaluated");
  const q = assign(p, "M1", "A");
  a.equal(E.solve(q).state, "conflict");
  a.equal(job(q).person, "A");
  a.equal(E.solve(assign(assign(p, "M1", "S"), "M5", "A")).state, "reserved");
  a.equal(E.solve(put(p, (r) => (r.people[1].weeks = []))).state, "notEvaluated");
  a.equal(E.solve(put(p, (r) => r.people[1].skills.push("validation"))).unique, false);
  a.equal(doc(p), before);
});
test("Cost estimate is not payment. Invoice once including a previous deposit. No reference mutation", () => {
  const p = s(),
    g = p.goals[0],
    initial = doc(p),
    z = E.budget(p, b, g),
    v = E.projection(p, b, g);
  a.deepEqual([z.subtotal, z.committed, z.paid, z.left], [86000, 50000, 0, 14000]);
  a.deepEqual([v.base.min, v.view.min, v.base.gap, v.view.gap], [70000, 34000, 30000, 66000]);
  a.equal(v.view.rows[0].outgoing - v.base.rows[0].outgoing, 36000);
  const partial = structuredClone(b);
  partial.rows.find((x) => x.id === "C1").paid = "100";
  const w = E.projection(p, partial, g);
  a.equal(E.budget(p, partial, g).paid, 10000);
  a.deepEqual([w.base.min, w.view.min], [80000, 44000]);
  a.equal(E.budget(E.decide(p, b, "M2", "cancel"), b, g).subtotal, 86000);
  a.throws(() => put(p, (q) => (job(q).source = "mkt-500")), /invoice/);
  a.throws(() => put(p, (q) => q.jobs.push({ ...job(q, "M2"), id: "M6" })), /invoice/);
  a.equal(doc(p), initial);
});
test("Unknown costs or missing dates never silently become zero or a known cash scenario", () => {
  const p = s(),
    g = p.goals[0],
    q = put(p, (d) => (job(d).payment = ""));
  a.equal(E.projection(q, b, g), null);
  const r = put(p, (d) =>
    d.jobs.forEach((j) =>
      Object.assign(j, { mode: "unknown", link: "", source: "", payment: "", amount: null }),
    ),
  );
  const totals = E.budget(r, b, g);
  a.deepEqual([totals.subtotal, totals.paid, totals.left, totals.committed], [null, null, null, null]);
  a.equal(E.projection(r, b, g), null);
  a.throws(() => put(p, (d) => (job(d).amount = -1)));
});
test("Portable v3 is idempotent and v1/v2/CSV keep their rows", () => {
  const p = assign(s(), "M1", "S"),
    obj = E.restore(doc(p), forms);
  a.equal(E.exportLocal(obj.book, obj.plan), doc(p));
  for (const book of [pilot, demo]) {
    const x = E.restore(JSON.stringify(book), forms);
    a.deepEqual(x.book.rows, book.rows);
    a.equal(x.plan.jobs.length, 0);
  }
  a.ok(E.restore(template, forms).book.rows.length);
});
test("Atomic rejection of corrupted or unauthorized metadata, dangling links, tampering and unknown version", () => {
  const initial = doc(s());
  for (const mutate of [
    (x) => x.version++,
    (x) => (x.plan.jobs[1].link = "BAD"),
    (x) => (x.plan.audit = []),
    (x) => (x.plan.people[0].consent = false),
    (x) => (x.plan.people[0].salary = 42),
    (x) => (x.plan.date = "2027-02-30"),
    (x) => (x.plan.jobs[0].payment = false),
    (x) => (x.plan.people[0].weeks[0].busy[0] = -1),
  ]) {
    const d = JSON.parse(initial);
    mutate(d);
    a.throws(() => E.restore(JSON.stringify(d), forms));
  }
  a.throws(() => E.restore("x".repeat(1000001), forms));
  a.equal(doc(s()), initial);
});

test("Capacity agrees with a separate integral daily scheduler on 256 overlapping calendars", () => {
  // Reference assigns one hundredth-hour per iteration using earliest due date.
  let seed = 104729;
  const rng = (n) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  function fits(jobs, slots) {
    const queued = jobs.map((j) => ({ ...j })).sort((x, y) => x.end.localeCompare(y.end));
    for (let day = 0; day < 5; day++)
      for (let k = 0; k < slots[day]; k++) {
        const current = E.add("2027-06-07", day);
        const j = queued.find((x) => x.effort && x.start <= current && current <= x.end);
        if (j) j.effort--;
      }
    return queued.every((j) => j.effort === 0);
  }
  for (let n = 0; n < 256; n++) {
    const p = F.permutation(),
      person = p.people[0],
      w = person.weeks[0];
    w.capacity = w.capacity.map(() => rng(9) + 1);
    w.busy = w.busy.map((_, i) => rng(w.capacity[i] + 1));
    const slots = w.capacity.map((v, i) => v - w.busy[i]);
    function build(i) {
      const d = rng(5);
      return {
        ...p.jobs[0],
        id: "F" + i,
        person: "A",
        status: "accepted",
        effort: 1 + rng(7),
        start: E.add(p.date, d),
        end: E.add(p.date, d + rng(5 - d)),
      };
    }
    const jobs = Array.from({ length: rng(4) }, (_, i) => build(i)),
      fresh = build(9);
    const model = E.capacity(person, p.date, jobs, fresh);
    a.equal(!model.conflict && model.free >= fresh.effort, fits([...jobs, fresh], slots), "example " + n);
  }
});
test("Explicit zero and a zero-cost task are distinct from missing data", () => {
  const p = put(s(), (q) => {
    q.goals[0].actual = 0;
    q.people[3].weeks = [F.week(q.date, 0)];
  });
  a.equal(E.progress(p.goals[0]), -5);
  a.equal(free(p, "J"), 0);
  a.equal(match(p, "M1", "J").reason, "hours");
  a.equal(E.cost(job(p, "M0"), b).value, 0);
});
test("Planning limits and cancellations never turn an incomplete search into proof", () => {
  const p = F.permutation();
  const over = put(p, (x) => {
    for (let i = 0; i < 7; i++) x.jobs.push({ ...x.jobs[1], id: "T" + i, source: "Q" + i });
  });
  a.equal(E.solve(over).state, "notEvaluated");
  const proposed = E.decide(p, b, "M1", "offer", "S");
  a.equal(E.solve(proposed).state, "notEvaluated");
  const released = E.decide(proposed, b, "M1", "refuse");
  a.equal(E.solve(released).state, "possible");
  const booked = assign(p, "M1", "S");
  a.equal(E.solve(E.personUpdate(booked, b, { ...p.people[1], consent: false })).state, "notEvaluated");
});

const D = load("./direction");
test("PME | relative deadlines use only study days and UTC calendar month ends", () => {
  const sun = D.calendar("2027-01-10", true);
  a.equal(sun.due("2027-01-11"), "Demain");
  a.match(D.calendar("2027-01-11", true).due("2027-01-11"), /^Aujourd.hui$/);
  a.equal(D.calendar("2027-01-12", true).due("2027-01-11"), "En retard de 1 jour");
  a.equal(D.calendar("2027-01-10", false).due("2027-01-11"), "Tomorrow");
  a.equal(D.calendar("2027-01-14", false).due("2027-01-11"), "Overdue by 3 days");
  a.equal(sun.exact("2027-01-11"), "11 janvier 2027");
  a.equal(sun.monthEnd(0), "2026-12-31");
  a.equal(D.calendar("2027-12-31", false).monthEnd(3), "2028-02-29");
  a.equal(D.calendar("2027-03-14", false).due("2027-03-15"), "Tomorrow");
});
test("PME | ordered action list keeps stable ties, preserves the file and exposes later insertions", () => {
  const p = F.study();
  p.jobs.push({ ...job(p, "M2"), id: "URG", end: p.date, mode: "unknown", link: "" });
  const raw = doc(p);
  const rows = D.agenda(p, "G1");
  a.equal(rows[0].job.id, "URG");
  a.equal(rows.length, p.jobs.length);
  a.deepEqual(
    rows.slice(1, 3).map((x) => x.job.id),
    ["M1", "M4"],
  );
  a.equal(rows[1].blocked, true);
  a.equal(rows.find((x) => x.job.id === "M2").blocked, false);
  a.equal(doc(p), raw);
  a.equal(E.progress(p.goals[0]), 0.4);
  a.equal(E.progress({ ...p.goals[0], actual: null }), null);
  a.equal(E.progress({ ...p.goals[0], actual: 0 }), -5);
  p.jobs.at(-1).status = "cancelled";
  a.equal(D.agenda(p, "G1").at(-1).group, 4);
});
test("PME | a booking keeps its owner and hours when a required skill disappears", () => {
  const p = assign(s(), "M1", "S");
  a.equal(free(p, "S"), 400);
  a.equal(match(p, "M2", "S").reason, "hours");
  const q = E.personUpdate(p, b, { ...p.people[1], skills: ["prospecting"] });
  const row = D.agenda(q, "G1").find((x) => x.job.id === "M1");
  a.equal(row.blocked, true);
  a.equal(row.job.person, "S");
  a.equal(row.note, "skills");
  a.equal(D.nextStep(row.job, row.note), "checkTeam");
  a.equal(free(q, "S"), 400);
  a.equal(doc(E.restore(doc(q), forms).plan), doc(q));
});
test("Only an observed target-period amount unlocks a dependent proposal, to the cent", () => {
  for (const [actual, measured, confirmed] of [
    [11999999, "2027-01-31", false],
    [12000000, "2026-12-31", false],
    [12000000, "2027-01-31", true],
    [null, "", false],
  ]) {
    const p = put(s(), (q) => {
      q.goals.push({
        ...q.goals[0], id: "G2", from: "2026-11-30", horizon: "2027-01-31",
        actual, measured, source: measured ? "TEST" : "",
      });
      q.goals[0].requires = ["G2"];
    });
    const g = p.goals[1];
    if (actual === 11999999) {
      a.equal(g.target - g.actual, 1);
      a.equal(E.progress(g), 0.9999995);
    }
    a.equal(E.certified(g), confirmed);
    const before = doc(p);
    a.equal(E.gate(p, job(p)), confirmed ? "" : "waitingGoal");
    a.equal(match(p, "M1", "S").reason, confirmed ? "" : "waitingGoal");
    if (confirmed) a.equal(job(assign(p, "M1", "S")).status, "accepted");
    else a.throws(() => E.decide(p, b, "M1", "offer", "S"), /fit/);
    a.equal(doc(p), before);
    a.equal(job(p).person, "");
    a.equal(job(p).status, "proposal");
    a.equal(free(p, "S"), 1200);
    a.equal(E.certified(E.restore(before, forms).plan.goals[1]), confirmed);
  }
});
