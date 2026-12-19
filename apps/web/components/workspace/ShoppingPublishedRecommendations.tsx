"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { SourcePayload } from "./ShoppingSourceStatus";
import { InstitutionIdentity } from "./ShoppingInstitutionIdentity";
import { pick } from "@/lib/i18n";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";
import { orderPublished, publishedEligible, type PublishedCategory, type PublishedProduct } from "@/lib/published-product-comparison";

const ShoppingSourceStatus = dynamic(() => import("./ShoppingSourceStatus").then(module => module.ShoppingSourceStatus));
type Payload = SourcePayload & { offers: PublishedProduct[]; sources: Record<string, string> };
const LABELS = {
  credit_card: ["Cartes — tarifs publiés", "Cards — published pricing"],
  gic: ["CPG — taux publiés", "GICs — published rates"],
  credit_line: ["Marges — conditions publiées", "Credit lines — published terms"],
  personal_loan: ["Prêts — conditions publiées", "Loans — published terms"],
};

export function ShoppingPublishedRecommendations({ category, answers, language }: {
  category: PublishedCategory; answers: ShoppingAnswers; language: "fr" | "en";
}) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [term, setTerm] = useState(12);
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [restored, setRestored] = useState(false);
  const [priority, setPriority] = useState("fit");
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem(`anatole:published-comparison:v1:${category}`) ?? "null");
        if (Array.isArray(saved?.selected)) setSelected(saved.selected.filter((id: unknown) => typeof id === "string").slice(0, 3));
        if ([12, 24, 36, 48, 60].includes(saved?.term)) setTerm(saved.term);
        if (["fit", "fee", "rate"].includes(saved?.priority)) setPriority(saved.priority);
      } catch { /* Optional local preferences; no personal data sent to sources. */ }
      setRestored(true);
    });
    return () => { cancelled = true; };
  }, [category]);
  useEffect(() => {
    if (!restored) return;
    try { sessionStorage.setItem(`anatole:published-comparison:v1:${category}`, JSON.stringify({ selected, term, priority })); } catch { /* Storage optional. */ }
  }, [category, restored, selected, term, priority]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/anatole/api/v1/shopping/products/${category}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("api_unavailable");
        const body = await response.json();
        if (!Array.isArray(body.offers) || !body.sources || body.offers.some((p: PublishedProduct) => p.category !== category)) throw new Error("invalid_payload");
        if (!controller.signal.aborted) setPayload(body);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [category, attempt]);

  const excluded = (payload?.offers ?? []).filter(p => !publishedEligible(p, answers));
  const products = (payload?.offers ?? []).filter(p => publishedEligible(p, answers) && (category !== "gic" || p.term_months === term));
  const assessed = orderPublished(products, answers, priority);
  const money = (value: number | null) => value === null ? pick(language, "N/D", "N/A") : new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD" }).format(value);
  const title = LABELS[category];
  return <section className="smartMatch" data-testid={`smart-match-${category}`}>
    <h2>{pick(language, title[0], title[1])}</h2>
    <p>{pick(language, "Couverture partielle. Les données publiées ne garantissent ni admissibilité ni prix personnel.", "Partial coverage. Published facts guarantee neither eligibility nor personal pricing.")}</p>
    {payload ? <ShoppingSourceStatus data={payload} language={language} busy={busy} onRefresh={() => { setBusy(true); setFailed(false); setAttempt(a => a + 1); }}/> : null}
    {!payload && !failed ? <p role="status">{pick(language, "Vérification des sources…", "Checking sources…")}</p> : null}
    {failed ? <p role="alert">{pick(language, "Le service de comparaison est momentanément indisponible.", "Product comparison is temporarily unavailable.")} <button onClick={() => { setBusy(true); setFailed(false); setAttempt(a => a + 1); }}>{pick(language, "Réessayer", "Retry")}</button></p> : null}
    {excluded.length ? <p role="status">{pick(language, "Offres exclues dans votre province", "Offers excluded in your province")}: {excluded.map(p => <a key={p.id} href={p.eligibility_source_url ?? p.source_url} target="_blank" rel="noopener noreferrer">{p.institution} · {pick(language, "conditions officielles", "official terms")}</a>)}</p> : null}
    {payload && !products.length && !excluded.length ? <p role="status">{pick(language, "Sources ou produits indisponibles pour cette sélection. Aucun tarif inventé.", "Sources or products unavailable for this selection. No invented pricing.")}</p> : null}
    {products.some(p => p.pricing === "published" && p.status === "current") && assessed.every(row => row.estimate === null) ? <p>{pick(language, "Informations utilisateur manquantes : renseignez un solde valide dans vos réponses pour obtenir une estimation.", "Missing user information: enter a valid balance in your answers to obtain an estimate.")}</p> : null}
    {category === "gic" ? <label>{pick(language, "Durée du CPG", "GIC term")} <select value={term} onChange={event => setTerm(Number(event.target.value))}>{[12,24,36,48,60].map(months => <option key={months} value={months}>{months} {pick(language, "mois", "months")}</option>)}</select></label> : null}
    {category === "gic" || category === "credit_card" ? <label>{pick(language, "Priorité", "Priority")} <select aria-label={pick(language, "Priorité", "Priority")} value={priority} onChange={event => setPriority(event.target.value)}>
      <option value="fit">{pick(language, "Score documenté", "Documented score")}</option>
      {category === "credit_card" ? <option value="fee">{pick(language, "Frais annuels", "Annual fee")}</option> : null}
      <option value="rate">{pick(language, "Taux publié", "Published rate")}</option>
    </select></label> : null}
    <div className="smartMatchGrid">{(all ? assessed : assessed.slice(0,3)).map(row => <article key={row.p.id}>
      <InstitutionIdentity name={row.p.institution}/><h3>{row.p.name}</h3>
      {row.p.pricing === "quote" ? <p>{pick(language, "Sur soumission — taux personnel inconnu", "Quote required — personal rate unknown")}</p> : <>
        <p className="smartMatchMetric">{pick(language, category === "credit_card" ? "Taux d'achat annuel" : "Taux annuel", category === "credit_card" ? "Annual purchase rate" : "Annual rate")}: {row.p.annual_rate === null ? pick(language, "N/D", "N/A") : `${row.p.annual_rate} %`}</p>
        {category === "credit_card" ? <p className="smartMatchMetric">{pick(language, "Frais annuels", "Annual fee")}: {money(row.p.annual_fee)}</p> : null}
        <p>{row.score === null ? pick(language, "Score non calculable : données ou comparables insuffisants.", "Score unavailable: insufficient data or comparable offers.") : `${pick(language, "Score indicatif", "Indicative score")} ${row.score}/100`}</p>
      </>}
        {row.p.pricing === "published" ? <p className="smartMatchEstimate">{pick(language, category === "gic" ? "Intérêt annuel indicatif, sans réinvestissement" : "Frais annuels + intérêts d'achat indicatifs", category === "gic" ? "Indicative annual interest, no reinvestment" : "Annual fee + indicative purchase interest")}: {money(row.estimate)}</p> : null}
      <p>{row.p.status === "stale" ? pick(language, "Données périmées — exclues des calculs", "Stale data — excluded from calculations") : pick(language, "Page officielle vérifiée", "Official page checked")} · {row.p.fetched_at.slice(0,10)}</p>
      <ul className="smartMatchReasons"><li>{pick(language, category === "gic" ? `Durée de ${term} mois conforme à votre sélection.` : row.p.annual_fee === 0 ? "Aucuns frais annuels publiés." : "Conditions issues de la page officielle du produit.", category === "gic" ? `${term}-month term matches your selection.` : row.p.annual_fee === 0 ? "No published annual fee." : "Terms taken from the official product page.")}</li>
        <li>{pick(language, row.p.pricing === "quote" ? "Une soumission personnelle est nécessaire avant toute comparaison de coût." : category === "gic" ? "Comparaison limitée aux CPG de même durée." : "Taux d’achat publié ; remises et primes non chiffrées exclues.", row.p.pricing === "quote" ? "A personal quote is required before comparing costs." : category === "gic" ? "Comparison limited to GICs with the same term." : "Published purchase rate; unquantified rewards and bonuses excluded.")}</li></ul>
      <p className="smartMatchTradeoff">{pick(language, "Admissibilité, frais spéciaux et conditions à confirmer.", "Confirm eligibility, special fees and terms.")}</p>
        <details><summary>{pick(language, "Voir les conditions", "View terms")}</summary><p>{pick(language, row.p.conditions_fr, row.p.conditions_en)}</p>{row.p.pricing === "published" ? <p>{pick(language, category === "gic" ? "Solde et taux constants, hors impôt. Comparaison à durée identique. Le score mesure uniquement le rendement publié relatif ; les risques et conditions ne sont pas notés." : "Solde reporté constant, intérêt simple annuel, hors remises, promotions et frais spéciaux. Le score mesure uniquement le coût connu relatif ; il ne classe pas les avantages non chiffrés. Aucun score si le solde est payé intégralement.", category === "gic" ? "Constant balance and rate, before tax. Same-term comparisons only. The score measures only relative published yield; risks and conditions are not scored." : "Constant carried balance, simple annual interest, excluding rewards, promotions and special fees. Score measures only relative known cost, not unquantified benefits. No score when paid in full.")}</p>
        : null}</details>
      <a href={row.p.source_url} target="_blank" rel="noopener noreferrer">{pick(language, "Source officielle", "Official source")}</a>
      <button aria-pressed={selected.includes(row.p.id)} onClick={() => setSelected(old => old.includes(row.p.id) ? old.filter(id => id !== row.p.id) : [...old.slice(-2), row.p.id])}>{pick(language, "Comparer", "Compare")}</button>
    </article>)}</div>
    {assessed.length > 3 ? <button onClick={() => setAll(value => !value)}>{pick(language, all ? "Réduire" : "Voir toutes les offres", all ? "Show less" : "See all offers")}</button> : null}
    {assessed.filter(row => selected.includes(row.p.id)).length > 1 ? <div><h3>{pick(language, "Votre comparaison", "Your comparison")}</h3>{assessed.filter(row => selected.includes(row.p.id)).map(row => <p key={row.p.id}>{row.p.institution} · {money(row.estimate)} · {pick(language, "estimation annuelle partielle", "partial annual estimate")}</p>)}</div> : null}
  </section>;
}
