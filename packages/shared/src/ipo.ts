import type { IpoSnapshot } from "./contracts";

export function completeIpoList(snapshot: IpoSnapshot) {
  const total = snapshot.total_available ?? snapshot.items.length;
  return snapshot.items.length === total && new Set(snapshot.items.map(i => i.id)).size === total;
}

export function missingIpoSource(snapshot: IpoSnapshot) {
  return ["TMX", "SEC S-1", "SEC F-1"].some(name => !snapshot.sources.some(s =>
    s.source === name && s.verified_at && (s.status === "available" || s.stale)));
}

// Publication of newer prices does not renew the underlying list.
export function ipoDeadline(data?: IpoSnapshot) {
  if (!data) return 0;
  const times = [Date.parse(data.generated_at)];
  for (const s of data.sources) if (s.verified_at) times.push(Date.parse(s.verified_at));
  const now = Date.now();
  return times.every(t => Number.isFinite(t) && t <= now) ? Math.min(...times) + 6 * 3600_000 : 0;
}

export function retainUntil(data?: IpoSnapshot) {
  return data?.items.length && completeIpoList(data) && !missingIpoSource(data) ? ipoDeadline(data) : 0;
}

export function retainedList(data?: IpoSnapshot | null): IpoSnapshot | undefined {
  if (!data || retainUntil(data) <= Date.now()) return undefined;
  if (data.retained) return data;
  // A failed check is not evidence that another check is in progress.
  return { ...data, prices_pending: undefined, retained: true, refresh_after_seconds: 60,
    sources: data.sources.map(s => ({ ...s, pending: 0 })),
    items: data.items.map(row => row.offer_price_status === "pending" ? {
      ...row, offer_price_status: "unavailable", offer_price_label: "", price_verified_at: null,
    } : row),
  };
}

// Never join two revisions, even if both have the same count. An interrupted
// second page can still be useful on a cold visit, with an explicit warning.
export async function readIpoPages(
  read: (offset: number, limit: number) => Promise<IpoSnapshot>,
  signal?: AbortSignal,
): Promise<IpoSnapshot> {
  const first = await read(0, 220);
  const byId = new Map(first.items.map(item => [item.id, item]));
  const total = first.total_available ?? first.items.length;
  let offset = first.items.length;
  while (offset > 0 && offset < total && byId.size === offset) {
    let next: IpoSnapshot;
    try {
      next = await read(offset, 220);
    } catch (error) {
      if (signal?.aborted) throw error;
      break;
    }
    if (next.generated_at !== first.generated_at ||
        (next.total_available ?? total) !== total || !next.items.length ||
        offset + next.items.length > total) break;
    for (const item of next.items) if (!byId.has(item.id)) byId.set(item.id, item);
    offset += next.items.length;
  }
  const items = Array.from(byId.values());
  return {
    ...first, items, total_available: total,
    summary: {
      total: items.length,
      canada: items.filter(i => i.country === "Canada").length,
      united_states: items.filter(i => i.country === "États-Unis").length,
      companies: items.filter(i => i.instrument_type === "company").length,
      newly_listed: items.filter(i => i.status === "Cotée").length,
      regulatory_filings: items.filter(i => i.country === "États-Unis" && i.status === "Dossier déposé").length,
    },
  };
}
