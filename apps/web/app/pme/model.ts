// Private business data stays in the mounted workspace. Money is parsed to integer cents.
export type Row = Record<string, string>;
export type Forms = Record<string, string[]>;
export type Book = { version: 1 | 2; format?: "anatole-pme"; demo: boolean; rows: Row[] };
export const roles = ["supplier", "customer", "prospect", "distributor", "strategic"];
export const folded = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
// The outer envelope must round-trip all fields, even optional blank ones.
export const commercial = (b: Book) =>
  b.rows.some(
    (r) =>
      r.type === "contract" ||
      "direct" in r ||
      "basis" in r ||
      "closed" in r ||
      "origin" in r ||
      "squad" in r,
  );
export const hasCrm = (b: Book) =>
  commercial(b) ||
  b.rows.some(
    (r) =>
      r.type === "deal" ||
      r.type === "touch" ||
      !!r.offer ||
      !!r.alias ||
      r.roles?.split(",").includes("prospect"),
  );
export const DAY = 86400000;
export const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const day = (date: string) => Date.parse(date + "T00:00:00Z");
const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const exists = (s: string) => !!s?.trim();
function check(ok: unknown, issue: string): asserts ok {
  if (!ok) throw new Error(issue);
}
export function money(raw: string) {
  if (!exists(raw)) return null;
  const s = raw.trim().replace(/[\u00a0\u202f]/g, " ");
  check(/^-?(?:(?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{1,2})?|\d{1,3}(?:,\d{3})+\.\d{1,2})$/.test(s), "amount");
  const [u, c = "", extra] = s
    .replace(/ /g, "")
    .replace(s.includes(".") ? /,/g : /^$/, "")
    .replace(",", ".")
    .split(".");
  const n = Number(u) * 100 + (s.startsWith("-") ? -1 : 1) * Number(c.padEnd(2, "0"));
  check(extra === undefined && Number.isSafeInteger(n) && Math.abs(n) <= 1e12, "amount");
  return n;
}
export const options = (spec: string) => spec.split(" ").map((x) => x.split(":"));
export const fields = (f: Forms, type: string) => f[type].map((s) => s.split("|"));
export function validate(value: unknown, f: Forms): Book {
  const b = value as Book;
  const v2 = b?.version === 2 && b.format === "anatole-pme";
  check(
    (v2 || b?.version === 1) &&
      typeof b.demo === "boolean" &&
      Array.isArray(b.rows) &&
      b.rows.length <= 500 &&
      Object.keys(b).every((k) => ["version", "demo", "rows"].includes(k) || (v2 && k === "format")),
    "version",
  );
  const all = new Map<string, Row>(),
    links = new Set<string>(),
    bills = new Set<string>(),
    documents = new Set<string>(),
    posted = new Set<string>();
  for (const r of b.rows) {
    check(
      r &&
        typeof r.type === "string" &&
        Object.hasOwn(f, r.type) &&
        typeof r.id === "string" &&
        id.test(r.id) &&
        !all.has(r.id),
      "id",
    );
    all.set(r.id, r);
    const spec = fields(f, r.type);
    if (!v2)
      check(
        !Object.hasOwn(r, "settle") &&
          !Object.hasOwn(r, "collect") &&
          !Object.hasOwn(r, "costDelta") &&
          !(r.type === "scenario" && ["sale", "fixed", "variable"].includes(r.kind)),
        "version",
      );
    check(
      Object.keys(r).every((k) => ["type", "id"].includes(k) || spec.some((a) => a[0] === k)),
      "fields",
    );
    for (const [key, , , kind = "text", required] of spec) {
      const s = r[key] === undefined ? "" : r[key];
      const label = r.id + " / " + key;
      check(
        typeof s === "string" &&
          s.length <= 160 &&
          s.trim() === s &&
          ![...s].some((c) => c < " " || c === "<" || c === ">"),
        label,
      );
      if (!exists(s)) {
        check(!required, label);
        continue;
      }
      if (kind === "date")
        check(/^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(day(s)) && iso(day(s)) === s, label);
      else if (kind === "int") check(/^\d{1,6}$/.test(s), label);
      else if (kind === "code") check(/^\d{2,6}$/.test(s), label);
      else if (kind === "money" || kind === "positive")
        check(kind === "money" ? money(s) !== null : money(s)! >= 0, label);
      else if (kind === "id") check(id.test(s), label);
      else if (kind === "roles")
        check(
          s.split(",").every((x) => roles.includes(x)),
          label,
        );
      else if (kind.includes(" "))
        check(
          options(kind).some((x) => x[0] === s),
          label,
        );
    }
    // Only document references are folded. Links and private partner identities stay exact.
    if (r.type === "order" || r.type === "flow") {
      const ref = r.id.toUpperCase();
      check(!documents.has(ref), "duplicateRef");
      documents.add(ref);
      if (r.type === "flow") posted.add([r.direction, r.memo.toUpperCase(), money(r.amount)].join("/"));
    }
  }
  const p = all.get("profile");
  check(p?.type === "profile" && b.rows.filter((r) => r.type === "profile").length === 1, "profile");
  check(!p.through || p.through >= p.openingDate, "through");
  const periods = b.rows.filter((r) => r.type === "period").sort((a, b) => a.from.localeCompare(b.from));
  for (const [i, r] of periods.entries()) {
    check(r.from <= r.to && (!i || periods[i - 1].to < r.from), "period");
    if (r.assets && r.liabilities && r.equity)
      check(money(r.assets) === money(r.liabilities)! + money(r.equity)!, "balance");
  }
  for (const r of b.rows) {
    if (r.type === "flow") check(r.date >= p.openingDate, "date");
    if (r.type === "partner") {
      check(r.alias ? r.consent === "yes" : !r.consent, "aliasConsent");
      if (r.need) check(r.dated && r.source, "need");
      if (r.action) check(r.follow && r.owner && r.state, "action");
    }
    if (r.type === "deal" || r.type === "touch" || r.type === "contract") {
      check(all.get(r.partner)?.type === "partner", "partner");
      const key = JSON.stringify([r.type, r.partner, folded(r.name), r.dated, r.channel]);
      check(!documents.has(key), "crmDuplicate");
      documents.add(key);
      if (r.type === "deal") {
        check(!r.closed || ["won", "lost"].includes(r.stage), "crmDate");
        check(!!r.action === !!r.follow && (!r.loss || r.stage === "lost"), "crmAction");
        if (r.job) {
          check(!documents.has("/" + r.job), "link");
          documents.add("/" + r.job);
        }
      }
    }
    if (r.type === "order") {
      check(r.direct ? r.direction === "out" && r.basis : !r.basis, "basis");
      if (r.offer) {
        const d = all.get(r.offer);
        check(
          d?.type === "deal" &&
            d.stage === "won" &&
            r.direction === "out" &&
            d.partner === r.partner &&
            d.currency === p.currency &&
            !documents.has("#" + r.offer),
          "crmLink",
        );
        documents.add("#" + r.offer);
      }
      check(all.get(r.partner)?.type === "partner" && +r.quantity > 0, "partner");
      check((!r.expected || r.expected >= r.date) && (!r.delivered || r.delivered >= r.date), "delivery");
      check(
        (!r.shipped || +r.shipped <= +r.quantity) &&
          (!r.received || +r.received <= +(r.shipped || r.quantity)) &&
          (!r.rejected || (r.received && +r.rejected <= +r.received)),
        "quantity",
      );
      if (r.invoice) {
        const invoice = r.invoice.toUpperCase();
        const ref = r.partner + "/" + r.direction + "/" + invoice;
        check(!bills.has(ref) && !all.has(r.invoice) && !documents.has(invoice), "duplicateRef");
        bills.add(ref);
      }
      check(
        !r.paid || (money(r.paid)! <= money(r.amount)! && (!money(r.paid) || r.date <= p.openingDate)),
        "paid",
      );
      check(!r.settle || (r.due && r.settle >= p.openingDate && r.settle >= r.date), "settle");
      check(!r.due || (r.paid && r.due >= r.date), "due");
      // A cash row naming the entire reference and repeating the balance is ambiguous.
      // Never infer a link from a shared SKU, a substring, a date or a price alone.
      const balance = fulfil(r).balance;
      if (r.due && balance)
        for (const ref of [r.id, r.invoice])
          if (ref)
            check(
              !posted.has([r.direction === "in" ? "out" : "in", ref.toUpperCase(), balance].join("/")),
              "duplicateCash",
            );
    }
    if (r.type === "scenario") {
      check(r.date >= p.openingDate, "date");
      // The follow-up is part of a single assumption, never another cash event.
      if (r.liquid) check(v2 && r.kind === "credit" && money(r.liquid)! <= money(r.approved)!, "approved");
      if (r.gate || r.todo || r.state || r.owner || r.follow || r.proof || r.posted || r.actual) {
        check(v2 && (r.kind === "move" || r.kind === "credit") && r.gate, "evidence");
        if (r.todo || r.state || r.owner || r.follow || r.proof || r.posted || r.actual) {
          check(r.todo && r.state && r.owner && r.follow && r.follow >= p.openingDate, "track");
          check(
            !!r.proof === ["documented", "done"].includes(r.state) &&
              !!r.posted === !!r.actual &&
              !!r.actual === (r.state === "done") &&
              (!r.posted || r.posted >= p.openingDate),
            "evidence",
          );
        }
      }
      if (r.kind === "sale") {
        check(v2 && r.collect && r.collect >= r.date && r.costDelta && r.amount, "sale");
        money(r.costDelta);
      } else check(!r.collect && !r.costDelta, "sale");
      if (r.kind !== "sale" && r.amount) check(money(r.amount)! >= 0, "amount");
      if (r.kind === "move") {
        const target = all.get(r.target),
          ref = r.plan + "/" + r.target;
        check(
          !links.has(ref) &&
            (target?.type === "flow" || (target?.type === "order" && target.due && r.date >= target.date)) &&
            !r.amount,
          "target",
        );
        links.add(ref);
      } else check(!r.target && r.amount, "amount");
      if (r.kind === "hire")
        check(
          r.count &&
            +r.count > 0 &&
            r.burden &&
            r.onboard &&
            +r.count * (money(r.amount)! + money(r.burden)!) <= 1e12,
          "hire",
        );
      else check(!r.count && !r.burden && !r.onboard, "hire");
      if (r.kind !== "asset") check(!r.depreciation && !r.maintenance, "asset");
      if (r.kind === "credit") {
        check(r.approved && money(r.amount)! <= money(r.approved)!, "approved");
        check(r.repay ? r.repay >= r.date && r.interest : !r.interest, "repay");
      } else check(!r.approved && !r.repay && !r.interest && !r.asked, "credit");
    }
  }
  // Any accepted edit or v1 upgrade must remain restorable under the file limit.
  check(new Blob([JSON.stringify({ ...b, version: 2, format: "anatole-pme" })]).size <= 500000, "size");
  return b;
}

export function comparablePeriods(r: Row, prev?: Row) {
  if (!prev || day(prev.to) + DAY !== day(r.from)) return false;
  const calendar = (s: Row) => s.from.slice(5) === "01-01" && s.to === s.from.slice(0, 4) + "-12-31";
  return day(prev.to) - day(prev.from) === day(r.to) - day(r.from) || (calendar(r) && calendar(prev));
}
export function ratios(r: Row, prev?: Row) {
  const m = (k: string) => money(r[k]);
  const sub = (x: number | null, y: number | null) => (x == null || y == null ? null : x - y);
  const div = (x: number | null, y: number | null, scale = 1) =>
    x == null || y == null || y <= 0 ? null : (x * scale) / y;
  const revenue = m("revenue"),
    profit = sub(revenue, m("cost")),
    op = sub(profit, m("expenses"));
  const days = (day(r.to) - day(r.from)) / DAY + 1;
  function duration(k: string, volume: string) {
    const a = m(k + "0"),
      z = m(k);
    return div(a == null || z == null ? null : a + z, m(volume), days / 2);
  }
  const dso = duration("ar", "sales"),
    dpo = duration("ap", "purchases"),
    dio = duration("inv", "cost");
  const prior = prev && comparablePeriods(r, prev) ? money(prev.revenue) : null;
  return {
    bfr: sub(m("ar") == null || m("inv") == null ? null : m("ar")! + m("inv")!, m("ap")),
    growth: div(sub(revenue, prior), prior, 100),
    gross: div(profit, revenue, 100),
    op: div(op, revenue, 100),
    net: div(m("net"), revenue, 100),
    current: div(m("ca"), m("cl")),
    quick: div(sub(m("ca"), m("inv")), m("cl")),
    working: sub(m("ca"), m("cl")),
    assetsDebt: div(m("debt"), m("assets")),
    leverage: div(m("debt"), m("equity")),
    coverage: div(op, m("interest")),
    dso,
    dpo,
    dio,
    cycle: dso == null || dpo == null || dio == null ? null : dso + dio - dpo,
    even: div(m("fixed"), div(sub(revenue, m("variable")), revenue)),
    free: sub(m("operatingCash"), m("capex")),
  };
}

export function fulfil(r: Row) {
  const accepted = r.received && r.rejected ? +r.received - +r.rejected : null;
  return {
    accepted,
    left: accepted == null ? null : +r.quantity - accepted,
    later: r.shipped ? +r.quantity - +r.shipped : null,
    short: r.shipped && r.received ? +r.shipped - +r.received : null,
    reorder: r.stock && r.demand && r.lead ? Math.max(0, +r.demand * +r.lead - +r.stock) : null,
    balance: r.paid ? money(r.amount)! - money(r.paid)! : null,
  };
}
export function cash(b: Book, plan = "", monthly = false, only?: Row[]) {
  const p = b.rows.find((r) => r.type === "profile")!,
    start = day(p.openingDate);
  const threshold = money(p.floor),
    sc = only ?? b.rows.filter((r) => r.type === "scenario" && r.plan === plan);
  const moves = new Map(sc.filter((r) => r.kind === "move").map((r) => [r.target, r.date]));
  const flows: { date: string; id: string; amount: number; loan: number }[] = [];
  const add = (id: string, date: string, amount: number, loan = 0) => flows.push({ date, id, amount, loan });
  // One close per documented transaction date, never a balance between bank postings.
  const closes: { date: string; balance: number; id: string }[] = [];
  let skipped = 0;
  for (const r of b.rows) {
    if (r.type === "flow")
      add(r.id, moves.get(r.id) || r.date, money(r.amount)! * (r.direction === "in" ? 1 : -1));
    if (r.type === "order") {
      const { balance } = fulfil(r);
      if (balance === 0) continue;
      const due = moves.get(r.id) || r.settle || r.due;
      if (!due || balance == null || due < p.openingDate) {
        skipped++;
        continue;
      }
      add(r.id, due, balance * (r.direction === "in" ? -1 : 1));
    }
  }
  for (const r of sc)
    if (r.kind !== "move") {
      const v = money(r.amount)!;
      if (r.kind === "sale") {
        add(r.id, r.collect, v);
        add(r.id, r.date, -money(r.costDelta)!);
      } else if (r.kind === "credit") {
        if (v) add(r.id, r.date, v, v);
        if (v && r.repay) add(r.id, r.repay, -v - money(r.interest)!, -v);
      } else if (r.kind === "hire")
        add(r.id, r.date, -(+r.count * (v + money(r.burden)!) + money(r.onboard)!));
      else if (r.kind === "asset") add(r.id, r.date, -v - (money(r.maintenance) ?? 0));
      else add(r.id, r.date, r.kind === "in" ? v : -v);
    }
  flows.sort((a, b) => a.date.localeCompare(b.date));
  const opening = money(p.opening),
    limit = p.through ? day(p.through) : NaN;
  let balance = opening,
    debt = 0,
    min = opening,
    stress = "",
    negative = "",
    minDate = "",
    lowPeriod = p.openingDate;
  if (opening != null && start <= limit) {
    if (opening < 0) negative = p.openingDate;
    if (threshold != null && opening < threshold) stress = p.openingDate;
  }
  let cursor = 0;
  while (cursor < flows.length && flows[cursor].date < p.openingDate) cursor++;
  const rows = Array.from({ length: monthly ? 12 : 13 }, (_, i) => {
    const month = new Date(start);
    month.setUTCDate(1);
    month.setUTCMonth(month.getUTCMonth() + i);
    const from = monthly ? Math.max(start, +month) : start + i * 7 * DAY;
    const to = monthly ? month.setUTCMonth(month.getUTCMonth() + 1) - DAY : from + 6 * DAY;
    const first = cursor;
    let incoming = 0,
      outgoing = 0;
    const before = balance;
    for (let t = from; t <= to; t += DAY) {
      let source = "";
      while (cursor < flows.length && day(flows[cursor].date) <= t) {
        const x = flows[cursor++];
        if (x.amount > 0) incoming += x.amount;
        else outgoing -= x.amount;
        source = source ? "+" : x.id;
        debt += x.loan;
        if (balance != null) balance += x.amount;
      }
      // Monthly display must keep the original observation frequency, even
      // when a complete seven-day window straddles two calendar months.
      const precise = p.resolution === "day";
      if ((precise || ((t - start) / DAY) % 7 === 6) && balance != null && t <= limit) {
        const period = iso(precise ? t : t - 6 * DAY);
        if (source && precise) closes.push({ date: period, balance, id: source });
        if (balance < min!) {
          min = balance;
          lowPeriod = period;
          if (precise) minDate = period;
        }
        if (balance < 0 && !negative) negative = period;
        if (threshold != null && balance < threshold && !stress) stress = period;
      }
    }
    const known = to <= limit;
    const end = known ? balance : null;
    return {
      from: iso(from),
      to: iso(to),
      before: from <= limit ? before : null,
      end,
      incoming: known ? incoming : null,
      outgoing: known ? outgoing : null,
      debt: known ? debt : null,
      tx: flows.slice(first, cursor),
    };
  });
  const valid = opening != null && start + (p.resolution === "day" ? 0 : 6 * DAY) <= limit;
  const floor = valid ? min : null;
  const keyWeek = rows.find((r) => r.from <= lowPeriod && lowPeriod <= r.to);
  const dates = closes.filter((x) => x.date >= lowPeriod && x.date <= keyWeek!.to);
  return {
    rows,
    flows,
    closes,
    checkpoints: dates.filter((_, i) => !i || i === dates.length - 1),
    skipped,
    threshold,
    min: floor,
    minDate,
    lowPeriod: valid ? lowPeriod : "",
    stress,
    negative,
    gap: floor == null || threshold == null ? null : Math.max(0, threshold - floor),
  };
}

// One field per line. Deliberately narrow dialect; no untrusted spreadsheet expressions.
export function upgrade(b: Book, forms: Forms): Book {
  return { ...validate(b, forms), version: 2, format: "anatole-pme" };
}
export function readFile(raw: string, forms: Forms) {
  check(new Blob([raw]).size <= 500000, "size");
  if (raw.trimStart().startsWith("{")) return validate(JSON.parse(raw), forms);
  const [head, ...rows] = raw
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split(/\r?\n/);
  const delimiter = head.includes(";") ? ";" : ",";
  check(head.split(delimiter).join(";") === "type;id;field;value", "CSV");
  const map = new Map<string, Row>();
  for (const line of rows) {
    const a = line.split(delimiter),
      [type, id, key, value] = a;
    check(
      a.length === 4 && Object.hasOwn(forms, type) && fields(forms, type).some((x) => x[0] === key),
      "CSV",
    );
    const r = map.get(id) ?? ({ type, id } as Row);
    check(r.type === type && !Object.hasOwn(r, key) && !/^\s*[=+@]|^\s*-(?!\d)/.test(value), "CSV");
    r[key] = value;
    map.set(id, r);
  }
  return validate({ version: 2, format: "anatole-pme", demo: false, rows: Array.from(map.values()) }, forms);
}
export const report = (b: Book, plan: string) =>
  [
    "id;date;currency;amount",
    ...cash(b, plan).flows.map((x) =>
      [x.id, x.date, b.rows.find((i) => i.type === "profile")!.currency, (x.amount / 100).toFixed(2)].join(
        ";",
      ),
    ),
  ].join("\r\n");

// At the opening date only. Missing terms and pre-existing arrears never
// acquire an arbitrary new collection date. Keep AR and AP in separate books.
export function ageing(b: Book) {
  const at = b.rows.find((x) => x.type === "profile")!.openingDate;
  return ["out", "in"].map((side) => {
    const entries = b.rows.filter(
      (x) => x.type === "order" && x.direction === side && x.invoice && x.date <= at,
    );
    const sums = [0, 0, 0, 0];
    let unknown = 0;
    const detail = entries.map((r) => {
      const value = fulfil(r).balance;
      const days = r.due ? (day(at) - day(r.due)) / DAY : null;
      if (value !== 0 && (value == null || days == null)) unknown++;
      else if (value && days != null) sums[days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : 3] += value;
      return { r, value, days };
    });
    return { detail, unknown, sums: entries.length > unknown ? sums : null };
  });
}

// Incremental pre-tax effects within the same observed window. Standalone
// cash assumptions have no documented accounting treatment.
export function effects(b: Book, plan: string, until: string) {
  let profit = 0;
  for (const s of b.rows) {
    if (s.type !== "scenario" || s.plan !== plan || s.date > until || s.kind === "move") continue;
    const v = money(s.amount)!;
    if (s.kind === "sale") profit += v - money(s.costDelta)!;
    else if (s.kind === "fixed" || s.kind === "variable") profit -= v;
    else if (s.kind === "hire") profit -= +s.count * (v + money(s.burden)!) + money(s.onboard)!;
    else if (s.kind === "asset" && s.maintenance && s.depreciation)
      profit -= money(s.maintenance)! + money(s.depreciation)!;
    else if (s.kind === "credit") {
      if (v && s.repay && s.repay <= until) profit -= money(s.interest)!;
      if (v && !s.repay) return null;
    } else return null;
  }
  return profit;
}

// Compare the same ledger through the last documented daily close (13 weeks max).
// Isolate each named assumption from unrelated edits in its simulator plan.
// A single move per source, never a second receipt or payment.
export function brief(b: Book, base = cash(b)) {
  const p = b.rows.find((r) => r.type === "profile")!;
  const first = base.negative;
  if (p.resolution !== "day" || !first || base.skipped || !base.flows.length) return;
  const end = p.through < base.rows[12].to ? p.through : base.rows[12].to;
  const bucket: Record<string, Row> = {};
  const at = (id: string) => base.flows.find((f) => f.id === id);
  const relief = (r: Row) => Math.abs(r.target ? at(r.target)!.amount : money(r.amount)!);
  // One largest documented lever per type that covers the first breach.
  for (const r of b.rows) {
    if (r.type !== "scenario" || !r.gate || r.date > end) continue;
    const x = at(r.target);
    const k = x
      ? x.amount > 0 && r.date <= first && x.date > first && x.date <= end
        ? "collect"
        : x.amount < 0 && x.date === first && r.date > first
          ? "defer"
          : ""
      : r.kind === "credit" &&
          r.date <= first &&
          money(r.amount)! > 0 &&
          money(r.liquid)! >= money(r.amount)! &&
          (!r.repay || r.repay > first)
        ? "draw"
        : "";
    if (k && (!bucket[k] || relief(r) > relief(bucket[k]))) bucket[k] = r;
  }
  function replay(...legs: Row[]) {
    const c = legs.length ? cash(b, "", false, legs) : base;
    const close = (d: string) => c.closes.findLast((x) => x.date <= d)?.balance ?? money(p.opening)!;
    return {
      legs,
      first: close(first),
      end: close(end),
      min: c.min!,
      low: c.lowPeriod,
      debt: c.flows.reduce((n, x) => (x.date <= end ? n + x.loan : n), 0),
    };
  }
  const { collect, defer } = bucket;
  const choices = Object.values(bucket).map((r) => replay(r));
  if (collect && defer) choices.push(replay(collect, defer));
  choices.sort(
    (a, b) => b.min - a.min || b.first - a.first || a.debt - b.debt || a.legs.length - b.legs.length,
  );
  return {
    first,
    end,
    choices,
    baseline: replay(),
    relief,
    bucket,
    late: collect && replay({ ...collect, date: iso(day(collect.date) + DAY) }),
  };
}
