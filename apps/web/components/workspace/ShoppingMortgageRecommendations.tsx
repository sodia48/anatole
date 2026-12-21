"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { SourcePayload } from "./ShoppingSourceStatus";
import { InstitutionIdentity } from "./ShoppingInstitutionIdentity";
import { pick } from "@/lib/i18n";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";
import { DEFAULT_MATCH_WEIGHTS, mortgagePrincipal, mortgageProjectDown, mortgageProjectOffers, refinanceAnalysis, eligibleMortgage, mortgageEstimate, mortgageFit, mortgageOrder, type DownPaymentBand, type MortgageOffer, type MortgageRanking } from "@/lib/mortgage-smart-match";

const ShoppingSourceStatus = dynamic(() => import("./ShoppingSourceStatus").then(module => module.ShoppingSourceStatus));
type MortgageOffersPayload = SourcePayload & { offers: MortgageOffer[]; sources: Record<string, "current" | "stale" | "unavailable"> };
type LoadState = "loading" | "ready" | "api-unavailable" | "route-missing";
const MATCH_COMPONENT_LABELS: Record<keyof typeof DEFAULT_MATCH_WEIGHTS, { fr: string; en: string }> = {
  cost: { fr: "Intérêts estimés", en: "Estimated interest" },
  profile: { fr: "Correspondance au profil", en: "Profile fit" },
  flexibility: { fr: "Remboursement anticipé", en: "Prepayment flexibility" },
  disclosure: { fr: "Frais et TAEG documentés", en: "Fee and APR disclosure" },
};

async function fetchMortgageOffers(signal: AbortSignal): Promise<MortgageOffersPayload> {
  const response = await fetch("/api/anatole/api/v1/shopping/mortgages", { signal, cache: "no-store" });
  if (response.status === 404) throw new Error("route-missing");
  if (!response.ok) throw new Error("api-unavailable");
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as MortgageOffersPayload).offers) ||
      !(payload as MortgageOffersPayload).sources || typeof (payload as MortgageOffersPayload).sources !== "object") {
    throw new Error("api-unavailable");
  }
  return payload as MortgageOffersPayload;
}

export function ShoppingMortgageRecommendations({ answers, language }: { answers: ShoppingAnswers; language: "fr" | "en" }) {
  const words = usePageCopy("ShoppingMortgageRecommendations", language);
  const [data, setData] = useState<MortgageOffersPayload | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [requestVersion, setRequestVersion] = useState(0);
  const [ranking, setRanking] = useState<MortgageRanking>("rate");
  const [rateType, setRateType] = useState<"fixed" | "variable">(answers.rate_comfort === "flexibility" ? "variable" : "fixed");
  const [term, setTerm] = useState(60);
  const [down, setDown] = useState<DownPaymentBand>("unknown");
  const [compared, setCompared] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem("anatole:smart-match-mortgage:v1") ?? "null");
        if (saved?.ranking && ["rate", "cost", "flexibility", "match"].includes(saved.ranking)) setRanking(saved.ranking);
        if (saved?.term === 36 || saved?.term === 60) setTerm(saved.term);
        if (["unknown", "under20", "atleast20"].includes(saved?.down)) setDown(saved.down);
        if (saved?.rateType === "fixed" || saved?.rateType === "variable") setRateType(saved.rateType);
        if (Array.isArray(saved?.compared)) setCompared(saved.compared.filter((id: unknown) => typeof id === "string").slice(0, 3));
      } catch { /* Storage is optional. */ }
      setRestored(true);
    });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (restored) try { sessionStorage.setItem("anatole:smart-match-mortgage:v1", JSON.stringify({ ranking, term, down, rateType, compared })); } catch { /* Storage is optional. */ } }, [restored, ranking, term, down, rateType, compared]);
  useEffect(() => {
    const controller = new AbortController();
    fetchMortgageOffers(controller.signal)
      .then((payload) => { if (!controller.signal.aborted) { setData(payload); setLoadState("ready"); } })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoadState(error instanceof Error && error.message === "route-missing" ? "route-missing" : "api-unavailable");
      });
    return () => controller.abort();
  }, [requestVersion]);

  const refinance = refinanceAnalysis(answers);
  const { sorted, estimates, winner } = mortgageOrder(data?.offers ?? [], answers, down, term, ranking, rateType);
  const firstFit = ranking === "match" && sorted[0] ? mortgageFit(sorted[0], sorted, answers, down, term).score : null;
  const secondFit = ranking === "match" && sorted[1] ? mortgageFit(sorted[1], sorted, answers, down, term).score : null;
  const fitTie = firstFit !== null && firstFit === secondFit;
  const sourceStates = Object.values(data?.sources ?? {});
  const sourcesUnavailable = loadState === "ready" && !data?.offers.length;
  const staleSources = sourceStates.includes("stale") || Boolean(data?.offers.some((offer) => offer.status === "stale"));
  const unavailableSources = sourceStates.includes("unavailable") && !sourcesUnavailable;
  const missingInputs = [
    !answers.province && words.province,
    !["purchase", "renewal", "refinance"].includes(String(answers.mortgage_stage ?? "")) && words.project_type,
    !(mortgagePrincipal(answers) > 0) && words.loan_amount,
    !(Number(answers.amortization) > 0) && words.amortization,
    mortgageProjectDown(answers, down) === "unknown" && pick(language, answers.mortgage_stage === "purchase" ? "mise de fonds" : "assurance ou ratio prêt-valeur", answers.mortgage_stage === "purchase" ? "down payment" : "insurance or loan-to-value"),
  ].filter((value): value is string => typeof value === "string");
  const missingUserInfo = missingInputs.length > 0;
  const onlyStale = Boolean(data?.offers.length) && !data?.offers.some((offer) => offer.status === "current");
  const shown = sorted.length ? sorted : mortgageProjectOffers(data?.offers ?? [], answers, term, rateType);
  const visible = showAll ? shown : shown.slice(0, 3);
  const selected = compared.map((id) => shown.find((offer) => offer.id === id)).filter((offer): offer is MortgageOffer => Boolean(offer));
  const insufficiency = ranking === "cost"
    ? words.fees_insurance_and
    : ranking === "flexibility"
      ? words.prepayment_privileges_and
      : ranking === "match"
        ? words.indicative_score_from
        : words.ranking_requires_comparable;
  const money = (value: number | undefined) => value === undefined ? words.n_a : new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value);
  const choose = (id: string) => setCompared((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old.slice(-2), id]);

  return <section className="smartMatch" data-testid="smart-match-mortgage">
    <header><span className="eyebrow">ANATOLE SMART MATCH</span><h2>{words.compare_published_mortgages}</h2>
      <p>{words.published_rates_subject}</p></header>
    <div className="smartMatchControls">
      <label>{words.priority}<select value={ranking} onChange={(e) => setRanking(e.target.value as MortgageRanking)}>
        <option value="rate">{words.lowest_verified_rate}</option><option value="cost">{words.total_cost}</option>
        <option value="flexibility">{words.flexibility}</option><option value="match">{words.fit}</option></select></label>
      <label>{words.term}<select value={term} onChange={(e) => { setTerm(Number(e.target.value)); setCompared([]); }}><option value={36}>{words.v3_years}</option><option value={60}>{words.v5_years}</option></select></label>
      <label>{words.rate_type}<select value={rateType} onChange={(e) => { setRateType(e.target.value as "fixed" | "variable"); setCompared([]); }}><option value="fixed">{words.fixed}</option><option value="variable">{words.variable}</option></select></label>
      {answers.mortgage_stage === "purchase" ? <label>{words.down_payment}<select value={down} onChange={(e) => { setDown(e.target.value as DownPaymentBand); setCompared([]); }}>
        <option value="unknown">{words.not_specified}</option><option value="atleast20">20 % +</option><option value="under20">{words.below_20}</option></select></label> : null}
    </div>
    {loadState === "loading" && !data ? <p role="status">{words.checking_official_rates}</p> : null}
    {loadState === "route-missing" || loadState === "api-unavailable" ? <p role="alert" data-testid="smart-match-api-error">{loadState === "route-missing"
      ? words.mortgage_comparison_is
      : words.comparison_is_temporarily}
      {" "}<button type="button" onClick={() => { setLoadState("loading"); setRequestVersion((version) => version + 1); }}>{words.retry}</button></p> : null}
    {sourcesUnavailable ? <p role="status" data-testid="smart-match-sources-unavailable">{words.bank_sources_are}</p> : null}
    {staleSources ? <p role="status" data-testid="smart-match-stale">{words.stale_data_these}</p> : null}
    {unavailableSources ? <p role="status" data-testid="smart-match-partial-source">{words.some_bank_sources}</p> : null}
    {loadState === "ready" && !sourcesUnavailable ? <div className="smartMatchDecision" role="status"><strong>{onlyStale ? words.stale_data : missingUserInfo ? words.missing_information : winner ? words.lowest_published_rate : fitTie ? words.indicative_fit_scores : firstFit !== null ? words.documented_indicative_fit : words.insufficient_comparison}</strong>
      <p>{onlyStale ? words.saved_rates_are : missingUserInfo ? `${words.provide}: ${missingInputs.join(", ")}.` : winner ? `${language === "fr" ? winner.name_fr : winner.name_en} · ${winner.nominal_rate.toFixed(2)} %` : firstFit !== null && !fitTie ? `${language === "fr" ? sorted[0].name_fr : sorted[0].name_en} · ${firstFit}/100. ${insufficiency}` : insufficiency}</p>
      {winner ? <ul><li>{words.same_term_and}</li><li>{words.lower_published_nominal}</li><li>{words.eligibility_fees_and}</li></ul> : null}</div>
      : null}
    {data ? <ShoppingSourceStatus data={data} language={language} busy={loadState === "loading"} onRefresh={() => { setLoadState("loading"); setRequestVersion(version => version + 1); }}/> : null}
    {answers.mortgage_stage === "refinance" ? <div className="smartMatchDecision" data-testid="refinance-summary">
      <strong>{words.your_refinance}</strong>
      <p>{words.new_principal}: {money(Number.isFinite(mortgagePrincipal(answers)) ? mortgagePrincipal(answers) : undefined)}</p>
      <p>{words.loan_to_value}: {refinance.ltv?.toFixed(1) ?? words.n_a} %</p>
      <p>{words.fees_and_penalty}: {money(refinance.costs ?? undefined)}</p>
      <p>{words.indicative_limit_80}</p>
      <a href="https://www.canada.ca/en/financial-consumer-agency/services/mortgages/borrow-home-equity.html" target="_blank" rel="noopener noreferrer">{words.rules_and_fees}</a>
    </div> : null}
    {loadState === "ready" && !shown.length && !sourcesUnavailable ? <div role="status" data-testid="smart-match-project-empty">
      <p>{words.no_verified_offer}</p>
      {[...new Map((data?.offers ?? []).map((offer) => [offer.institution, offer.source_url])).entries()].map(([institution, url]) => <p key={institution}><a href={url} target="_blank" rel="noopener noreferrer">{pick(language, `Consulter ${institution} pour une soumission`, `Contact ${institution} for a quote`)}</a></p>)}
    </div> : null}
    <div className="smartMatchGrid">{visible.map((offer) => { const estimate = estimates.get(offer.id) ?? mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable");
      const fit = mortgageFit(offer, shown, answers, down, term);
      const comparableRates = shown.filter((item) => item.status === "current" && item.insured_only === offer.insured_only).map((item) => item.nominal_rate);
      const bestComparable = comparableRates.length ? Math.min(...comparableRates) : null;
      return <article key={offer.id} className={winner?.id === offer.id ? "smartMatchWinner" : ""}>
        <InstitutionIdentity name={offer.institution}/><span> {offer.rate_type === "fixed" ? words.fixed_1 : words.variable_2}</span><h3>{language === "fr" ? offer.name_fr : offer.name_en}</h3>
        {!eligibleMortgage(offer, answers, down, term) ? <small>{words.eligibility_or_freshness}</small> : null}
        <strong>{offer.nominal_rate.toFixed(2)} %</strong><small>{words.published_nominal_rate}{offer.apr !== null ? ` · APR ${offer.apr.toFixed(2)} %` : ""}</small>
        <div className="smartMatchScore"><strong>{fit.score === null ? words.score_unavailable : `${fit.score} / 100`}</strong>
          <small>{words.indicative_fit_documented} {fit.completeness} %</small></div>
        <ul className="smartMatchReasons">
          <li>{offer.status !== "current" || comparableRates.length < 2 || bestComparable === null ? words.current_rate_comparison : offer.nominal_rate <= bestComparable ? words.lowest_published_rate_3 : words.published_rate_exceeds}</li>
          <li>{pick(language, `Terme de ${term / 12} ans et taux ${offer.rate_type === "fixed" ? "fixe" : "variable"} correspondant aux filtres.`, `${term / 12}-year term and ${offer.rate_type} rate match the filters.`)}</li>
          <li>{offer.prepayment_percent != null ? pick(language, `Remboursement anticipé publié : ${offer.prepayment_percent} % du capital initial par an.`, `Published annual lump-sum prepayment: ${offer.prepayment_percent}% of original principal.`) : words.prepayment_privileges_are}</li>
        </ul>
        <p className="smartMatchTradeoff">{pick(language, offer.rate_type === "variable" ? "Compromis : le taux peut monter; frais et approbation personnelle restent à confirmer." : "Compromis : pénalités de rupture et approbation personnelle restent à confirmer.", offer.rate_type === "variable" ? "Trade-off: the rate may rise; fees and personal approval remain unconfirmed." : "Trade-off: break penalties and personal approval remain unconfirmed.")}</p>
        <details><summary>{words.why_this_ranking}</summary>
          <p>{words.indicative_score_criteria}</p>
          <p>{words.known_components}: {Object.entries(fit.components).map(([key, value]) => `${pick(language, MATCH_COMPONENT_LABELS[key as keyof typeof DEFAULT_MATCH_WEIGHTS].fr, MATCH_COMPONENT_LABELS[key as keyof typeof DEFAULT_MATCH_WEIGHTS].en)} ${value === null ? words.n_a : `${value}/100`} (${DEFAULT_MATCH_WEIGHTS[key as keyof typeof DEFAULT_MATCH_WEIGHTS]}%)`).join(" · ")}</p>
          {fit.missing.length ? <p>{words.missing_criteria}: {fit.missing.map((key) => pick(language, MATCH_COMPONENT_LABELS[key].fr, MATCH_COMPONENT_LABELS[key].en)).join(", ")}</p> : null}
          {offer.prepayment_source_url ? <a href={offer.prepayment_source_url} target="_blank" rel="noopener noreferrer">{words.prepayment_source}</a> : null}
        </details>
        {answers.mortgage_stage === "refinance" ? <p>{words.net_savings_over}: {money(refinanceAnalysis(answers, offer.nominal_rate, term, offer.rate_type === "variable").savings ?? undefined)}</p> : null}
        <p>{words.estimated_monthly_payment} : {money(estimate?.monthly)}</p><p>{words.estimated_term_interest} : {money(estimate?.interest)}</p>
        {offer.rate_type === "variable" ? <p>{words.with_a_1} {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate - 1, Number(answers.amortization), term, true)?.monthly)} – {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate + 1, Number(answers.amortization), term, true)?.monthly)}.</p> : null}
        <details><summary>{words.see_conditions}</summary><p>{pick(language, offer.eligibility_fr, offer.eligibility_en)}</p><p>{pick(language, offer.fees_fr ?? "Frais réels à confirmer.", offer.fees_en ?? "Actual fees require confirmation.")}</p><p>{pick(language, offer.prepayment_fr ?? "Remboursement anticipé et pénalités à confirmer.", offer.prepayment_en ?? "Prepayment privileges and penalties require confirmation.")}</p></details>
        <small>{offer.status === "current" ? words.official_page_checked : words.stale_data_4} · {new Date(offer.fetched_at).toLocaleString(language === "fr" ? "fr-CA" : "en-CA")}</small>
        <footer><button type="button" aria-pressed={compared.includes(offer.id)} onClick={() => choose(offer.id)}>{words.compare}</button><a href={offer.source_url} target="_blank" rel="noopener noreferrer">{words.official_offer}</a></footer>
      </article>; })}</div>
    {shown.length > 3 ? <button type="button" className="smartMatchMore" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>{showAll ? words.show_first_three : pick(language, `Voir toutes les offres (${shown.length})`, `See all offers (${shown.length})`)}</button> : null}
    {selected.length >= 2 ? <div className="smartMatchSummary"><strong>{words.your_comparison}</strong><ul>{selected.map((offer) => <li key={offer.id}>{offer.institution} · {offer.nominal_rate.toFixed(2)} % · {words.estimated_payment} {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable")?.monthly)}</li>)}</ul><small>{words.selected_term_is}</small></div> : null}
    <p className="smartMatchNote">{words.rates_may_change}</p>
  </section>;
}
