export function Sparkline({points}: {points?: [number, number][]}) {
  if (!points || points.length < 2) return null;
  const values = points.map(p=>p[1]);
  const low = Math.min(...values), high = Math.max(...values);
  const path = points.map(([stamp,value], i) =>
    (i && stamp-points[i-1][0] <= 5*86400 ? "L" : "M") +
    (100*i/(points.length-1)).toFixed(2) + " " +
    (high===low ? 19 : 36-34*(value-low)/(high-low)).toFixed(2)).join("");
  return <svg viewBox="0 0 100 38" width="100" height="38" className="pro-spark" aria-hidden="true">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
  </svg>;
}
