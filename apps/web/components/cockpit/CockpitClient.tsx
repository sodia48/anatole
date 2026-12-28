"use client";

import { dayLabel, stamp } from "./presentation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { basketView } from "@anatole/shared/basket";
import { MarketHeatmap } from "./MarketHeatmap";
import { QuoteTape } from "./QuoteTape";
import { MoversList } from "./MoversList";
import { CanadaRatesCard } from "./CanadaRatesCard";
import { Workspace, type WorkspaceCopy } from "./Workspace";
import {
  getCockpitSnapshot,
  type CockpitUniverse,
} from "@/lib/api";
import type { CockpitSnapshot } from "@/lib/types";
import { REFRESH_INTERVALS } from "@/lib/refresh";
import { WORKSPACE_SYNC_EVENT } from "@/lib/workspace-sync";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, observationText, pick, type AnatoleLanguage } from "@/lib/i18n";

const STORAGE_KEY = "anatole-cockpit-universe";

const UNIVERSES: Record<
  CockpitUniverse,
  {
    label: string;
    shortLabel: string;
    description: string;
    interval: number;
  }
> = {
  tsx60: {
    label: "S&P/TSX 60",
    shortLabel: "TSX 60",
    description: "Les 60 grandes sociétés canadiennes.",
    interval: REFRESH_INTERVALS.cockpitTsx60,
  },
  composite: {
    label: "S&P/TSX Composite",
    shortLabel: "Composite",
    description: "Le marché canadien élargi, selon les positions de XIC.",
    interval: REFRESH_INTERVALS.composite,
  },
  tsxv: {
    label: "TSX Venture",
    shortLabel: "Venture",
    description: "Les 300 principales capitalisations du TSX Venture.",
    interval: REFRESH_INTERVALS.composite,
  },
};

function isCockpitUniverse(value: string | null): value is CockpitUniverse {
  return value === "tsx60" || value === "composite" || value === "tsxv";
}

function refreshDescription(seconds: number, language: AnatoleLanguage): string {
  if (seconds < 120) {
    return pick(language, `actualisation environ toutes les ${seconds} secondes`, `refreshes about every ${seconds} seconds`);
  }
  const minutes = Math.max(2, Math.round(seconds / 60));
  return pick(language, `actualisation environ toutes les ${minutes} minutes`, `refreshes about every ${minutes} minutes`);
}

export function CockpitClient(copy: WorkspaceCopy & {
  ui: Record<string,string>; mapStyles: Record<string,string>; sectors: Record<string,string>;
}) {
  const { ui } = copy;
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words=copy.words[language];
  const [universe, setUniverse] = useState<CockpitUniverse>("tsx60");
  const [ready, setReady] = useState(false);
  const [initialSector, setInitialSector] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<
    Partial<Record<CockpitUniverse, CockpitSnapshot>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestIdRef = useRef(0);
  const universeRef = useRef<CockpitUniverse>(universe);

  useEffect(() => {
    universeRef.current = universe;
  }, [universe]);

  const snapshot = snapshots[universe] ?? null;
  const selectedUniverse = UNIVERSES[universe];

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const requestedUniverse = params.get("universe");
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isCockpitUniverse(requestedUniverse)) setUniverse(requestedUniverse);
      else if (isCockpitUniverse(stored)) setUniverse(stored);
      setInitialSector(params.get("sector"));
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const applySyncedUniverse = () => {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isCockpitUniverse(stored)) setUniverse(stored);
    };
    window.addEventListener(WORKSPACE_SYNC_EVENT, applySyncedUniverse);
    return () => window.removeEventListener(WORKSPACE_SYNC_EVENT, applySyncedUniverse);
  }, []);

  const load = useCallback(
    async (target: CockpitUniverse, signal?: AbortSignal) => {
      const requestId = ++requestIdRef.current;
      if (target === universeRef.current) {
        setRefreshing(true);
      }

      try {
        const data = await getCockpitSnapshot(target, signal);
        if (signal?.aborted || requestId !== requestIdRef.current) return;
        setSnapshots((current) => ({ ...current, [target]: data }));

        if (target === universeRef.current) {
          setError(null);
        }
      } catch (reason) {
        if (
          (reason as Error).name !== "AbortError" &&
          target === universeRef.current
        ) {
          setError(
            target === "composite"
              ? words.theTsxComposite
              : words.theCockpitCould,
          );
        }
      } finally {
        if (
          requestId === requestIdRef.current &&
          target === universeRef.current
        ) {
          setRefreshing(false);
        }
      }
    },
    [words],
  );

  useEffect(() => {
    if (!ready) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(universe, controller.signal), 0);

    const interval = window.setInterval(
      () => {
        if (!document.hidden) void load(universe, controller.signal);
      },
      UNIVERSES[universe].interval,
    );

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [load, ready, universe]);

  const selectUniverse = (next: CockpitUniverse) => {
    if (next === universe) {
      return;
    }
    setError(null);
    setUniverse(next);
    window.localStorage.setItem(STORAGE_KEY, next);
  };

  const universeSelector = (
    <fieldset className="cockpit-universe-switcher">
      <legend>
        {words.marketUniverse}
        <span
          className="cockpit-universe-help"
          title={words.onlyChangesThe}
          aria-label={words.marketUniverseHelp}
        >
          ?
        </span>
      </legend>
      <div className="cockpit-universe-options">
        {(Object.keys(UNIVERSES) as CockpitUniverse[]).map((value) => {
          const item = UNIVERSES[value];
          const active = value === universe;
          const count = snapshots[value]?.constituents.length;

          return (
            <label
              className={`cockpit-universe-option${active ? " is-selected" : ""}`}
              key={value}
            >
              <input
                type="radio"
                name="cockpit-universe"
                value={value}
                checked={active}
                onChange={() => selectUniverse(value)}
              />
              <span>
                <strong>{item.shortLabel}</strong>
                <small>
                  {count
                    ? pick(language, `${count} titres chargés`, `${count} securities loaded`)
                    : value === "tsx60"
                      ? pick(language, item.description, "Canada’s 60 large-cap companies.")
                      : pick(language, item.description, "The broader Canadian market based on XIC holdings.")}
                </small>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );

  if (!snapshot) {
    return (
      <div className="cockpit-page">
        <header className="panel cockpit-header">
          <div className="cockpit-header-copy">
            <span className="eyebrow">ANATOLE COCKPIT</span>
            <h1>{selectedUniverse.label}</h1>
            <p>{words.chooseTheUniverse}</p>
          </div>
          {universeSelector}
        </header>
        <section className="panel cockpit-loading">
          <span className="live-dot" />
          <div>
            <h1>{words.preparingTheCockpit} {selectedUniverse.shortLabel}</h1>
            <p>
              {error ??
                (universe === "composite"
                  ? words.loadingTheBroader
                  : words.connectingToMarket)}
            </p>
          </div>
        </section>
      </div>
    );
  }

  const fr = language === "fr";
  const basket = basketView(snapshot, fr, copy.sectors);
  const q = snapshot.quality;
  const status = observationText({ value:q, language, stale:snapshot.stale || !!error, timestamps:false });

  return (
    <div className="cockpit-page">
      <header className="panel cockpit-header">
        <div className="cockpit-header-copy">
          <span className="eyebrow">ANATOLE COCKPIT</span>
          <h1>{snapshot.universe}</h1>
          <div data-observation>
            {status && <strong>{status}</strong>}
            <span>{fr ? "Observation" : "Observed"} <time dateTime={q?.as_of || undefined}>{stamp(q?.as_of,fr)}</time></span>
            <span>{fr ? "Contrôle" : "Checked"} <time dateTime={q?.checked_at}>{stamp(q?.checked_at,fr)}</time></span>
          </div>
          <p>
            {words.automatedCanadianMarket} · {refreshDescription(snapshot.refresh_after_seconds, language)}
          </p>
        </div>
        <div className="cockpit-market-score">
          <span>{basket.simpleLabel ?? words.weightedChange}</span>
          <strong className={basket.scoreSign > 0 ? "positive" : basket.scoreSign < 0 ? "negative" : ""}>
            {basket.score}
          </strong>
          <small className={refreshing ? "is-refreshing" : ""}>
            {refreshing ? words.refreshing : basket.mixed ? pick(language,"Séances mixtes","Mixed sessions") : snapshot.coverage?.last_session ? dayLabel(snapshot.coverage.last_session, fr) : fr ? "Séance N/D" : "Session N/A"}
          </small>
        </div>
        {universeSelector}
      </header>

      {error ? <div className="cockpit-warning">{error}</div> : null}

      <Workspace {...copy} tiles={snapshot.constituents} language={language} widgets={{
      tape: <QuoteTape key={universe} tiles={snapshot.constituents} language={language} />,
      breadth: <section className="cockpit-kpis">
        <article className="panel cockpit-kpi">
          <span>{words.advancers}</span>
          <strong className="positive">{snapshot.breadth.advancers}</strong>
        </article>
        <article className="panel cockpit-kpi">
          <span>{words.decliners}</span>
          <strong className="negative">{snapshot.breadth.decliners}</strong>
        </article>
        <article className="panel cockpit-kpi">
          <span>{words.unchanged}</span>
          <strong>{snapshot.breadth.unchanged}</strong>
        </article>
        <article className="panel cockpit-kpi">
          <span>{words.advanceRatio}</span>
          <strong>{snapshot.breadth.advance_ratio.toFixed(0)}%</strong>
        </article>
      </section>,
      map: <MarketHeatmap styles={copy.mapStyles} words={words}
        initialSector={initialSector}
        tiles={snapshot.constituents}
        universeLabel={snapshot.universe}
      />,
      movers: <div className="cockpit-movers-grid">
          <MoversList title={words.topGainers} items={snapshot.top_gainers} />
          <MoversList title={words.topLosers} items={snapshot.top_losers} />
        </div>,
      sectors: <section className="panel sectors-panel">
          <div className="cockpit-section-heading">
            <h2 aria-label={words.sectorContribution + " · " + basket.unit}>{words.sectorContribution}</h2>
          </div>
          {basket.notice && <small className={ui.notice} title={basket.warningLabel}>{basket.notice}</small>}
          <div className={ui.rows}>
            {basket.rows.map((sector,i) => (
              <div className={ui.row} key={snapshot.sectors[i]!.sector}>
                <strong>{sector.name}</strong>
                <b title={basket.unit} className={sector.sign > 0 ? "positive" : sector.sign < 0 ? "negative" : ""}>
                  {sector.contribution}
                </b>
                <div><span>{sector.weight}</span><span>{sector.change}</span><span>{sector.breadth}</span></div>
              </div>
            ))}
          </div>
        </section>,
      rates: <CanadaRatesCard language={language} />,
      }} />

      <footer className="status-footer">
        {words.updated} {new Date(snapshot.generated_at).toLocaleTimeString(localeFor(language))} · {snapshot.constituents.length} {words.securities} · {words.universeAsOf} {dayLabel(snapshot.universe_as_of, fr)} ({snapshot.universe_source}) · {words.publicQuotesMay}
      </footer>
    </div>
  );
}
