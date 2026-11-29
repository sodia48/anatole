import type { ShoppingProduct } from "./shoppingProductCatalog";
import type { ShoppingAnswers } from "./shoppingWizard";

export type TwelveMonthCost = { amount: number | null; basis: "fee" | "fee_and_interest" | "unavailable" };

export function twelveMonthCost(product: ShoppingProduct, answers: ShoppingAnswers): TwelveMonthCost {
  if (product.category === "banking") {
    return product.monthlyFee === null
      ? { amount: null, basis: "unavailable" }
      : { amount: product.monthlyFee * 12, basis: "fee" };
  }
  if (product.category !== "credit_card" || product.annualFee === null) {
    return { amount: null, basis: "unavailable" };
  }
  const behavior = answers.balance_behavior;
  const balance = behavior === "full" ? 0 : answers.carried_balance;
  if (typeof balance !== "number" || !Number.isFinite(balance) || balance < 0) {
    return { amount: null, basis: "unavailable" };
  }
  if (balance === 0) return { amount: product.annualFee, basis: "fee" };
  if (product.purchaseRate === null) return { amount: null, basis: "unavailable" };
  return { amount: product.annualFee + balance * product.purchaseRate / 100, basis: "fee_and_interest" };
}
