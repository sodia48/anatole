"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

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
  const words = usePageCopy("ShoppingPublishedRecommendations", language);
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
  const money = (value: number | null) => value === null ? words.n_a : new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD" }).format(value);
  const title = LABELS[category];
  return <section className="smartMatch" data-testid={`smart-match-${category}`}>
    <h2>{pick(language, title[0], title[1])}</h2>
    <p>{words.partial_coverage_published}</p>
    {payload ? <ShoppingSourceStatus data={payload} language={language} busy={busy} onRefresh={() => { setBusy(true); setFailed(false); setAttempt(a => a + 1); }}/> : null}
    {!payload && !failed ? <p role="status">{words.checking_sources}</p> : null}
    {failed ? <p role="alert">{words.product_comparison_is} <button onClick={() => { setBusy(true); setFailed(false); setAttempt(a => a + 1); }}>{words.retry}</button></p> : null}
    {excluded.length ? <p role="status">{words.offers_excluded_in}: {excluded.map(p => <a key={p.id} href={p.eligibility_source_url ?? p.source_url} target="_blank" rel="noopener noreferrer">{p.institution} · {words.official_terms}</a>)}</p> : null}
    {payload && !products.length && !excluded.length ? <p role="status">{words.sources_or_products}</p> : null}
    {products.some(p => p.pricing === "published" && p.status === "current") && assessed.every(row => row.estimate === null) ? <p>{words.missing_user_information}</p> : null}
    {category === "gic" ? <label>{words.gic_term} <select value={term} onChange={event => setTerm(Number(event.target.value))}>{[12,24,36,48,60].map(months => <option key={months} value={months}>{months} {words.months}</option>)}</select></label> : null}
    {category === "gic" || category === "credit_card" ? <label>{words.priority} <select aria-label={words.priority} value={priority} onChange={event => setPriority(event.target.value)}>
      <option value="fit">{words.documented_score}</option>
      {category === "credit_card" ? <option value="fee">{words.annual_fee}</option> : null}
      <option value="rate">{words.published_rate}</option>
    </select></label> : null}
    <div className="smartMatchGrid">{(all ? assessed : assessed.slice(0,3)).map(row => <article key={row.p.id}>
      <InstitutionIdentity name={row.p.institution}/><h3>{row.p.name}</h3>
      {row.p.pricing === "quote" ? <p>{words.quote_required_personal}</p> : <>
        <p className="smartMatchMetric">{pick(language, category === "credit_card" ? "Taux d'achat annuel" : "Taux annuel", category === "credit_card" ? "Annual purchase rate" : "Annual rate")}: {row.p.annual_rate === null ? words.n_a : `${row.p.annual_rate} %`}</p>
        {category === "credit_card" ? <p className="smartMatchMetric">{words.annual_fee}: {money(row.p.annual_fee)}</p> : null}
        <p>{row.score === null ? words.score_unavailable_insufficient : `${words.indicative_score} ${row.score}/100`}</p>
      </>}
        {row.p.pricing === "published" ? <p className="smartMatchEstimate">{pick(language, category === "gic" ? "Intérêt annuel indicatif, sans réinvestissement" : "Frais annuels + intérêts d'achat indicatifs", category === "gic" ? "Indicative annual interest, no reinvestment" : "Annual fee + indicative purchase interest")}: {money(row.estimate)}</p> : null}
      <p>{row.p.status === "stale" ? words.stale_data_excluded : words.official_page_checked} · {row.p.fetched_at.slice(0,10)}</p>
      <ul className="smartMatchReasons"><li>{pick(language, category === "gic" ? `Durée de ${term} mois conforme à votre sélection.` : row.p.annual_fee === 0 ? "Aucuns frais annuels publiés." : "Conditions issues de la page officielle du produit.", category === "gic" ? `${term}-month term matches your selection.` : row.p.annual_fee === 0 ? "No published annual fee." : "Terms taken from the official product page.")}</li>
        <li>{pick(language, row.p.pricing === "quote" ? "Une soumission personnelle est nécessaire avant toute comparaison de coût." : category === "gic" ? "Comparaison limitée aux CPG de même durée." : "Taux d’achat publié ; remises et primes non chiffrées exclues.", row.p.pricing === "quote" ? "A personal quote is required before comparing costs." : category === "gic" ? "Comparison limited to GICs with the same term." : "Published purchase rate; unquantified rewards and bonuses excluded.")}</li></ul>
      <p className="smartMatchTradeoff">{words.confirm_eligibility_special}</p>
        <details><summary>{words.view_terms}</summary><p>{pick(language, row.p.conditions_fr, row.p.conditions_en)}</p>{row.p.pricing === "published" ? <p>{pick(language, category === "gic" ? "Solde et taux constants, hors impôt. Comparaison à durée identique. Le score mesure uniquement le rendement publié relatif ; les risques et conditions ne sont pas notés." : "Solde reporté constant, intérêt simple annuel, hors remises, promotions et frais spéciaux. Le score mesure uniquement le coût connu relatif ; il ne classe pas les avantages non chiffrés. Aucun score si le solde est payé intégralement.", category === "gic" ? "Constant balance and rate, before tax. Same-term comparisons only. The score measures only relative published yield; risks and conditions are not scored." : "Constant carried balance, simple annual interest, excluding rewards, promotions and special fees. Score measures only relative known cost, not unquantified benefits. No score when paid in full.")}</p>
        : null}</details>
      <a href={row.p.source_url} target="_blank" rel="noopener noreferrer">{words.official_source}</a>
      <button aria-pressed={selected.includes(row.p.id)} onClick={() => setSelected(old => old.includes(row.p.id) ? old.filter(id => id !== row.p.id) : [...old.slice(-2), row.p.id])}>{words.compare}</button>
    </article>)}</div>
    {assessed.length > 3 ? <button onClick={() => setAll(value => !value)}>{pick(language, all ? "Réduire" : "Voir toutes les offres", all ? "Show less" : "See all offers")}</button> : null}
    {assessed.filter(row => selected.includes(row.p.id)).length > 1 ? <div><h3>{words.your_comparison}</h3>{assessed.filter(row => selected.includes(row.p.id)).map(row => <p key={row.p.id}>{row.p.institution} · {money(row.estimate)} · {words.partial_annual_estimate}</p>)}</div> : null}
  </section>;
}
