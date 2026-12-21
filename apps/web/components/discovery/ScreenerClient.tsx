"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";


import { useEffect, useMemo, useState } from "react";
import { Filter, Search, Sparkles } from "@/components/layout/AppIcons";
import {
  getScreenerSnapshot,
  type ScreenerUniverse,
} from "@/lib/api";
import { REFRESH_INTERVALS } from "@/lib/refresh";
import type { ScreenerSnapshot } from "@/lib/types";
import { ANATOLE_VERSION_LABEL } from "@/lib/version";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { pick } from "@/lib/i18n";

import {ResearchTable} from "./ResearchTable";

export function ScreenerClient() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("ScreenerClient", language);
  const [universe, setUniverse] =
    useState<ScreenerUniverse>(
      "composite",
    );
  const [data, setData] =
    useState<ScreenerSnapshot | null>(
      null,
    );
  const [loading, setLoading] =
    useState(true);
  const [error, setError] =
    useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("Tous");
  const [signal, setSignal] = useState("Tous");
  const [minimumScore, setMinimumScore] = useState(0);
  const [sort, setSort] = useState<"score" | "change" | "momentum" | "volume">("score");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedUniverse = params.get("universe");
    const requestedSector = params.get("sector");
    const timer = window.setTimeout(() => {
      if (requestedUniverse === "tsx60" || requestedUniverse === "composite" || requestedUniverse === "tsxv") {
        setUniverse(requestedUniverse);
      }
      if (requestedSector) setSector(requestedSector);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    let controller =
      new AbortController();

    const load = async () => {
      controller.abort();
      controller =
        new AbortController();

      setLoading(true);

      try {
        const snapshot =
          await getScreenerSnapshot(
            universe,
            controller.signal,
          );

        if (active) {
          setData(snapshot);
          setError(null);
        }
      } catch (caught) {
        if (
          active &&
          !controller.signal.aborted
        ) {
          setError(
            caught instanceof Error
              ? caught.message
              : words.the_screener_could_not,
          );
        }
      } finally {
        if (
          active &&
          !controller.signal.aborted
        ) {
          setLoading(false);
        }
      }
    };

    void load();

    const timer =
      window.setInterval(
        () => {
          if (!document.hidden) void load();
        },
        universe === "composite"
          ? 180_000
          : REFRESH_INTERVALS.screener,
      );

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [words, universe]);

  const signals = useMemo(() => Array.from(new Set(data?.items.map((item) => item.signal).filter((item): item is string => item !== null) ?? [])).sort(), [data]);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const rows = (data?.items ?? []).filter((item) => {
      const matchesQuery = !normalized || `${item.symbol} ${item.name}`.toLowerCase().includes(normalized);
      return matchesQuery && (sector === "Tous" || item.sector === sector) && (signal === "Tous" || item.signal === signal) && (minimumScore <= 0 || (item.score !== null && item.score >= minimumScore));
    });
    return [...rows].sort((a, b) => {
      if (sort === "change") return b.change_percent - a.change_percent;
      if (sort === "momentum") return (b.momentum_20d ?? -Infinity) - (a.momentum_20d ?? -Infinity);
      if (sort === "volume") return (b.relative_volume ?? -Infinity) - (a.relative_volume ?? -Infinity);
      return (b.score ?? -Infinity) - (a.score ?? -Infinity);
    });
  }, [data, minimumScore, query, sector, signal, sort]);

  if (!data && !error) {
    return (
      <section className="panel discovery-loading">
        <span className="live-dot" />
        <div>
          <h1>
            {words.preparing_the_screener}{" "}
            {universe === "composite"
              ? "TSX Composite"
              : "TSX 60"}
          </h1>
          <p>
            {words.calculating_momentum_rsi_and}
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className="discovery-page">
      <header className="panel discovery-hero">
        <div>
          <span className="eyebrow">
            {words.markets} · {ANATOLE_VERSION_LABEL.toUpperCase()}
          </span>
          <h1>
            Screener{" "}
            {universe === "composite"
              ? "TSX Composite"
              : "TSX 60"}
          </h1>
          <p>
            {universe === "composite"
              ? words.broader_ranking_of_canadian
              : words.focused_view_of_60}
          </p>
        </div>
        <div className="discovery-score">
          <Sparkles size={20} />
          <strong>{filtered.length}</strong>
          <span>{words.securities_shown}</span>
          <small>
            {data?.live_items ?? 0} {words.public_data_points} ·{" "}
            {data?.fallback_items ?? 0} {words.fallback}
            {loading
              ? words.refreshing
              : ""}
          </small>
        </div>
      </header>

      {error ? <div className="cockpit-warning">{error}</div> : null}

      <section className="panel filter-bar">
        <label>
          <span>{words.universe}</span>
          <select
            value={universe}
            onChange={(event) => {
              setUniverse(
                event.target
                  .value as ScreenerUniverse,
              );
              setSector("Tous");
              setSignal("Tous");
            }}
          >
            <option value="composite">
              TSX Composite
            </option>
            <option value="tsx60">
              TSX 60
            </option>
            <option value="tsxv">
              TSX Venture
            </option>
          </select>
        </label>
        <label className="filter-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={words.ticker_or_company} /></label>
        <label><span>{words.sector}</span><select value={sector} onChange={(event) => setSector(event.target.value)}><option value="Tous">{words.all}</option>{data?.sectors.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>{words.signal}</span><select value={signal} onChange={(event) => setSignal(event.target.value)}><option value="Tous">{words.all}</option>{signals.map((item) => <option key={item} value={item}>{language==="fr"?item:({"Constructif":"Constructive","Fragile":"Fragile","Neutre":"Neutral","Momentum fort":"Strong momentum"} as Record<string,string>)[item]||item}</option>)}</select></label>
        <label><span>{words.minimum_score}</span><input aria-label={pick(language, `Score minimum ${minimumScore}`, `Minimum score ${minimumScore}`)} type="range" min="0" max="90" step="5" value={minimumScore} onChange={(event) => setMinimumScore(Number(event.target.value))} /><em>{minimumScore}</em></label>
        <label><span>{words.sort}</span><select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="score">Score Anatole</option><option value="change">{words.daily_change}</option><option value="momentum">{words.momentum_20d}</option><option value="volume">{words.relative_volume}</option></select></label>
      </section>

      {filtered.length?<ResearchTable rows={filtered} fr={language==="fr"}/>:<div className="empty-filter"><Filter size={24}/><strong>{words.no_securities_match_these}</strong><span>{words.lower_the_minimum_score}</span></div>}
    </div>
  );
}
