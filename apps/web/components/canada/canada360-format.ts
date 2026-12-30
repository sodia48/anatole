type Language = "fr" | "en";

// Inputs are already scaled. Preserve sub-cent values and the sign of a change.
export function amount(value: number | null, unit: string, lang: Language, full = false, signed = false) {
  if (value == null || !Number.isFinite(value)) return lang === "fr" ? "N/D" : "N/A";
  const n = Math.abs(value);
  const compact = !full && n >= 1e6 && ["currency", "persons", "units"].includes(unit);
  const tiny = !full && n > 0 && n < .005;
  const sign = value < 0 ? "−" : value && (signed || tiny) ? "+" : "";
  const formatted = sign + (tiny ? "<" : "") + (tiny ? .01 : n).toLocaleString(lang + "-CA",
    full ? { maximumSignificantDigits: 21 } : {
      notation: compact ? "compact" : "standard",
      minimumFractionDigits: unit === "percent" || unit === "currency" ? 2 : 0,
      maximumFractionDigits: 2,
    });
  switch (unit) {
    case "currency": return formatted + " CAD";
    case "percent": return formatted + (lang === "fr" ? " %" : "%");
    case "points": return formatted + " pp";
    case "cad_per_usd": return signed ? formatted + " CAD/USD" : "1 USD = " + formatted + " CAD";
    case "cad_per_barrel": return formatted + " CAD/b";
    case "cad_per_ounce": return formatted + " CAD/oz";
    default: return formatted;
  }
}

export function delta(value: number | null, kind: string, lang: Language, unit = "", full = false) {
  return amount(value, kind === "absolute" ? unit : kind, lang, full, true);
}
