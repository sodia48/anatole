import { HistoryLabel as L, HistoryNumber as N } from "@/components/institutions/Copy";
import { withGaps } from "../../quarters";
import Link from "next/link";
import { positionHistory } from "@/lib/institution-history-server";
import styles from "../../history.module.css";

export const dynamic = "force-dynamic";

export default async function SecurityHistoryPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q = "" } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 80) : "";
  const history = query ? await positionHistory(query) : null;
  const periods = history?.periods ?? [];
  const maximum = Math.max(1, ...periods.map((period) => period.value));
  return <main data-institutions="" className={styles.page}>
    <Link className={styles.back} href={query ? "/institutions?security="+encodeURIComponent(query) : "/institutions"}>← <L fr="Retour aux institutions" en="Back to institutions"/></Link>
    <header className={styles.intro}><span className={styles.eyebrow}>SEC EDGAR · Form 13F</span><h1><L fr="Historique d’une position" en="Position history"/> · {query}</h1><p><L fr="Valeur et nombre de gestionnaires déclarants, par trimestre réellement publié. Ces données ne constituent pas un historique de transactions." en="Reported value and manager counts by published quarter. These figures do not represent a trade history."/></p></header>
    {history && <p className={styles.notice}>{history.shares_only
      ? <L fr="Titres déclarés en actions, hors options et principal. Couverture 13F partielle." en="Reported shares only. Options and principal excluded. Partial 13F coverage."/>
      : <L fr="Toutes catégories, options potentiellement incluses." en="All types. May include options."/>}</p>}
    {query && !history && <p className={styles.notice}><L fr="Historique momentanément indisponible ou symbole non vérifié. Essayez le CUSIP officiel." en="History unavailable or ticker unverified. Try the official CUSIP."/></p>}
    {query && history && periods.length === 0 && <p className={styles.notice}><L fr="Aucune période publiée pour ce titre." en="No published period for this security."/></p>}
    <form className={styles.search} action="/institutions/security/history" method="get"><label htmlFor="history-query"><L fr="Ticker vérifié ou CUSIP" en="Verified ticker or CUSIP"/></label><input id="history-query" name="q" defaultValue={query} maxLength={80} required /><button type="submit"><L fr="Rechercher" en="Search"/></button></form>
    {periods.length > 0 && <>
      {periods.length === 1 && <p className={styles.notice}><L fr="Un seul trimestre est disponible pour ce titre." en="Only one quarter is available for this security."/></p>}
      <section className={styles.chart} aria-label="Évolution de la position déclarée"><h2><L fr="Valeur déclarée" en="Reported value"/> · {periods[0].issuer}</h2><p><L fr="USD · données du Form 13F · sans extrapolation" en="USD · Form 13F · no extrapolation"/></p><ol className={styles.bars}>{withGaps(periods).map((period,i) => typeof period === "number"
        ? <li className={styles.gap} key={"gap"+i}>{period} × <L fr="trimestre sans données" en="quarter without data"/></li>
        : <li key={period.report_period}><span className={styles.bar} style={{ height: `calc(${(period.value / maximum)} * clamp(160px, 28vh, 340px))` }} /><strong><N value={period.value} unit="USD"/></strong><small><L fr="T" en="Q"/>{Math.ceil(+period.report_period.slice(5,7)/3)} {period.report_period.slice(0,4)}</small></li>)}</ol></section>
      <section className={styles.details} aria-label="Détails des positions">{periods.toReversed().map((period) => <details key={period.report_period}><summary>{period.report_period} · {period.managers_holding} <L fr="gestionnaires" en="managers"/></summary><dl><dt><L fr="Valeur déclarée" en="Reported value"/></dt><dd><N value={period.value} unit="USD"/></dd><dt><L fr="Actions déclarées" en="Reported shares"/></dt><dd>{period.shares === null ? "N/D" : <N value={period.shares}/>}</dd><dt><L fr="Gestionnaires détenteurs" en="Holding managers"/></dt><dd>{period.managers_holding}</dd><dt>CUSIP</dt><dd>{period.cusip}</dd></dl>{period.filing_urls.filter((url) => url.startsWith("https://www.sec.gov/")).map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer"><L fr="Dépôt SEC" en="SEC filing"/> {index + 1} ↗ </a>)}</details>)}</section>
    </>}
  </main>;
}
