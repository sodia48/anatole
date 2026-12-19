"use client";

import { useEffect, useState } from "react";
import styles from "./Markets.module.css";

type Security = {
  issuer: string; ticker: string; exchanges: string[]; isin?: string; source: string;
};
type Position = {
  cik: string; manager: string; cusip: string; issuer: string; filed_at: string; source: string;
  security?: Security; shares: number; share_change: number; status: string; comparable: boolean;
  security_class: string; put_call: string; amount_type: string; value: number;
};
type Disclosure = {
  kind: string; manager: string; observed: string; weight: number; shares?: number;
  change?: number; source: string; security: Security;
};
type Result = { periods: string[]; period: string; results: Position[]; more: boolean; disclosures: Disclosure[] };
type Props = { language: "fr" | "en"; managers: { cik: string; name: string }[] };

export default function Markets({ language, managers }: Props) {
  const t = (fr: string, en: string) => language === "fr" ? fr : en;
  const n = (value: number) => value.toLocaleString(language === "fr" ? "fr-CA" : "en-CA");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ key: string; result?: Result }>({ key: "-" });
  const params = new URLSearchParams({ ...filters, offset: String(offset) }).toString();
  const loading = params !== data.key;
  const result = data.result;
  const update = (key: string, value: string) => {
    const next = { ...filters, [key]: value };
    if (!value) delete next[key];
    if (key === "market") delete next.exchange;
    setFilters(next);
    setOffset(0);
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/anatole/api/v1/discovery/institutions/markets?" + params, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!Array.isArray(body.results) || !Array.isArray(body.periods) || !Array.isArray(body.disclosures)) throw new Error();
        if (!controller.signal.aborted) setData({ key: params, result: body });
      } catch {
        if (!controller.signal.aborted) setData({ key: params });
      }
    }, 240);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [params]);

  const movements: Record<string, string> = {
    new: t("Nouvelles", "New"), increased: t("Augmentées", "Increased"),
    reduced: t("Réduites", "Reduced"), closed: t("Fermées", "Closed"), unchanged: t("Stables", "Unchanged"),
  };
  function select(key: string, label: string, options: Record<string,string>) {
    return <label>{label}<select value={filters[key] ?? ""} onChange={e => update(key, e.target.value)}>
      <option value="">{key === "period" ? t("Dernier publié", "Latest published") : t("Tous", "All")}</option>
      {Object.entries(options).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select></label>;
  }
  return <section className={styles.panel} aria-busy={loading}>
    <h2>{t("Positions par marché", "Positions by market")}</h2>
    <div className={styles.tabs}>
      {[["CA","Canada"], ["US",t("États-Unis","United States")], ["",t("Tous les marchés","All markets")]].map(([id,label]) =>
        <button type="button" aria-pressed={(filters.market ?? "") === id} key={id} onClick={() => update("market",id)}>{label}</button>)}
    </div>
    <small>{t("Couverture partielle. Le marché désigne une cotation vérifiée, pas le lieu d’achat. Un titre intercoté compte une seule fois par position.", "Partial coverage. Markets refer to verified listings, not execution venues. Each interlisted position appears once.")}</small>
    <div className={styles.fields}>
      <label>{t("Entreprise ou identifiant","Company or identifier")}<input type="search" placeholder="RY.TO, CUSIP, ISIN…" maxLength={80} value={filters.q ?? ""} onChange={e => update("q",e.target.value)} /></label>
      {select("manager",t("Gestionnaire","Manager"),Object.fromEntries(managers.map(m => [m.cik,m.name])))}
      {select("period",t("Trimestre 13F","13F quarter"),Object.fromEntries((result?.periods ?? []).map(d => [d,d])))}
      {select("status",t("Variation","Change"),movements)}
    </div>
    <details><summary>{t("Pays, bourse, secteur et date","Country, exchange, sector and date")}</summary>
      <div className={styles.fields}>
        {select("country",t("Pays de l’émetteur","Issuer country"),{CA:"Canada",US:t("États-Unis","United States")})}
        {select("exchange",t("Bourse","Exchange"),{TSX:"TSX",TSXV:"TSXV",NYSE:"NYSE",NASDAQ:"NASDAQ"})}
        {select("sector",t("Secteur","Sector"),{financials:t("Finance","Financials"),materials:t("Matériaux","Materials"),technology:t("Technologie","Technology"),energy:t("Énergie","Energy"),consumer:t("Consommation","Consumer"),funds:t("Fonds","Funds")})}
        <label>{t("Date du dépôt SEC","SEC filing date")}<input type="date" value={filters.filed_at ?? ""} onChange={e => update("filed_at",e.target.value)} /></label>
      </div>
    </details>
    <div className={styles.tabs}>
      <button type="button" onClick={() => { setFilters({}); setOffset(0); }}>{t("Réinitialiser","Reset")}</button>
      <span role="status">{loading ? t("Chargement…","Loading…") : !result ? t("Index indisponible","Index unavailable") :
        result.results.length ? "13F · " + result.period : t("Aucune position 13F vérifiée pour ces filtres.","No verified 13F position for these filters.")}</span>
    </div>
    {result && !loading && <>
      {!!result.disclosures.length && <details>
        <summary>{t("Publications canadiennes hors 13F • dates indépendantes","Canadian disclosures outside 13F • separate dates")} ({result.disclosures.length})</summary>
        <div className={styles.grid}>{result.disclosures.map(d => <article key={d.manager+d.security.ticker}>
          <strong>{d.security.ticker} · {d.manager}</strong>
          <span>{d.kind === "fund" ? t("Poids du fonds","Fund weight") : t("Participation non diluée","Undiluted stake")} · {n(d.weight)} %</span>
          {d.shares != null && d.change != null && <span>{n(d.shares)} {t("actions","shares")} (+{n(d.change)})</span>}
          <a href={d.source} target="_blank" rel="noreferrer">{t("Publication","Disclosure")} · {d.observed} ↗</a>
        </article>)}</div>
      </details>}
      <div className={styles.grid}>{result.results.map(r => <article key={[r.cik,r.cusip,r.security_class,r.put_call].join("/")}>
        <small>{r.manager}</small>
        <strong>{r.security ? r.security.ticker + " · " + r.security.issuer : r.issuer}</strong>
        <span>{r.security?.exchanges.join(" / ") ?? t("Cotation non vérifiée","Listing unverified")} · {r.security_class} {r.put_call}</span>
        <b>{n(r.shares)} {r.amount_type} · {n(r.value)} USD</b>
        <span>{r.comparable ? movements[r.status] + " · " + (r.share_change > 0 ? "+" : "") + n(r.share_change) : t("Sans comparaison","No comparison")}</span>
        {r.security ? <a href={r.security.source} target="_blank" rel="noreferrer">{r.security.isin ?? r.cusip} ↗</a> : <small>{r.cusip}</small>}
        <a href={r.source} target="_blank" rel="noreferrer">SEC 13F · {r.filed_at} ↗</a>
      </article>)}</div>
      <div className={styles.tabs}>
        {offset > 0 && <button type="button" onClick={() => setOffset(offset-20)}>{t("Positions précédentes","Previous positions")}</button>}
        {result.more && <button type="button" onClick={() => setOffset(offset+20)}>{t("Positions suivantes","Next positions")}</button>}
      </div>
    </>}
  </section>;
}
