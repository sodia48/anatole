"use client";

import Link from "next/link";
import {
  type ChangeEvent,
  type CSSProperties,
  useEffect,
  useMemo,
  useState,
} from "react";

import { fundNumber } from "@/app/etf/fund-number";
import styles from "./EtfHeatmap.module.css";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

export type EtfHeatmapItem = {
  ticker: string;
  name: string;
  provider: string;
  sector: string;
  exposure: string;
  region: string;
  price: number;
  changePercent: number;
  missingChange?: boolean;
  volume: number;
  currency: string;
  delayed: boolean;
  source: string;
};

type GroupingMode =
  | "sector"
  | "provider"
  | "direction";

type Group = {
  key: string;
  label: string;
  items: EtfHeatmapItem[];
  weight: number;
  changePercent: number;
  quotedCount: number;
};

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type WeightedItem<T> = {
  item: T;
  weight: number;
};

type PositionedItem<T> = {
  item: T;
  rect: Rect;
};

type Viewport = {
  width: number;
  height: number;
};

const DESKTOP_VIEWPORT: Viewport = {
  width: 1200,
  height: 690,
};

const MOBILE_VIEWPORT: Viewport = {
  width: 760,
  height: 1150,
};

const MIN_WEIGHT = 0.65;

const GROUPING_LABELS: Record<GroupingMode, readonly [string, string]> = {
  sector: ["Par secteur", "By sector"],
  provider: ["Par fournisseur", "By provider"],
  direction: ["Hausses / baisses", "Gainers / decliners"],
};

function clamp(
  value: number,
  minimum: number,
  maximum: number,
): number {
  return Math.min(
    Math.max(value, minimum),
    maximum,
  );
}

function liquidityWeight(
  item: EtfHeatmapItem,
): number {
  if (item.volume <= 0) {
    return MIN_WEIGHT;
  }

  return Math.max(
    1 + Math.log10(item.volume + 1),
    MIN_WEIGHT,
  );
}

function weightedChange(
  items: EtfHeatmapItem[],
): number {
  const quoted = items.filter(
    (item) => item.price > 0,
  );

  if (quoted.length === 0) {
    return 0;
  }

  const totalWeight = quoted.reduce(
    (total, item) =>
      total + liquidityWeight(item),
    0,
  );

  if (totalWeight <= 0) {
    return 0;
  }

  return (
    quoted.reduce(
      (total, item) =>
        total +
        item.changePercent *
          liquidityWeight(item),
      0,
    ) / totalWeight
  );
}

function createGroup(
  key: string,
  label: string,
  items: EtfHeatmapItem[],
): Group {
  const sorted = [...items].sort(
    (left, right) =>
      liquidityWeight(right) -
      liquidityWeight(left),
  );

  return {
    key,
    label,
    items: sorted,
    weight: sorted.reduce(
      (total, item) =>
        total + liquidityWeight(item),
      0,
    ),
    changePercent:
      weightedChange(sorted),
    quotedCount: sorted.filter(
      (item) => item.price > 0,
    ).length,
  };
}

function buildGroups(
  items: EtfHeatmapItem[],
  mode: GroupingMode,
  language: AnatoleLanguage,
): Group[] {
  if (mode === "direction") {
    const definitions = [
      {
        key: "gainers",
        label: pick(language, "Hausses", "Gainers"),
        items: items.filter(
          (item) =>
            item.price > 0 &&
            item.changePercent > 0.005,
        ),
      },
      {
        key: "unchanged",
        label:
          pick(language, "Inchangés / sans cotation", "Unchanged / unquoted"),
        items: items.filter(
          (item) =>
            item.price <= 0 ||
            (item.changePercent >=
              -0.005 &&
              item.changePercent <=
                0.005),
        ),
      },
      {
        key: "losers",
        label: pick(language, "Baisses", "Decliners"),
        items: items.filter(
          (item) =>
            item.price > 0 &&
            item.changePercent < -0.005,
        ),
      },
    ];

    return definitions
      .filter(
        (definition) =>
          definition.items.length > 0,
      )
      .map((definition) =>
        createGroup(
          definition.key,
          definition.label,
          definition.items,
        ),
      );
  }

  const grouped = new Map<
    string,
    EtfHeatmapItem[]
  >();

  for (const item of items) {
    const key =
      mode === "provider"
        ? item.provider
        : item.sector;
    const current =
      grouped.get(key) ?? [];

    current.push(item);
    grouped.set(key, current);
  }

  return [...grouped.entries()]
    .map(([key, groupItems]) =>
      createGroup(
        key,
        key,
        groupItems,
      ),
    )
    .sort(
      (left, right) =>
        right.weight - left.weight,
    );
}

function binaryTreemap<T>(
  items: WeightedItem<T>[],
  rect: Rect,
): PositionedItem<T>[] {
  if (
    items.length === 0 ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return [];
  }

  if (items.length === 1) {
    return [
      {
        item: items[0].item,
        rect,
      },
    ];
  }

  const sorted = [...items].sort(
    (left, right) =>
      right.weight - left.weight,
  );
  const totalWeight = sorted.reduce(
    (total, entry) =>
      total +
      Math.max(entry.weight, 0.001),
    0,
  );

  let firstWeight = 0;
  let splitIndex = 1;
  let bestDistance =
    Number.POSITIVE_INFINITY;

  for (
    let index = 1;
    index < sorted.length;
    index += 1
  ) {
    firstWeight += Math.max(
      sorted[index - 1].weight,
      0.001,
    );

    const distance = Math.abs(
      totalWeight / 2 - firstWeight,
    );

    if (distance < bestDistance) {
      bestDistance = distance;
      splitIndex = index;
    }
  }

  const first = sorted.slice(
    0,
    splitIndex,
  );
  const second = sorted.slice(
    splitIndex,
  );
  const firstTotal = first.reduce(
    (total, entry) =>
      total +
      Math.max(entry.weight, 0.001),
    0,
  );
  const ratio = clamp(
    totalWeight > 0
      ? firstTotal / totalWeight
      : 0.5,
    0.025,
    0.975,
  );

  if (rect.width >= rect.height) {
    const firstWidth =
      rect.width * ratio;

    return [
      ...binaryTreemap(first, {
        x: rect.x,
        y: rect.y,
        width: firstWidth,
        height: rect.height,
      }),
      ...binaryTreemap(second, {
        x: rect.x + firstWidth,
        y: rect.y,
        width:
          rect.width - firstWidth,
        height: rect.height,
      }),
    ];
  }

  const firstHeight =
    rect.height * ratio;

  return [
    ...binaryTreemap(first, {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: firstHeight,
    }),
    ...binaryTreemap(second, {
      x: rect.x,
      y: rect.y + firstHeight,
      width: rect.width,
      height:
        rect.height - firstHeight,
    }),
  ];
}

function tileColor(item: EtfHeatmapItem): CSSProperties {
  const state = item.price <= 0 || item.missingChange ? "missing" : item.changePercent > .005 ? "up" : item.changePercent < -.005 ? "down" : "flat";
  return {
    "--intensity": clamp(Math.abs(item.changePercent) / 5, .16, 1),
    background: `var(--heat-${state})`,
  } as CSSProperties;
}

function detailLevel(
  rect: Rect,
  viewport: Viewport,
): 0 | 1 | 2 | 3 {
  const widthRatio =
    rect.width / viewport.width;
  const heightRatio =
    rect.height / viewport.height;
  const areaRatio =
    widthRatio * heightRatio;

  if (
    widthRatio < 0.035 ||
    heightRatio < 0.022
  ) {
    return 0;
  }

  if (
    widthRatio < 0.07 ||
    heightRatio < 0.04 ||
    areaRatio < 0.003
  ) {
    return 1;
  }

  if (
    widthRatio < 0.13 ||
    heightRatio < 0.075 ||
    areaRatio < 0.008
  ) {
    return 2;
  }

  return 3;
}

function percent(
  value: number,
  total: number,
): string {
  if (total <= 0) {
    return "0%";
  }

  return `${(
    (value / total) * 100
  ).toFixed(5)}%`;
}

function useTreemapViewport(): Viewport {
  const [viewport, setViewport] =
    useState<Viewport>(
      DESKTOP_VIEWPORT,
    );

  useEffect(() => {
    const media = window.matchMedia(
      "(max-width: 820px)",
    );

    const update = () => {
      setViewport(
        media.matches
          ? MOBILE_VIEWPORT
          : DESKTOP_VIEWPORT,
      );
    };

    update();

    if (media.addEventListener) {
      media.addEventListener(
        "change",
        update,
      );

      return () =>
        media.removeEventListener(
          "change",
          update,
        );
    }

    media.addListener(update);

    return () =>
      media.removeListener(update);
  }, []);

  return viewport;
}

export type HeatmapCopy = Record<"eyebrow"|"etfs"|"empty"|"legend"|"group"|"groupLabel"|"full"|"expand"|"exact"|"noCurrency"|"awaiting"|"lag",string>;

export function EtfHeatmap({
  items, labels, copy,
}: {
  copy: HeatmapCopy;
  labels: Record<string,string>;
  items: EtfHeatmapItem[];
}) {
  const shortGroupLabel = (label:string) => labels[label] ?? label;
  const { preferences } = usePreferences();
  const language = preferences.language;
  const locale = localeFor(language);
  const change = (n:number, exact:boolean) =>
    (n > 0 && (exact || n >= .005) ? "+" : "") + fundNumber(n,locale,exact) + "%";
  const unknown = fundNumber(null,locale);
  const covered = (group: Group) => group.quotedCount > 0 && !group.items.some(i => i.price>0 && i.missingChange);
  const formatGroupChange = (group: Group, exact=false) => covered(group) ? change(group.changePercent,exact) : unknown;
  const formatItemChange = (item: EtfHeatmapItem, exact=false) => item.price > 0 && !item.missingChange && Number.isFinite(item.changePercent)
    ? change(item.changePercent,exact) : unknown;
  const formatPrice = (item: EtfHeatmapItem, exact=false) => item.price > 0
    ? fundNumber(item.price,locale,exact)+" "+(item.currency || copy.noCurrency)
    : copy.awaiting;
  const precise = (item:EtfHeatmapItem) =>
    [item.ticker,item.name,formatItemChange(item,true),formatPrice(item,true),...(item.delayed?[copy.lag]:[])].join(", ");
  const tileLink = (item:EtfHeatmapItem) => {
    const label=precise(item);
    return {
      href:"/etf/"+encodeURIComponent(item.ticker),
      "aria-label":label,
      title:label+" · "+item.provider+" · "+item.sector,
    };
  };
  const [grouping, setGrouping] =
    useState<GroupingMode>("sector");
  const [expandedGroup, setExpandedGroup] =
    useState<string | null>(null);
  const viewport =
    useTreemapViewport();

  const groups = useMemo(
    () =>
      buildGroups(
        items,
        grouping,
        language,
      ),
    [grouping, language, items],
  );

  const visibleGroups = useMemo(() => {
    if (!expandedGroup) {
      return groups;
    }

    return groups.filter(
      (group) =>
        group.key === expandedGroup,
    );
  }, [expandedGroup, groups]);

  const positionedGroups = useMemo(() => {
    const outerPadding = 4;
    const gap = 3;
    const groupLayout = binaryTreemap(
      visibleGroups.map((group) => ({
        item: group,
        weight: group.weight,
      })),
      {
        x: outerPadding,
        y: outerPadding,
        width:
          viewport.width -
          outerPadding * 2,
        height:
          viewport.height -
          outerPadding * 2,
      },
    );

    return groupLayout.map(
      ({ item: group, rect }) => {
        const groupRect = {
          x: rect.x + gap / 2,
          y: rect.y + gap / 2,
          width: Math.max(
            rect.width - gap,
            0,
          ),
          height: Math.max(
            rect.height - gap,
            0,
          ),
        };
        const headerHeight = clamp(
          groupRect.height * 0.15,
          viewport === MOBILE_VIEWPORT
            ? 24
            : 26,
          40,
        );
        const bodyRect = {
          x: groupRect.x + 3,
          y:
            groupRect.y +
            headerHeight +
            2,
          width: Math.max(
            groupRect.width - 6,
            0,
          ),
          height: Math.max(
            groupRect.height -
              headerHeight -
              5,
            0,
          ),
        };
        const tileLayout = binaryTreemap(
          group.items.map((item) => ({
            item,
            weight:
              liquidityWeight(item),
          })),
          bodyRect,
        );

        return {
          group,
          rect: groupRect,
          headerHeight,
          tiles: tileLayout.map(
            ({ item, rect: tileRect }) => ({
              item,
              rect: {
                x: tileRect.x + 1.5,
                y: tileRect.y + 1.5,
                width: Math.max(
                  tileRect.width - 3,
                  0,
                ),
                height: Math.max(
                  tileRect.height - 3,
                  0,
                ),
              },
            }),
          ),
        };
      },
    );
  }, [viewport, visibleGroups]);

  if (items.length === 0) {
    return (
      <section
        className={`panel ${styles.panel}`}
      >
        <div className={styles.heading}>
          <div>
            <span className="eyebrow">
              {copy.eyebrow}
            </span>
            <h2>{copy.etfs}</h2>
          </div>
        </div>
        <p className={styles.empty}>
          {copy.empty}
        </p>
      </section>
    );
  }

  return (
    <section
      className={`panel ${styles.panel}`}
    >
      <div className={styles.heading}>
        <div>
          <span className="eyebrow">
            {copy.eyebrow}
          </span>
          <h2>{copy.etfs}</h2>
          <p>
            {items.length} {copy.legend}
          </p>
        </div>

        <div className={styles.controls}>
          <label
            className={styles.selectLabel}
          >
            <span>{copy.group}</span>
            <select
              aria-label={copy.groupLabel}
              value={grouping}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                setExpandedGroup(null);
                setGrouping(event.target.value as GroupingMode);
              }}
            >
              {Object.entries(
                GROUPING_LABELS,
              ).map(([value, label]) => (
                <option
                  value={value}
                  key={value}
                >
                  {pick(language, label[0], label[1])}
                </option>
              ))}
            </select>
          </label>

          {expandedGroup ? (
            <button
              type="button"
              className={styles.resetButton}
              onClick={() =>
                setExpandedGroup(null)
              }
            >
              {copy.full}
            </button>
          ) : (
            <span className={styles.hint}>
              {copy.expand}
            </span>
          )}
        </div>
      </div>

      <details className={styles.exact}>
        <summary>{copy.exact}</summary>
        <div role="region" aria-label={copy.exact} tabIndex={0}>
          {visibleGroups.map(group=><section key={group.key}>
            <strong>{shortGroupLabel(group.label)} · {formatGroupChange(group,true)}</strong>
            <div>{group.items.map(precise).join("\n")}</div>
          </section>)}
        </div>
      </details>

      <div
        className={styles.mobileMap}
        aria-label={pick(language, `Carte mobile de ${items.length} ETF avec leurs variations`, `Mobile map of ${items.length} ETFs and their changes`)}
      >
        {visibleGroups.map((group) => (
          <section
            className={styles.mobileGroup}
            key={`mobile-${group.key}`}
          >
            <button
              type="button"
              className={styles.mobileGroupHeader}
              onClick={() =>
                setExpandedGroup((current) =>
                  current === group.key ? null : group.key,
                )
              }
              aria-pressed={expandedGroup === group.key}
            >
              <span>
                <strong>{shortGroupLabel(group.label)}</strong>
                <small>{group.items.length} ETF</small>
              </span>
              <b
                className={
                  !covered(group) ? undefined : group.changePercent >= 0
                    ? styles.groupPositive
                    : styles.groupNegative
                }
              >
                {formatGroupChange(group)}
              </b>
            </button>

            <div className={styles.mobileTileGrid}>
              {group.items.map((item) => {
                return (
                  <Link
                    {...tileLink(item)}
                    className={styles.mobileTile}
                    data-quoted={item.price > 0 ? "true" : "false"}
                    style={tileColor(item)}
                    key={`mobile-${group.key}-${item.ticker}`}
                  >
                    <span>{item.ticker}</span>
                    <strong>{formatItemChange(item)}</strong>
                    <small>{formatPrice(item)}</small>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <div
        className={styles.treemap}
        aria-label={pick(language, `Carte de ${items.length} ETF canadiens`, `Map of ${items.length} Canadian ETFs`)}
        data-layout-ready="true"
      >
        {positionedGroups.map(
          ({
            group,
            rect,
            headerHeight,
            tiles,
          }) => {
            const compactHeader =
              rect.width /
                viewport.width <
                0.16 ||
              rect.height /
                viewport.height <
                0.075;

            const groupStyle = {
              left: percent(
                rect.x,
                viewport.width,
              ),
              top: percent(
                rect.y,
                viewport.height,
              ),
              width: percent(
                rect.width,
                viewport.width,
              ),
              height: percent(
                rect.height,
                viewport.height,
              ),
            } as CSSProperties;

            return (
              <article
                className={styles.group}
                data-compact={
                  compactHeader
                    ? "true"
                    : "false"
                }
                key={group.key}
                style={groupStyle}
              >
                <button
                  type="button"
                  className={
                    styles.groupHeader
                  }
                  style={{
                    height: percent(
                      headerHeight,
                      rect.height,
                    ),
                    minHeight: 0,
                  }}
                  onClick={() =>
                    setExpandedGroup(
                      (current) =>
                        current === group.key
                          ? null
                          : group.key,
                    )
                  }
                  aria-pressed={
                    expandedGroup ===
                    group.key
                  }
                >
                  <strong>
                    {shortGroupLabel(
                      group.label,
                    )}
                  </strong>
                  <span
                    className={
                      !covered(group) ? undefined : group.changePercent >= 0
                        ? styles.groupPositive
                        : styles.groupNegative
                    }
                  >
                    {formatGroupChange(group)}
                  </span>
                </button>

                {tiles.map(
                  ({ item, rect: tileRect }) => {
                    const detail =
                      detailLevel(
                        tileRect,
                        viewport,
                      );
                    const relativeX =
                      tileRect.x - rect.x;
                    const relativeY =
                      tileRect.y - rect.y;
                    const relativeStyle = {
                      left: percent(
                        relativeX,
                        rect.width,
                      ),
                      top: percent(
                        relativeY,
                        rect.height,
                      ),
                      width: percent(
                        tileRect.width,
                        rect.width,
                      ),
                      height: percent(
                        tileRect.height,
                        rect.height,
                      ),
                      ...tileColor(item),
                    } as CSSProperties;

                    if (detail === 0) {
                      const showMicroChange =
                        tileRect.width >= 30 &&
                        tileRect.height >= 22;

                      return (
                        <Link
                          {...tileLink(item)}
                          className={
                            styles.microTile
                          }
                          style={relativeStyle}
                          key={item.ticker}
                        >
                          <span
                            className={
                              styles.microSymbol
                            }
                          >
                            {item.ticker}
                          </span>
                          {showMicroChange ? (
                            <small
                              className={
                                styles.microChange
                              }
                            >
                              {formatItemChange(
                                item,
                              )}
                            </small>
                          ) : null}
                        </Link>
                      );
                    }

                    return (
                      <Link
                        {...tileLink(item)}
                        className={styles.tile}
                        data-detail={detail}
                        style={relativeStyle}
                        key={item.ticker}
                      >
                        <span
                          className={
                            styles.tileSymbol
                          }
                        >
                          {item.ticker}
                        </span>

                        {detail >= 1 ? (
                          <strong>
                            {formatItemChange(
                              item,
                            )}
                          </strong>
                        ) : null}

                        {detail >= 3 ? (
                          <>
                            <small>
                              {formatPrice(item)}
                            </small>
                            <span
                              className={
                                styles.tileName
                              }
                            >
                              {item.name}
                            </span>
                          </>
                        ) : null}

                        {item.delayed &&
                        detail >= 3 ? (
                          <span
                            className={
                              styles.delayed
                            }
                          >
                            {copy.lag}
                          </span>
                        ) : null}
                      </Link>
                    );
                  },
                )}
              </article>
            );
          },
        )}
      </div>
    </section>
  );
}
