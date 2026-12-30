import {display} from "./display";
import styles from "./InstitutionsClient.module.css";

export function amount(value:number|string|null|undefined, locale:string, unit="", signed=false, compact=true) {
  const pair=display(value,locale,unit,signed,compact);
  if(!pair) return "—";
  const [short,full]=pair;
  return short===full?full:<span className={styles.amount} tabIndex={0} aria-label={full} data-full={full}>{short}</span>;
}
export const formatNumber=(n:number,l:string)=>amount(n,l);
export const formatMoney=(n:number,l:string)=>amount(n,l,"USD");
export const formatPercent=(n:number|null,l:string)=>amount(n,l,"%",true);
export const formatSigned=(n:number|null,l:string)=>amount(n,l,"",true);
