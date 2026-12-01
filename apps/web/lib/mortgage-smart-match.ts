import type { ShoppingAnswers } from "./shoppingWizard";

export type MortgageOffer = {
  id: string; institution: string; name_fr: string; name_en: string;
  nominal_rate: number; apr: number | null; rate_type: "fixed" | "variable";
  term_months: number; max_amortization_years: number | null;
  insured_only: boolean; max_property_value?: number | null; provinces: string[] | null;
  stages: string[]; eligibility_fr: string; eligibility_en: string;
  fees_fr: string | null; fees_en: string | null;
  prepayment_fr: string | null; prepayment_en: string | null;
  source_url: string; fetched_at: string; status: "current" | "stale";
};

export type MortgageRanking = "rate" | "cost" | "flexibility" | "match";
export type DownPaymentBand = "unknown" | "under20" | "atleast20";
export type MortgageEstimate = { monthly: number; interest: number; balance: number };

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

export function eligibleMortgage(offer: MortgageOffer, answers: ShoppingAnswers, down: DownPaymentBand, termMonths: number): boolean {
  const province = String(answers.province ?? "");
  const stage = String(answers.mortgage_stage ?? "");
  const amortization = Number(answers.amortization);
  const principal = Number(answers.loan_amount);
  // With less than 20% down, the property value is strictly below principal / 0.8.
  // If that bound exceeds a lender's cap, we cannot establish eligibility.
  const priceCapConfirmed = offer.max_property_value == null || (down === "under20" && Number.isFinite(principal) && principal > 0 && principal < offer.max_property_value * 0.8);
  return offer.status === "current" && Number.isFinite(offer.nominal_rate) && offer.nominal_rate > 0 && offer.nominal_rate < 30 && offer.term_months === termMonths &&
    (!offer.provinces || offer.provinces.includes(province)) && offer.stages.includes(stage) &&
    Number.isFinite(amortization) && (offer.max_amortization_years === null || amortization <= offer.max_amortization_years) &&
    priceCapConfirmed && (down === "unknown" || offer.insured_only === (down === "under20"));
}

export function mortgageOrder(offers: MortgageOffer[], answers: ShoppingAnswers, down: DownPaymentBand, termMonths: number, ranking: MortgageRanking, rateType: "fixed" | "variable") {
  const principal = Number(answers.loan_amount);
  const amortization = Number(answers.amortization);
  const eligible = offers.filter((offer) => offer.rate_type === rateType && eligibleMortgage(offer, answers, down, termMonths));
  const estimates = new Map(eligible.map((offer) => [offer.id, mortgageEstimate(principal, offer.nominal_rate, amortization, termMonths, offer.rate_type === "variable")]));
  // The published pages do not establish all fees, penalties or prepayment
  // privileges. Sorting those criteria by interest would imply a total-cost
  // or flexibility comparison that the evidence cannot support.
  const sorted = ranking === "rate" ? [...eligible].sort((a, b) => a.nominal_rate - b.nominal_rate) : eligible;
  const sameTerms = sorted.length >= 2 && sorted.every((offer) => offer.insured_only === sorted[0].insured_only);
  const winner = down !== "unknown" && sameTerms && ranking === "rate" && sorted[0].nominal_rate < sorted[1].nominal_rate ? sorted[0] : null;
  // True total cost requires actual fees for every offer. Prepayment terms are
  // not quantified by these sources; neither can produce a defensible winner.
  return { sorted, estimates, winner };
}
