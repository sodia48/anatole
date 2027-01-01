import { type Row, money, fulfil, cash, type Book } from "./model";
import { type Plan, monday, add } from "./engine";
import { agenda } from "./direction";
import { task } from "./defaults";

export const activeDeal = (r: Row) => r.stage !== "lost" && r.stage !== "won";

// Never project a deal. Only sum disclosed values, in cents, by currency.
export function pipeline(deals: Row[], all = false) {
  const sums = new Map<string, number>();
  let missing = 0;
  for (const r of all ? deals : deals.filter(activeDeal)) {
    const n = money(r.amount);
    if (n === null) missing++;
    else sums.set(r.currency, (sums.get(r.currency) ?? 0) + n);
  }
  return { sums, missing };
}

// One queue, ordered by the study calendar. A documented commitment wins ties.
// Receipts and deliveries are separate commitments. Neither creates a new flow.
export function followups(rows: Row[]) {
  const list: { item: Row; date: string; why: string; firm: boolean }[] = [];
  for (const item of rows) {
    const push = (date: string, why: string, firm = false) => list.push({ item, date, why, firm });
    if (item.type === "order") {
      const x = fulfil(item);
      if (item.expected && x.left !== 0) push(item.expected, "delivery", true);
      if (item.due && x.balance !== null && x.balance > 0)
        push(item.settle || item.due, item.direction === "in" ? "payable" : "receivable", true);
    } else if (item.type === "deal" && activeDeal(item)) {
      if (item.expected && (!item.follow || item.expected < item.follow)) push(item.expected, "crmFuture");
      else if (item.follow) push(item.follow, "crmFollow");
    } else if (item.type === "contract" && item.state === "open") push(item.follow, "renew", true);
    else if (item.type === "partner" && item.action && item.state !== "done") push(item.follow, "crmFollow");
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || Number(b.firm) - Number(a.firm));
}

export function proposal(p: Plan, r: Row, goal: string, skill: string, effort: number) {
  const g = p.goals.find((x) => x.id === goal);
  const end = r.follow;
  if (
    !g ||
    !skill ||
    !effort ||
    effort < 0 ||
    effort > 12000 ||
    !end ||
    r.job ||
    !activeDeal(r) ||
    end < p.date ||
    end > g.horizon ||
    end > add(monday(end), 4)
  )
    return;
  const start = monday(end) > p.date ? monday(end) : p.date;
  let i = 1;
  while ([...p.jobs, ...p.people, ...p.goals].some((x) => x.id === "CRM-" + i)) i++;
  return {
    ...task("CRM-" + i, goal, start, end),
    must: [skill],
    effort,
    title: r.action.slice(0, 120).trim(),
    result: r.name.slice(0, 120).trim(),
    contribution: g.title,
  };
}

// Only dated, closed deals in the study month. Exact labels, no inferred segments.
export function closing(deals: Row[], date: string) {
  const rows = new Map<string, Row[]>(),
    start = date.slice(0, 8) + "01";
  let unknown = 0;
  for (const d of deals) {
    if (activeDeal(d)) continue;
    if (!d.closed) {
      unknown++;
      continue;
    }
    if (d.closed >= start && d.closed <= date) {
      const key = JSON.stringify([d.origin, d.squad]);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push(d);
    }
  }
  return {
    start,
    unknown,
    groups: Array.from(rows.values(), (group) => {
      const won = group.filter((r) => r.stage === "won");
      return { row: group[0], count: group.length, wins: won.length, totals: pipeline(won, true) };
    }),
  };
}
export function margin(r: Row) {
  return r.direction === "out" && r.direct && r.basis ? money(r.amount)! - money(r.direct)! : null;
}

// No partial gross margin across a customer's orders. Same workspace currency.
export function customerMargin(orders: Row[]) {
  const values = orders.map(margin);
  return !values.length || values.includes(null) ? null : values.reduce<number>((sum, x) => sum + x!, 0);
}

// This is a view, never a second ledger. Move one existing balance only.
// If two payments are due on the same day, use the documented order.
// A proposal targets close of day, never a guarantee of intraday liquidity.
export function priorities(
  book: Book,
  study: Plan,
  queue: ReturnType<typeof followups>,
  base: ReturnType<typeof cash>,
  daily: boolean,
) {
  const day = daily && base.gap && base.stress >= study.date ? base.stress : "";
  const receipt =
    day &&
    queue.find(
      ({ why, date, item }) => why === "receivable" && item.invoice && item.date <= day && date > day,
    );
  const shift = (settle: string) => ({
    ...book,
    rows: book.rows.map((r) => (receipt && r === receipt.item ? { ...r, settle } : r)),
  });
  let preview = null;
  if (receipt) {
    const after = shift(day);
    const trial = cash(after);
    if (trial.min !== null && base.min !== null && trial.min > base.min) {
      // Recompute the next day's effect, not a second receipt. No inference beyond plan coverage.
      const tomorrow = add(day, 1);
      const through = book.rows.find((r) => r.type === "profile")!.through;
      const late = tomorrow <= through && tomorrow <= base.rows[12].to ? cash(shift(tomorrow)) : null;
      preview = { after, trial, day, late };
    }
  }
  const slots = queue.map(({ item, why, date, firm }) => {
    const test = receipt && why === "receivable" && receipt.item === item && preview;
    return {
      item,
      why,
      date: test ? day : date,
      rank: test ? 0 : firm ? (item.settle && why === "receivable" ? 1 : 2) : 3,
    };
  });
  const jobs = agenda(study).filter((x) => x.group <= 2);
  for (const { job, blocked, note } of jobs) {
    if (queue.some((x) => x.item.job === job.id && x.date <= job.end)) continue;
    slots.push({
      item: { type: "mission", id: job.id },
      date: job.end,
      why: note || job.status,
      rank: blocked ? 1 : 4,
    });
  }
  const seen = new Set<string>();
  const tasks = slots
    .sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank)
    .filter(({ item }) => {
      const key = item.type === "mission" ? item.id : item.job;
      const id = key ? "job:" + key : item.id;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  return { tasks, preview, jobs };
}
