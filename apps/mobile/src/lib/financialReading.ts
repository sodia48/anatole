import type { FinancialLanguage } from "@anatole/shared/financial-display";

const decimals = (locale: string) => new Intl.NumberFormat(locale, {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const fr = decimals("fr-CA");
const en = decimals("en-CA");

// Omitted locale retains the comparator's legacy numeric and unavailable labels.
export function financialReading(value: number | null | undefined, suffix = "", language?: FinancialLanguage, exact = false) {
  if (value == null || !Number.isFinite(value)) return language === "en" ? "N/A" : "N/D";
  const number = value === 0 ? 0 : value;
  if (exact) return (language === "fr" ? String(number).replace(".", ",") : String(number)) + suffix;
  const formatter = language === "fr" ? fr : en;
  if (number && Math.abs(number) < 0.005) return (number < 0 ? "−<" : "<") + formatter.format(0.01) + suffix;
  return formatter.format(number) + suffix;
}
