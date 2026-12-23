"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Star } from "@/components/layout/AppIcons";
import { getWatchlistSnapshot, getEarningsCalendarSnapshot } from "@/lib/api";
import type { WatchlistSnapshot, EarningsCalendarEvent } from "@/lib/types";
import { normalizeWatchlistSymbol, readWatchlist, writeWatchlist, WATCHLIST_EVENT } from "@/lib/watchlist";
import { WatchlistTable } from "./WatchlistTable";
import { REFRESH_INTERVALS } from "@/lib/refresh";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick } from "@/lib/i18n";
import "./watch.css";

export function WatchlistClient({copy}: {copy:typeof import("./labels").words}) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words=copy[language];
  const [tickers, setTickers] = useState<string[]>([]);
  const [snapshot, setSnapshot] = useState<WatchlistSnapshot | null>(null);
  const [details, setDetails] = useState<WatchlistSnapshot["details"]>();
  const [dates, setDates] = useState<EarningsCalendarEvent[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTickers(readWatchlist());
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const applySyncedWatchlist = () => setTickers(readWatchlist());
    window.addEventListener(WATCHLIST_EVENT, applySyncedWatchlist);
    return () => window.removeEventListener(WATCHLIST_EVENT, applySyncedWatchlist);
  }, []);

  const load = useCallback(async (current: string[], signal?: AbortSignal) => {
    if (current.length === 0) {
      setSnapshot(null);
      return;
    }
    setRefreshing(true);
    try {
      const data = await getWatchlistSnapshot(current, signal);
      if (signal?.aborted) return;
      setSnapshot(data);
      setError(null);
    } catch (reason) {
      if ((reason as Error).name !== "AbortError") {
        setError(words.quotesCouldNot);
      }
    } finally {
      if (!signal?.aborted) setRefreshing(false);
    }
  }, [words]);

  useEffect(() => {
    if (!hydrated || tickers.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(tickers, controller.signal), 0);
    const interval = window.setInterval(() => {
      if (!document.hidden) void load(tickers, controller.signal);
    }, REFRESH_INTERVALS.watchlist);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      window.clearInterval(interval);
    };
  }, [hydrated, load, tickers]);

  // Heavy data is not part of the 20-second price refresh. Reuse the warm
  // quote cache and request the short chart series once for the whole list.
  const populated = Boolean(snapshot && tickers.length);
  useEffect(() => {
    if (!populated) return;
    const controller = new AbortController();
    const {signal} = controller;
    const enrich = () => {
      if (document.hidden) return;
      void getWatchlistSnapshot(tickers,signal,true).then(data=>{
        if(!signal.aborted && data.details) setDetails(data.details);
      }).catch(()=>undefined);
      void getEarningsCalendarSnapshot("canada",signal).then(data=>{
        if(!signal.aborted && !data.stale) setDates(data.events.filter(event=>
          event.time_is_estimated === false && event.url.startsWith("https://") &&
          event.window_start === event.window_end));
      }).catch(()=>undefined);
    };
    const timer = setTimeout(enrich,300);
    const interval = setInterval(enrich,900_000);
    return ()=>{ controller.abort();clearTimeout(timer);clearInterval(interval); };
  },[populated,tickers]);

  const symbols = useMemo(() => new Set(tickers), [tickers]);

  const addTicker = (event: FormEvent) => {
    event.preventDefault();
    const symbol = normalizeWatchlistSymbol(draft);
    if (!/^[A-Z0-9.-]{1,15}$/.test(symbol)) {
      setError(words.enterAValid);
      return;
    }
    if (symbols.has(symbol)) {
      setError(pick(language, `${symbol} est déjà dans la watchlist.`, `${symbol} is already on the watchlist.`));
      return;
    }
    if (tickers.length >= 30) {
      setError(words.theBetaSupports);
      return;
    }
    const next = writeWatchlist([...tickers, symbol]);
    setTickers(next);
    setDraft("");
    setError(null);
  };

  const removeTicker = (ticker: string) => {
    const symbol = normalizeWatchlistSymbol(ticker.replace(/-/g, "."));
    const next = writeWatchlist(tickers.filter((item) => item !== symbol));
    setTickers(next);
    setSnapshot((current) => current ? { ...current, items: current.items.filter((item) => item.ticker !== ticker) } : current);
  };

  if (!hydrated) {
    return <section className="panel cockpit-loading"><span className="live-dot" /><div><h1>{words.loadingTheWatchlist}</h1><p>{words.readingYourSaved}</p></div></section>;
  }

  return (
    <div className="watchlist-page">
      <header className="panel watchlist-header">
        <div>
          <span className="eyebrow">ANATOLE WATCHLIST</span>
          <h1>{words.trackedSecurities}</h1>
          <p>{words.changesRefreshAutomatically}</p>
        </div>
        <form className="watchlist-add" onSubmit={addTicker}>
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={words.addMdaRy} aria-label={words.symbolToAdd} />
          <button type="submit"><Plus size={18} /><span>{words.add}</span></button>
        </form>
      </header>

      {error ? <div className="cockpit-warning">{error}</div> : null}

      {tickers.length === 0 ? (
        <section className="panel watchlist-empty">
          <Star size={28} />
          <h2>{words.yourWatchlistIs}</h2>
          <p>{words.addASymbol}</p>
        </section>
      ) : snapshot ? (
        <>
          <section className="watchlist-kpis">
            <article className="panel cockpit-kpi"><span>{words.tracked}</span><strong>{snapshot.items.length}</strong></article>
            <article className="panel cockpit-kpi"><span>{words.advancers}</span><strong className="positive">{snapshot.summary.advancers}</strong></article>
            <article className="panel cockpit-kpi"><span>{words.decliners}</span><strong className="negative">{snapshot.summary.decliners}</strong></article>
            <article className="panel cockpit-kpi"><span>{words.averageChange}</span><strong className={snapshot.summary.average_change_percent >= 0 ? "positive" : "negative"}>{snapshot.summary.average_change_percent >= 0 ? "+" : ""}{snapshot.summary.average_change_percent.toFixed(2)}%</strong></article>
          </section>
          <WatchlistTable words={words} snapshot={snapshot} details={details} dates={dates} onRemove={removeTicker} />
          <footer className="status-footer">
            {refreshing ? words.refreshing : `${words.updated} ${new Date(snapshot.generated_at).toLocaleTimeString(localeFor(language))}`} · {words.savedLocallyWith} · {words.publicQuotesMay}
          </footer>
        </>
      ) : (
        <section className="panel cockpit-loading"><span className="live-dot" /><div><h1>{words.connectingToQuotes}</h1><p>{error ?? words.preparingYourSecurities}</p></div></section>
      )}
    </div>
  );
}
