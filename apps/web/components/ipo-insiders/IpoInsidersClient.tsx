"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";

import {
  type InsiderSnapshot,
  type InsiderTransactionType,
  type IpoInstrumentType,
  type IpoItem,
  type IpoSnapshot,
  getInsiderSnapshot,
  getIpoSnapshot,
} from "../../lib/ipo-insiders-api";

import styles from "./IpoInsiders.module.css";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

type MainTab = "ipo" | "insiders";
type IpoCountryFilter =
  | "all"
  | "Canada"
  | "États-Unis";
type IpoTypeFilter =
  | "all"
  | IpoInstrumentType;
type InsiderMarket = "canada" | "us";
type InsiderLoadStage =
  | "idle"
  | "preview"
  | "enriching"
  | "ready";
type InsiderTypeFilter =
  | "all"
  | InsiderTransactionType;

const EMPTY_IPO: IpoSnapshot = {
  items: [],
  summary: {
    total: 0,
    canada: 0,
    united_states: 0,
    companies: 0,
    newly_listed: 0,
    regulatory_filings: 0,
  },
  sources: [],
  generated_at: "",
  refresh_after_seconds: 1800,
  message: null,
};

const EMPTY_INSIDERS: InsiderSnapshot = {
  trades: [],
  summary: {
    transactions: 0,
    companies: 0,
    buys: 0,
    sells: 0,
    grants_and_exercises: 0,
    buy_value: 0,
    sell_value: 0,
    net_value: 0,
    buy_ratio_percent: 0,
    unusual_transactions: 0,
  },
  sources: [],
  market: "Canada",
  requested_ticker: null,
  scanned_symbols: 0,
  generated_at: "",
  refresh_after_seconds: 900,
  message: null,
};

function formatDate(
  value: string | null,
  language: AnatoleLanguage,
): string {
  if (!value) return pick(language, "À confirmer", "To be confirmed");

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(localeFor(language), {
    day: "numeric",
    month: "short",
    year: "numeric",
    // API transaction dates are calendar dates, not UTC instants. Formatting
    // them in Toronto would shift YYYY-MM-DD values to the preceding day.
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? "UTC" : "America/Toronto",
  }).format(date);
}

function formatNumber(
  value: number | null,
  language: AnatoleLanguage,
): string {
  if (
    value === null ||
    !Number.isFinite(value)
  ) {
    return pick(language, "N/D", "N/A");
  }

  return new Intl.NumberFormat(localeFor(language), {
    maximumFractionDigits: 0,
  }).format(value);
}

function formatMoney(
  value: number | null,
  language: AnatoleLanguage,
  currency: string | null | undefined,
  compact = true,
): string {
  if (
    value === null ||
    !Number.isFinite(value)
  ) {
    return pick(language, "N/D", "N/A");
  }

  const notation = compact && Math.abs(value) >= 1_000_000
    ? "compact"
    : "standard";
  const formatted = new Intl.NumberFormat(localeFor(language), {
    notation,
    minimumFractionDigits: compact ? 0 : 2,
    maximumFractionDigits: compact ? 2 : 6,
  }).format(value);
  return currency?.trim()
    ? `${formatted} ${currency.trim()}`
    : `${formatted} — ${pick(language, "devise non fournie", "currency unavailable")}`;
}

function insiderPriceLabel(
  priceType: string | undefined,
  language: AnatoleLanguage,
): string {
  if (priceType === "exercise") return pick(language, "Prix d’exercice", "Exercise price");
  if (priceType === "grant") return pick(language, "Prix d’attribution", "Grant price");
  if (priceType === "conversion") return pick(language, "Prix de conversion", "Conversion price");
  if (priceType === "market") return pick(language, "Prix de marché", "Market price");
  return pick(language, "Prix déclaré", "Reported price");
}

function classificationSourceLabel(value: string | undefined, language: AnatoleLanguage): string {
  return ({
    regulatory_code: pick(language, "Code réglementaire", "Regulatory code"),
    provider_code: pick(language, "Code fournisseur", "Provider code"),
    inferred_change: pick(language, "Inféré du changement de détention", "Inferred from holding change"),
    unknown: pick(language, "Non déterminée", "Undetermined"),
  } as Record<string, string>)[value ?? "unknown"];
}

function validationLabel(value: string | undefined, language: AnatoleLanguage): string {
  return ({
    verified: pick(language, "Prix vérifié", "Price verified"),
    plausible: pick(language, "Prix plausible", "Plausible price"),
    outside_market_range: pick(language, "Prix déclaré hors de la fourchette du marché — vérifier la source", "Reported price outside the market range — verify the source"),
    not_applicable: pick(language, "Validation marché non applicable", "Market validation not applicable"),
    unavailable: pick(language, "Validation marché indisponible", "Market validation unavailable"),
  } as Record<string, string>)[value ?? "unavailable"];
}

const IPO_STATUS_EN: Record<IpoItem["status"], string> = {
  "Cotée": "Listed", "Dossier déposé": "Filed", "À venir": "Upcoming",
  "Reportée": "Postponed", "Retirée": "Withdrawn", "À confirmer": "To be confirmed",
};

const TRADE_LABEL_EN: Record<string, string> = {
  Achat: "Purchase", Vente: "Sale", Attribution: "Grant", Exercice: "Exercise",
  "Achat au marché": "Market purchase", "Vente au marché": "Market sale",
  "Exercice d’options": "Option exercise", "Retenue fiscale": "Tax withholding",
  Don: "Gift", Autre: "Other", "Autre opération": "Other transaction",
};

function formatIpoPrice(
  item: IpoItem,
  language: AnatoleLanguage,
): string {
  const format = (value: number) =>
    formatMoney(value, language, item.offer_currency, false);

  if (
    item.offer_price_status === "range" &&
    item.offer_price_low !== null &&
    item.offer_price_high !== null
  ) {
    return `${format(item.offer_price_low)} – ${format(
      item.offer_price_high,
    )}`;
  }

  if (
    item.offer_price !== null &&
    (item.offer_price_status === "final" ||
      item.offer_price_status === "reference")
  ) {
    const prefix =
      item.offer_price_status === "reference"
        ? "≈ "
        : "";
    return `${prefix}${format(item.offer_price)}`;
  }

  return pick(language, "Non publié", "Not published");
}

function ipoPriceCaption(item: IpoItem, language: AnatoleLanguage): string {
  if (item.offer_price_status === "range") {
    return pick(language, "Fourchette indicative", "Indicative range");
  }

  if (item.offer_price_status === "reference") {
    return pick(language, "Prix de référence", "Reference price");
  }

  if (item.offer_price_status === "final") {
    return pick(language, "Prix IPO final", "Final IPO price");
  }

  return pick(language, "Prix IPO", "IPO price");
}

function sourceClass(
  status:
    | "available"
    | "partial"
    | "unavailable",
): string {
  if (status === "available") {
    return styles.sourceAvailable;
  }

  if (status === "partial") {
    return styles.sourcePartial;
  }

  return styles.sourceUnavailable;
}

const IPO_CACHE_KEY =
  "anatole:ipo-insiders:ipo:v1";

function lostCoverage(snapshot: InsiderSnapshot) {
  const providers = snapshot.sources.filter(s => !s.source.startsWith("SEDI"));
  return !snapshot.trades.length && providers.length > 0 &&
    providers.every(s => s.status === "unavailable");
}

function insiderCacheKey({
  market,
  days,
  ticker,
}: {
  market: InsiderMarket;
  days: number;
  ticker: string;
}): string {
  return [
    "anatole:ipo-insiders:insiders:v3",
    market,
    days,
    ticker || "radar",
  ].join(":");
}

function readCachedSnapshot<T>(
  key: string,
): T | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as {
      saved_at?: number;
      value?: T;
    };

    if (
      !parsed.value ||
      !parsed.saved_at ||
      Date.now() - parsed.saved_at >
        6 * 60 * 60 * 1000
    ) {
      return null;
    }

    return parsed.value;
  } catch {
    return null;
  }
}

function writeCachedSnapshot<T>(
  key: string,
  value: T,
): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({
        saved_at: Date.now(),
        value,
      }),
    );
  } catch {
    // Le cache navigateur est facultatif.
  }
}

function isAbortError(value: unknown): boolean {
  return (
    value instanceof DOMException &&
    value.name === "AbortError"
  );
}

function tradeClass(
  type: InsiderTransactionType,
): string {
  if (type === "buy") {
    return styles.positive;
  }

  if (type === "sell") {
    return styles.negative;
  }

  return styles.neutral;
}

export function IpoInsidersClient({
  initialTab = "ipo",
  initialTicker = "",
  initialMarket = "canada",
}: {
  initialTab?: MainTab;
  initialTicker?: string;
  initialMarket?: InsiderMarket;
}) {
  const router = useRouter();
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("IpoInsidersClient", language);
  const ipoAbortRef =
    useRef<AbortController | null>(null);
  const insidersAbortRef =
    useRef<AbortController | null>(null);

  const [tab, setTab] =
    useState<MainTab>(initialTab);

  const [ipo, setIpo] =
    useState<IpoSnapshot>(EMPTY_IPO);
  const [ipoLoading, setIpoLoading] =
    useState(true);
  const [ipoError, setIpoError] =
    useState<string | null>(null);
  const [ipoQuery, setIpoQuery] =
    useState("");
  const [ipoCountry, setIpoCountry] =
    useState<IpoCountryFilter>("all");
  const [ipoType, setIpoType] =
    useState<IpoTypeFilter>("company");

  const [insiders, setInsiders] =
    useState<InsiderSnapshot>(
      EMPTY_INSIDERS,
    );
  const [
    insidersLoading,
    setInsidersLoading,
  ] = useState(true);
  const [
    insidersError,
    setInsidersError,
  ] = useState<string | null>(null);
  const [
    insidersLoadStage,
    setInsidersLoadStage,
  ] =
    useState<InsiderLoadStage>("idle");
  const [
    insidersRefreshing,
    setInsidersRefreshing,
  ] = useState(false);

  const [
    insiderMarket,
    setInsiderMarket,
  ] =
    useState<InsiderMarket>(initialMarket);
  const [
    insiderDays,
    setInsiderDays,
  ] = useState(180);
  const [
    insiderInput,
    setInsiderInput,
  ] = useState(initialTicker);
  const [
    activeTicker,
    setActiveTicker,
  ] = useState(initialTicker);
  const [
    insiderType,
    setInsiderType,
  ] =
    useState<InsiderTypeFilter>("all");

  const loadIpo = useCallback(
    async ({
      forceRefresh = false,
    }: {
      forceRefresh?: boolean;
    } = {}): Promise<void> => {
      ipoAbortRef.current?.abort();

      const controller =
        new AbortController();
      ipoAbortRef.current = controller;
      const cached =
        readCachedSnapshot<IpoSnapshot>(
          IPO_CACHE_KEY,
        );

      if (cached) {
        setIpo(cached);
      }

      setIpoLoading(!cached);
      setIpoError(null);

      try {
        const snapshot =
          await getIpoSnapshot(
            controller.signal,
            forceRefresh,
          );

        if (!controller.signal.aborted) {
          if (!snapshot.items.length && cached?.items.length &&
              snapshot.sources.some(s => s.status === "unavailable")) {
            setIpoError(words.ipo_sources_unavailable);
            return;
          }
          setIpo(snapshot);
          if (!snapshot.items.length || snapshot.message || snapshot.sources.some(s => s.status === "unavailable") ||
              snapshot.items.length < (snapshot.total_available ?? 0)) return;
          writeCachedSnapshot(
            IPO_CACHE_KEY,
            snapshot,
          );
        }
      } catch (caught) {
        if (
          !controller.signal.aborted &&
          !isAbortError(caught)
        ) {
          setIpoError(
            language === "fr" && caught instanceof Error
              ? caught.message
              : words.the_ipo_radar,
          );
        }
      } finally {
        if (
          ipoAbortRef.current ===
          controller
        ) {
          setIpoLoading(false);
        }
      }
    },
    [language, words.ipo_sources_unavailable, words.the_ipo_radar],
  );

  const loadInsiders = useCallback(
    async ({
      forceRefresh = false,
    }: {
      forceRefresh?: boolean;
    } = {}): Promise<void> => {
      insidersAbortRef.current?.abort();

      const controller =
        new AbortController();
      insidersAbortRef.current =
        controller;

      const cacheKey = insiderCacheKey({
        market: insiderMarket,
        days: insiderDays,
        ticker: activeTicker,
      });
      const cached =
        readCachedSnapshot<InsiderSnapshot>(
          cacheKey,
        );
      const hasCachedData =
        Boolean(cached?.trades.length);

      setInsiders(cached ?? { ...EMPTY_INSIDERS, market: insiderMarket === "canada" ? "Canada" : "États-Unis" });
      let lastGood = hasCachedData ? cached : null;
      const accept = (snapshot: InsiderSnapshot) => {
        if (lastGood && !snapshot.trades.length && (lostCoverage(snapshot) ||
            (snapshot.market === "Canada" && snapshot.sources.some(source => source.status === "partial")))) {
          setInsiders(lastGood);
          setInsidersError(words.refresh_failed_showing);
          return;
        }
        setInsiders(snapshot);
        if (!lostCoverage(snapshot) && (!snapshot.message || snapshot.trades.length > 0)) {
          writeCachedSnapshot(cacheKey, snapshot);
        }
        if (snapshot.trades.length) lastGood = snapshot;
      };

      setInsidersError(null);
      setInsidersLoading(!hasCachedData);
      setInsidersRefreshing(hasCachedData);
      setInsidersLoadStage("preview");

      try {
        const preview =
          await getInsiderSnapshot(
            {
              market: insiderMarket,
              ticker:
                activeTicker ||
                undefined,
              days: insiderDays,
              scanLimit:
                activeTicker
                  ? 1
                  : insiderMarket === "canada"
                    ? 8
                    : 10,
            },
            controller.signal,
            forceRefresh,
          );

        if (controller.signal.aborted) {
          return;
        }

        const previewHasData =
          preview.trades.length > 0;

        if (activeTicker || (previewHasData && !hasCachedData)) {
          accept(preview);
          setInsidersLoading(false);
          setInsidersRefreshing(!activeTicker);
        }

        if (activeTicker) {
          setInsidersLoadStage("ready");
          return;
        }

        setInsidersLoadStage(
          "enriching",
        );

        const enriched =
          await getInsiderSnapshot(
            {
              market: insiderMarket,
              days: insiderDays,
              scanLimit: 24,
            },
            controller.signal,
            forceRefresh,
          );

        if (!controller.signal.aborted) {
          accept(enriched);
          setInsidersLoadStage("ready");
        }
      } catch (caught) {
        if (
          !controller.signal.aborted &&
          !isAbortError(caught)
        ) {
          setInsidersError(
            language === "fr" && caught instanceof Error
              ? caught.message
              : words.the_insider_radar,
          );
        }
      } finally {
        if (
          insidersAbortRef.current ===
          controller
        ) {
          setInsidersLoading(false);
          setInsidersRefreshing(false);
          setInsidersLoadStage("ready");
        }
      }
    },
    [
      activeTicker,
      insiderDays,
      insiderMarket,
      language,
      words.refresh_failed_showing,
      words.the_insider_radar,
    ],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setTab(initialTab), 0);
    return () => window.clearTimeout(timer);
  }, [initialTab]);

  /*
   * Charger uniquement l’onglet visible. Le montage précédent lançait IPO et
   * un balayage de 24 à 40 titres en même temps.
   */
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tab === "ipo") void loadIpo();
      else void loadInsiders();
    }, 0);

    if (tab === "ipo") {

      return () => {
        window.clearTimeout(timer);
        ipoAbortRef.current?.abort();
      };
    }

    return () => {
      window.clearTimeout(timer);
      insidersAbortRef.current?.abort();
    };
  }, [
    tab,
    loadInsiders,
    loadIpo,
  ]);

  useEffect(() => {
    if (tab !== "ipo") return;

    const interval =
      window.setInterval(
        () => void loadIpo(),
        Math.max(
          ipo.refresh_after_seconds,
          1800,
        ) * 1000,
      );

    return () =>
      window.clearInterval(interval);
  }, [
    tab,
    ipo.refresh_after_seconds,
    loadIpo,
  ]);

  useEffect(() => {
    if (tab !== "insiders") return;

    const interval =
      window.setInterval(
        () => void loadInsiders(),
        Math.max(
          insiders.refresh_after_seconds,
          90,
        ) * 1000,
      );

    return () =>
      window.clearInterval(interval);
  }, [
    tab,
    insiders.refresh_after_seconds,
    loadInsiders,
  ]);

  const filteredIpos =
    useMemo(() => {
      const needle = ipoQuery
        .trim()
        .toLocaleLowerCase("fr");

      return ipo.items.filter(
        (item) => {
          if (
            ipoCountry !== "all" &&
            item.country !==
              ipoCountry
          ) {
            return false;
          }

          if (
            ipoType !== "all" &&
            item.instrument_type !==
              ipoType
          ) {
            return false;
          }

          if (!needle) {
            return true;
          }

          return [
            item.company,
            item.symbol,
            ...(item.symbols ?? []),
            item.exchange,
            item.status,
            IPO_STATUS_EN[item.status],
            item.event_type,
          ].some((value) =>
            value
              .toLocaleLowerCase(
                "fr",
              )
              .includes(needle),
          );
        },
      );
    }, [
      ipo.items,
      ipoCountry,
      ipoQuery,
      ipoType,
    ]);

  const filteredTrades =
    useMemo(
      () =>
        insiders.trades.filter(
          (trade) =>
            insiderType ===
              "all" ||
            trade.transaction_type ===
              insiderType,
        ),
      [
        insiderType,
        insiders.trades,
      ],
    );

  const insidersAwaitingFirstResult =
    insidersLoading &&
    insiders.summary.transactions === 0 &&
    insiders.trades.length === 0;

  const insiderCoverageUnavailable = !insidersLoading && !insiders.trades.length &&
    (lostCoverage(insiders) || Boolean(insidersError));
  const yahooUsed = insiders.sources.some(s => s.source.startsWith("Yahoo") && s.count > 0);
  const noFlow = insidersAwaitingFirstResult || insiderCoverageUnavailable;
  const ipoUnavailable = !ipo.items.length && (Boolean(ipoError) ||
    ipo.sources.some(s => s.status === "unavailable"));
  const ipoPartial = Boolean(ipo.message) || ipo.items.length < (ipo.total_available ?? 0) ||
    ipo.sources.some(s => s.status !== "available");
  const ipoCount = (value: number) => ipoLoading ? "…" : ipoUnavailable || !ipo.generated_at ? "—" : value;

  const t = (fr: string, en: string) => pick(language, fr, en);
  const { summary } = insiders;
  const count = (n: number | string) => noFlow ? insidersLoading ? "…" : "—" : n;
  const money = (side: "net" | "buy" | "sell") => {
    const currency = summary[`${side}_value_currency`];
    return count(currency ? formatMoney(summary[`${side}_value`], language, currency) : "—");
  };
  const metric = (label: string, value: number | string, color?: string) => (
    <article><span>{label}</span><strong className={color}>{value}</strong></article>
  );
  const sourcePanel = (
    <section
      className={
        styles.sourcesPanel
      }
    >
      <header>
        <div>
          <span
            className={
              styles.eyebrow
            }
          >
            {words.source_status}
          </span>
          <h2>
            {tab === "ipo" ? words.official_coverage : words.insider_coverage}
          </h2>
        </div>
        <span>
          {tab === "ipo" ? words.refresh_every_30 : "SEDI · SEC EDGAR"}
        </span>
      </header>

      <div
        className={
          styles.sourceGrid
        }
      >
        {(tab === "ipo" ? ipo : insiders).sources.map(
          (source) => (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              key={source.source}
            >
              <span
                className={sourceClass(
                  source.status,
                )}
              >
                {source.status ===
                "available"
                  ? words.available
                  : source.status ===
                      "partial"
                    ? t("PARTIEL", "PARTIAL")
                    : words.unavailable}
              </span>
              <strong>
                {language === "en" && source.source.startsWith("SEDI") ? "SEDI — official registry" : source.source}
              </strong>
              <small>
                {source.source.startsWith("SEDI") ? words.manual_verification : source.count + " " + t("éléments", "items")}
                {source.detail && language === "fr"
                  ? ` · ${source.detail}`
                  : ""}
              </small>
            </a>
          ),
        )}
      </div>
    </section>
  );

  const insiderProgressLabel =
    insidersLoadStage === "preview"
      ? words.quick_preview
      : insidersLoadStage === "enriching"
        ? words.extended_analysis_in
        : insidersRefreshing
          ? words.refreshing_in_the
          : null;

  function activateTab(
    nextTab: MainTab,
  ): void {
    setTab(nextTab);
  }

  function submitTicker(
    event: FormEvent<HTMLFormElement>,
  ): void {
    event.preventDefault();
    setActiveTicker(
      insiderInput
        .trim()
        .toUpperCase(),
    );
  }

  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <div>
          <span
            className={styles.eyebrow}
          >
            {words.primary_markets_governance}
          </span>
          <h1>
            {words.ipos_insider_transactions}
          </h1>
          <p>
            {words.canadian_new_listings}
          </p>
        </div>

        <div
          className={
            styles.heroMetrics
          }
        >
          <div>
            <strong>
              {tab === "insiders" && !ipo.generated_at ? "—" : ipoCount(ipo.summary.companies)}
            </strong>
            <span>
              {words.company_listings_and}
            </span>
          </div>
          <div>
            <strong>
              {insidersLoadStage === "idle" ? "—" : insidersAwaitingFirstResult
                ? "…"
                : insiderCoverageUnavailable
                  ? words.unavailable_1
                  : insiders.summary
                      .transactions}
            </strong>
            <span>
              {words.transactions_detected}
            </span>
          </div>
        </div>
      </section>

      <nav
        className={styles.mainTabs}
        aria-label={words.ipo_and_insider}
      >
        <button
          type="button"
          aria-pressed={tab === "ipo"}
          className={
            tab === "ipo"
              ? styles.mainTabActive
              : styles.mainTab
          }
          onClick={() =>
            activateTab("ipo")
          }
        >
          <span>IPO</span>
          <small>
            {words.listings_and_pipeline}
          </small>
        </button>

        <button
          type="button"
          aria-pressed={tab === "insiders"}
          className={
            tab === "insiders"
              ? styles.mainTabActive
              : styles.mainTab
          }
          onClick={() =>
            activateTab("insiders")
          }
        >
          <span>{t("Initiés", "Insiders")}</span>
          <small>
            {words.purchases_sales_and}
          </small>
        </button>
      </nav>

      {tab === "ipo" ? (
        <>
          <section className={styles.metricGrid}>
            {metric(t("Événements", "Events"), ipoCount(ipo.summary.total))}
            {metric("Canada", ipoCount(ipo.summary.canada))}
            {metric(words.united_states, ipoCount(ipo.summary.united_states))}
            {metric(words.new_listings, ipoCount(ipo.summary.newly_listed))}
            {metric(words.regulatory_filings, ipoCount(ipo.summary.regulatory_filings))}
          </section>

          <section
            className={styles.filters}
          >
            <label
              className={
                styles.search
              }
            >
              <span
                aria-hidden="true"
              >
                ⌕
              </span>
              <input
                value={ipoQuery}
                onChange={(event) =>
                  setIpoQuery(
                    event.target
                      .value,
                  )
                }
                placeholder={words.company_symbol_exchange}
                aria-label={words.search_the_ipo}
              />
            </label>

            <label
              className={
                styles.selectField
              }
            >
              <span>{t("PAYS", "COUNTRY")}</span>
              <select
                value={ipoCountry}
                onChange={(event) =>
                  setIpoCountry(
                    event.target
                      .value as IpoCountryFilter,
                  )
                }
              >
                <option value="all">
                  {words.canada_united_states}
                </option>
                <option value="Canada">
                  Canada
                </option>
                <option value="États-Unis">
                  {words.united_states}
                </option>
              </select>
            </label>

            <label
              className={
                styles.selectField
              }
            >
              <span>TYPE</span>
              <select
                value={ipoType}
                onChange={(event) =>
                  setIpoType(
                    event.target
                      .value as IpoTypeFilter,
                  )
                }
              >
                <option value="company">
                  {words.companies_only}
                </option>
                <option value="all">
                  {words.all_instruments}
                </option>
                <option value="etf">
                  ETF
                </option>
                <option value="cdr">
                  CDR
                </option>
                <option value="fund">
                  {t("Fonds", "Funds")}
                </option>
                <option value="other">
                  {t("Autres", "Other")}
                </option>
              </select>
            </label>
          </section>

          {ipoPartial && ipo.items.length > 0 && (
            <div className={styles.warning} role="status">
              {words.partial_list_check}
            </div>
          )}
          {ipoError ? (
            <div role="alert"
              className={
                styles.warning
              }
            >
              <span>
                {ipoError} {ipo.items.length > 0 && words.the_latest_loaded}
              </span>
              <button
                type="button"
                onClick={() =>
                  void loadIpo({
                    forceRefresh: true,
                  })
                }
              >
                {words.try_again}
              </button>
            </div>
          ) : null}

          <section
            className={
              styles.sectionPanel
            }
          >
            <header
              className={
                styles.panelHeader
              }
            >
              <div>
                <span
                  className={
                    styles.eyebrow
                  }
                >
                  {words.ipo_radar}
                </span>
                <h2>
                  {words.new_listings_and}
                </h2>
              </div>
              <p role="status">
                {ipoLoading
                  ? words.updating
                  : t(`${filteredIpos.length} événements affichés`, `${filteredIpos.length} events shown`)}
              </p>
            </header>

            {filteredIpos.length ? (
              <div
                className={
                  styles.ipoGrid
                }
              >
                {filteredIpos.map(
                  (item) => (
                    <article
                      className={
                        styles.ipoCard
                      }
                      key={item.id}
                    >
                      <div
                        className={
                          styles.cardTop
                        }
                      >
                        <span
                          className={
                            styles.symbol
                          }
                        >
                          {item.symbol ||
                            t("N/D", "N/A")}
                        </span>
                        <span
                          className={
                            item.status ===
                            "Cotée"
                              ? styles.statusListed
                              : styles.statusFiled
                          }
                        >
                          {t(item.status, IPO_STATUS_EN[item.status])}
                        </span>
                      </div>

                      <h3>
                        {item.company}
                      </h3>

                      <div
                        className={
                          styles.cardMeta
                        }
                      >
                        <span>
                          {item.country === "États-Unis" ? words.united_states : item.country}
                        </span>
                        <span>
                          {t(item.exchange, item.exchange.replace("à confirmer", "to be confirmed"))}
                        </span>
                        <span>
                          {
                            language === "fr" ? item.instrument_label : ({ Société: "Company", Fonds: "Fund", Autre: "Other" } as Record<string, string>)[item.instrument_label] ?? item.instrument_label
                          }
                        </span>
                      </div>

                      <div
                        className={
                          styles.eventLine
                        }
                      >
                        <span>
                          {
                            language === "fr" ? item.event_type : item.event_type.startsWith("Dépôt réglementaire") ? item.event_type.replace("Dépôt réglementaire", "Regulatory filing") : item.event_type === "Nouvelle inscription" ? "New listing" : item.event_type
                          }
                        </span>
                        <strong>
                          {formatDate(
                            item.country === "Canada" ? item.event_date?.slice(0, 10) ?? null : item.event_date,
                            language,
                          )}
                        </strong>
                      </div>

                      <div
                        className={
                          item.offer_price_status ===
                          "not_published"
                            ? `${styles.priceBlock} ${styles.priceUnavailable}`
                            : styles.priceBlock
                        }
                      >
                        <span>
                          {ipoPriceCaption(item, language)}
                        </span>
                        <strong>
                          {formatIpoPrice(item, language)}
                        </strong>
                        <small>
                          {item.offer_price_status ===
                          "not_published"
                            ? words.the_prospectus_does
                            : item.offer_price_status ===
                                "range"
                              ? words.the_final_price
                              : words.price_extracted_from}
                        </small>
                      </div>

                      <div
                        className={
                          styles.confidence
                        }
                      >
                        <span>
                          {words.data_confidence}
                        </span>
                        <strong>
                          {
                            item.confidence_score
                          }
                          /100
                        </strong>
                        <i>
                          <em
                            style={{
                              width: `${item.confidence_score}%`,
                            }}
                          />
                        </i>
                      </div>

                      <div
                        className={
                          styles.cardActions
                        }
                      >
                        {item.focus_available &&
                        item.symbol ? (
                          <button
                            type="button"
                            onClick={() =>
                              router.push(
                                `/focus/${encodeURIComponent(
                                  item.symbol,
                                )}`,
                              )
                            }
                          >
                            {words.open_focus}
                          </button>
                        ) : (
                          <span>
                            {words.pipeline_to_be}
                          </span>
                        )}

                        <a
                          href={
                            item.price_source_url ??
                            item.source_url
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {words.official_source}
                        </a>
                      </div>
                    </article>
                  ),
                )}
              </div>
            ) : (
              <div role="status"
                className={
                  styles.empty
                }
              >
                {ipoLoading ? words.loading
                  : ipoUnavailable ? words.ipo_sources_unavailable_2
                  : words.no_event_matches}
              </div>
            )}
          </section>

          {sourcePanel}
        </>
      ) : (
        <>
          <section className={styles.metricGrid}>
            {metric("Transactions", count(summary.transactions))}
            {metric(t("Achats", "Purchases"), count(summary.buys), styles.positive)}
            {metric(t("Ventes", "Sales"), count(summary.sells), styles.negative)}
            {metric(words.purchase_ratio, count(summary.buys + summary.sells ? summary.buy_ratio_percent.toFixed(0) + " %" : "—"))}
            {metric(words.estimated_net_flow, money("net"), !summary.net_value_currency || !summary.net_value ? styles.neutral : summary.net_value > 0 ? styles.positive : styles.negative)}
          </section>

          <section
            className={
              styles.insiderControls
            }
          >
            <form
              className={
                styles.tickerForm
              }
              onSubmit={submitTicker}
            >
              <label>
                <span>
                  {words.security_analysis}
                </span>
                <input
                  value={insiderInput}
                  onChange={(event) =>
                    setInsiderInput(
                      event.target
                        .value,
                    )
                  }
                  placeholder="Ex. RY, SHOP, AAPL"
                />
              </label>
              <button type="submit">
                {t("Analyser", "Analyze")}
              </button>
              {activeTicker ? (
                <button
                  type="button"
                  className={
                    styles.secondaryButton
                  }
                  onClick={() => {
                    setActiveTicker("");
                    setInsiderInput("");
                  }}
                >
                  {words.back_to_radar}
                </button>
              ) : null}
            </form>

            <label
              className={
                styles.selectField
              }
            >
              <span>{t("MARCHÉ", "MARKET")}</span>
              <select
                value={insiderMarket}
                onChange={(event) => {
                  setInsiderMarket(
                    event.target
                      .value as InsiderMarket,
                  );
                  setActiveTicker("");
                  setInsiderInput("");
                }}
              >
                <option value="canada">
                  Canada
                </option>
                <option value="us">
                  {words.united_states_sec}
                </option>
              </select>
            </label>

            <label
              className={
                styles.selectField
              }
            >
              <span>{t("PÉRIODE", "PERIOD")}</span>
              <select
                value={insiderDays}
                onChange={(event) => {
                  setInsiderDays(
                    Number(
                      event.target
                        .value,
                    ),
                  );
                }}
              >
                <option value={30}>
                  {t("30 jours", "30 days")}
                </option>
                <option value={90}>
                  {t("90 jours", "90 days")}
                </option>
                <option value={180}>
                  {t("180 jours", "180 days")}
                </option>
                <option value={365}>
                  {t("1 an", "1 year")}
                </option>
              </select>
            </label>

            <label
              className={
                styles.selectField
              }
            >
              <span>TRANSACTION</span>
              <select
                value={insiderType}
                onChange={(event) =>
                  setInsiderType(
                    event.target
                      .value as InsiderTypeFilter,
                  )
                }
              >
                <option value="all">
                  {t("Toutes", "All")}
                </option>
                <option value="buy">
                  {t("Achats", "Purchases")}
                </option>
                <option value="sell">
                  {t("Ventes", "Sales")}
                </option>
                <option value="grant">
                  {words.grants}
                </option>
                <option value="exercise">
                  {words.exercises}
                </option>
                <option value="tax">{words.tax_withholding}</option>
                <option value="other">{t("Autres", "Other")}</option>
              </select>
            </label>
          </section>

          {insiders.trades.length > 0 && (yahooUsed || insiders.message ||
              (!summary.net_value_currency && summary.buys + summary.sells > 0)) && (
            <div role="status" className={styles.coverage}>
              {yahooUsed && <span>{words.fallback_source_yahoo}</span>}
              {insiders.message && <span>{t(insiders.message, "Coverage is partial or includes cached observations.")}</span>}
              {!insiders.summary.net_value_currency && insiders.summary.buys + insiders.summary.sells > 0 &&
                <span>{words.no_total_for}</span>}
            </div>
          )}
          {insidersError ? (
            <div role="alert"
              className={
                styles.warning
              }
            >
              <span>
                {insidersError}
              </span>
              <button
                type="button"
                onClick={() =>
                  void loadInsiders({
                    forceRefresh: true,
                  })
                }
              >
                {words.try_again}
              </button>
            </div>
          ) : null}

          {insiderProgressLabel ? (
            <div
              className={
                styles.collectionProgress
              }
              role="status"
              aria-live="polite"
            >
              <span
                className={
                  styles.collectionSpinner
                }
                aria-hidden="true"
              />
              <div>
                <strong>
                  {insiderProgressLabel}
                </strong>
                <small>
                  {words.loading_available_results}
                </small>
              </div>
            </div>
          ) : null}

          <section
            className={
              styles.sectionPanel
            }
          >
            <header
              className={
                styles.panelHeader
              }
            >
              <div>
                <span
                  className={
                    styles.eyebrow
                  }
                >
                  {words.insider_radar}
                </span>
                <h2>
                  {activeTicker
                    ? t(`Transactions de ${activeTicker}`, `${activeTicker} transactions`)
                    : t(`Mouvements récents — ${insiders.market}`, `Recent activity — ${insiders.market === "Canada" ? "Canada" : "United States"}`)}
                </h2>
              </div>
              <p role="status">
                {insidersLoading
                  ? words.analysis_in_progress
                  : insiderCoverageUnavailable ? words.collection_unavailable
                  : t(`${filteredTrades.length} transactions · ${insiders.scanned_symbols} titres ou dépôts sondés`, `${filteredTrades.length} transactions · ${insiders.scanned_symbols} securities or filings scanned`)}
              </p>
            </header>

            {insiders.trades.length < insiders.summary.transactions && (
              <p className={styles.coverage}>{pick(language,
                `Filtre appliqué aux ${insiders.trades.length} opérations les plus récentes sur ${insiders.summary.transactions}. Les indicateurs couvrent toutes les opérations recensées.`,
                `Filtering the latest ${insiders.trades.length} of ${insiders.summary.transactions} transactions. Metrics cover all recorded transactions.`)}</p>
            )}
            {filteredTrades.length ? (
              <div role="region" tabIndex={0} aria-label={words.insider_transactions}
                className={
                  styles.tradeTable
                }
              >
                <div
                  className={
                    styles.tradeHeader
                  }
                >
                  <span>
                    {words.security_and_insider}
                  </span>
                  <span>{words.transaction}</span>
                  <span>{t("Actions", "Shares")}</span>
                  <span>{t("Prix", "Price")}</span>
                  <span>{t("Valeur", "Value")}</span>
                  <span>{t("Date", "Date")}</span>
                  <span>{t("Vérifier", "Verify")}</span>
                </div>

                {filteredTrades.map(
                  (trade) => (
                    <div className={styles.tradeEntry} key={trade.id}>
                      <div className={styles.tradeRow}>
                      <button
                        type="button"
                        className={
                          styles.tradeIdentity
                        }
                        onClick={() =>
                          router.push(
                            `/focus/${encodeURIComponent(
                              trade.ticker,
                            )}`,
                          )
                        }
                      >
                        <span
                          className={
                            styles.symbol
                          }
                        >
                          {trade.ticker ||
                            t("N/D", "N/A")}
                        </span>
                        <span>
                          <strong>
                            {
                              trade.insider_name
                            }
                          </strong>
                          <small>
                            {trade.company}
                            {trade.role
                              ? ` · ${trade.role}`
                              : ""}
                          </small>
                        </span>
                      </button>

                      <span
                        className={tradeClass(
                          trade.transaction_type,
                        )}
                      >
                        <strong>
                          {
                            t(trade.transaction_label, TRADE_LABEL_EN[trade.transaction_label] ?? trade.transaction_label)
                          }
                        </strong>
                        <small>
                          {trade.transaction_code ||
                            trade.ownership ||
                            t("Déclaration", "Filing")}
                        </small>
                      </span>

                      <span>
                        {formatNumber(
                          trade.shares,
                          language,
                        )}
                      </span>
                      <span>
                        <strong>{formatMoney(
                          trade.price,
                          language,
                          trade.price_currency,
                          false,
                        )}</strong>
                        <small>
                          {insiderPriceLabel(trade.price_type, language)}
                          {trade.currency_source === "source"
                            ? ` · ${words.source_filing}`
                            : trade.currency_source === "verified"
                              ? ` · ${words.verified_currency}`
                              : !trade.price_currency
                                ? ` · ${words.currency_to_confirm}`
                                : trade.currency_source === "inferred"
                                  ? ` · ${words.inferred_currency}`
                                  : ""}
                        </small>
                      </span>
                      <span
                        className={tradeClass(
                          trade.transaction_type,
                        )}
                      >
                        {formatMoney(
                          trade.value,
                          language,
                          trade.value_currency,
                        )}
                        {trade.unusual ? (
                          <small
                            className={
                              styles.unusual
                            }
                          >
                            {words.unusual}
                          </small>
                        ) : null}
                      </span>
                      <span>
                        {formatDate(
                          trade.trade_date,
                          language,
                        )}
                      </span>
                      <span
                        className={
                          styles.verificationLinks
                        }
                      >
                        <a
                          href={
                            trade.source_url
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("Donnée ↗", "Data ↗")}
                        </a>
                        <a
                          href={
                            trade.official_verification_url
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {words.official}
                        </a>
                      </span>
                      </div>
                      <details className={styles.tradeDetails}>
                        <summary>{words.transaction_details}</summary>
                        <dl>
                          <div><dt>{t("Donnée", "Data")}</dt><dd>{t(trade.source_name, trade.source_name.replace("source secondaire", "secondary source"))}</dd></div>
                          <div><dt>{words.official_verification}</dt><dd>{trade.regulatory_source_name ?? (trade.market === "Canada" ? "SEDI" : "SEC EDGAR")}</dd></div>
                          <div><dt>{words.transaction_code}</dt><dd>{trade.transaction_code || t("N/D", "N/A")}</dd></div>
                          <div><dt>{words.classification}</dt><dd>{classificationSourceLabel(trade.classification_source, language)}</dd></div>
                          <div><dt>{t("Type", "Type")}</dt><dd>{insiderPriceLabel(trade.price_type, language)}</dd></div>
                          <div><dt>{words.reported_price}</dt><dd>{formatMoney(trade.price, language, trade.price_currency, false)}</dd></div>
                          <div><dt>{words.market_range_that}</dt><dd>{trade.market_price_ranges?.length
                            ? trade.market_price_ranges.map((item) => `${item.listing}: ${item.low.toFixed(2)}–${item.high.toFixed(2)} ${item.currency}`).join(" · ")
                            : words.unavailable_1}</dd></div>
                          <div><dt>{t("Statut", "Status")}</dt><dd>{(language === "fr" && trade.price_validation_detail) || validationLabel(trade.price_validation, language)}</dd></div>
                        </dl>
                      </details>
                    </div>
                  ),
                )}
              </div>
            ) : insidersAwaitingFirstResult ? (
              <div
                className={
                  styles.loadingRows
                }
                aria-hidden="true"
              >
                {Array.from({
                  length: 4,
                }).map((_, index) => (
                  <span key={index} />
                ))}
              </div>
            ) : (
              <div role="status"
                className={
                  styles.empty
                }
              >
                <strong>
                  {insiderCoverageUnavailable
                    ? words.automated_coverage_unavailable
                    : words.no_transaction_observed}
                </strong>
                <p>
                  {insiderCoverageUnavailable
                    ? t(insiders.message ?? "Les fournisseurs automatisés sont indisponibles.", "Automated providers are unavailable.")
                    : t(insiders.trades.length ? "Aucune opération pour ce filtre." : insiders.message ?? "Aucune opération sur la période.", "No matching transaction in available data.")}
                </p>
                <div
                  className={
                    styles.emptyActions
                  }
                >
                  <button
                    type="button"
                    disabled={insidersLoading}
                    onClick={() =>
                      void loadInsiders({
                        forceRefresh: true,
                      })
                    }
                  >
                    {words.restart_collection}
                  </button>
                  {insiderMarket ===
                  "canada" ? (
                    <a
                      href="https://www.sedi.ca/sedi/SVTReportsAccessController?locale=fr_CA&menukey=15.03.00"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {words.verify_in_sedi}
                    </a>
                  ) : (
                    <a
                      href="https://www.sec.gov/search-filings"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {words.verify_in_edgar}
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>

          <section className={styles.flowPanel}>
            {metric(words.estimated_purchases, money("buy"), styles.positive)}
            {metric(words.estimated_sales, money("sell"), styles.negative)}
            {metric(words.grants_and_exercises, count(summary.grants_and_exercises))}
            {metric(words.unusual_transactions, count(summary.unusual_transactions))}
          </section>

          {sourcePanel}

          <footer
            className={
              styles.methodFooter
            }
          >
            {words.canada_marketbeat_or}
          </footer>
        </>
      )}
    </main>
  );
}
