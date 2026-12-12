"use client";
import { pick } from "@/lib/i18n";

export type SourcePayload = {
  sources: Record<string, string>;
  source_details?: Record<string, { institution: string; source_url: string; checked_at: string | null; verified_at: string | null; refresh_in_progress: boolean }>;
};
const NAMES: Record<string, string> = { rbc: "RBC", bmo: "BMO", desjardins: "Desjardins", eq_savings: "EQ Bank", eq_gic: "EQ Bank", tangerine_chequing: "Tangerine", tangerine_card: "Tangerine", td_card: "TD", simplii_line: "Simplii Financial", simplii_loan: "Simplii Financial", simplii_chequing: "Simplii Financial" };
export function ShoppingSourceStatus({ data, language, busy, onRefresh }: { data: SourcePayload; language: "fr" | "en"; busy: boolean; onRefresh: () => void }) {
  const states = Object.values(data.sources);
  const count = (status: string) => states.filter(value => value === status).length;
  const date = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(language === "fr" ? "fr-CA" : "en-CA", { dateStyle: "medium", timeStyle: "short" }) : pick(language, "Non disponible", "Unavailable");
  return <div className="smartMatchSources" data-testid="smart-match-sources">
    <div className="smartMatchSourcesBar"><div aria-live="polite"><strong>{count("current")} {pick(language, "sources vérifiées et actuelles", "verified current sources")}</strong><span>{count("unavailable")} {pick(language, "indisponibles", "unavailable")}{count("stale") ? ` · ${count("stale")} ${pick(language, "périmées", "stale")}` : ""}</span></div>
      <button type="button" onClick={onRefresh} disabled={busy}>{pick(language, busy ? "Actualisation…" : "Actualiser", busy ? "Refreshing…" : "Refresh")}</button></div>
    <small>{pick(language, "Pages officielles conservées en cache, pas des taux en temps réel. Couverture partielle du marché.", "Cached official pages, not real-time rates. Partial market coverage.")}</small>
    <details><summary>{pick(language, "Sources et fraîcheur", "Sources and freshness")}</summary>
      <p>{pick(language, "Collecte renouvelée après 6 h ; nouvelle tentative après 15 min en cas d’échec. Actualiser récupère le dernier état disponible sans forcer les banques.", "Collection renewed after 6 hours; failures retried after 15 minutes. Refresh retrieves the latest available state without forcing bank requests.")}</p>
      <ul>{Object.entries(data.sources).map(([key, status]) => { const detail = data.source_details?.[key]; return <li key={key}>
        <strong>{detail?.institution ?? NAMES[key] ?? pick(language, "Source bancaire", "Bank source")}</strong>
        <span>{status === "current" ? pick(language, "Actuelle · cache vérifié", "Current · verified cache") : status === "stale" ? pick(language, "Périmée · à reconfirmer", "Stale · reconfirm required") : pick(language, "Indisponible", "Unavailable")}</span>
        <small>{pick(language, "Dernière collecte réussie", "Last successful collection")}: {date(detail?.verified_at)}<br/>{pick(language, "Dernière tentative", "Last attempt")}: {date(detail?.checked_at)}</small>
        {detail?.refresh_in_progress ? <small>{pick(language, "Collecte en cours ; les données conservées restent affichées.", "Collection in progress; saved data remains visible.")}</small> : null}
        {detail?.source_url?.startsWith("https://") ? <a href={detail.source_url} target="_blank" rel="noopener noreferrer">{pick(language, "Consulter la source officielle", "Visit official source")}</a> : null}
      </li>; })}</ul>
    </details>
  </div>;
}
