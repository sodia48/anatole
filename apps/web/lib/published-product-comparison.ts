import type { ShoppingAnswers } from "./shoppingWizard";

export type PublishedCategory = "credit_card" | "gic" | "credit_line" | "personal_loan";
export type PublishedProduct = {
  id: string; category: PublishedCategory; institution: string; name: string;
  annual_fee: number | null; annual_rate: number | null; term_months: number | null;
  conditions_fr: string; conditions_en: string; source_url: string; fetched_at: string;
  status: "current" | "stale"; pricing: "published" | "quote";
  excluded_provinces?: string[]; eligibility_source_url?: string | null;
};

export function publishedEligible(product: PublishedProduct, answers: ShoppingAnswers) {
  return !(product.excluded_provinces ?? []).includes(String(answers.province));
}

const known = (value: number | null): value is number => value !== null && Number.isFinite(value) && value >= 0;

export function publishedEstimate(product: PublishedProduct, answers: ShoppingAnswers) {
  if (product.status !== "current" || product.pricing !== "published" || !publishedEligible(product, answers)) return null;
  if (product.category === "credit_card") {
    const balance = answers.balance_behavior === "full" ? 0 : answers.carried_balance;
    if (!known(product.annual_fee) || !known(product.annual_rate) || typeof balance !== "number" || !Number.isFinite(balance) || balance < 0) return null;
    // Constant carried balance, simple annual purchase interest, no fees/rewards
    // beyond the known annual fee. Not an actual statement or total credit cost.
    return product.annual_fee + balance * product.annual_rate / 100;
  }
  if (product.category === "gic") {
    const balance = answers.average_balance;
    // Annual, non-reinvested interest only. Different maturities never become
    // interchangeable and a tax wrapper is never inferred from an account.
    return known(product.annual_rate) && typeof balance === "number" && Number.isFinite(balance) && balance > 0
      ? balance * product.annual_rate / 100 : null;
  }
  return null;
}

export function publishedScore(product: PublishedProduct, peers: PublishedProduct[], answers: ShoppingAnswers): number | null {
  const value = publishedEstimate(product, answers);
  if (value === null) return null;
  const comparable = peers.filter(peer => peer.category === product.category && peer.term_months === product.term_months && publishedEstimate(peer, answers) !== null);
  // Multiple terms from one GIC issuer are not multiple competing offers.
  if (new Set(comparable.map(peer => peer.institution)).size < 2) return null;
  if (product.category === "credit_card") {
    // Paying in full requires rewards/benefits data to assess fit; never invent it.
    if (!['carry', 'sometimes'].includes(String(answers.balance_behavior)) || !(Number(answers.carried_balance) > 0)) return null;
    const lowest = Math.min(...comparable.map(peer => publishedEstimate(peer, answers)!));
    return value === lowest ? 100 : Math.round(100 * lowest / value);
  }
  if (product.category === "gic") {
    const highest = Math.max(...comparable.map(peer => publishedEstimate(peer, answers)!));
    return highest === 0 ? 100 : Math.round(100 * value / highest);
  }
  return null;
}

export function orderPublished(products: PublishedProduct[], answers: ShoppingAnswers, priority: string) {
  const rows = products.map(p => ({ p, estimate: publishedEstimate(p, answers), score: publishedScore(p, products, answers) }));
  const metric = (row: typeof rows[number]) => {
    if (row.p.status !== "current" || row.p.pricing !== "published") return null;
    const value = priority === "rate" ? row.p.annual_rate : priority === "fee" ? row.p.annual_fee : row.score;
    return known(value) ? value : null;
  };
  return rows.sort((a, b) => {
    const left = metric(a), right = metric(b);
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return priority === "fit" || (priority === "rate" && a.p.category === "gic") ? right - left : left - right;
  });
}
