type Language = "fr" | "en";

export function readingValue(value: number | null | undefined, language: Language, unit = "", fixed = false): string {
  if (value == null || !Number.isFinite(value)) return language === "fr" ? "N/D" : "N/A";
  const tiny = value !== 0 && Math.abs(value) < 0.005;
  const magnitude = tiny ? 0.01 : value === 0 ? 0 : value;
  const number = magnitude.toLocaleString(language === "fr" ? "fr-CA" : "en-CA", {
    maximumFractionDigits: 2, minimumFractionDigits: fixed ? 2 : 0,
  });
  return (tiny ? (value < 0 ? "−<" : "+<") : "") + number + (unit ? " " + unit : "");
}

export function readingPercent(value: number | null | undefined, language: Language) {
  return readingValue(value, language, "%", true);
}

// Session keys are calendar dates, not device-local timestamps.
export function sessionLabel(value: string | null | undefined, language: Language) {
  if (value && /^\d{4}-\d\d-\d\d$/.test(value)) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  return language === "fr" ? "N/D" : "N/A";
}

// A clock reading needs an explicit offset. Never fall back to device time.
export function readingInstant(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  return sessionLabel(day, "en") === day ? Date.parse(value) : NaN;
}

export function timestampLabel(value: string | null | undefined, language: Language) {
  if (value && /^\d{4}-\d\d-\d\d$/.test(value)) return sessionLabel(value, language);
  const date = new Date(readingInstant(value));
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(language === "fr" ? "fr-CA" : "en-CA", { dateStyle: "short", timeStyle: "short", timeZone: "America/Toronto" }) + (language === "fr" ? " HE" : " ET")
    : language === "fr" ? "N/D" : "N/A";
}
