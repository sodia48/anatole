// Monetary amounts, percent values and ratios already use their display units.
// A positive or negative sub-cent value must not read as a real zero.
export function fundNumber(v: number | null | undefined, locale: string, exact = false) {
  if (v == null || !Number.isFinite(v)) return locale === "fr-CA" ? "N/D" : "N/A";
  if (!exact && v !== 0 && Math.abs(v) < 0.005) {
    return (v < 0 ? "-<" : "+<") + (0.01).toLocaleString(locale);
  }
  return (v || 0).toLocaleString(locale, exact ? {maximumSignificantDigits:21} : {maximumFractionDigits:2});
}
