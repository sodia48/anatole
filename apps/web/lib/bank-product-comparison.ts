import type { ShoppingAnswers } from "./shoppingWizard";
export type BankProduct = { excluded_provinces?: string[]; eligibility_source_url?: string; id: string; institution: string; name: string; categories: ("chequing" | "savings")[]; monthly_fee: number | null; annual_rate: number | null; unlimited_transactions: boolean | null; branch_service: boolean | null; conditions_fr: string; conditions_en: string; source_url: string; fetched_at: string; status: "current" | "stale"; pricing: "published" | "quote" };
export function bankComparison(product: BankProduct, peers: BankProduct[], answers: ShoppingAnswers) {
  const savings = answers.banking_goal === "savings";
  const balance = typeof answers.average_balance === "number" ? answers.average_balance : NaN;
  const current = product.status === "current" && product.pricing === "published";
  const fee = current && product.monthly_fee !== null && Number.isFinite(product.monthly_fee) && product.monthly_fee >= 0 ? product.monthly_fee : null;
  const rate = current && product.annual_rate !== null && Number.isFinite(product.annual_rate) && product.annual_rate >= 0 ? product.annual_rate : null;
  const known = [fee !== null, savings ? rate !== null : product.unlimited_transactions === true, product.branch_service !== null, Boolean(answers.branch_need)];
  const complete = current && known.every(Boolean);
  const comparable = peers.filter(p => p.status === "current" && p.pricing === "published" && p.monthly_fee !== null && (savings ? p.annual_rate !== null : p.unlimited_transactions === true));
  const annualFees = fee === null ? null : 12 * fee;
  const annualInterest = rate === null || !Number.isFinite(balance) || balance < 0 ? null : balance * rate / 100;
  let score: number | null = null;
  if (complete && comparable.length >= 2 && (!savings || annualInterest !== null)) {
    const needsBranch = answers.branch_need !== "never";
    const fit = !needsBranch || product.branch_service ? 100 : 0;
    if (savings) {
      const best = Math.max(...comparable.map(p=>p.annual_rate!));
      const yieldScore = best === 0 ? 100 : rate! / best * 100;
      const lowestFee = Math.min(...comparable.map(p=>p.monthly_fee!));
      score = Math.round(.7 * yieldScore + .2 * (fee === lowestFee ? 100 : 100 * lowestFee / fee!) + .1 * fit);
    } else {
      const lowest = Math.min(...comparable.map(p=>p.monthly_fee!));
      score = Math.round(.6 * (fee === lowest ? 100 : 100 * lowest / fee!) + .4 * fit);
    }
  }
  return { score, completeness: current ? known.filter(Boolean).length * 25 : 0, annualFees, annualInterest };
}
