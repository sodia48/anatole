// Insert one labelled gap per missing interval, preserving the API sort order.
export function withGaps<T extends {report_period:string}>(periods:T[]) {
  const quarter = (d:string) => Number(d.slice(0,4))*4 + Math.ceil(Number(d.slice(5,7))/3);
  return periods.flatMap((item,i) => {
    const missing = i ? Math.abs(quarter(item.report_period)-quarter(periods[i-1].report_period))-1 : 0;
    return missing > 0 ? [missing,item] : [item];
  });
}
