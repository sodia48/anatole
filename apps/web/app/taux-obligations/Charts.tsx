import type { CanadaCurve, CurveHistory } from "@/lib/fixed-income";
import type { CSSProperties } from "react";
import styles from "@/components/fixed-income/FixedIncomeClient.module.css";

export const tenors = ["2Y", "3Y", "5Y", "7Y", "10Y", "Long"];
type Row = CurveHistory["observations"][number];
type Value = number | null | undefined;
const valid = (v: Value): v is number => v != null && Number.isFinite(v);
const dates = (locale: string, clock: boolean) => new Intl.DateTimeFormat(locale, {
  timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
  ...(clock && { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }),
});
const dateFormats = [false, true].map(clock => [dates("fr-CA", clock), dates("en-CA", clock)]);
export function observation(raw?: string | null, clock = false) {
  if (!raw) return null;
  // Observation dates are calendar dates. Only the generation timestamp is an instant.
  const date = new Date(clock ? raw : raw.slice(0, 10));
  if (!Number.isFinite(date.valueOf())) return raw;
  const [fr,en] = dateFormats[Number(clock)];
  return <time dateTime={raw}>
    <span className={styles.fr}>{fr.format(date).replace(/^1 /, "1ᵉʳ ")}</span>
    <span className={styles.en}>{en.format(date)}</span>
  </time>;
}
type Unit = "rate" | "bp" | "distance" | "years" | "axis";
const locales = ["fr-CA", "en-CA"] as const;
const units = {rate:[" %"," %"], bp:[" pb"," bp"], distance:[" pb"," bp"], years:[" ans"," years"], axis:[" pb"," bp"]};
const exact = locales.map(locale => new Intl.NumberFormat(locale, { maximumSignificantDigits:21 }));
const short = [0, 1, 2].map(mode => locales.map(locale => new Intl.NumberFormat(locale, {
  minimumFractionDigits: mode === 2 ? 2 : 0, maximumFractionDigits: 2,
  signDisplay: mode === 1 ? "exceptZero" : "auto",
})));

export function rounded(n: number, i: number, signed = false, rate = false) {
  if (n && Math.abs(n) < 0.01) return (n < 0 ? "−" : signed ? "+" : "") + (i ? "<0.01" : "<0,01");
  return short[rate ? 2 : Number(signed)][i].format(n || 0);
}
export function precision(brief: string, full: string) {
  if (brief === full) return brief;
  return <><span className={styles.brief}>{brief}</span><span className={styles.full}>{full}</span></>;
}
export function measure(n: Value, unit: Unit = "rate", detail = true) {
  if (!valid(n)) return <><span className={styles.fr}>N/D</span><span className={styles.en}>N/A</span></>;
  const value = (i: number) => {
    const brief = rounded(n, i, unit === "bp", unit === "rate") + units[unit][i];
    if (!detail || Number(n.toFixed(2)) === n) return brief;
    const full = (unit === "bp" && n > 0 ? "+" : "") + exact[i].format(n) + units[unit][i];
    return precision(brief, full);
  };
  return <><span className={styles.fr}>{value(0)}</span><span className={styles.en}>{value(1)}</span></>;
}
export const pct = (n: Value) => measure(n);
export function term(key: string) {
  const interval = key.replace("-", "–").replace(">", "> ");
  return <><span className={styles.fr}>{key === "Long" ? "Long terme" : interval.replace("Y", " ans")}</span>
    <span className={styles.en}>{key === "Long" ? "Long term" : interval.replace("Y", " years")}</span></>;
}

export function periodRows(rows: Row[], period: string) {
  // Valet includes extra calendar days to handle holidays. Anchor to the
  // latest actual observation, clamping month ends (March 31 -> February 28).
  if (rows.length < 2 || period === "1D") return rows.slice(-2);
  const start = new Date(rows[rows.length - 1].observed_at);
  if (period === "1W") start.setUTCDate(start.getUTCDate() - 7);
  else {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() - parseInt(period, 10) * (period.endsWith("Y") ? 12 : 1), 1);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    start.setUTCDate(Math.min(day, end.getUTCDate()));
  }
  const first = start.toISOString().slice(0, 10);
  return rows.filter(row => row.observed_at >= first);
}

function Plot({ values, reference, dates, title, period, day, referenceDay }: {
  values: Value[]; reference?: Value[]; dates?: string[]; title: string; period?: string;
  day?: string; referenceDay?: string;
}) {
  const numbers = [...values, ...(reference ?? [])].filter(valid);
  if (values.filter(valid).length < 2 && (!dates || (reference?.filter(valid).length ?? 0) < 2)) return <p role="status">
    <span className={styles.fr}>Il faut deux observations pour tracer la courbe.</span>
    <span className={styles.en}>Two observations are needed to draw the curve.</span>
  </p>;
  const low = Math.min(...numbers), high = Math.max(...numbers);
  const span = high - low;
  // Use five labelled grid lines. Pad both ends to leave room for point markers.
  const unit = span > 0 && span < 0.04 ? 0.001 : 0.01;
  const center = Math.round((high + low) / (2 * unit)) * unit;
  const radius = Math.max(high - center, center - low);
  const step = Math.max(unit, Math.ceil(radius / (1.8 * unit)) * unit);
  const top = center + 2 * step;
  const y = (v: number) => (top - v) / (step * 4) * 100;
  const times = dates?.map(d => Date.parse(d));
  const latest = values.findLastIndex(valid);
  const x = (i: number) => times && times[0] !== times[times.length - 1]
    ? (times[i] - times[0]) / (times[times.length - 1] - times[0]) * 100 : i * 100 / (values.length - 1);
  function path(series: Value[]) {
    return series.map((v, i) => valid(v) ?
      (valid(series[i - 1]) && (!times || times[i] - times[i - 1] <= 5 * 86400000) ? "L" : "M") + (10 * x(i)).toFixed(1) + " " + (2 * y(v)).toFixed(1) : "").join("");
  }
  return <div className={styles.graph} data-timeplot={dates ? true : undefined} data-benchmark={!dates || undefined} role={dates ? "img" : "group"} aria-label={title}>
    {[0,1,2,3,4].map(i => {
      const tick = Number((top - i * step).toFixed(unit === 0.001 ? 3 : 2));
      return <div className={styles.tick} style={{top: i * 25 + "%"}} key={i}>
        {/* The same grid can be 0.001 percentage points apart. Use bp to keep labels distinct. */}
        <span>{unit === 0.001 ? measure(Math.round(tick * 1000) / 10, "axis", false) : measure(tick, "rate", false)}</span>
      </div>;
    })}
    {y(0) >= 0 && y(0) <= 100 && <div className={styles.zero} style={{top: y(0) + "%"}}/>}
    <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
      {reference && <path d={path(reference)} stroke="var(--fi-reference)" strokeDasharray="7 6" strokeWidth="2.25" vectorEffect="non-scaling-stroke" />}
      <path d={path(values)} stroke="var(--fi-blue)" strokeWidth="3.25" vectorEffect="non-scaling-stroke" />
    </svg>
    {values.map((v, i) => valid(v) && (!dates || i === 0 || i === values.length - 1 || !valid(values[i - 1]) || !valid(values[i + 1])) &&
      <span key={i} className={styles.dot} data-latest={i === latest || undefined} style={{left:x(i)+"%", top:y(v)+"%"}} />)}
    {reference?.map((v, i) => valid(v) && (!dates || i === 0 || i === reference.length - 1 || !valid(reference[i-1]) || !valid(reference[i+1])) &&
      <span key={i} className={styles.refDot} style={{left:x(i)+"%", top:y(v)+"%"}} />)}
    {!dates && values.map((v, i) => valid(v) && <a className={styles.probe} key={tenors[i]}
      href={"/taux-obligations?tab=canada&period=" + period + "&tenor=" + tenors[i] + "&p=1#historique"}
      style={{left: x(i) + "%", top: y(v) + "%", "--ratio":x(i)/100, "--level":y(v)/100} as CSSProperties}
      data-below={y(v) < 48 || undefined}
      aria-label={tenors[i] + " · " + day + " · " + exact[1].format(v) + " %" +
        (valid(reference?.[i]) ? " · " + referenceDay + " · " + exact[1].format(reference[i]) + " %" : "")}>
      <span className={styles.tip}>
        <b>Canada · {term(tenors[i])}</b>
        <span><time dateTime={day}>{day}</time><strong>{pct(v)}</strong></span>
        {reference && <span><time dateTime={referenceDay}>{referenceDay}</time><strong>{pct(reference[i])}</strong></span>}
        <small><span className={styles.fr}>Banque du Canada</span><span className={styles.en}>Bank of Canada</span></small>
      </span>
    </a>)}
    {dates && <span className={styles.touchHint}><span className={styles.fr}>Touchez la courbe ou déplacez le curseur pour lire les rendements.</span><span className={styles.en}>Touch the chart or drag the slider to read the yields.</span></span>}
    {dates && <div className={styles.cursor} hidden data-cursor><div><span data-fr className={styles.fr}/><span data-en className={styles.en}/></div></div>}
    {dates ? <div className={styles.dateAxis}>
      {observation(dates[0])}
      {dates.length > 4 && x(Math.floor(dates.length/2)) > 32 && x(Math.floor(dates.length/2)) < 68 &&
        <span style={{left:x(Math.floor(dates.length/2))+"%"}}>{observation(dates[Math.floor(dates.length/2)])}</span>}
      {observation(dates[dates.length-1])}
    </div> :
      tenors.map((key, i) => <div key={key} className={styles.term} data-odd={i%2 || undefined} style={{left:x(i)+"%"}}>{term(key)}</div>)}
  </div>;
}

export function BenchmarkChart({ curve, first, period }: {curve: CanadaCurve; first?: Row; period: string}) {
  const points = tenors.map(key => curve.points.find(p => p.tenor === key));
  const day = points.flatMap(p => p?.observed_at && valid(p.latest) ? [p.observed_at.slice(0, 10)] : []).sort().pop();
  if (!day) return null;
  const values = points.map(p => p?.observed_at?.startsWith(day) ? p.latest : null);
  const ref = first && first.observed_at < day && tenors.some(k => valid(first.yields_percent[k])) ? first : null;
  return <>
    <div className={styles.legend}>
      <span><span className={styles.fr}>Actuelle</span><span className={styles.en}>Current</span> · {observation(day)}</span>
      {ref && <span><span className={styles.fr}>Référence</span><span className={styles.en}>Reference</span> · {observation(ref.observed_at)}</span>}
    </div>
    <Plot period={period} day={day} referenceDay={ref?.observed_at} title="Canada · 2Y – Long" values={values} reference={ref ? tenors.map(key => ref.yields_percent[key]) : undefined} />
    <small className={styles.axisNote}>
      <span className={styles.fr}>Les échéances sont espacées uniformément. La série à long terme n’a pas d’échéance fixe de 30 ans.</span>
      <span className={styles.en}>Terms are evenly spaced. The long-term series has no fixed 30-year maturity.</span>
    </small>
  </>;
}

export function HistoryChart({ rows, tenor, compare }: { rows: Row[]; tenor: string; compare: string }) {
  const canScrub = [tenor, compare].some(key => key && rows.filter(row => valid(row.yields_percent[key])).length >= 2);
  return <>
    <Plot values={rows.map(row => row.yields_percent[tenor])} dates={rows.map(row => row.observed_at)}
      reference={compare ? rows.map(row => row.yields_percent[compare]) : undefined}
      title={"Canada · " + tenor + (compare ? " / " + compare : "")} />
    {canScrub && <input type="range" data-scrub min={0} max={rows.length-1}
      aria-label="Date d’observation / Observation date" defaultValue={rows.length-1} className={styles.scrub}/>}
  </>;
}
