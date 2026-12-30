// A monetary unit belongs to its own reported field, never to the market or ticker.
export function filingValues(language: "fr" | "en", exact: boolean) {
  const fr = language === "fr";
  const locale = fr ? "fr-CA" : "en-CA";
  const missing = fr ? "N/D" : "N/A";
  const number = (n: number | null, price = false, compact = false) => {
    if (n == null || !Number.isFinite(n)) return missing;
    const size = Math.abs(n);
    if (!exact && size && size < 0.01) return (n < 0 ? "−" : "") + (fr ? "<0,01" : "<0.01");
    return (n || 0).toLocaleString(locale, exact ? { maximumSignificantDigits: 21 } : {
      notation: compact && size >= 1e6 ? "compact" : "standard",
      minimumFractionDigits: price ? 2 : 0, maximumFractionDigits: 2,
    });
  };
  const money = (n: number | null, code: string | null | undefined, compact = true) =>
    Number.isFinite(n) ? number(n, !compact, compact) + " " +
      (code?.trim() || (fr ? "— devise non fournie" : "— currency unavailable")) : missing;
  const range = (r: { listing: string; low: number; high: number; currency: string }) =>
    r.listing + ": " + number(r.low, true) + "–" + money(r.high, r.currency, false);
  return { number, money, range };
}
