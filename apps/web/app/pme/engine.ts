// Local, synthetic execution study. No clock, storage, analytics or I/O.
// Currency and effort are integer cents and hundredths of an hour respectively.
import {
  cash,
  day,
  DAY,
  iso,
  money,
  readFile,
  upgrade,
  commercial,
  hasCrm,
  type Book,
  type Forms,
  type Row,
} from "./model";
import { checkRecords, review, type RecordCV, type Draft, type Consent } from "./evidence";
export type Amount = number | null;
export type Goal = {
  id: string;
  title: string;
  indicator: string;
  unit: string;
  owner: string;
  criteria: string;
  from: string;
  baseline: Amount;
  target: Amount;
  horizon: string;
  ceiling: Amount;
  measured: string;
  actual: Amount;
  source: string;
  forecast: Amount;
  scenario: Amount;
  requires: string[];
};
export type Week = { monday: string; capacity: Amount[]; busy: Amount[] };
export type Person = {
  cv?: RecordCV[];
  id: string;
  alias: string;
  role: string;
  consent: boolean;
  skills: string[];
  weeks: Week[];
};
export type State = "proposal" | "offered" | "accepted" | "active" | "done" | "cancelled";
export type Job = {
  id: string;
  goal: string;
  title: string;
  start: string;
  end: string;
  effort: number;
  must: string[];
  nice: string[];
  needs: string[];
  result: string;
  contribution: string;
  documented: boolean;
  status: State;
  person: string;
  hold: boolean;
  proof: string;
  finished: string;
  mode: "unknown" | "rate" | "fixed" | "linked";
  amount: Amount;
  link: string;
  payment: string;
  source: string;
};
type Event = { date: string; action: string; subject: string; actor: string };
export type Plan = { date: string; goals: Goal[]; jobs: Job[]; people: Person[]; audit: Event[] };
export const add = (d: string, n: number) => iso(day(d) + DAY * n);
export const monday = (d: string) => add(d, -((new Date(day(d)).getUTCDay() + 6) % 7));
export const held = (j: Job) => ["accepted", "active", "done"].includes(j.status);
export function check(ok: unknown, code = "invalid"): asserts ok {
  if (!ok) throw Error(code);
}
function date(s: string) {
  check(
    typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(day(s)) && iso(day(s)) === s,
    "date",
  );
}
function exact(o: object, keys: string) {
  check(
    o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      Object.keys(o).sort().join(" ") === keys.split(" ").sort().join(" "),
    "shape",
  );
}
function scalar(s: string, required = true) {
  check(
    typeof s === "string" &&
      s.length <= 120 &&
      (!required || s.length) &&
      s.trim() === s &&
      !/[<>\u0000-\u001f]/.test(s),
  );
}
function numeric(n: Amount, cap = 1e11) {
  check(n === null || (Number.isSafeInteger(n) && n >= 0 && n <= cap), "amount");
}
function labels(list: string[], required = false) {
  check(
    Array.isArray(list) &&
      list.length <= 15 &&
      (list.length || !required) &&
      new Set(list).size === list.length,
  );
  for (const s of list) scalar(s);
}
function ids(rows: { id: string }[], limit: number) {
  check(Array.isArray(rows) && rows.length <= limit && new Set(rows.map((r) => r.id)).size === rows.length);
  for (const r of rows) check(typeof r.id === "string" && /^[A-Z][A-Z0-9-]{0,19}$/.test(r.id));
}
function acyclic(rows: { id: string }[], edges: (id: string) => string[]) {
  const done = new Set<string>(),
    path = new Set<string>();
  function walk(id: string) {
    if (done.has(id)) return;
    check(
      rows.some((r) => r.id === id),
      "link",
    );
    check(!path.has(id), "cycle");
    path.add(id);
    edges(id).forEach(walk);
    path.delete(id);
    done.add(id);
  }
  rows.forEach((r) => walk(r.id));
}
function monthEnd(s: string) {
  date(s);
  check(add(s, 1).endsWith("-01"), "month");
}
export function progress(goal: Goal) {
  const { actual, baseline, target } = goal;
  return actual === null || baseline === null || target === null || target === baseline
    ? null
    : (actual - baseline) / (target - baseline);
}
export function certified(g: Goal) {
  return (progress(g) ?? -1) >= 1 && g.measured === g.horizon;
}
const fitsFile = (plan: Plan, book: Book) => new Blob([JSON.stringify({ book, plan })]).size < 920000;
export function validate(plan: Plan, book: Book) {
  exact(plan, "date goals jobs people audit");
  date(plan.date);
  ids(plan.goals, 10);
  ids(plan.jobs, 40);
  ids(plan.people, 20);
  ids([...plan.goals, ...plan.jobs, ...plan.people], 70);
  const profile = book.rows.find((x) => x.type === "profile");
  check(profile || !plan.goals.length, "profile");
  for (const g of plan.goals) {
    exact(
      g,
      "id title indicator unit owner criteria from baseline target horizon ceiling measured actual source forecast scenario requires",
    );
    for (const s of [g.title, g.indicator, g.owner, g.criteria]) scalar(s);
    check([profile?.currency, "%", "u"].includes(g.unit), "unit");
    monthEnd(g.from);
    monthEnd(g.horizon);
    check(g.from <= plan.date && g.horizon > g.from, "date");
    for (const n of [g.baseline, g.actual, g.forecast, g.scenario, g.target, g.ceiling]) numeric(n);
    check(g.target !== null && g.target !== g.baseline, "target");
    if (g.actual !== null) {
      monthEnd(g.measured);
      scalar(g.source);
      check(g.from < g.measured && g.measured <= g.horizon && g.measured <= plan.date, "month");
    } else check(g.measured === "" && g.source === "", "month");
    labels(g.requires);
  }
  acyclic(plan.goals, (id) => plan.goals.find((g) => g.id === id)!.requires);
  for (const p of plan.people) {
    exact(p, "id alias role consent skills weeks" + (Object.hasOwn(p, "cv") ? " cv" : ""));
    if (Object.hasOwn(p, "cv")) checkRecords(p.cv!, p, plan.date);
    check(typeof p.consent === "boolean");
    scalar(p.alias, p.consent);
    scalar(p.role, false);
    labels(p.skills);
    check(
      Array.isArray(p.weeks) &&
        p.weeks.length <= 16 &&
        new Set(p.weeks.map((w) => w.monday)).size === p.weeks.length,
    );
    check(p.consent || !(p.alias || p.role || p.weeks.length || p.skills.length), "consent");
    for (const w of p.weeks) {
      exact(w, "monday capacity busy");
      date(w.monday);
      check(w.monday === monday(w.monday), "week");
      for (const a of [w.capacity, w.busy]) {
        check(Array.isArray(a) && a.length === 5);
        a.forEach((n) => numeric(n, 2400));
      }
    }
  }
  const linked = new Set<string>();
  for (const j of plan.jobs) {
    exact(
      j,
      "id goal title start end effort must nice needs result contribution documented status person hold proof finished mode amount link payment source",
    );
    check(
      plan.goals.some((g) => g.id === j.goal),
      "link",
    );
    for (const s of [j.title, j.result, j.contribution]) scalar(s);
    check(typeof j.documented === "boolean" && typeof j.hold === "boolean");
    labels(j.must, true);
    labels(j.nice);
    labels(j.needs);
    check(!j.must.some((k) => j.nice.includes(k)));
    numeric(j.effort, 12000);
    check(j.effort > 0, "amount");
    date(j.start);
    date(j.end);
    check(j.start <= j.end && j.end <= add(monday(j.start), 4), "week");
    check(["proposal", "offered", "accepted", "active", "done", "cancelled"].includes(j.status));
    if (held(j) || j.status === "offered")
      check(
        plan.people.some((p) => p.id === j.person),
        "link",
      );
    else check(j.person === "");
    if (j.status === "done") {
      date(j.finished);
      scalar(j.proof);
      check(j.finished >= j.start && j.finished <= plan.date && !j.hold, "date");
    } else check(j.finished === "" && j.proof === "");
    numeric(j.amount);
    if (j.mode === "linked") {
      const row = book.rows.find((x) => x.id === j.link);
      check(
        row?.type === "order" &&
          row.direction === "in" &&
          row.invoice &&
          row.due &&
          row.paid &&
          !linked.has(row.id),
        "invoice",
      );
      linked.add(row.id);
      check(j.amount === null && j.payment === "" && j.source === "", "invoice");
    } else {
      check(j.link === "", "invoice");
      if (j.mode === "unknown") check(j.amount === null && j.payment === "" && j.source === "");
      else {
        check(
          ["fixed", "rate"].includes(j.mode) && j.amount !== null && (j.mode !== "rate" || j.amount <= 1e7),
          "amount",
        );
        scalar(j.source);
        check(typeof j.payment === "string", "date");
        if (j.payment) date(j.payment);
        check(
          !book.rows.some((x) =>
            [x.id, x.invoice].some((ref) => ref && ref.toUpperCase() === j.source.toUpperCase()),
          ),
          "invoice",
        );
        check(!linked.has(j.source.toUpperCase()), "invoice");
        linked.add(j.source.toUpperCase());
      }
    }
  }
  acyclic(plan.jobs, (id) => plan.jobs.find((j) => j.id === id)!.needs);
  check(Array.isArray(plan.audit) && plan.audit.length <= 400);
  let previous = "";
  for (const a of plan.audit) {
    exact(a, "date action subject actor");
    date(a.date);
    check(previous <= a.date && a.date <= plan.date, "date");
    previous = a.date;
    check(
      [
        "goal",
        "edit",
        "member",
        "cvAdd",
        "cvErase",
        "withdraw",
        "offer",
        "accept",
        "refuse",
        "start",
        "finish",
        "cancel",
        "clock",
        "release",
      ].includes(a.action),
    );
    check(typeof a.subject === "string" && /^[A-Z][A-Z0-9-]{0,19}$/.test(a.subject));
    const domain =
      a.action === "goal"
        ? plan.goals
        : ["member", "withdraw", "cvAdd", "cvErase"].includes(a.action)
          ? plan.people
          : plan.jobs;
    check(a.action === "clock" ? a.subject === "PLAN" : domain.some((x) => x.id === a.subject), "audit");
    if (a.action === "cvAdd" || a.action === "cvErase") check(a.actor === a.subject, "audit");
    check(typeof a.actor === "string" && (!a.actor || plan.people.some((x) => x.id === a.actor)));
  }
  for (const p of plan.people)
    if (p.cv) {
      for (const r of p.cv)
        check(
          plan.audit.some((a) => a.actor === p.id && a.date === r.on && a.action === "cvAdd"),
          "audit",
        );
    }
  for (const j of plan.jobs.filter((j) => held(j) || j.status === "offered")) {
    const decisions = plan.audit.filter(
      (a) => a.subject === j.id && ["offer", "accept", "refuse", "release", "cancel"].includes(a.action),
    );
    check(
      decisions.at(-1)?.actor === j.person && decisions.at(-1)?.action === (held(j) ? "accept" : "offer"),
      "audit",
    );
    const entries = plan.audit.filter((a) => a.subject === j.id);
    const last = entries.at(-1);
    const latest =
      j.status === "active" ? "start" : j.status === "done" ? "finish" : held(j) ? "accept" : "offer";
    check(last?.action === latest && last.actor === j.person, "audit");
    if (j.status === "done")
      check(
        entries.at(-2)?.action === "start" &&
          entries.at(-2)!.date <= j.finished &&
          last.date >= j.finished &&
          j.needs.every((id) => {
            const dep = plan.jobs.find((x) => x.id === id)!;
            return dep.status === "done" && dep.finished <= j.finished;
          }),
        "proof",
      );
    if (held(j)) check(decisions.at(-2)?.action === "offer" && decisions.at(-2)?.actor === j.person, "audit");
  }
  for (const row of book.rows) {
    if (row.type === "deal" && row.job)
      check(
        plan.jobs.some((j) => j.id === row.job),
        "link",
      );
    if (row.closed) check(row.closed <= plan.date, "crmDate");
    if (row.type === "touch") check(row.dated <= plan.date, "crmDate");
  }
  check(fitsFile(plan, book), "size");
  return plan;
}
export function emptyPlan(date: string): Plan {
  return { date, goals: [], people: [], jobs: [], audit: [] };
}
export const edition = (b: Book) => (commercial(b) ? 6 : hasCrm(b) ? 5 : 4);
export function exportLocal(book: Book, plan: Plan) {
  validate(plan, book);
  return JSON.stringify({ format: "anatole-pme-execution", version: edition(book), book, plan });
}
export function restore(raw: string, forms: Forms) {
  check(new Blob([raw]).size <= 1000000, "size");
  const doc = raw.trim().startsWith("{") ? JSON.parse(raw) : null;
  if (doc?.format === "anatole-pme-execution") {
    exact(doc, "format version book plan");
    check([3, 4, 5, 6].includes(doc.version) && doc.book?.version === 2, "version");
    if (doc.version === 3)
      check(
        !doc.plan.people.some((p: Person) => Object.hasOwn(p, "cv")) &&
          !doc.plan.audit.some((a: Event) => ["cvAdd", "cvErase"].includes(a.action)),
        "version",
      );
    const book = upgrade(doc.book, forms);
    check(edition(book) === Math.max(4, doc.version), "version");
    return { book, plan: validate(doc.plan, book) };
  }
  const book = readFile(raw, forms);
  check(!hasCrm(book), "version");
  upgrade(book, forms);
  return { book, plan: emptyPlan(book.rows.find((r) => r.type === "profile")!.openingDate) };
}
export function change(
  plan: Plan,
  book: Book,
  action: Event["action"],
  subject: string,
  actor: string,
  edit: (d: Plan) => void,
) {
  const d = structuredClone(plan);
  edit(d);
  d.audit.push({ date: d.date, action, subject, actor });
  // Erasure takes precedence over logging it. Never discard prior history
  // or weaken the normal file, audit, consent and assignment checks.
  if ((action === "withdraw" || action === "cvErase") && (d.audit.length > 400 || !fitsFile(d, book)))
    d.audit.pop();
  return validate(d, book);
}
export function personUpdate(p: Plan, book: Book, person: Person) {
  return change(p, book, person.consent ? "member" : "withdraw", person.id, person.id, (d) => {
    const prior = d.people.find((x) => x.id === person.id);
    const clean = person.consent
      ? person
      : { id: person.id, alias: "", role: "", consent: false, skills: [], weeks: [] };
    if (prior) {
      check(prior.consent, "consent");
      if (!person.consent) delete prior.cv;
      else {
        check(JSON.stringify(person.cv) === JSON.stringify(prior.cv), "consent");
        check(!prior.cv || prior.alias === person.alias, "identity");
      }
      Object.assign(prior, clean);
    } else {
      check(!person.cv, "consent");
      d.people.push(clean);
    }
  });
}
export function amend(p: Plan, b: Book, item: Job) {
  return change(p, b, "edit", item.id, "", (d) => {
    const prior = d.jobs.find((x) => x.id === item.id);
    if (prior) {
      check(prior.status === "proposal" && item.status === "proposal" && prior.goal === item.goal, "locked");
      Object.assign(prior, item);
    } else {
      check(item.status === "proposal");
      d.jobs.push(item);
    }
  });
}

export const skillsOf = (p: Person) =>
  p.consent ? [...new Set([...p.skills, ...(p.cv ?? []).map((r) => r.skill)])] : [];
export function saveEvidence(p: Plan, b: Book, owner: Person, draft: Draft, consent: Consent) {
  check(p.people.includes(owner), "identity");
  return change(p, b, "cvAdd", owner.id, owner.id, (d) => {
    const next = d.people.find((x) => x.id === owner.id)!;
    next.cv = review(next, p.date, draft, consent, next.cv ?? []);
  });
}
export function eraseEvidence(p: Plan, b: Book, owner: Person, skill?: string) {
  check(p.people.includes(owner) && owner.cv?.some((r) => !skill || r.skill === skill), "identity");
  return change(p, b, "cvErase", owner.id, owner.id, (d) => {
    const next = d.people.find((x) => x.id === owner.id)!;
    next.cv = next.cv!.filter((r) => skill && r.skill !== skill);
    if (!next.cv.length) delete next.cv;
  });
}

// Preemptible weekday work in one ISO week. Every contiguous subinterval
// must fit all jobs wholly confined to it. This also bounds how much free
// time a new job can actually use inside its own window.
export function capacity(p: Person, week: string, jobs: Job[], window?: Job) {
  const w = p.weeks.find((x) => x.monday === week);
  const load = jobs.filter(
    (j) => j.person === p.id && held(j) && monday(j.start) === week && j.id !== window?.id,
  );
  const reserved = load.reduce((s, j) => s + j.effort, 0);
  if (!w || !p.consent) return { reserved, free: null, conflict: false };
  let free = Infinity,
    conflict = false;
  const used = [...load, ...(window ? [window] : [])];
  for (let a = 0; a < 5; a++) {
    let total = 0;
    for (let b = a; b < 5; b++) {
      const start = add(week, a),
        end = add(week, b);
      const hours = w.capacity[b],
        busy = w.busy[b];
      if (hours === null || busy === null) {
        if (!window || used.some((j) => j.start <= end && j.end >= end))
          return { reserved, free: null, conflict: false };
      } else total += hours - busy;
      const slack =
        total - load.filter((j) => j.start >= start && j.end <= end).reduce((s, j) => s + j.effort, 0);
      if (slack < 0) conflict = true;
      if (window ? window.start >= start && window.end <= end : a === 0 && b === 4)
        free = Math.min(free, slack);
    }
  }
  return { reserved, free, conflict };
}
export function gate(plan: Plan, job: Job, strict = false) {
  if (job.hold) return "hold";
  if (job.start < plan.date && job.end >= plan.date && !held(job)) return "elapsed";
  if (job.end < plan.date && !held(job)) return "late";
  if (strict && job.start > plan.date) return "future";
  const target = plan.goals.find((g) => g.id === job.goal)!;
  if (target.requires.some((id) => !certified(plan.goals.find((g) => g.id === id)!))) return "waitingGoal";
  for (const id of job.needs) {
    const prev = plan.jobs.find((j) => j.id === id)!;
    if (prev.status === "done") continue;
    if (strict || !held(prev) || prev.end >= job.start || prev.hold || prev.end < plan.date) return "waiting";
    const owner = plan.people.find((x) => x.id === prev.person)!;
    if (fit(plan, prev, owner).reason) return "waiting";
  }
  return "";
}
function fit(plan: Plan, j: Job, p: Person) {
  const { free, conflict } = capacity(p, monday(j.start), plan.jobs, j);
  const skills = skillsOf(p);
  const missing = j.must.filter((s) => !skills.includes(s));
  const nice = j.nice.filter((s) => skills.includes(s));
  const reason =
    !p.consent || !skills.length
      ? "unconfirmed"
      : missing.length
        ? "skills"
        : free === null
          ? "unknown"
          : conflict || free < j.effort
            ? "hours"
            : "";
  return { reason, free, missing, nice };
}
export function match(plan: Plan, j: Job, p: Person) {
  const outcome = fit(plan, j, p);
  return { ...outcome, reason: outcome.reason || gate(plan, j) };
}
export function issue(plan: Plan, j: Job) {
  if (j.status === "cancelled" || j.status === "done") return "";
  if (j.hold) return "hold";
  if (j.end < plan.date) return "late";
  if (j.end > plan.goals.find((g) => g.id === j.goal)!.horizon) return "outside";
  if (held(j) || j.status === "offered") {
    const reason = match(plan, j, plan.people.find((p) => p.id === j.person)!).reason;
    if (reason) return reason;
    if (j.needs.some((id) => plan.jobs.find((x) => x.id === id)?.status !== "done")) return "pendingGate";
    return j.status === "offered" ? "reply" : "";
  }
  if (gate(plan, j)) return gate(plan, j);
  const codes = plan.people.filter((p) => p.consent).map((p) => match(plan, j, p).reason);
  return codes.includes("")
    ? "choose"
    : codes.some((c) => ["unknown", "unconfirmed"].includes(c))
      ? "check"
      : codes.includes("hours")
        ? "hours"
        : "gap";
}
export function decide(
  p: Plan,
  b: Book,
  id: string,
  action: "offer" | "accept" | "refuse" | "start" | "finish" | "cancel" | "release",
  person = "",
  proof = "",
  date = "",
) {
  const j = p.jobs.find((x) => x.id === id)!;
  const actor = action === "offer" ? person : j.person;
  return change(p, b, action, id, actor, (d) => {
    const r = d.jobs.find((x) => x.id === id)!;
    check(!["done", "cancelled"].includes(r.status), "locked");
    if (action === "offer" || action === "accept") {
      check(action === "offer" ? r.status === "proposal" : r.status === "offered", "locked");
      const who = p.people.find((x) => x.id === actor);
      check(who && !match(p, j, who).reason && j.end <= p.goals.find((g) => g.id === j.goal)!.horizon, "fit");
      r.status = action === "offer" ? "offered" : "accepted";
      r.person = actor;
    } else if (action === "refuse" || action === "release") {
      check(action === "refuse" ? r.status === "offered" : held(r), "locked");
      r.status = "proposal";
      r.person = "";
    } else if (action === "cancel") {
      r.status = "cancelled";
      r.person = "";
    } else {
      check(
        !gate(p, j, true) && (action === "start" ? r.status === "accepted" : r.status === "active"),
        "waiting",
      );
      if (action === "start") {
        check(!issue(p, j), "fit");
        r.status = "active";
      } else {
        check(!!proof && !!date && date >= j.start && date <= p.date, "proof");
        check(
          j.needs.every((n) => d.jobs.find((x) => x.id === n)!.finished <= date),
          "proof",
        );
        r.status = "done";
        r.proof = proof;
        r.finished = date;
      }
    }
  });
}

// Evaluate the entire visible workspace. No worker ranking. A witness is
// never committed and an offered/accepted assignment is never moved.
export function solve(plan: Plan, limit = 4000) {
  const live = plan.jobs.filter((j) => !["done", "cancelled"].includes(j.status));
  const jobs = live.filter((j) => j.status === "proposal");
  const none: Record<string, string> = {};
  const result = (state: string, witness = none, unique = false) => ({ state, witness, unique });
  if (
    jobs.length > 8 ||
    !live.length ||
    live.some(
      (j) =>
        j.status === "offered" ||
        gate(plan, j) ||
        j.end > plan.goals.find((g) => g.id === j.goal)!.horizon ||
        (held(j) && issue(plan, j) && issue(plan, j) !== "pendingGate"),
    )
  )
    return result("notEvaluated");
  const pool = plan.people.filter((p) => p.consent);
  const choices = jobs.map((j) => pool.map((p) => match(plan, j, p).reason));
  const uncertain = choices.some((list) => list.includes("unknown") || list.includes("unconfirmed"));
  const options = choices.map((list) => pool.filter((_, k) => !list[k]));
  if (!pool.length) return result("notEvaluated");
  const working = structuredClone(plan.jobs),
    path: Record<string, string> = {};
  let count = 0,
    exhausted = false;
  let first: Record<string, string> = {};
  function visit(i: number) {
    if (count >= 2 || exhausted) return;
    if (i === jobs.length) {
      if (!count) first = { ...path };
      count++;
      return;
    }
    const j = working.find((x) => x.id === jobs[i].id)!;
    for (const p of options[i]) {
      if (--limit < 0) {
        exhausted = true;
        return;
      }
      const c = capacity(p, monday(j.start), working, j);
      if (c.conflict || c.free === null || c.free < j.effort) continue;
      j.person = p.id;
      j.status = "accepted";
      path[j.id] = p.id;
      visit(i + 1);
      j.status = "proposal";
      j.person = "";
      if (count >= 2 || exhausted) return;
    }
  }
  visit(0);
  if (exhausted || uncertain) return result("notEvaluated");
  if (!count) return result("conflict");
  return result(jobs.length ? "possible" : "reserved", first, count === 1);
}

export function cost(j: Job, book: Book) {
  const invoice = book.rows.find((r) => r.type === "order" && r.id === j.link);
  if (j.mode === "linked")
    return {
      value: money(invoice!.amount),
      paid: money(invoice!.paid),
      date: invoice!.settle || invoice!.due,
      source: [book.rows.find((r) => r.id === invoice!.partner)?.name, invoice!.id, invoice!.invoice].join(
        " · ",
      ),
      linked: true,
    };
  const value =
    j.amount === null ? null : j.mode === "rate" ? Math.round((j.amount * j.effort) / 100) : j.amount;
  return { value, paid: null, date: j.payment, source: j.source, linked: false };
}
export function budget(plan: Plan, book: Book, g: Goal) {
  const jobs = plan.jobs.filter((j) => j.goal === g.id && (j.status !== "cancelled" || j.mode === "linked"));
  const list = jobs.map((j) => ({ ...cost(j, book), job: j }));
  const subtotal = list.some((i) => i.value !== null) ? list.reduce((s, i) => s + (i.value ?? 0), 0) : null;
  const incomplete = list.some((x) => x.value === null) || !list.length;
  const left = subtotal === null || incomplete || g.ceiling === null ? null : g.ceiling - subtotal;
  const invoices = list.filter((i) => i.linked);
  const committed = invoices.length ? invoices.reduce((s, i) => s + i.value!, 0) : null;
  const paid = invoices.length ? invoices.reduce((s, i) => s + i.paid!, 0) : null;
  return { list, subtotal, incomplete, left, committed, paid };
}

// Additional outgoing assumptions are a separate overlay. Invoices stay
// in the base book exactly once, including any deposit already recorded.
export function projection(plan: Plan, b: Book, g: Goal) {
  const { list, incomplete } = budget(plan, b, g);
  const profile = b.rows.find((x) => x.type === "profile")!;
  const base = cash(b);
  const until = base.rows.at(-1)!.to;
  const extra: Row[] = [];
  if (incomplete || base.skipped || base.min === null || profile.through < until || !profile.through)
    return null;
  for (const x of list) {
    if (!x.value) continue;
    if (!x.date || x.date > until || x.date < profile.openingDate) return null;
    if (x.linked) continue;
    extra.push({ id: "EXEC-" + x.job.id, kind: "out", date: x.date, amount: (x.value / 100).toFixed(2) });
  }
  return { base, view: cash(b, "", false, extra) };
}
