"use client";

import { FocusGlyph } from "./FocusGlyph";

import { pick, type AnatoleLanguage } from "@/lib/i18n";
import type { FocusFundamentalOverlaySnapshot } from "@/lib/types";

import type { FundamentalMarker } from "./types";
import "./FocusPro.css";

function seconds(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1_000) : null;
}

function compact(value: number | null, lang:AnatoleLanguage): string {
  if (value === null) return "N/D";
  return new Intl.NumberFormat(lang+"-CA", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

export function buildFundamentalMarkers(
  snapshot: FocusFundamentalOverlaySnapshot | null,
  lang:AnatoleLanguage="fr",
): FundamentalMarker[] {
  if (!snapshot) return [];
  const markers: FundamentalMarker[] = [];
  for (const [index, value] of snapshot.events.earnings_dates.entries()) {
    const time = seconds(value);
    if (time === null) continue;
    markers.push({
      id: `earnings-${index}-${time}`,
      time,
      kind: "earnings",
      title: "E",
      detail:pick(lang,"Date de résultats publiée par la source fondamentale.","Reported earnings date."),
      source: snapshot.source,
    });
  }
  for (const period of snapshot.quarterly_financials) {
    const time = seconds(period.period_end);
    if (time === null) continue;
    const sourceName = period.source?.source_name ?? snapshot.source;
    if (period.total_revenue !== null) {
      markers.push({
        id: `revenue-${time}`,
        time,
        kind: "revenue",
        title: "R",
        detail: pick(lang,"Fin de période · revenus ","Period end · revenue ")+compact(period.total_revenue,lang),
        source: sourceName,
      });
    }
    if (period.diluted_eps !== null) {
      markers.push({
        id: `eps-${time}`,
        time,
        kind: "eps",
        title: "EPS",
        detail: pick(lang,"Fin de période · BPA dilué ","Period end · diluted EPS ")+period.diluted_eps.toLocaleString(lang+"-CA"),
        source: sourceName,
      });
    }
  }
  const dividendDates = [
    ["ex", snapshot.events.ex_dividend_date],
    ["pay", snapshot.events.dividend_date],
  ] as const;
  for (const [kind, value] of dividendDates) {
    if (!value) continue;
    const time = seconds(value);
    if (time === null) continue;
    markers.push({
      id: `dividend-${kind}-${time}`,
      time,
      kind: "dividend",
      title: kind === "ex" ? "D·EX" : "D",
      detail:kind==="ex"?pick(lang,"Date ex-dividende","Ex-dividend date"):pick(lang,"Date de paiement du dividende","Dividend payment"),
      source: snapshot.source,
    });
  }
  return markers.sort((left, right) => left.time - right.time);
}

export function FocusFundamentalOverlay({
  enabled,
  loading,
  markers,
  selected,
  language,
  onToggle,
  onSelect,
}: {
  enabled: boolean;
  loading: boolean;
  markers: FundamentalMarker[];
  selected: FundamentalMarker | null;
  language: AnatoleLanguage;
  onToggle: () => void;
  onSelect: (marker: FundamentalMarker) => void;
}) {
  return (
    <section className="fp-panel">
      <header className="fp-sectionHeader">
        <div><span className="fp-eyebrow">FUNDAMENTALS</span><h2>{pick(language, "Événements fondamentaux", "Fundamental events")}</h2></div>
        <button className={`fp-iconButton ${enabled ? "fp-buttonActive" : ""}`} type="button" onClick={onToggle} aria-pressed={enabled} aria-label={pick(language, "Afficher les événements fondamentaux", "Show fundamental events")}>{enabled ? <FocusGlyph name="Eye" size={14} /> : <FocusGlyph name="EyeOff" size={14} />}</button>
      </header>
      <div className="fp-sectionBody">
        <span className="fp-muted">{loading ? pick(language, "Chargement…", "Loading…") : `${markers.filter(m=>!m.id.startsWith("market-")).length} ${pick(language, "marqueurs officiels ou sourcés", "official or sourced markers")} · ${markers.length} total`}</span>
        {enabled ? (
          <ul className="fp-list" style={{maxHeight:300,overflowY:"auto"}}>
            {markers.slice().reverse().map((marker) => (
              <li className="fp-listItem" key={marker.id}>
                <button className="fp-button" type="button" onClick={() => onSelect(marker)}>
                  <strong>{marker.title}</strong> {new Date(marker.time * 1_000).toLocaleDateString(language+"-CA",{timeZone:"UTC"})}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {enabled && selected ? (
          <div className="fp-notice" role="status">
            <strong>{selected.title} · {new Date(selected.time * 1_000).toLocaleDateString(language+"-CA",{timeZone:"UTC"})}</strong><br />
            {selected.detail}<br />
            Source · {selected.url?.startsWith("https://")?<a href={selected.url} target="_blank" rel="noreferrer">{selected.source} ↗</a>:selected.source}
          </div>
        ) : null}
      </div>
    </section>
  );
}
