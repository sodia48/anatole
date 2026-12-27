import type { Quote, QuoteObservation } from "../../lib/api/types";

export type LiveQuoteState = "connecting" | "live" | "offline";

export function compactSessionVolume(value: number | null | undefined, language: "fr" | "en"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return language === "fr" ? "N/D" : "N/A";
  const units = language === "fr"
    ? [[1e12, " T"], [1e9, " G"], [1e6, " M"], [1e3, " k"]] as const
    : [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]] as const;
  const absolute = Math.abs(value);
  const unit = units.find(([threshold]) => absolute >= threshold);
  if (!unit) return Math.round(value).toLocaleString(language === "fr" ? "fr-CA" : "en-CA");
  const [threshold, suffix] = unit;
  const scaled = value / threshold;
  const digits = Math.abs(scaled) >= 100 ? 0 : Math.abs(scaled) >= 10 ? 1 : 2;
  const compact = scaled.toFixed(digits).replace(/\.?0+$/, "");
  return `${language === "fr" ? compact.replace(".", ",") : compact}${suffix}`;
}

export function liveQuoteStatus(state: LiveQuoteState, delayed: boolean, pick: (fr: string, en: string) => string): string {
  if (state === "live" && !delayed) return "LIVE";
  if (state === "live") return pick("CONNECTÉ · DIFFÉRÉ", "CONNECTED · DELAYED");
  if (state === "connecting") return pick("CONNEXION…", "CONNECTING…");
  return pick("HORS LIGNE", "OFFLINE");
}

type PickText = (fr: string, en: string) => string;

export function qualityLabel(q: QuoteObservation | null | undefined, pick: PickText) {
  if (!q) return pick("Qualité inconnue", "Quality unknown");
  if (q.provenance === "demo") return pick("Démo", "Demo");
  if (q.reason === "market_conflict") return pick("Marché incohérent", "Listing conflict");
  if (q.reason === "missing_currency") return pick("Devise inconnue", "Currency unknown");
  if (q.reason === "missing_exchange") return pick("Marché inconnu", "Venue unknown");
  if (q.availability !== "available") return pick("Indisponible", "Unavailable");
  if (q.fallback) return pick("Repli sur cache", "Cached fallback");
  if (q.freshness === "stale") return pick("Périmée", "Stale");
  if (q.fx && (!q.fx.eligible || q.fx.fallback)) return pick("Change indicatif", "Indicative FX");
  if (q.reason === "fx_unavailable" || (q.provenance === "derived" && !q.fx)) return pick("Change non vérifié", "Unverified FX");
  if (q.currency !== "CAD" && q.currency !== "FX" && q.currency !== "PTS") return pick("Devise à vérifier", "Check currency");
  if (q.session === "closed") return pick("Marché fermé", "Market closed");
  if (q.reason || q.session !== "open" || q.freshness === "unknown" || !q.as_of) return pick("À vérifier", "Unverified");
  return null;
}

export function observationStamp(q: QuoteObservation | null | undefined, pick: PickText) {
  if (!q) return "";
  // Keep a reference date as a date. Converting midnight UTC shifts it in Canada.
  return [q.as_of && pick("Observation ", "Observed ") + q.as_of,
    q.fx && [q.fx.eligible && !q.fx.fallback ? "FX" : pick("Change indicatif", "Indicative FX"), q.fx.source, q.fx.as_of].join(" ")].filter(Boolean).join(" · ");
}

export function quoteStatus(quote: Pick<Quote, "quality" | "currency" | "exchange" | "delayed">, state: LiveQuoteState, pick: PickText) {
  if (!quote.currency) return pick("Devise inconnue", "Currency unknown");
  if (!quote.exchange) return pick("Marché inconnu", "Venue unknown");
  return qualityLabel(quote.quality, pick) ?? liveQuoteStatus(state, quote.delayed || quote.quality?.freshness !== "fresh", pick);
}
