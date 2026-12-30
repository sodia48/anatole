"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";
import { useState } from "react";
import { getCanadaContext, getPsychologySnapshot } from "@/lib/api";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { sentimentLabel } from "@/lib/i18n";
import { MarketViews, metric, readingDate, useReading } from "../analysis/MarketViews";

const factors = {
  breadth: ["Largeur", "Breadth", "TSX 60", 28],
  momentum: ["Momentum", "Momentum", "Composite", 28],
  volatility: ["Volatilité", "Volatility", "Composite", 18],
  trend: ["Tendance", "Trend", "Composite", 16],
  leadership: ["Leadership sectoriel", "Sector leadership", "TSX 60", 10],
} as const;

function Economy({ language }: { language: "fr" | "en" }) {
  const w = usePageCopy("PsychologyClient", language);
  const { data, loading } = useReading(getCanadaContext[language], 300);
  return <div>
    <p>{w.periods}</p>
    {data?.rows.map(r => <details key={r.label}>
      <summary>
        <span>{r.label}<small>{r.period ?? w.na} · {r.source}{r.stale && w.earlier}</small></span>
        <b>{metric(r.value, language)}{r.value != null && " " + r.unit}</b>
      </summary>
      {r.value != null && <span>{String(r.value).replace(".", language === "fr" ? "," : ".")} {r.unit} · </span>}
      {w.release} {r.published ?? w.na} · <a href={r.url}>{r.source}</a>
    </details>) ?? (loading ? "…" : <span role="status">{w.unavailable}</span>)}
  </div>;
}

export function PsychologyClient() {
  const [open, setOpen] = useState(false);
  const { language } = usePreferences().preferences;
  const fr = language === "fr";
  const words = usePageCopy("PsychologyClient", language);
  const { data, loading, failed, retry } = useReading(getPsychologySnapshot, 45);
  const na = words.na;
  const percent = (value: number, signed = false) => value == null ? na : metric(value, language, signed) + " %";
  return (
    <div className="sentiment-view">
      <MarketViews language={language} />
      <section className="panel sentiment-hero">
        <div>
          <span className="eyebrow">{words.group}</span>
          <h1>{words.title}</h1>
          <p>{words.indexClose} · {readingDate(data?.index_session, language, true)}</p>
          <p>{words.breadth} · {readingDate(data?.breadth_session, language, true)}</p>
          {data && <small>{data.source?.startsWith("DEMO") && (words.demo)}
            {words.calculated} · {readingDate(data.generated_at, language)}
          </small>}
        </div>
        <div className="sentiment-value" aria-live="polite">
          <strong>{data ? metric(data.score, language) : loading ? "…" : na}</strong><span> / 100</span>
          <b>{data ? sentimentLabel(data.label, language) : loading ? (words.calculating) : words.unavailable}</b>
        </div>
      </section>
      {data?.stale && <p role="status" className="cockpit-warning">
        {words.previous} · {data.stale_reason === "refreshing"
          ? words.refreshing
          : words.incomplete}
      </p>}
      {failed && <div className="panel sentiment-retry" role="status">
        <p>{words.missing}</p>
        <button disabled={loading} onClick={retry}>{words.retry}</button>
      </div>}
      <details className="panel sentiment-economy" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{words.economy}</summary>
        {open && <Economy key={language} language={language} />}
      </details>
      {data && <>
        <section className="sentiment-grid">
          {[
            [words.short, percent(data.change_20d, true), "Composite"],
            [words.long, percent(data.change_50d, true), "Composite"],
            [words.volatility, percent(data.volatility_20d), words.period],
            [words.share, percent(data.advance_ratio), words.moving]
          ].map(([title, value, scope]) => <article key={title} className="panel"><small>{title}</small><strong>{value}</strong><small>{scope}</small></article>)}
        </section>
        <section className="panel sentiment-factors">
          <h2>{words.composition}</h2>
          <p>{words.weights}</p>
          {data.components.map(item => {
            const entry = factors[item.key as keyof typeof factors];
            return entry && <div key={item.key}>
              <span>{entry[fr ? 0 : 1]}<small>{entry[2]} · {entry[3]} %</small></span>
              <div className="component-track"><i style={{ width: item.score + "%" }} /></div>
              <b>{metric(item.score, language)}</b>
            </div>;
          })}
        </section>
      </>}
    </div>
  );
}
