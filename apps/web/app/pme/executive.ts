import { type Row, money, fulfil, type Book, type cash } from "./model";
import { add } from "./engine";
import { pipeline } from "./crm";

// Only adjacent, equally long periods can form a series. Never fill a gap
// or implicitly treat a partial statement as a complete income statement.
export function statements(periods: Row[]) {
  const recent: Row[] = [];
  for (const r of periods.slice(0,4)) {
    const next = recent[0];
    if (next && (add(r.to,1) !== next.from ||
      Date.parse(r.to)-Date.parse(r.from) !== Date.parse(next.to)-Date.parse(next.from))) break;
    recent.unshift(r);
  }
  const sum = (field: string) => {
    let total = 0;
    for (const r of recent) {
      const n = money(r[field]);
      if (n === null) return null;
      total += n;
    }
    return recent.length ? total : null;
  };
  const revenue = sum("revenue"), cost = sum("cost"), expenses = sum("expenses");
  const gross = revenue === null || cost === null ? null : revenue - cost;
  const operating = gross === null || expenses === null ? null : gross - expenses;
  return {recent,revenue,cost,expenses,gross,operating,
    rate: gross === null || !revenue ? null : 100 * gross / revenue};
}

// A quote's currency belongs to the quote. An order's currency belongs to
// the book. Neither the potential amount nor a win creates an inflow.
export function commercialFlow(book: Book, currency: string) {
  const deals = book.rows.filter(r=>r.type==="deal" && r.currency===currency);
  const amount = (stage?:string) => {
    const subset=stage ? deals.filter(r=>r.stage===stage) : deals;
    const {sums,missing}=pipeline(subset,!!stage);
    return missing || !deals.length ? null : sums.get(currency) ?? 0;
  };
  const sales = book.rows.filter(r=>r.type==="order" && r.direction==="out");
  let outstanding: number | null = sales.length ? 0 : null;
  for(const r of sales) {
    const balance=fulfil(r).balance;
    if (balance===null || (balance>0 && !r.invoice)) {outstanding=null;break;}
    outstanding = (outstanding ?? 0) + balance;
  }
  return {open:amount(), won:amount("won"), stages:["lead","quote","talk"].map(amount),
    sales,outstanding,hasDeals:deals.length>0,foreign:book.rows.some(r=>r.type==="deal" && r.currency!==currency)};
}

export function fiveDays(p: Row, ledger: ReturnType<typeof cash>) {
  const start=p.openingDate, opening=money(p.opening);
  if (p.resolution!=="day" || !p.through || opening===null || ledger.skipped) return;
  const dates=Array.from({length:5},(_,i)=>add(start,i)).filter(d=>d<=p.through);
  if(!dates.length) return;
  const values=dates.map(d=>ledger.closes.findLast(x=>x.date<=d)?.balance ?? opening);
  const min=Math.min(...values);
  return {dates,values:[opening,...values],min, gap:ledger.threshold===null?null:Math.max(0,ledger.threshold-min)};
}
