"use client";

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
    !answers.province && pick(language, "province", "province"),
    !["purchase", "renewal", "refinance"].includes(String(answers.mortgage_stage ?? "")) && pick(language, "type de projet", "project type"),
    !(mortgagePrincipal(answers) > 0) && pick(language, "montant à financer", "loan amount"),
    !(Number(answers.amortization) > 0) && pick(language, "amortissement", "amortization"),
    mortgageProjectDown(answers, down) === "unknown" && pick(language, answers.mortgage_stage === "purchase" ? "mise de fonds" : "assurance ou ratio prêt-valeur", answers.mortgage_stage === "purchase" ? "down payment" : "insurance or loan-to-value"),
  ].filter((value): value is string => typeof value === "string");
  const missingUserInfo = missingInputs.length > 0;
  const onlyStale = Boolean(data?.offers.length) && !data?.offers.some((offer) => offer.status === "current");
  const shown = sorted.length ? sorted : mortgageProjectOffers(data?.offers ?? [], answers, term, rateType);
  const visible = showAll ? shown : shown.slice(0, 3);
  const selected = compared.map((id) => shown.find((offer) => offer.id === id)).filter((offer): offer is MortgageOffer => Boolean(offer));
  const insufficiency = ranking === "cost"
    ? pick(language, "Les frais, primes d’assurance et pénalités ne sont pas assez documentés. Les intérêts seuls ne classent pas le coût total.", "Fees, insurance and penalties are undocumented. Interest alone cannot rank total cost.")
    : ranking === "flexibility"
      ? pick(language, "Les privilèges de remboursement et pénalités ne sont pas assez documentés pour classer la flexibilité.", "Prepayment privileges and penalties are not sufficiently documented to rank flexibility.")
      : ranking === "match"
        ? pick(language, "Score indicatif selon les critères publiés. Admissibilité et coût à confirmer.", "Indicative score from published criteria. Eligibility and cost require confirmation.")
        : pick(language, "Un classement exige des offres comparables, actuelles et des critères confirmés.", "Ranking requires comparable current offers and confirmed criteria.");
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
      {answers.mortgage_stage === "purchase" ? <label>{pick(language, "Mise de fonds", "Down payment")}<select value={down} onChange={(e) => { setDown(e.target.value as DownPaymentBand); setCompared([]); }}>
        <option value="unknown">{pick(language, "À préciser", "Not specified")}</option><option value="atleast20">20 % +</option><option value="under20">{pick(language, "Moins de 20 %", "Below 20%")}</option></select></label> : null}
    </div>
    {loadState === "loading" && !data ? <p role="status">{pick(language, "Vérification des taux officiels…", "Checking official rates…")}</p> : null}
    {loadState === "route-missing" || loadState === "api-unavailable" ? <p role="alert" data-testid="smart-match-api-error">{loadState === "route-missing"
      ? pick(language, "La comparaison hypothécaire n’est pas encore disponible dans cette prévisualisation.", "Mortgage comparison is not yet available in this preview.")
      : pick(language, "Le service de comparaison est momentanément indisponible. Les données déjà affichées restent à reconfirmer.", "Comparison is temporarily unavailable. Previously displayed data needs reconfirmation.")}
      {" "}<button type="button" onClick={() => { setLoadState("loading"); setRequestVersion((version) => version + 1); }}>{pick(language, "Réessayer", "Retry")}</button></p> : null}
    {sourcesUnavailable ? <p role="status" data-testid="smart-match-sources-unavailable">{pick(language, "Sources bancaires indisponibles : aucun taux publié vérifié pour le moment.", "Bank sources are unavailable: no published rate can be verified right now.")}</p> : null}
    {staleSources ? <p role="status" data-testid="smart-match-stale">{pick(language, "Données périmées : ces taux ne servent pas à désigner la meilleure offre.", "Stale data: these rates are not used to name a best offer.")}</p> : null}
    {unavailableSources ? <p role="status" data-testid="smart-match-partial-source">{pick(language, "Certaines sources bancaires sont indisponibles; le choix est limité aux sources vérifiées.", "Some bank sources are unavailable; choices are limited to verified sources.")}</p> : null}
    {loadState === "ready" && !sourcesUnavailable ? <div className="smartMatchDecision" role="status"><strong>{onlyStale ? pick(language, "Données périmées", "Stale data") : missingUserInfo ? pick(language, "Informations utilisateur manquantes", "Missing information") : winner ? pick(language, "Taux publié le plus bas parmi les offres comparables", "Lowest published rate among comparable offers") : fitTie ? pick(language, "Correspondances indicatives à égalité", "Indicative fit scores tied") : firstFit !== null ? pick(language, "Correspondance indicative documentée", "Documented indicative fit") : pick(language, "Comparaison insuffisante", "Insufficient comparison")}</strong>
      <p>{onlyStale ? pick(language, "Les taux conservés ne sont plus actuels. Consultez les sources officielles avant de choisir.", "Saved rates are no longer current. Check the official sources before choosing.") : missingUserInfo ? `${pick(language, "Précisez", "Provide")}: ${missingInputs.join(", ")}.` : winner ? `${language === "fr" ? winner.name_fr : winner.name_en} · ${winner.nominal_rate.toFixed(2)} %` : firstFit !== null && !fitTie ? `${language === "fr" ? sorted[0].name_fr : sorted[0].name_en} · ${firstFit}/100. ${insufficiency}` : insufficiency}</p>
      {winner ? <ul><li>{pick(language, "Même durée et même type de taux que les autres offres retenues.", "Same term and rate type as the other shortlisted offers.")}</li><li>{pick(language, "Taux nominal publié plus faible, selon les pages officielles récupérées.", "Lower published nominal rate on the retrieved official pages.")}</li><li>{pick(language, "Admissibilité, frais et taux personnalisés restent à confirmer.", "Eligibility, fees and personalized rates still require confirmation.")}</li></ul> : null}</div>
      : null}
    {data ? <ShoppingSourceStatus data={data} language={language} busy={loadState === "loading"} onRefresh={() => { setLoadState("loading"); setRequestVersion(version => version + 1); }}/> : null}
    {answers.mortgage_stage === "refinance" ? <div className="smartMatchDecision" data-testid="refinance-summary">
      <strong>{pick(language, "Votre refinancement", "Your refinance")}</strong>
      <p>{pick(language, "Nouveau capital", "New principal")}: {money(Number.isFinite(mortgagePrincipal(answers)) ? mortgagePrincipal(answers) : undefined)}</p>
      <p>{pick(language, "Ratio prêt-valeur, autres dettes garanties incluses", "Loan-to-value including other secured debt")}: {refinance.ltv?.toFixed(1) ?? pick(language, "N/D", "N/A")} %</p>
      <p>{pick(language, "Frais et pénalité payés comptant, non financés", "Fees and penalty paid upfront, not financed")}: {money(refinance.costs ?? undefined)}</p>
      <p>{pick(language, "Seuil indicatif : 80 %, sous réserve d’approbation. Un emprunt supplémentaire n’est pas une économie.", "Indicative limit: 80%, subject to approval. Additional debt is not savings.")}</p>
      <a href="https://www.canada.ca/en/financial-consumer-agency/services/mortgages/borrow-home-equity.html" target="_blank" rel="noopener noreferrer">{pick(language, "Règles et frais — ACFC", "Rules and fees — FCAC")}</a>
    </div> : null}
    {loadState === "ready" && !shown.length && !sourcesUnavailable ? <div role="status" data-testid="smart-match-project-empty">
      <p>{pick(language, "Aucune offre vérifiée pour ce projet. Demandez une soumission personnalisée.", "No verified offer for this project. Request a personal quote.")}</p>
      {[...new Map((data?.offers ?? []).map((offer) => [offer.institution, offer.source_url])).entries()].map(([institution, url]) => <p key={institution}><a href={url} target="_blank" rel="noopener noreferrer">{pick(language, `Consulter ${institution} pour une soumission`, `Contact ${institution} for a quote`)}</a></p>)}
    </div> : null}
    <div className="smartMatchGrid">{visible.map((offer) => { const estimate = estimates.get(offer.id) ?? mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable");
      const fit = mortgageFit(offer, shown, answers, down, term);
      const comparableRates = shown.filter((item) => item.status === "current" && item.insured_only === offer.insured_only).map((item) => item.nominal_rate);
      const bestComparable = comparableRates.length ? Math.min(...comparableRates) : null;
      return <article key={offer.id} className={winner?.id === offer.id ? "smartMatchWinner" : ""}>
        <InstitutionIdentity name={offer.institution}/><span> {offer.rate_type === "fixed" ? pick(language, "fixe", "fixed") : pick(language, "variable", "variable")}</span><h3>{language === "fr" ? offer.name_fr : offer.name_en}</h3>
        {!eligibleMortgage(offer, answers, down, term) ? <small>{pick(language, "Admissibilité ou fraîcheur non confirmée pour vos critères", "Eligibility or freshness unconfirmed for your criteria")}</small> : null}
        <strong>{offer.nominal_rate.toFixed(2)} %</strong><small>{pick(language, "Taux nominal publié", "Published nominal rate")}{offer.apr !== null ? ` · APR ${offer.apr.toFixed(2)} %` : ""}</small>
        <div className="smartMatchScore"><strong>{fit.score === null ? pick(language, "Score non calculable", "Score unavailable") : `${fit.score} / 100`}</strong>
          <small>{pick(language, "Correspondance indicative · données documentées", "Indicative fit · documented data")} {fit.completeness} %</small></div>
        <ul className="smartMatchReasons">
          <li>{offer.status !== "current" || comparableRates.length < 2 || bestComparable === null ? pick(language, "Comparaison de taux actuel indisponible.", "Current-rate comparison unavailable.") : offer.nominal_rate <= bestComparable ? pick(language, "Taux publié le plus bas parmi les produits comparables affichés.", "Lowest published rate among displayed comparable products.") : pick(language, "Taux publié supérieur à une autre offre comparable affichée.", "Published rate exceeds another displayed comparable offer.")}</li>
          <li>{pick(language, `Terme de ${term / 12} ans et taux ${offer.rate_type === "fixed" ? "fixe" : "variable"} correspondant aux filtres.`, `${term / 12}-year term and ${offer.rate_type} rate match the filters.`)}</li>
          <li>{offer.prepayment_percent != null ? pick(language, `Remboursement anticipé publié : ${offer.prepayment_percent} % du capital initial par an.`, `Published annual lump-sum prepayment: ${offer.prepayment_percent}% of original principal.`) : pick(language, "Privilèges de remboursement anticipé non documentés ici.", "Prepayment privileges are not documented here.")}</li>
        </ul>
        <p className="smartMatchTradeoff">{pick(language, offer.rate_type === "variable" ? "Compromis : le taux peut monter; frais et approbation personnelle restent à confirmer." : "Compromis : pénalités de rupture et approbation personnelle restent à confirmer.", offer.rate_type === "variable" ? "Trade-off: the rate may rise; fees and personal approval remain unconfirmed." : "Trade-off: break penalties and personal approval remain unconfirmed.")}</p>
        <details><summary>{pick(language, "Pourquoi ce classement ?", "Why this ranking?")}</summary>
          <p>{pick(language, "Score indicatif : critères et poids ci-dessous. Une composante inconnue empêche le score final. Admissibilité et coût total restent à confirmer.", "Indicative score: criteria and weights below. An unknown component prevents a final score. Eligibility and total cost remain unconfirmed.")}</p>
          <p>{pick(language, "Composantes connues", "Known components")}: {Object.entries(fit.components).map(([key, value]) => `${pick(language, MATCH_COMPONENT_LABELS[key as keyof typeof DEFAULT_MATCH_WEIGHTS].fr, MATCH_COMPONENT_LABELS[key as keyof typeof DEFAULT_MATCH_WEIGHTS].en)} ${value === null ? pick(language, "N/D", "N/A") : `${value}/100`} (${DEFAULT_MATCH_WEIGHTS[key as keyof typeof DEFAULT_MATCH_WEIGHTS]}%)`).join(" · ")}</p>
          {fit.missing.length ? <p>{pick(language, "Critères manquants", "Missing criteria")}: {fit.missing.map((key) => pick(language, MATCH_COMPONENT_LABELS[key].fr, MATCH_COMPONENT_LABELS[key].en)).join(", ")}</p> : null}
          {offer.prepayment_source_url ? <a href={offer.prepayment_source_url} target="_blank" rel="noopener noreferrer">{pick(language, "Source des remboursements anticipés", "Prepayment source")}</a> : null}
        </details>
        {answers.mortgage_stage === "refinance" ? <p>{pick(language, "Économie nette sur le terme restant (taux constants, sans capital supplémentaire)", "Net savings over the remaining term (constant rates, no additional debt)")}: {money(refinanceAnalysis(answers, offer.nominal_rate, term, offer.rate_type === "variable").savings ?? undefined)}</p> : null}
        <p>{pick(language, "Versement estimé", "Estimated monthly payment")} : {money(estimate?.monthly)}</p><p>{pick(language, "Intérêts estimés sur le terme", "Estimated term interest")} : {money(estimate?.interest)}</p>
        {offer.rate_type === "variable" ? <p>{pick(language, "Si le taux varie de ±1 point, le versement recalculé serait", "With a ±1 point rate change, recalculated payment would be")} {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate - 1, Number(answers.amortization), term, true)?.monthly)} – {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate + 1, Number(answers.amortization), term, true)?.monthly)}.</p> : null}
        <details><summary>{pick(language, "Voir les conditions", "See conditions")}</summary><p>{pick(language, offer.eligibility_fr, offer.eligibility_en)}</p><p>{pick(language, offer.fees_fr ?? "Frais réels à confirmer.", offer.fees_en ?? "Actual fees require confirmation.")}</p><p>{pick(language, offer.prepayment_fr ?? "Remboursement anticipé et pénalités à confirmer.", offer.prepayment_en ?? "Prepayment privileges and penalties require confirmation.")}</p></details>
        <small>{offer.status === "current" ? pick(language, "Page officielle vérifiée", "Official page checked") : pick(language, "Donnée périmée", "Stale data")} · {new Date(offer.fetched_at).toLocaleString(language === "fr" ? "fr-CA" : "en-CA")}</small>
        <footer><button type="button" aria-pressed={compared.includes(offer.id)} onClick={() => choose(offer.id)}>{pick(language, "Comparer", "Compare")}</button><a href={offer.source_url} target="_blank" rel="noopener noreferrer">{pick(language, "Offre officielle", "Official offer")}</a></footer>
      </article>; })}</div>
    {shown.length > 3 ? <button type="button" className="smartMatchMore" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>{showAll ? pick(language, "Voir les trois premières offres", "Show first three offers") : pick(language, `Voir toutes les offres (${shown.length})`, `See all offers (${shown.length})`)}</button> : null}
    {selected.length >= 2 ? <div className="smartMatchSummary"><strong>{pick(language, "Résumé de vos choix", "Your comparison")}</strong><ul>{selected.map((offer) => <li key={offer.id}>{offer.institution} · {offer.nominal_rate.toFixed(2)} % · {pick(language, "versement estimé", "estimated payment")} {money(mortgageEstimate(mortgagePrincipal(answers), offer.nominal_rate, Number(answers.amortization), term, offer.rate_type === "variable")?.monthly)}</li>)}</ul><small>{pick(language, "Même terme sélectionné. Vérifiez les conditions et frais de chaque offre avant de décider.", "Selected term is the same. Check each offer’s conditions and fees before deciding.")}</small></div> : null}
    <p className="smartMatchNote">{pick(language, "Les taux peuvent changer sans préavis. L’APR publié utilise les hypothèses de chaque institution. Les intérêts estimés supposent un taux constant et excluent assurance, pénalités et frais non publiés. Une soumission personnelle reste nécessaire.", "Rates may change without notice. Published APR uses each lender’s assumptions. Estimated interest assumes a constant rate and excludes insurance, penalties and unpublished fees. A personal quote is still needed.")}</p>
  </section>;
}
