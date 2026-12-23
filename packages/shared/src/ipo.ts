import type { IpoSnapshot } from "./contracts";

export function completeIpoList(snapshot: IpoSnapshot) {
  const total = snapshot.total_available ?? snapshot.items.length;
  return snapshot.items.length === total && new Set(snapshot.items.map(i => i.id)).size === total;
}

export function missingIpoSource(snapshot: IpoSnapshot) {
  return snapshot.sources.some(s => s.status !== "available" && !s.stale);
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
  while (offset > 0 && offset < total) {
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
    const before = byId.size;
    for (const item of next.items) byId.set(item.id, item);
    if (byId.size === before) break;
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
