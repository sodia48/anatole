import type { AlertSnapshot, QuoteObservation } from "./types";

const recent = (status: string) => status === "fresh" || status === "delayed";

export function eligibleObservation(q?: QuoteObservation | null) {
  if (!q) return true; // Legacy payloads and non-price events do not carry this contract.
  const fx = q.fx;
  return q.session === "open" && q.currency === "CAD" && !!q.as_of && !q.reason &&
    !q.fallback && q.provenance !== "demo" && q.availability === "available" && recent(q.freshness) &&
    (fx ? fx.kind === "spot" && fx.eligible && !fx.fallback && recent(fx.freshness) && !!fx.as_of
      : q.provenance !== "derived");
}

export function checkedAlerts(snapshot: AlertSnapshot): AlertSnapshot {
  const items = snapshot.items.map(item => {
    if (item.status === "disabled" || item.status === "unavailable" || eligibleObservation(item.quality)) return item;
    return { ...item, status: "unavailable", triggered: false, current_value: null,
      event_fingerprint: null, message: "N/D" };
  });
  return { ...snapshot, items, triggered_count: items.filter(i => i.status === "triggered").length,
    monitored_count: items.filter(i => i.status === "monitoring").length,
    unavailable_count: items.filter(i => i.status === "unavailable").length };
}
