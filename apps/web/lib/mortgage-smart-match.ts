import type { ShoppingAnswers } from "./shoppingWizard";

export type MortgageOffer = {
  id: string; institution: string; name_fr: string; name_en: string;
  nominal_rate: number; apr: number | null; rate_type: "fixed" | "variable";
  term_months: number; max_amortization_years: number | null;
  insured_only: boolean; max_property_value?: number | null; provinces: string[] | null;
  stages: string[]; eligibility_fr: string; eligibility_en: string;
  fees_fr: string | null; fees_en: string | null;
  prepayment_fr: string | null; prepayment_en: string | null;
  prepayment_percent?: number | null; prepayment_source_url?: string | null;
  source_url: string; fetched_at: string; status: "current" | "stale";
};

export type MortgageRanking = "rate" | "cost" | "flexibility" | "match";
export type DownPaymentBand = "unknown" | "under20" | "atleast20";
export type MortgageEstimate = { monthly: number; interest: number; balance: number };
export type MatchWeights = { cost: number; profile: number; flexibility: number; disclosure: number };
export const DEFAULT_MATCH_WEIGHTS: MatchWeights = { cost: 40, profile: 30, flexibility: 20, disclosure: 10 };
export type MortgageFit = {
  score: number | null;
  completeness: number;
  components: { cost: number | null; profile: number | null; flexibility: number | null; disclosure: number | null };
  missing: (keyof MatchWeights)[];
};

/** Fixed Canadian mortgages use nominal interest compounded semi-annually. */
export function mortgageEstimate(principal: number, rate: number, amortizationYears: number, termMonths: number, variable = false): MortgageEstimate | null {
  if (![principal, rate, amortizationYears, termMonths].every(Number.isFinite) || principal <= 0 || rate <= 0 || amortizationYears <= 0 || termMonths <= 0 || termMonths > amortizationYears * 12) return null;
  const monthlyRate = variable ? rate / 1200 : Math.pow(1 + rate / 200, 1 / 6) - 1;
  const periods = Math.round(amortizationYears * 12);
  const monthly = principal * monthlyRate / (1 - Math.pow(1 + monthlyRate, -periods));
  let balance = principal;
  let interest = 0;
  for (let i = 0; i < termMonths; i += 1) {
    const charge = balance * monthlyRate;
    interest += charge;
    balance = Math.max(0, balance + charge - monthly);
  }
  return { monthly, interest, balance };
}

export function mortgagePrincipal(answers: ShoppingAnswers): number {
  const amount = (key: string) => typeof answers[key] === "number" && Number.isFinite(answers[key]) ? Number(answers[key]) : NaN;
  if (answers.mortgage_stage === "renewal") return amount("current_balance");
  if (answers.mortgage_stage === "refinance") {
    const balance = amount("current_balance"), extra = amount("additional_amount");
    return balance > 0 && extra >= 0 ? balance + extra : NaN;
  }
  return amount("loan_amount");
}

export function refinanceAnalysis(answers: ShoppingAnswers, offeredRate?: number, offeredTerm = 60, variable = false) {
  const principal = mortgagePrincipal(answers);
  const value = Number(answers.property_value);
  const liens = typeof answers.other_secured_debt === "number" ? answers.other_secured_debt : NaN;
  const ltv = value > 0 && Number.isFinite(principal) && liens >= 0 ? (principal + liens) / value * 100 : null;
  const penalty = answers.prepayment_penalty, fees = answers.refinance_fees;
  const costs = answers.refinance_costs_known === "yes" && typeof penalty === "number" && penalty >= 0 && typeof fees === "number" && fees >= 0 && Number.isFinite(penalty + fees) ? penalty + fees : null;
  const months = Number(answers.remaining_term_months);
  const horizon = Number.isInteger(months) && months > 0 ? Math.min(months, offeredTerm) : 0;
  const old = mortgageEstimate(Number(answers.current_balance), Number(answers.current_rate), Number(answers.remaining_amortization), horizon, answers.current_rate_type === "variable");
  const next = mortgageEstimate(principal, Number(offeredRate), Number(answers.amortization), horizon, variable);
  // Cash-out financing has a different purpose and principal: no false savings comparison.
  const savings = answers.additional_amount === 0 && costs !== null && ["fixed", "variable"].includes(String(answers.current_rate_type)) && old && next ? old.interest - next.interest - costs : null;
  return { principal, ltv, costs, savings, horizon, monthly: next?.monthly ?? null };
}

export function mortgageProjectDown(answers: ShoppingAnswers, down: DownPaymentBand): DownPaymentBand {
  if (answers.mortgage_stage === "refinance") return (refinanceAnalysis(answers).ltv ?? Infinity) <= 80 ? "atleast20" : "unknown";
  if (answers.mortgage_stage === "renewal") return answers.existing_insurance === "yes" ? "under20" : answers.existing_insurance === "no" ? "atleast20" : "unknown";
  return down;
}

/** Exploration may include stale data, but never a different project or province. */
export function mortgageProjectOffers(offers: MortgageOffer[], answers: ShoppingAnswers, term: number, type: "fixed" | "variable") {
  return offers.filter((offer) => offer.stages.includes(String(answers.mortgage_stage)) && offer.term_months === term && offer.rate_type === type && (!offer.provinces || offer.provinces.includes(String(answers.province))));
}

export function eligibleMortgage(offer: MortgageOffer, answers: ShoppingAnswers, down: DownPaymentBand, termMonths: number): boolean {
  down = mortgageProjectDown(answers, down);
  if (answers.mortgage_stage === "refinance" && (refinanceAnalysis(answers).ltv ?? Infinity) > 80) return false;
  const province = String(answers.province ?? "");
  const stage = String(answers.mortgage_stage ?? "");
  const amortization = Number(answers.amortization);
  const principal = mortgagePrincipal(answers);
  // With less than 20% down, the property value is strictly below principal / 0.8.
  // If that bound exceeds a lender's cap, we cannot establish eligibility.
  const priceCapConfirmed = offer.max_property_value == null || (down === "under20" && Number.isFinite(principal) && principal > 0 && principal < offer.max_property_value * 0.8);
  return offer.status === "current" && Number.isFinite(offer.nominal_rate) && offer.nominal_rate > 0 && offer.nominal_rate < 30 && offer.term_months === termMonths &&
    (!offer.provinces || offer.provinces.includes(province)) && offer.stages.includes(stage) &&
    Number.isFinite(amortization) && (offer.max_amortization_years === null || amortization <= offer.max_amortization_years) &&
    priceCapConfirmed && (down === "unknown" || offer.insured_only === (down === "under20"));
}

/** A transparent indicative match, never a lender's credit decision or total-cost quote. */
export function mortgageFit(
  offer: MortgageOffer, peers: MortgageOffer[], answers: ShoppingAnswers, down: DownPaymentBand,
  termMonths: number, weights: MatchWeights = DEFAULT_MATCH_WEIGHTS,
): MortgageFit {
  if (Object.values(weights).some((weight) => !Number.isFinite(weight) || weight < 0) ||
      Object.values(weights).reduce((sum, weight) => sum + weight, 0) !== 100) {
    throw new Error("Mortgage match weights must be non-negative and total 100");
  }
  const principal = mortgagePrincipal(answers);
  const amortization = Number(answers.amortization);
  const estimate = mortgageEstimate(principal, offer.nominal_rate, amortization, termMonths, offer.rate_type === "variable");
  const comparableInterest = peers.filter((row) => row.rate_type === offer.rate_type &&
    row.insured_only === offer.insured_only && eligibleMortgage(row, answers, down, termMonths))
    .map((row) => mortgageEstimate(principal, row.nominal_rate, amortization, termMonths, row.rate_type === "variable")?.interest)
    .filter((interest): interest is number => interest !== undefined && interest !== null && interest > 0);
  const minInterest = comparableInterest.length ? Math.min(...comparableInterest) : null;
  const cost = offer.status === "current" && estimate && minInterest ? Math.min(100, Math.round(100 * minInterest / estimate.interest)) : null;
  const profile = mortgageProjectDown(answers, down) !== "unknown" && eligibleMortgage(offer, answers, down, termMonths) ? 100 : null;
  const flexibility = offer.status === "current" && typeof offer.prepayment_percent === "number" &&
    Number.isFinite(offer.prepayment_percent) && offer.prepayment_source_url
    ? Math.round(Math.min(100, offer.prepayment_percent / 20 * 100)) : null;
  // This component rewards verifiable fee disclosure, not a claim that fees are low.
  const disclosure = offer.status === "current" && offer.apr != null && offer.fees_fr && offer.fees_en ? 100 : null;
  const components = { cost, profile, flexibility, disclosure };
  const missing = Object.entries(components).filter(([, value]) => value === null).map(([key]) => key as keyof MatchWeights);
  const completeness = Object.entries(weights).reduce((sum, [key, weight]) =>
    sum + (components[key as keyof typeof components] === null ? 0 : weight), 0);
  const score = missing.length || offer.status !== "current" ? null : Math.round(
    (cost! * weights.cost + profile! * weights.profile + flexibility! * weights.flexibility + disclosure! * weights.disclosure) / 100,
  );
  return { score, completeness, components, missing };
}

export function mortgageOrder(offers: MortgageOffer[], answers: ShoppingAnswers, down: DownPaymentBand, termMonths: number, ranking: MortgageRanking, rateType: "fixed" | "variable") {
  const principal = mortgagePrincipal(answers);
  const amortization = Number(answers.amortization);
  const eligible = offers.filter((offer) => offer.rate_type === rateType && eligibleMortgage(offer, answers, down, termMonths));
  const estimates = new Map(eligible.map((offer) => [offer.id, mortgageEstimate(principal, offer.nominal_rate, amortization, termMonths, offer.rate_type === "variable")]));
  // The published pages do not establish all fees, penalties or prepayment
  // privileges. Sorting those criteria by interest would imply a total-cost
  // or flexibility comparison that the evidence cannot support.
  const sorted = ranking === "rate" ? [...eligible].sort((a, b) => a.nominal_rate - b.nominal_rate) :
    ranking === "match" ? [...eligible].sort((a, b) => {
      const left = mortgageFit(a, eligible, answers, down, termMonths).score;
      const right = mortgageFit(b, eligible, answers, down, termMonths).score;
      return left === null && right === null ? 0 : left === null ? 1 : right === null ? -1 : right - left;
    }) : eligible;
  const sameTerms = sorted.length >= 2 && sorted.every((offer) => offer.insured_only === sorted[0].insured_only);
  const winner = mortgageProjectDown(answers, down) !== "unknown" && sameTerms && ranking === "rate" && sorted[0].nominal_rate < sorted[1].nominal_rate ? sorted[0] : null;
  // True total cost requires actual fees for every offer. Prepayment terms are
  // not quantified by these sources; neither can produce a defensible winner.
  return { sorted, estimates, winner };
}
