"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { pairOptions } from "@anatole/shared/options-chain";
import type { OptionContract } from "@/lib/options-api";
import { useOptionsText } from "./OptionsCopyProvider";


type Props = {
  contracts: OptionContract[];
  underlying: number | null;
  stale: boolean;
  language: "fr" | "en";
  display: (value: number | null | undefined, digits?: number) => string;
  onAddStrategy: (contract: OptionContract) => void;
};

const CHAIN_PREFERENCES_KEY = "anatole.options.chain.v1";
const FILTER_KEYS = ["volume", "oi", "spread", "deltaMin", "deltaMax", "ivMin", "ivMax", "moneyness", "availability", "freshness"];

function saveChainPreferences(advanced: boolean, filters: Record<string, string>) {
  try { window.localStorage.setItem(CHAIN_PREFERENCES_KEY, JSON.stringify({ advanced, filters })); } catch { /* Storage can be unavailable. */ }
}

export function PremiumChain({ contracts, underlying, stale, language, display, onAddStrategy }: Props) {
  const t = useOptionsText(language);
  const [advanced, setAdvanced] = useState(false);
  const [selected, setSelected] = useState<OptionContract | null>(null);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const preferencesChanged = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
    if (preferencesChanged.current) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(CHAIN_PREFERENCES_KEY) ?? "null") as { advanced?: unknown; filters?: unknown } | null;
      if (!saved || typeof saved !== "object") return;
      if (typeof saved.advanced === "boolean") setAdvanced(saved.advanced);
      if (saved.filters && typeof saved.filters === "object" && !Array.isArray(saved.filters)) {
        const restored: Record<string, string> = {};
        for (const [key, value] of Object.entries(saved.filters)) {
          if (FILTER_KEYS.includes(key) && typeof value === "string" && value.length <= 32) restored[key] = value;
        }
        if (!["all", "atm", "itm", "otm"].includes(restored.moneyness ?? "all")) delete restored.moneyness;
        if (!["all", "quoted", "missing"].includes(restored.availability ?? "all")) delete restored.availability;
        if (!["all", "fresh", "delayed"].includes(restored.freshness ?? "all")) delete restored.freshness;
        setFilters(restored);
      }
    } catch { /* Invalid or unavailable storage leaves defaults. */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const changeFilter = (key: string, value: string) => {
    preferencesChanged.current = true;
    const next = { ...filters, [key]: value };
    setFilters(next);
    setPage(0);
    saveChainPreferences(advanced, next);
  };
  const { moneyness = "all", freshness = "all", availability = "all" } = filters;
  const nearest = underlying != null && underlying > 0 && contracts.length
    ? Math.min(...contracts.map((item) => Math.abs(item.strike - underlying))) : null;

  const rows = useMemo(() => pairOptions(contracts.filter((item) => {
    const compare = (actual: number | null, target: string | undefined, minimum: boolean) =>
      !target || (actual != null && Number.isFinite(actual) &&
        (minimum ? actual >= Number(target) : actual <= Number(target)));
    const spread = item.bid != null && item.ask != null && item.bid > 0 && item.ask >= item.bid ? item.ask - item.bid : null;
    if (availability === "quoted" && spread == null) return false;
    if (availability === "missing" && spread != null) return false;
    if (!compare(item.volume, filters.volume, true) || !compare(item.open_interest, filters.oi, true) ||
      !compare(spread, filters.spread, false) || !compare(item.delta, filters.deltaMin, true) ||
      !compare(item.delta, filters.deltaMax, false) || !compare(item.implied_volatility, filters.ivMin, true) ||
      !compare(item.implied_volatility, filters.ivMax, false)) return false;
    if (freshness === "fresh" && (stale || item.delayed)) return false;
    if (freshness === "delayed" && !stale && !item.delayed) return false;
    if (moneyness !== "all") {
      if (underlying == null || underlying <= 0) return false;
      const itm = item.side === "call" ? underlying > item.strike : underlying < item.strike;
      const otm = item.side === "call" ? underlying < item.strike : underlying > item.strike;
      if (moneyness === "itm" && !itm) return false;
      if (moneyness === "otm" && !otm) return false;
      if (moneyness === "atm" && Math.abs(item.strike - underlying) !== nearest) return false;
    }
    return true;
  })), [contracts, filters, moneyness, freshness, availability, stale, underlying, nearest]);
  const pageSize = 40;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const fields = [
    [t("screener_012"), "volume"],
    ["OI minimum", "oi"],
    [t("chain1"), "spread"],
    ["Delta min", "deltaMin"], ["Delta max", "deltaMax"],
    ["IV min (%)", "ivMin"], ["IV max (%)", "ivMax"],
  ] as const;
  const selectFields = [
    ["Moneyness", "moneyness", [["atm", "ATM"], ["itm", "ITM"], ["otm", "OTM"]]],
    [t("chain2"), "availability", [["quoted", "Bid / Ask"], ["missing", t("chain3")]]],
    [t("chain4"), "freshness", [["fresh", t("chain5")], ["delayed", t("chain6")]]],
  ] as const;
  const optionButton = (item: OptionContract | undefined) => item ? (
    <button type="button" className={`op-quote ${item.in_the_money ? "op-inMoney" : ""}`} onClick={() => setSelected(item)} aria-pressed={selected === item}
      aria-label={`${item.side.toUpperCase()} ${display(item.strike)} · ${item.expiration ?? "N/D"} · ${item.symbol}`}>
      <span>Bid {display(item.bid)} · Ask {display(item.ask)}</span>
      <span>{item.market === "commodities" ? t("chain7") : "Last"} {display(item.last)} · Vol {display(item.volume, 0)} · OI {display(item.open_interest, 0)}</span>
      <span>IV {display(item.implied_volatility, 1)} % · Δ {display(item.delta, 3)}</span>
      {item.in_the_money != null ? <span>{underlying === item.strike ? "ATM" : item.in_the_money ? "ITM" : "OTM"}</span> : null}
      {advanced ? <span>Γ {display(item.gamma, 4)} · Θ {display(item.theta, 3)} · Vega {display(item.vega, 3)}</span> : null}
    </button>
  ) : <span aria-label={t("chain8")}>—</span>;
  const detail = selected && contracts.includes(selected) ? selected : null;

  return <div className={"op-chain"} role="region" aria-label={t("chain9")}>
    <div className={"op-toolbar"}>
      <button type="button" onClick={() => { preferencesChanged.current = true; setAdvanced(!advanced); saveChainPreferences(!advanced, filters); }} aria-pressed={advanced}>
        {advanced ? t("chain10") : t("chain11")}
      </button>
      <details><summary>{t("chain12")}</summary>
        <div className={"op-filters"}>
          {fields.map(([label, key]) => <label key={key}>{label}
            <input type="number" step="any" value={filters[key] ?? ""} onChange={(event) => changeFilter(key, event.target.value)} />
          </label>)}
          {selectFields.map(([label, key, options]) => <label key={key}>{label}
            <select value={filters[key] ?? "all"} onChange={(event) => changeFilter(key, event.target.value)}>
              <option value="all">{t("client_035")}</option>
              {options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>)}
        </div>
      </details>
    </div>
    <div className="op-chainLayout"><div className="op-chainTable">
    {rows.length ? <div className={"op-rows"} tabIndex={0} aria-label={t("chain13")}>
      <div className={"op-head"}><span>CALLS</span><span>STRIKE</span><span>PUTS</span></div>
      {pageRows.map((row) => <article className={"op-row"} key={row.key}>
        <div className={"op-side"}><strong>CALL</strong>{optionButton(row.call)}</div>
        <div className={"op-strike"}><strong>{display(row.strike)}</strong>
          {nearest != null && Math.abs(row.strike - (underlying ?? 0)) === nearest ? <span>ATM</span> : null}
          <small>{row.expiry ?? "N/D"}{row.contract ? ` · ${row.contract}` : ""}</small>
        </div>
        <div className={"op-side"}><strong>PUT</strong>{optionButton(row.put)}</div>
      </article>)}
    </div> : <p>{t("screener_034")}</p>}
    {rows.length ? <div className="op-pagination"><button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>{t("screener_032")}</button><span>{safePage + 1} / {pageCount} · {rows.length} {t("chain14")}</span><button type="button" disabled={safePage + 1 >= pageCount} onClick={() => setPage(safePage + 1)}>{t("screener_033")}</button></div> : null}
    </div>
    {detail ? <aside className={"op-detail"} aria-label={t("screener_035")}>
      <button type="button" onClick={() => setSelected(null)}>{t("screener_036")}</button>
      <strong>{detail.symbol} · {detail.side.toUpperCase()} · {display(detail.strike)}</strong>
      <p>{t("client_036")}: {detail.expiration ?? t("na")} · {detail.source}
        {detail.delayed || stale ? ` · ${t("strategy_016")}` : ""}</p>
      <p>Bid {display(detail.bid)} · Ask {display(detail.ask)} · IV {display(detail.implied_volatility, 1)} % · Δ {display(detail.delta, 3)} · Γ {display(detail.gamma, 4)} · Θ {display(detail.theta, 3)} · Vega {display(detail.vega, 3)}</p>
      <button type="button" onClick={() => onAddStrategy(detail)}>{t("screener_038")}</button>
    </aside> : null}</div>
  </div>;
}
