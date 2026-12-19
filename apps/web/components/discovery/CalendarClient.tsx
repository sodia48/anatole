"use client";

import {
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  CalendarDays,
  ExternalLink,
  Search,
  TrendingUp,
} from "@/components/layout/AppIcons";

import {
  usePreferences,
} from "@/components/providers/PreferencesProvider";
import {
  localizeCategory,
  localizeFeedDetail,
  localizeImportance,
  localizeSource,
  localeFor,
  pick,
} from "@/lib/i18n";
import {
  getCalendarSnapshot,
} from "@/lib/api";
import type {
  CalendarSnapshot,
} from "@/lib/types";
import {
  getProvincialCalendarSnapshot,
  isProvinceRegion,
  type ProvincialMacroSnapshot,
} from "@/lib/provincial-macro";
import {
  REGION_CODES,
  matchesRegion,
  regionLabel,
  regionSummary,
  type RegionCode,
} from "@/lib/regions";

import { EarningsCalendarPanel } from "./EarningsCalendarPanel";
import styles from "./CalendarClient.module.css";

type CalendarDisplayEvent = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  importance: string;
  startsAt: string;
  source: string;
  url: string | null;
  region: string;
  currency: string | null;
  timeIsEstimated: boolean;
};

export function CalendarClient() {
  const { preferences, hydrated } =
    usePreferences();
  const language =
    preferences.language;

  const dayFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(
        localeFor(language),
        {
          weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone:
            "America/Toronto",
        },
      ),
    [language],
  );

  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(
        localeFor(language),
        {
          hour: "2-digit",
          minute: "2-digit",
          timeZone:
            "America/Toronto",
        },
      ),
    [language],
  );

  const [nationalSnapshots, setNationalSnapshots] =
    useState<Partial<Record<typeof language, CalendarSnapshot>>>({});
  const data = nationalSnapshots[language] ?? null;
  const [provincialSnapshots, setProvincialSnapshots] =
    useState<Record<string, ProvincialMacroSnapshot>>({});
  const [error, setError] =
    useState<string | null>(null);
  const [query, setQuery] =
    useState("");
  const [importance, setImportance] =
    useState("Toutes");
  const [category, setCategory] =
    useState("Toutes");
  const [region, setRegion] =
    useState<RegionCode>("ALL");
  const [calendarSection, setCalendarSection] =
    useState<"economic" | "earnings">("economic");
  const province = isProvinceRegion(region) ? region : null;
  const provinceMode = province !== null;
  const provincialKey = `${province}:${language}`;
  const provincialData = provinceMode
    ? provincialSnapshots[provincialKey] ?? null
    : null;

  useEffect(() => {
    // Wait for the stored language before starting a shared request.
    if (!hydrated || calendarSection !== "economic") return;
    let active = true;
    let controller =
      new AbortController();
    let timer: number | undefined;

    const schedule = (seconds: number) => {
      if (!active) return;
      timer = window.setTimeout(() => {
        if (document.hidden) {
          schedule(90);
          return;
        }
        void load();
      }, Math.max(30, seconds) * 1_000);
    };

    queueMicrotask(() => {
      if (!active) return;
      setError(null);
    });

    const load = async () => {
      controller.abort();
      controller =
        new AbortController();
      let refreshAfter = 90;

      try {
        const snapshot = province
          ? await getProvincialCalendarSnapshot(
              province,
              language,
              controller.signal,
            )
          : await getCalendarSnapshot(
              language,
              controller.signal,
            );

        if (
          active &&
          !controller.signal.aborted
        ) {
          // A local fallback can win the network race. Pick up the fresh
          // response while it is still in the shared 60-second memory cache.
          refreshAfter = !provinceMode && "stale" in snapshot && snapshot.stale
            ? 30
            : snapshot.refresh_after_seconds;
          if (provinceMode) {
            setProvincialSnapshots((current) => ({
              ...current,
              [provincialKey]: snapshot as ProvincialMacroSnapshot,
            }));
          } else {
            setNationalSnapshots((current) => ({
              ...current,
              [language]: snapshot as CalendarSnapshot,
            }));
          }
          setError(null);
        }
      } catch {
        if (
          active &&
          !controller.signal.aborted
        ) {
          setError(
            pick(
              language,
              provinceMode
                ? "Le calendrier économique provincial est temporairement indisponible. Anatole n’invente aucune date et réessaiera automatiquement."
                : "Le calendrier officiel est temporairement indisponible. Une nouvelle tentative sera faite automatiquement.",
              provinceMode
                ? "The provincial economic calendar is temporarily unavailable. Anatole does not invent dates and will retry automatically."
                : "The official calendar is temporarily unavailable. Anatole will retry automatically.",
            ),
          );
        }
      } finally {
        schedule(refreshAfter);
      }
    };

    void load();

    return () => {
      active = false;
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [calendarSection, hydrated, language, province, provinceMode, provincialKey]);

  const events = useMemo<CalendarDisplayEvent[]>(() => {
    if (provinceMode) {
      return (provincialData?.upcoming_events ?? []).map(
        (item) => ({
          id: item.id,
          title: item.title,
          description: item.description,
          category: item.category,
          importance: item.importance,
          startsAt: item.starts_at,
          source: item.source,
          url: item.source_url,
          region: item.province,
          currency: null,
          timeIsEstimated:
            item.time_is_estimated,
        }),
      );
    }

    return (data?.events ?? [])
      .filter((item) =>
        matchesRegion(
          item.regions,
          region,
        ),
      )
      .map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description,
        category: item.category,
        importance: item.importance,
        startsAt: item.starts_at,
        source: item.source,
        url: item.url,
        region: regionSummary(
          item.regions,
          language,
        ),
        currency: item.currency,
        timeIsEstimated: false,
      }));
  }, [
    data,
    language,
    provinceMode,
    provincialData,
    region,
  ]);

  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          events.map(
            (item) => item.category,
          ),
        ),
      ).sort(),
    [events],
  );

  const filtered = useMemo(() => {
    const normalized =
      query.trim().toLowerCase();

    return (
      events
    ).filter((item) => {
      return (
        (!normalized ||
          `${item.title} ${item.description ?? ""} ${localizeSource(item.source, language)}`
            .toLowerCase().includes(normalized)) &&
        (importance === "Toutes" ||
          item.importance ===
            importance) &&
        (category === "Toutes" ||
          item.category ===
            category)
      );
    });
  }, [
    category,
    events,
    importance,
    language,
    query,
  ]);

  const grouped = useMemo(() => {
    const map =
      new Map<
        string,
        typeof filtered
      >();

    for (const event of filtered) {
      const key =
        dayFormatter.format(
          new Date(
            event.startsAt,
          ),
        );

      map.set(key, [
        ...(map.get(key) ?? []),
        event,
      ]);
    }

    return Array.from(
      map.entries(),
    );
  }, [
    dayFormatter,
    filtered,
  ]);

  const activeData = provinceMode
    ? provincialData
    : data;
  const sourceStatuses = provinceMode
    ? (provincialData?.sources ?? []).map(
        (item) => ({
          key: item.key,
          label: item.label,
          status: item.status,
          detail: item.detail,
        }),
      )
    : (data?.source_statuses ?? []).map((item) => {
        const bank = /^(Banque du Canada|Bank of Canada)/.test(item.source);
        const updated = item.last_success_at || (item.status === "ok" && data?.generated_at);
        return {
          key: item.source,
          label: item.source,
          status: item.status === "ok" ? data?.stale ? "stale" : "available" : item.status,
          detail: item.detail,
          official: bank ? (/^https:\/\/www\.ban(kofcanada|queducanada)\.ca\//.test(item.source_url || "")
            ? item.source_url : pick(language, "https://www.banqueducanada.ca/medias/evenements-a-venir/", "https://www.bankofcanada.ca/press/upcoming-events/")) : null,
          updated: updated && Number.isFinite(Date.parse(updated))
            ? new Date(updated).toLocaleString(localeFor(language), {timeZone:"America/Toronto", dateStyle:"medium", timeStyle:"short"}) : null,
        };
      });

  const sectionTabs = (
    <nav className={styles.sectionTabs} aria-label={pick(language, "Sections du calendrier", "Calendar sections")}>
      <button type="button" aria-pressed={calendarSection === "economic"} onClick={() => setCalendarSection("economic")}>
        <CalendarDays size={15} />
        {pick(language, "Économie", "Economy")}
      </button>
      <button type="button" aria-pressed={calendarSection === "earnings"} onClick={() => setCalendarSection("earnings")}>
        <TrendingUp size={15} />
        {pick(language, "Résultats Canada", "Canadian earnings")}
      </button>
    </nav>
  );

  if (calendarSection === "earnings") {
    return (
      <div className="discovery-page">
        {sectionTabs}
        <EarningsCalendarPanel language={language} />
      </div>
    );
  }

  if (!activeData && !error) {
    return (
      <div className="discovery-page">
        {sectionTabs}
        <section className="panel discovery-loading">
          <span className="live-dot" />
          <div>
            <h1>{pick(language, "Préparation du calendrier", "Preparing calendar")}</h1>
            <p>{pick(language, "Synchronisation des dates nationales et des indicateurs offrant une lecture provinciale.", "Synchronizing national dates and indicators with provincial coverage.")}</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="discovery-page">
      {sectionTabs}
      <header className="panel discovery-hero">
        <div>
          <span className="eyebrow">
            {pick(
              language,
              "CALENDRIER OFFICIEL",
              "OFFICIAL CALENDAR",
            )}
          </span>
          <h1>
            {pick(
              language,
              "Événements économiques",
              "Economic events",
            )}
          </h1>
          <p>
            {pick(
              language,
              provinceMode
                ? `Diffusions économiques essentielles visant directement ${provincialData?.province ?? region}, sources provinciales officielles en priorité.`
                : "Dates futures des principaux indicateurs canadiens, avec une lecture par province lorsque les données régionales sont publiées.",
              provinceMode
                ? `Essential economic releases for ${provincialData?.province ?? region}, prioritizing official provincial sources.`
                : "Upcoming Canadian economic indicators, with province-level coverage when regional data are published.",
            )}
          </p>
        </div>

        <div className="discovery-score">
          <CalendarDays size={20} />
          <strong>
            {filtered.length}
          </strong>
          <span>
            {pick(
              language,
              "événements futurs",
              "upcoming events",
            )}
          </span>
          <small>
            {pick(
              language,
              provinceMode
                ? `${provincialData?.province ?? region} · mode province-first`
                : "Canada + 10 provinces · heure de Toronto",
              provinceMode
                ? `${provincialData?.province ?? region} · province-first mode`
                : "Canada + 10 provinces · Toronto time",
            )}
          </small>
        </div>
      </header>

      {error ? (
        <div className="cockpit-warning">
          {error}
        </div>
      ) : null}

      {provincialData?.message ? (
        <div className="cockpit-warning">
          {provincialData.message}
        </div>
      ) : null}

      <section className="source-status-grid">
        {sourceStatuses.map(
          (item) => (
            <article
              className={`panel source-status source-${item.status === "stale" ? pick(language,"Dernières données conservées","Last saved schedule") : item.status === "available" ? "ok" : "unavailable"}`}
              key={item.key}
            >
              <span>
                {item.status === "stale" ? pick(language,"Dernières données conservées","Last saved schedule") : item.status === "available"
                  ? pick(
                      language,
                      "Disponible",
                      "Available",
                    )
                  : item.status === "partial"
                    ? pick(
                        language,
                        "Partielle",
                        "Partial",
                      )
                    : pick(
                      language,
                      "Indisponible",
                      "Unavailable",
                    )}
              </span>
              <strong>
                {localizeSource(
                  item.label,
                  language,
                )}
              </strong>
              <small>
                {localizeFeedDetail(
                  item.detail,
                  language,
                )}
              </small>
              {"updated" in item && item.updated && <small>{pick(language,"Mis à jour","Updated")} · {item.updated} {pick(language,"HE","ET")}</small>}
              {"official" in item && item.official && <a href={item.official} target="_blank" rel="noopener noreferrer">
                {pick(language,"Calendrier adapté · source officielle gratuite","Adapted schedule · free official source")} ↗
              </a>}
            </article>
          ),
        )}
      </section>

      <section className="panel filter-bar">
        <label className="filter-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) =>
              setQuery(
                event.target.value,
              )
            }
            placeholder={pick(
              language,
              "CPI, emploi, PIB, taux…",
              "CPI, jobs, GDP, rates…",
            )}
          />
        </label>

        <label>
          <span>
            {pick(
              language,
              "Région",
              "Region",
            )}
          </span>
          <select
            value={region}
            onChange={(event) =>
              setRegion(
                event.target.value as RegionCode,
              )
            }
          >
            {REGION_CODES.map((code) => (
              <option
                key={code}
                value={code}
              >
                {regionLabel(
                  code,
                  language,
                )}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span>
            {pick(
              language,
              "Importance",
              "Importance",
            )}
          </span>
          <select
            value={importance}
            onChange={(event) =>
              setImportance(
                event.target.value,
              )
            }
          >
            <option value="Toutes">
              {pick(
                language,
                "Toutes",
                "All",
              )}
            </option>
            <option value="Très élevée">
              {pick(
                language,
                "Très élevée",
                "Very high",
              )}
            </option>
            <option value="Élevée">
              {pick(
                language,
                "Élevée",
                "High",
              )}
            </option>
            <option value="Moyenne">
              {pick(
                language,
                "Moyenne",
                "Medium",
              )}
            </option>
            <option value="Faible">
              {pick(
                language,
                "Faible",
                "Low",
              )}
            </option>
          </select>
        </label>

        <label>
          <span>
            {pick(
              language,
              "Catégorie",
              "Category",
            )}
          </span>
          <select
            value={category}
            onChange={(event) =>
              setCategory(
                event.target.value,
              )
            }
          >
            <option value="Toutes">
              {pick(
                language,
                "Toutes",
                "All",
              )}
            </option>
            {categories.map((item) => (
              <option
                key={item}
                value={item}
              >
                {localizeCategory(
                  item,
                  language,
                )}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="calendar-groups">
        {grouped.map(
          ([day, events]) => (
            <div
              className="calendar-day"
              key={day}
            >
              <h2>{day}</h2>

              <div className="calendar-events">
                {events.map((event) => (
                  <article
                    className="panel calendar-event"
                    key={event.id}
                  >
                    <time>
                      {event.timeIsEstimated
                        ? pick(
                            language,
                            "Heure non publiée",
                            "Time not published",
                          )
                        : timeFormatter.format(
                            new Date(
                              event.startsAt,
                            ),
                          )}
                    </time>

                    <span
                      className={`importance importance-${event.importance
                        .toLowerCase()
                        .replaceAll(
                          " ",
                          "-",
                        )}`}
                    >
                      {localizeImportance(
                        event.importance,
                        language,
                      )}
                    </span>

                    <div>
                      <strong>
                        {event.title}
                      </strong>
                      <small>
                        {event.region}{" "}
                        ·{" "}
                        {localizeCategory(
                          event.category,
                          language,
                        )}{" "}
                        ·{" "}
                        {localizeSource(
                          event.source,
                          language,
                        )}{" "}
                        {event.currency
                          ? ` · ${event.currency}`
                          : ""}
                      </small>

                      {event.description ? (
                        <p>
                          {
                            event.description
                          }
                        </p>
                      ) : null}
                    </div>

                    {event.url ? (
                      <a
                        href={event.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={pick(
                          language,
                          "Ouvrir la source officielle",
                          "Open official source",
                        )}
                      >
                        <ExternalLink
                          size={17}
                        />
                      </a>
                    ) : null}
                  </article>
                ))}
              </div>
            </div>
          ),
        )}

        {!grouped.length ? (
          <div className="panel empty-filter">
            <CalendarDays size={24} />
            <strong>
              {pick(
                language,
                "Aucun événement ne correspond aux filtres.",
                "No event matches the filters.",
              )}
            </strong>
          </div>
        ) : null}
      </section>
    </div>
  );
}
