type Language = "fr" | "en";

export function amount(value: number | null, unit: string, lang: Language, full = false) {
  if (value == null || !Number.isFinite(value)) return lang === "fr" ? "N/D" : "N/A";
  const fr = lang === "fr";
  const compact = !full && Math.abs(value) >= 1e6 && ["currency", "persons", "units"].includes(unit);
  const digits = full ? 20 : unit === "cad_per_usd" ? 4 : 2;
  const formatted = value.toLocaleString(lang + "-CA", {
    notation: compact ? "compact" : "standard",
    minimumFractionDigits: full ? 0 : unit === "cad_per_usd" ? 3 : unit === "percent" || unit === "currency" ? 2 : 0,
    ...(value && Math.abs(value) < .01 && !full ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: digits }),
  }).replace(/^-/, "−");
  switch (unit) {
    case "currency": return fr ? formatted + (compact ? "$" : " $") : "$" + formatted;
    case "percent": return formatted + (fr ? " %" : "%");
    case "points": return formatted + (fr ? " pt de pourcentage" : " pp");
    case "cad_per_usd": return formatted + " CAD/USD";
    case "cad_per_barrel": return formatted + " CAD/b";
    case "cad_per_ounce": return formatted + " CAD/oz";
    default: return formatted;
  }
}

export function delta(value: number | null, kind: string, lang: Language, unit = "") {
  return (value != null && value > 0 ? "+" : "") + amount(value, kind === "absolute" ? unit : kind, lang);
}
