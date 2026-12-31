"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";
import { type ReactNode, useState } from "react";
import { getParticipation, getCanadaContext, getPsychologySnapshot } from "@/lib/api";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { sentimentLabel } from "@/lib/i18n";
import { MarketViews, metric, readingDate, useReading } from "../analysis/MarketViews";

function Economy({ lang, w }: { lang: "fr" | "en"; w: ReturnType<typeof usePageCopy<"PsychologyClient">> }) {
  const { data, loading } = useReading(getCanadaContext[lang], 300);
  return <div>
    {paragraph(w.periods)}
    {data?.rows.map(r => <details key={r.label}>
      <summary>
        <span>{r.label}{note(r.period ?? w.na, " · ", r.source, r.stale && w.earlier)}</span>
        <b>{metric(r.value, lang)}{r.value != null && " " + r.unit}</b>
      </summary>
      {r.value != null && <span>{String(r.value).replace(".", lang === "fr" ? "," : ".")} {r.unit} · </span>}
      {w.release} {r.published ?? w.na} · <a href={r.url}>{r.source}</a>
    </details>) ?? (loading ? "…" : <span role="status">{w.unavailable}</span>)}
  </div>;
}

const paragraph = (...content: ReactNode[]) => <p>{content}</p>;
const note = (...content: ReactNode[]) => <small>{content}</small>;
const periods = ["three_months", "four_weeks", "day"] as const;

export function PsychologyClient() {
  const [open, setOpen] = useState(false);
  const { language } = usePreferences().preferences;
  const words = usePageCopy("PsychologyClient", language);
  const { data, loading, failed, retry } = useReading(getPsychologySnapshot, 45);
  const { data: basket, failed: noBasket } = useReading(getParticipation, 30, true);
  const [period, setPeriod] = useState<typeof periods[number]>(periods[0]);
  const b = basket?.[period];
  const daily = period === "day";
  const vol = b?.realized_volatility_pct ?? NaN;
  const n = b?.volatility_valid;
  const na = words.na;
  const session = (label: string, date?: string | null) =>
    paragraph(label, " · ", readingDate(date, language, true));
  const format = (value: number | null = null, signed?: boolean) => metric(value, language, signed);
  const percent = (value: number, signed?: boolean) => Number.isFinite(value) ? format(value, signed) + " %" : na;
  return (
    <div className="sentiment-view">
      <MarketViews language={language} />
      {(basket || noBasket) && <section className="panel participation">
        <h2>{words.basket}</h2>
        <div>
          {periods.map(p => <button key={p}
            aria-pressed={period === p} onClick={() => setPeriod(p)}>{words[p]}</button>)}
        </div>
        <div aria-live="polite">
          <strong>{format(b?.score)}</strong> / 100
          {b && paragraph(b.start ? b.start + " –" : b.closed ? words.closed : words.opened, " ", b.session)}
          {paragraph(b?.score != null
            ? words.up + b.advancers + words.down + b.decliners + words.flat + b.unchanged
            : basket?.demo ? words.demo + words.unavailable : daily ? words.noBasket : words.noHistory)}
          {!daily && paragraph(words.rv, " ", vol >= 0 ? percent(vol) : na, n && " (n=" + n + ")")}
          {b && <b>{b.valid === b.requested ? words.covered : words.partial} {b.valid}/{b.requested}</b>}
        </div>
        {note(words[`${period}Source`])}
        <details><summary>{words.method}</summary>{paragraph(words.formula)}</details>
      </section>}
      <section className="panel sentiment-hero">
        <div>
          <span className="eyebrow">{words.group}</span>
          <h1>{words.title}</h1>
          {session(words.indexClose, data?.index_session)}
          {session(words.breadth, data?.breadth_session)}
          {data && note(data.source?.startsWith("DEMO") && words.demo,
            words.calculated, " · ", readingDate(data.generated_at, language))}
        </div>
        <div className="sentiment-value" aria-live="polite">
          <strong>{data ? format(data.score) : loading ? "…" : na}</strong><span> / 100</span>
          <b>{data ? sentimentLabel(data.label, language) : loading ? (words.calculating) : words.unavailable}</b>
        </div>
      </section>
      {data?.stale && <p role="status" className="cockpit-warning">
        {words.previous} · {data.stale_reason === "refreshing"
          ? words.refreshing
          : words.incomplete}
      </p>}
      {failed && <div className="panel sentiment-retry" role="status">
        {paragraph(words.missing)}
        <button disabled={loading} onClick={retry}>{words.retry}</button>
      </div>}
      <details className="panel sentiment-economy" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{words.economy}</summary>
        {open && <Economy key={language} lang={language} w={words} />}
      </details>
      {data && <>
        <section className="sentiment-grid">
          {[
            [words.short, percent(data.change_20d, true), "Composite"],
            [words.long, percent(data.change_50d, true), "Composite"],
            [words.volatility, percent(data.volatility_20d), words.period],
            [words.share, percent(data.advance_ratio), words.moving]
          ].map(([title, value, scope]) => <article key={title} className="panel">{note(title)}<strong>{value}</strong>{note(scope)}</article>)}
        </section>
        <section className="panel sentiment-factors">
          <h2>{words.composition}</h2>
          {paragraph(words.weights)}
          {data.components.map(item => {
            const entry = words[`factor_${item.key}` as keyof typeof words];
            return entry && <div key={item.key}>
              <span>{entry}{note(words[`scope_${item.key}` as keyof typeof words])}</span>
              <div className="component-track"><i style={{ width: item.score + "%" }} /></div>
              <b>{format(item.score)}</b>
            </div>;
          })}
        </section>
      </>}
    </div>
  );
}
