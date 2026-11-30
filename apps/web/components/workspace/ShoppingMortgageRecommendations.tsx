"use client";

import { useEffect, useState } from "react";
import { pick } from "@/lib/i18n";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";
import { eligibleMortgage, mortgageEstimate, mortgageOrder, type DownPaymentBand, type MortgageOffer, type MortgageRanking } from "@/lib/mortgage-smart-match";

type Response = { offers: MortgageOffer[]; sources: Record<string, "current" | "stale" | "unavailable"> };

export function ShoppingMortgageRecommendations({ answers, language }: { answers: ShoppingAnswers; language: "fr" | "en" }) {
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState(false);
  const [requestVersion, setRequestVersion] = useState(0);
  const [ranking, setRanking] = useState<MortgageRanking>("rate");
  const [rateType, setRateType] = useState<"fixed" | "variable">(answers.rate_comfort === "flexibility" ? "variable" : "fixed");
  const [term, setTerm] = useState(60);
  const [down, setDown] = useState<DownPaymentBand>("unknown");
  const [compared, setCompared] = useState<string[]>([]);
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
    fetch("/api/anatole/api/v1/shopping/mortgages", { signal: controller.signal, cache: "no-store" })
      .then((response) => { if (!response.ok) throw new Error("upstream"); return response.json() as Promise<Response>; })
      .then((payload) => { if (!controller.signal.aborted) setData(payload); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [requestVersion]);

  const { sorted, estimates, winner } = mortgageOrder(data?.offers ?? [], answers, down, term, ranking, rateType);
  const shown = sorted.length ? sorted : (data?.offers ?? []).filter((offer) => offer.term_months === term && offer.rate_type === rateType);
  const selected = compared.map((id) => shown.find((offer) => offer.id === id)).filter((offer): offer is MortgageOffer => Boolean(offer));
  const insufficiency = ranking === "cost"
    ? pick(language, "Les frais, primes d’assurance et pénalités ne sont pas assez documentés pour classer le coût total. Les intérêts affichés sont des estimations partielles.", "Fees, insurance premiums and penalties are not sufficiently documented to rank total cost. Shown interest is only a partial estimate.")
    : ranking === "flexibility"
      ? pick(language, "Les privilèges de remboursement et pénalités ne sont pas assez documentés pour classer la flexibilité.", "Prepayment privileges and penalties are not sufficiently documented to rank flexibility.")
      : ranking === "match"
        ? pick(language, "Les conditions de crédit et le taux personnalisé nécessitent une soumission; aucune correspondance supérieure fiable ne peut être désignée.", "Credit conditions and a personalized rate require a quote; no reliable best fit can be named.")
        : pick(language, "Choisissez un terme et une mise de fonds. Un gagnant n’est indiqué que pour des offres comparables avec des taux actuels distincts.", "Select a term and down payment. A winner requires comparable offers with distinct current rates.");
  const money = (value: number | undefined) => value === undefined ? pick(language, "N/D", "N/A") : new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value);
  const choose = (id: string) => setCompared((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old.slice(-2), id]);

  return <section className="smartMatch" data-testid="smart-match-mortgage">
    <header><span className="eyebrow">ANATOLE SMART MATCH</span><h2>{pick(language, "Comparer des hypothèques publiées", "Compare published mortgages")}</h2>
      <p>{pick(language, "Taux publiés, sous réserve d’admissibilité. Les versements sont des estimations, pas des soumissions.", "Published rates, subject to eligibility. Payments are estimates, not quotes.")}</p></header>
    <div className="smartMatchControls">
      <label>{pick(language, "Priorité", "Priority")}<select value={ranking} onChange={(e) => setRanking(e.target.value as MortgageRanking)}>
        <option value="rate">{pick(language, "Meilleur taux vérifié", "Lowest verified rate")}</option><option value="cost">{pick(language, "Coût total", "Total cost")}</option>
        <option value="flexibility">{pick(language, "Flexibilité", "Flexibility")}</option><option value="match">{pick(language, "Correspondance", "Fit")}</option></select></label>
      <label>{pick(language, "Terme", "Term")}<select value={term} onChange={(e) => { setTerm(Number(e.target.value)); setCompared([]); }}><option value={36}>{pick(language, "3 ans", "3 years")}</option><option value={60}>{pick(language, "5 ans", "5 years")}</option></select></label>
      <label>{pick(language, "Type de taux", "Rate type")}<select value={rateType} onChange={(e) => { setRateType(e.target.value as "fixed" | "variable"); setCompared([]); }}><option value="fixed">{pick(language, "Fixe", "Fixed")}</option><option value="variable">{pick(language, "Variable", "Variable")}</option></select></label>
      <label>{pick(language, "Mise de fonds", "Down payment")}<select value={down} onChange={(e) => { setDown(e.target.value as DownPaymentBand); setCompared([]); }}>
        <option value="unknown">{pick(language, "À préciser", "Not specified")}</option><option value="atleast20">20 % +</option><option value="under20">{pick(language, "Moins de 20 %", "Below 20%")}</option></select></label>
    </div>
    {!data && !error ? <p role="status">{pick(language, "Vérification des taux officiels…", "Checking official rates…")}</p> : null}
    {error || (data && !data.offers.length) ? <p role="status">{pick(language, "Taux momentanément indisponibles. Consultez directement les sources officielles.", "Rates temporarily unavailable. Check the official sources directly.")} {error ? <button type="button" onClick={() => { setError(false); setRequestVersion((version) => version + 1); }}>{pick(language, "Réessayer", "Retry")}</button> : null}</p> : null}
    <div className="smartMatchDecision" role="status"><strong>{winner ? pick(language, "Taux publié le plus bas parmi les offres comparables", "Lowest published rate among comparable offers") : pick(language, "Comparaison insuffisante", "Insufficient comparison")}</strong>
      <p>{winner ? `${language === "fr" ? winner.name_fr : winner.name_en} · ${winner.nominal_rate.toFixed(2)} %` : insufficiency}</p>
      {winner ? <ul><li>{pick(language, "Même durée et même type de taux que les autres offres retenues.", "Same term and rate type as the other shortlisted offers.")}</li><li>{pick(language, "Taux nominal publié plus faible, selon les pages officielles récupérées.", "Lower published nominal rate on the retrieved official pages.")}</li><li>{pick(language, "Admissibilité, frais et taux personnalisés restent à confirmer.", "Eligibility, fees and personalized rates still require confirmation.")}</li></ul> : null}</div>
    {data ? <small>{Object.entries(data.sources).map(([source, status]) => `${source}: ${status === "current" ? pick(language, "actuel", "current") : status === "stale" ? pick(language, "périmé", "stale") : pick(language, "indisponible", "unavailable")}`).join(" · ")}</small> : null}
    <div className="smartMatchGrid">{shown.map((offer) => { const estimate = estimates.get(offer.id) ?? mortgageEstimate(Number(answers.loan_amount), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable");
      return <article key={offer.id} className={winner?.id === offer.id ? "smartMatchWinner" : ""}>
        <span>{offer.institution} · {offer.rate_type === "fixed" ? pick(language, "fixe", "fixed") : pick(language, "variable", "variable")}</span><h3>{language === "fr" ? offer.name_fr : offer.name_en}</h3>
        {!eligibleMortgage(offer, answers, down, term) ? <small>{pick(language, "Admissibilité ou fraîcheur non confirmée pour vos critères", "Eligibility or freshness unconfirmed for your criteria")}</small> : null}
        <strong>{offer.nominal_rate.toFixed(2)} %</strong><small>{pick(language, "Taux nominal publié", "Published nominal rate")}{offer.apr !== null ? ` · APR ${offer.apr.toFixed(2)} %` : ""}</small>
        <p>{pick(language, "Versement estimé", "Estimated monthly payment")} : {money(estimate?.monthly)}</p><p>{pick(language, "Intérêts estimés sur le terme", "Estimated term interest")} : {money(estimate?.interest)}</p>
        {offer.rate_type === "variable" ? <p>{pick(language, "Si le taux varie de ±1 point, le versement recalculé serait", "With a ±1 point rate change, recalculated payment would be")} {money(mortgageEstimate(Number(answers.loan_amount), offer.nominal_rate - 1, Number(answers.amortization), term, true)?.monthly)} – {money(mortgageEstimate(Number(answers.loan_amount), offer.nominal_rate + 1, Number(answers.amortization), term, true)?.monthly)}.</p> : null}
        <details><summary>{pick(language, "Voir les conditions", "See conditions")}</summary><p>{pick(language, offer.eligibility_fr, offer.eligibility_en)}</p><p>{pick(language, offer.fees_fr ?? "Frais réels à confirmer.", offer.fees_en ?? "Actual fees require confirmation.")}</p><p>{pick(language, offer.prepayment_fr ?? "Remboursement anticipé et pénalités à confirmer.", offer.prepayment_en ?? "Prepayment privileges and penalties require confirmation.")}</p></details>
        <small>{offer.status === "current" ? pick(language, "Page officielle vérifiée", "Official page checked") : pick(language, "Donnée périmée", "Stale data")} · {new Date(offer.fetched_at).toLocaleString(language === "fr" ? "fr-CA" : "en-CA")}</small>
        <footer><button type="button" aria-pressed={compared.includes(offer.id)} onClick={() => choose(offer.id)}>{pick(language, "Comparer", "Compare")}</button><a href={offer.source_url} target="_blank" rel="noopener noreferrer">{pick(language, "Offre officielle", "Official offer")}</a></footer>
      </article>; })}</div>
    {selected.length >= 2 ? <div className="smartMatchSummary"><strong>{pick(language, "Résumé de vos choix", "Your comparison")}</strong><ul>{selected.map((offer) => <li key={offer.id}>{offer.institution} · {offer.nominal_rate.toFixed(2)} % · {pick(language, "versement estimé", "estimated payment")} {money(mortgageEstimate(Number(answers.loan_amount), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable")?.monthly)}</li>)}</ul><small>{pick(language, "Même terme sélectionné. Vérifiez les conditions et frais de chaque offre avant de décider.", "Selected term is the same. Check each offer’s conditions and fees before deciding.")}</small></div> : null}
    <p className="smartMatchNote">{pick(language, "Les taux peuvent changer sans préavis. L’APR publié utilise les hypothèses de chaque institution. Les intérêts estimés supposent un taux constant et excluent assurance, pénalités et frais non publiés. Une soumission personnelle reste nécessaire.", "Rates may change without notice. Published APR uses each lender’s assumptions. Estimated interest assumes a constant rate and excludes insurance, penalties and unpublished fees. A personal quote is still needed.")}</p>
  </section>;
}
