import type { FocusFundamentalOverlaySnapshot } from "@/lib/types";

type Quarter = FocusFundamentalOverlaySnapshot["quarterly_financials"][number];

function periodDay(value?: string | null) {
  // A fiscal period ends on a calendar date, not at a user's local midnight.
  if (!value) return "";
  const day = value.slice(0, 10);
  return day && /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(value)) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day ? day : "";
}

export function dayLabel(day: string, fr: boolean) {
  const key = periodDay(day);
  return key ? new Date(key).toLocaleDateString(fr ? "fr-CA" : "en-CA", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
  }) : fr ? "N/D" : "N/A";
}

export function stamp(value: string | null | undefined, fr: boolean) {
  if (!value || !periodDay(value) || !/T.*(Z|[+-]\d\d:\d\d)$/.test(value)) return fr ? "N/D" : "N/A";
  return new Date(value).toLocaleString(fr ? "fr-CA" : "en-CA", {
    timeZone: "America/Toronto", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }) + (fr ? " HE" : " ET");
}

export function revenueRows(rows: Quarter[], currency: string | null | undefined, fr: boolean, received: number) {
  const locale = fr ? "fr-CA" : "en-CA";
  const na = fr ? "N/D" : "N/A";
  const entries = rows.map(row => ({row, day: periodDay(row.period_end)}))
    .sort((a,b) => b.day.localeCompare(a.day)).slice(0,4);
  const latest = entries[0]?.day;
  return {
    old: !!latest && received - Date.parse(latest) > 365 * 86400000,
    rows: entries.map(({day, row}) => {
      const date = dayLabel(day, fr);
      const value = row.total_revenue;
      if (value == null || !Number.isFinite(value)) return {day,date,amount:na,exact:na};
      const unit = row.currency ?? currency;
      const code = unit && /^[A-Z]{3}$/.test(unit) ? unit : na;
      const exact = value.toLocaleString(locale, {maximumFractionDigits:20}) + " " + code;
      const scale = Math.abs(value) >= 1e9 ? 1e9 : Math.abs(value) >= 1e6 ? 1e6 : 1;
      const n = (Math.abs(value)/scale).toLocaleString(locale,{maximumFractionDigits:2});
      const suffix = scale===1 ? "" : scale===1e6 ? "M" : fr ? "G" : "B";
      const sign = value<0 ? "−" : "";
      const amount = value!==0 && Math.abs(value)<.005 ? exact : sign + (code!=="CAD"
        ? n + (suffix ? " "+suffix : "") + " " + code
        : fr ? n + " " + suffix + "$ CA" : "CA$" + n + suffix);
      return {day,date,amount,exact};
    }),
  };
}
