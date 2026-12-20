import type { CanadaCurve, CurveHistory } from "@/lib/fixed-income";
import styles from "@/components/fixed-income/FixedIncomeClient.module.css";

export const tenors = ["2Y", "3Y", "5Y", "7Y", "10Y", "Long"];
type Row = CurveHistory["observations"][number];
type Value = number | null | undefined;
const valid = (v: Value): v is number => v != null && Number.isFinite(v);
export function term(key: string) {
  return <><span className={styles.fr}>{key.replace("Y", " ans")}</span><span className={styles.en}>{key}</span></>;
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
  const step = Math.max(1, Math.ceil((high - low) * 100 / 4)) / 100;
  const top = (high + low) / 2 + 2 * step;
  const y = (v: number) => (top - v) / (step * 4) * 100;
  const times = dates?.map(d => Date.parse(d));
  const x = (i: number) => times ? (times[i] - times[0]) / (times[times.length - 1] - times[0]) * 100 : i * 100 / (values.length - 1);
  function path(series: Value[]) {
    return series.map((v, i) => valid(v) ?
      (valid(series[i - 1]) && (!times || times[i] - times[i - 1] <= 5 * 86400000) ? "L" : "M") + (10 * x(i)).toFixed(1) + " " + (2 * y(v)).toFixed(1) : "").join("");
  }
  return <div className={styles.graph} data-timeplot={dates ? true : undefined} role={dates ? "img" : "group"} aria-label={title}>
    {[0,1,2,3,4].map(i => {
      const tick = (top - i * step).toFixed(2);
      return <div className={styles.tick} style={{top: i * 25 + "%"}} key={i}>
        <span><span className={styles.fr}>{tick.replace(".", ",")}</span><span className={styles.en}>{tick}</span> %</span>
      </div>;
    })}
    <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
      {reference && <path d={path(reference)} stroke="var(--accent-text)" strokeDasharray="6 5" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      <path d={path(values)} stroke="var(--positive-text)" strokeWidth="2.75" vectorEffect="non-scaling-stroke" />
    </svg>
    {values.map((v, i) => valid(v) && (!dates || i === 0 || i === values.length - 1 || !valid(values[i - 1]) || !valid(values[i + 1])) &&
      <span key={i} className={styles.dot} style={{left:x(i)+"%", top:y(v)+"%"}} />)}
    {!dates && reference?.map((v, i) => valid(v) && <span key={i} className={styles.refDot} style={{left:x(i)+"%", top:y(v)+"%"}} />)}
    {!dates && values.map((v, i) => valid(v) && <a className={styles.probe} key={tenors[i]}
      href={"/taux-obligations?tab=canada&period=" + period + "&tenor=" + tenors[i] + "&p=1#historique"}
      style={{left: x(i) + "%", top: y(v) + "%"}} aria-label={tenors[i] + " · " + day + " · " + v.toFixed(2) + " %" +
        (valid(reference?.[i]) ? " · " + referenceDay + " · " + reference[i].toFixed(2) + " %" : "")}>
      <span><b>{term(tenors[i])}</b><br/>{day} · <span className={styles.fr}>{v.toFixed(2).replace(".",",")}</span><span className={styles.en}>{v.toFixed(2)}</span> %
        {valid(reference?.[i]) && <><br/>{referenceDay} · <span className={styles.fr}>{reference[i].toFixed(2).replace(".",",")}</span><span className={styles.en}>{reference[i].toFixed(2)}</span> %</>}
      </span>
    </a>)}
    {dates && <div className={styles.cursor} hidden data-cursor><div><span data-fr className={styles.fr}/><span data-en className={styles.en}/></div></div>}
    {dates ? <div className={styles.dateAxis}><span>{dates[0]}</span><span>{dates[dates.length-1]}</span></div> :
      tenors.map((key, i) => <div key={key} className={styles.term} style={{left:x(i)+"%"}}>{term(key)}</div>)}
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
      <span>{day}</span>{ref && <span>{ref.observed_at}</span>}
    </div>
    <Plot period={period} day={day} referenceDay={ref?.observed_at} title="Canada · 2Y – Long" values={values} reference={ref ? tenors.map(key => ref.yields_percent[key]) : undefined} />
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
