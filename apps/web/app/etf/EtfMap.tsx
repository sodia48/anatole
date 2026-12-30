"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  EtfHeatmap,
  type EtfHeatmapItem,
  type HeatmapCopy,
} from "../../components/etf/EtfHeatmap";
import { getEtfDirectory } from "../../lib/api";
import { usePreferences } from "../../components/providers/PreferencesProvider";
import { localeFor, pick } from "../../lib/i18n";

import styles from "./page.module.css";

type RawObject = Record<string, unknown>;

type DirectoryState = {
  items: EtfHeatmapItem[];
  generatedAt: string | null;
  refreshAfterSeconds: number;
};

const EMPTY_DIRECTORY: DirectoryState = {
  items: [],
  generatedAt: null,
  refreshAfterSeconds: 15,
};

const ETF_DIRECTORY_CACHE_KEY =
  "anatole:etf-directory:v4";
const ETF_DIRECTORY_CACHE_TTL_MS =
  12 * 60 * 60 * 1000;

function hasUsableQuote(
  item: EtfHeatmapItem,
): boolean {
  return (
    item.price > 0 &&
    item.source.trim().toLowerCase() !==
      "unavailable"
  );
}

function mergeDirectory(
  current: DirectoryState,
  incoming: DirectoryState,
): DirectoryState {
  if (incoming.items.length === 0) {
    return current.items.length
      ? {
          ...current,
          generatedAt:
            incoming.generatedAt ??
            current.generatedAt,
          refreshAfterSeconds:
            incoming.refreshAfterSeconds,
        }
      : incoming;
  }

  const previousByTicker = new Map(
    current.items.map((item) => [
      item.ticker,
      item,
    ]),
  );

  const mergedItems = incoming.items.map(
    (item) => {
      const previous =
        previousByTicker.get(
          item.ticker,
        );

      if (
        hasUsableQuote(item) ||
        !previous ||
        !hasUsableQuote(previous)
      ) {
        return item;
      }

      /*
       * Une réponse partielle ne doit jamais effacer une cotation déjà
       * valide. Les métadonnées éditoriales restent celles du nouvel
       * instantané, tandis que la dernière cotation fiable est conservée.
       */
      return {
        ...item,
        price: previous.price,
        changePercent:
          previous.changePercent,
        missingChange: previous.missingChange,
        volume: previous.volume,
        currency: previous.currency,
        delayed: true,
        source: previous.source,
      };
    },
  );

  const incomingTickers = new Set(
    mergedItems.map(
      (item) => item.ticker,
    ),
  );

  for (const previous of current.items) {
    if (
      !incomingTickers.has(
        previous.ticker,
      )
    ) {
      mergedItems.push(previous);
    }
  }

  return {
    items: mergedItems,
    generatedAt:
      incoming.generatedAt ??
      current.generatedAt,
    refreshAfterSeconds:
      incoming.refreshAfterSeconds,
  };
}

function readCachedDirectory():
  | DirectoryState
  | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw =
      window.localStorage.getItem(
        ETF_DIRECTORY_CACHE_KEY,
      );

    if (!raw) return null;

    const parsed = JSON.parse(raw) as {
      savedAt?: number;
      directory?: DirectoryState;
    };

    if (
      !parsed.savedAt ||
      !parsed.directory ||
      Date.now() - parsed.savedAt >
        ETF_DIRECTORY_CACHE_TTL_MS
    ) {
      return null;
    }

    if (
      !Array.isArray(
        parsed.directory.items,
      )
    ) {
      return null;
    }

    return {
      ...parsed.directory,
      items: parsed.directory.items.filter(x=>x && typeof x === "object")
        .map(item=>normalizeItem({...item})).filter(item=>item.ticker),
    };
  } catch {
    return null;
  }
}

function writeCachedDirectory(
  directory: DirectoryState,
): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      ETF_DIRECTORY_CACHE_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        directory,
      }),
    );
  } catch {
    // Le cache navigateur est une amélioration facultative.
  }
}

function stringValue(
  item: RawObject,
  keys: string[],
  fallback = "",
): string {
  for (const key of keys) {
    const value = item[key];

    if (
      typeof value === "string" &&
      value.trim()
    ) {
      return value.trim();
    }
  }

  return fallback;
}

function numberValue(
  item: RawObject,
  keys: string[],
  fallback = 0,
): number {
  for (const key of keys) {
    const value = item[key];

    if (
      typeof value === "number" &&
      Number.isFinite(value)
    ) {
      return value;
    }

    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return fallback;
}

function booleanValue(
  item: RawObject,
  key: string,
  fallback = true,
): boolean {
  const value = item[key];

  return typeof value === "boolean"
    ? value
    : fallback;
}

function normalizeItem(
  item: RawObject,
): EtfHeatmapItem {
  const ticker = stringValue(
    item,
    ["ticker", "symbol"],
  ).toUpperCase();

  const change=numberValue(item, ["change_percent","changePercent"], NaN);
  return {
    ticker,
    name: stringValue(
      item,
      ["name"],
      ticker,
    ),
    provider: stringValue(
      item,
      ["provider", "issuer"],
      "Autre",
    ),
    sector: stringValue(
      item,
      ["category", "sector"],
      "Autres expositions",
    ),
    exposure: stringValue(
      item,
      ["exposure", "description"],
      "Exposition diversifiée",
    ),
    region: stringValue(
      item,
      ["region"],
      "Canada / Global",
    ),
    price: Math.max(0, numberValue(item, ["price"])),
    changePercent: Number.isFinite(change) ? change : 0,
    missingChange: item.missingChange===true || !Number.isFinite(change),
    volume: Math.max(0, numberValue(item, ["volume"])),
    currency: stringValue(item, ["currency"]).toUpperCase(),
    delayed: booleanValue(
      item,
      "delayed",
      true,
    ),
    source: stringValue(
      item,
      ["source"],
      "unavailable",
    ),
  };
}

function normalizeSnapshot(
  value: unknown,
): DirectoryState {
  const raw =
    value &&
    typeof value === "object"
      ? (value as RawObject)
      : {};

  const sourceItems =
    Array.isArray(raw.items)
      ? raw.items
      : Array.isArray(raw.etfs)
        ? raw.etfs
        : [];

  const items = sourceItems
    .filter(
      (item): item is RawObject =>
        Boolean(item) &&
        typeof item === "object",
    )
    .map(normalizeItem)
    .filter((item) => item.ticker);

  return {
    items,
    generatedAt:
      typeof raw.generated_at ===
      "string"
        ? raw.generated_at
        : null,
    refreshAfterSeconds: Math.max(
      15,
      numberValue(
        raw,
        ["refresh_after_seconds"],
      ) || 15,
    ),
  };
}

export default function EtfMap({labels,copy}:{
  labels:Record<string,string>;
  copy:HeatmapCopy & Record<"mapTitle"|"loading"|"delayed"|"placeholder"|"find"|"sector"|"sectors"|"provider"|"all"|"last"|"sync"|"pending",string>;
}) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const requestRef =
    useRef<AbortController | null>(
      null,
    );
  const [directory, setDirectory] =
    useState<DirectoryState>(
      EMPTY_DIRECTORY,
    );
  const [loading, setLoading] =
    useState(true);
  const [error, setError] =
    useState<string | null>(null);

  const [query, setQuery] =
    useState("");
  const [
    selectedSector,
    setSelectedSector,
  ] = useState("Tous");
  const [
    selectedProvider,
    setSelectedProvider,
  ] = useState("Tous");

  const loadDirectory =
    useCallback(async () => {
      requestRef.current?.abort();

      const controller =
        new AbortController();
      requestRef.current = controller;

      try {
        const snapshot =
          await getEtfDirectory(
            controller.signal,
          );
        const normalized =
          normalizeSnapshot(snapshot);

        if (controller.signal.aborted) {
          return;
        }

        setDirectory((current) => {
          const merged =
            mergeDirectory(
              current,
              normalized,
            );

          writeCachedDirectory(merged);
          return merged;
        });
        setError(null);
      } catch {
        if (
          controller.signal.aborted
        ) {
          return;
        }

        setError(
          pick(language, "Le répertoire ETF est temporairement indisponible.", "The ETF directory is temporarily unavailable."),
        );
      } finally {
        if (
          requestRef.current ===
          controller
        ) {
          setLoading(false);
        }
      }
    }, [language]);

  useEffect(() => {
    const cached =
      readCachedDirectory();

    const timer = window.setTimeout(() => {
      if (cached?.items.length) {
        setDirectory(cached);
        setLoading(false);
      }
      void loadDirectory();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      requestRef.current?.abort();
    };
  }, [loadDirectory]);

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) {
        void loadDirectory();
      }
    };

    const interval =
      window.setInterval(
        refresh,
        directory.refreshAfterSeconds *
          1000,
      );

    document.addEventListener(
      "visibilitychange",
      refresh,
    );

    return () => {
      window.clearInterval(interval);
      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
    };
  }, [
    directory.refreshAfterSeconds,
    loadDirectory,
  ]);

  const [sectors, providers] = useMemo(() => {
    const choices = (key:"sector"|"provider") =>
      [...new Set(directory.items.map(item=>item[key]))].sort((a,b)=>a.localeCompare(b,"fr"));
    return [choices("sector"), choices("provider")];
  }, [directory.items]);

  const filteredItems = useMemo(() => {
    const needle = query
      .trim()
      .toLocaleLowerCase("fr");

    return directory.items.filter(
      (item) => {
        if (
          selectedSector !== "Tous" &&
          item.sector !==
            selectedSector
        ) {
          return false;
        }

        if (
          selectedProvider !==
            "Tous" &&
          item.provider !==
            selectedProvider
        ) {
          return false;
        }

        if (!needle) {
          return true;
        }

        return [
          item.ticker,
          item.name,
          item.provider,
          item.sector,
          item.exposure,
          item.region,
        ].some((value) =>
          value
            .toLocaleLowerCase("fr")
            .includes(needle),
        );
      },
    );
  }, [
    directory.items,
    query,
    selectedProvider,
    selectedSector,
  ]);

  return (
    <section className={styles.map}>
      <div className={styles.liveBar}>
        <h2>{copy.mapTitle}</h2>
        <span>{loading && !directory.items.length ? copy.loading :
          copy.delayed}
          {" · "}{directory.refreshAfterSeconds} s
        </span>
      </div>

      <section
        className={styles.filters}
      >
        <label
          className={styles.search}
        >
          <span aria-hidden="true">
            ⌕
          </span>
          <input
            value={query}
            onChange={(event) =>
              setQuery(
                event.target.value,
              )
            }
            placeholder={copy.placeholder}
            aria-label={copy.find}
          />
        </label>

        <label
          className={
            styles.selectField
          }
        >
          <span>{copy.sector}</span>
          <select
            value={selectedSector}
            onChange={(event) =>
              setSelectedSector(
                event.target.value,
              )
            }
          >
            <option value="Tous">
              {copy.sectors}
            </option>
            {sectors.map(
              (sector) => (
                <option
                  key={sector}
                  value={sector}
                >
                  {sector}
                </option>
              ),
            )}
          </select>
        </label>

        <label
          className={
            styles.selectField
          }
        >
          <span>{copy.provider}</span>
          <select
            value={
              selectedProvider
            }
            onChange={(event) =>
              setSelectedProvider(
                event.target.value,
              )
            }
          >
            <option value="Tous">
              {copy.all}
            </option>
            {providers.map(
              (provider) => (
                <option
                  key={provider}
                  value={provider}
                >
                  {provider}
                </option>
              ),
            )}
          </select>
        </label>
      </section>

      {error ? (
        <div
          className={
            styles.errorBanner
          }
        >
          {error} {filteredItems.length > 0 && copy.last}
        </div>
      ) : null}

      <EtfHeatmap labels={labels} copy={copy}
        items={filteredItems}
      />

      <footer
        className={styles.footer}
      >
        {copy.sync}{" "}
        {directory.generatedAt
          ? new Intl.DateTimeFormat(
              localeFor(language),
              {
                dateStyle: "medium",
                timeStyle: "medium",
              },
            ).format(
              new Date(
                directory.generatedAt,
              ),
            )
          : copy.pending}
        .
      </footer>
    </section>
  );
}
