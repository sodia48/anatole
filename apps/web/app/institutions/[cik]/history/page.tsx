import { HistoryLabel as L, HistoryNumber as N } from "@/components/institutions/Copy";
import { withGaps } from "../../quarters";
import Link from "next/link";
import { managerHistory } from "@/lib/institution-history-server";
import styles from "../../history.module.css";

export const dynamic = "force-dynamic";

export default async function ManagerHistoryPage({ params }: { params: Promise<{ cik: string }> }) {
  const { cik } = await params;
  const history = await managerHistory(cik);
  const periods = history?.periods ?? [];
  const maximum = Math.max(1, ...periods.map((period) => period.total_13f_value));
  return <main data-institutions="" className={styles.page}>
    <Link className={styles.back} href={`/institutions/${encodeURIComponent(cik)}`}>← <L fr="Retour au gestionnaire" en="Back to manager"/></Link>
    <header className={styles.intro}><span className={styles.eyebrow}>SEC EDGAR · Form 13F</span><h1><L fr="Historique trimestriel" en="Quarterly history"/> · {history?.name ?? cik}</h1><p><L fr="Seuls les trimestres publiés dans le stockage Anatole apparaissent. Les variations de valeur ne représentent pas nécessairement des achats ou des ventes." en="Only published quarters appear. Changes in value do not necessarily reflect trades."/></p></header>
    {!history ? <p className={styles.notice}><L fr="Historique momentanément indisponible." en="History temporarily unavailable."/></p> : periods.length === 0 ? <p className={styles.notice}><L fr="Aucun trimestre publié pour ce gestionnaire." en="No published quarter for this manager."/></p> : <>
      {periods.length === 1 && <p className={styles.notice}><L fr="Un seul trimestre est disponible. La série sera complétée après publication de nouveaux dépôts validés." en="Only one quarter is available. History will expand as verified filings are published."/></p>}
      <section className={styles.chart} aria-label="Évolution de la valeur déclarée"><h2><L fr="Valeur des positions 13F déclarées" en="Reported 13F value"/></h2><p><L fr="USD · fin de trimestre · données officielles publiées" en="USD · quarter end · published filings"/></p><ol className={styles.bars}>{withGaps(periods).map((period,i) => typeof period === "number"
        ? <li className={styles.gap} key={"gap"+i}>{period} × <L fr="trimestre sans données" en="quarter without data"/></li>
        : <li key={period.report_period}><span className={styles.bar} style={{ height: `calc(${(period.total_13f_value / maximum)} * clamp(160px, 28vh, 340px))` }} /><strong><N value={period.total_13f_value} unit="USD"/></strong><small><L fr="T" en="Q"/>{Math.ceil(+period.report_period.slice(5,7)/3)} {period.report_period.slice(0,4)}</small></li>)}</ol></section>
      <section className={styles.details} aria-label="Détails trimestriels">{periods.toReversed().map((period) => <details key={period.report_period}><summary>{period.report_period} · <N value={period.total_13f_value} unit="USD"/></summary><dl><dt><L fr="Titres déclarés" en="Reported holdings"/></dt><dd><N value={period.holdings_count}/></dd><dt><L fr="Concentration 10 premiers" en="Top ten weight"/></dt><dd><N value={period.top10_concentration_percent} unit="%"/></dd><dt><L fr="Nouvelles positions" en="New holdings"/></dt><dd>{period.comparison_available ? <N value={period.new_positions_count}/> : "—"}</dd><dt><L fr="Positions fermées" en="Closed positions"/></dt><dd>{period.comparison_available ? <N value={period.closed_positions_count}/> : "—"}</dd><dt><L fr="Dépôt du" en="Filed on"/></dt><dd>{period.filed_at}</dd></dl>{period.filing_url.startsWith("https://www.sec.gov/") && <a href={period.filing_url} target="_blank" rel="noreferrer"><L fr="Ouvrir le dépôt SEC" en="View SEC filing"/></a>}</details>)}</section>
    </>}
  </main>;
}
