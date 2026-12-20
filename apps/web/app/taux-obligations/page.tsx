import { Explore } from "@/components/EconomicLab";
import { scenario } from "../../public/anatole-bonds.mjs";
import { BenchmarkChart, HistoryChart, periodRows, tenors, term } from "./Charts";
import type { ReactNode } from "react";
import type { BondIssue, CanadaCurve, CurveHistory, DataQuality, MunicipalityProfile, ProvinceProfile } from "@/lib/fixed-income";
import styles from "@/components/fixed-income/FixedIncomeClient.module.css";
import { formatDebtAmount, hasDebtFacts, richestProfilesFirst } from "@/lib/debt-profile-format";
import { fallbackProvinceProfiles, fallbackMunicipalityProfiles } from "@/lib/fixed-income-directory";

export const dynamic = "force-dynamic";
type Params = Record<string, string | string[] | undefined>;
const PERIODS = ["1D", "1W", "1M", "3M", "1Y", "5Y", "10Y"];
const HOSTS = ["bankofcanada.ca", "canada.ca", "toronto.ca", "montreal.ca", "vancouver.ca", "calgary.ca", "edmonton.ca", "ottawa.ca", "winnipeg.ca", "ville.quebec.qc.ca", "halifax.ca", "ofina.on.ca", "finances.gouv.qc.ca", "gov.bc.ca", "alberta.ca", "saskatchewan.ca", "gov.mb.ca", "gnb.ca", "novascotia.ca", "princeedwardisland.ca", "gov.nl.ca", "yukon.ca", "gov.nt.ca", "gov.nu.ca"];
function bi(fr: ReactNode, en: ReactNode) { return <><span className={styles.fr}>{fr}</span><span className={styles.en}>{en}</span></>; }
function missing() { return bi("N/D", "N/A"); }
function rangeLabel(period: string) { return bi(period.replace("D", "J").replace("W", "S").replace("Y", "A"), period); }
function pct(n: number | null | undefined) { return n == null ? missing() : bi(n.toLocaleString("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + " %", n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + " %"); }
function bp(n: number | null | undefined) { return n == null ? missing() : bi((n > 0 ? "+" : "") + n.toLocaleString("fr-CA") + " pb", (n > 0 ? "+" : "") + n.toLocaleString("en-CA") + " bp"); }
function label(key: string) {
  const map: Record<string, [string, string]> = { full: ["complète", "full"], partial: ["partielle", "partial"], limited: ["limitée", "limited"], unavailable: ["indisponible", "unavailable"], delayed: ["différée", "delayed"], stale: ["périmée", "stale"], normal: ["normale", "normal"], inverted: ["inversée", "inverted"], flat: ["plate", "flat"], unknown: ["inconnue", "unknown"] };
  const [fr, en] = map[key] ?? map.unknown;
  return bi(fr, en);
}
function link(raw: string | null | undefined, fr: string, en: string) {
  if (!raw) return missing();
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !HOSTS.some((host) => url.hostname === host || url.hostname.endsWith("." + host))) return missing();
  } catch { return missing(); }
  return <a href={raw} target="_blank" rel="noopener noreferrer">{bi(fr, en)} ↗</a>;
}
function quality(q: DataQuality | null | undefined) {
  return q ? <>{bi("Couverture", "Coverage")}: {label(q.status)} · {bi("Fraîcheur", "Freshness")}: {label(q.freshness)}{q.observed_at && <> · {q.observed_at.slice(0, 10)}</>}</> : bi("Source momentanément indisponible", "Source temporarily unavailable");
}
function amount(value: number, currency = "CAD") { return bi(formatDebtAmount(value, "fr", currency), formatDebtAmount(value, "en", currency)); }
function profileFallback(row: ProvinceProfile | MunicipalityProfile) {
  if (row.quality.status === "unavailable") return bi("Données de profil temporairement indisponibles; consulte la source officielle.", "Live profile data temporarily unavailable; consult the official source.");
  return "code" in row
    ? bi("Source officielle vérifiée; profil chiffré non encore structuré.", "Official source verified; structured numeric profile not yet available.")
    : bi("Source officielle vérifiée; aucune donnée obligataire structurée exploitable pour le moment.", "Official source verified; no usable structured bond data yet.");
}
function latestIssue(issues: BondIssue[]) {
  const row = [...issues].sort((a, b) => (b.issue_date ?? b.settlement_date ?? "").localeCompare(a.issue_date ?? a.settlement_date ?? ""))[0];
  if (!row) return null;
  return <div className={styles.latestIssue}>
    <p>{bi("Dernière émission vérifiée", "Latest verified issue")}{(row.issue_date || row.settlement_date) && <> · {row.issue_date ?? row.settlement_date}</>}</p>
    {row.issue_amount != null && <p>{bi("Montant", "Amount")}: <strong>{amount(row.issue_amount, row.currency ?? "")}</strong></p>}
    {row.coupon_percent != null && <p>Coupon: <strong>{pct(row.coupon_percent)}</strong></p>}
    {row.maturity_date && <p>{bi("Échéance", "Maturity")}: <strong>{row.maturity_date}</strong></p>}
    {row.yield_percent != null && row.yield_source && <p>{bi("Rendement publié à l’émission", "Published yield at issuance")}: <strong>{pct(row.yield_percent)}</strong></p>}
  </div>;
}
function profileCards(rows: ProvinceProfile[] | MunicipalityProfile[]) {
  return <>
    <div className={styles.metrics}>
      <span>{bi("Émetteurs", "Issuers")} <strong>{rows.length}</strong></span>
      <span>{bi("Profils chiffrés", "Profiles with figures")} <strong>{rows.filter(r => r.borrowing_program_amount != null || r.debt_outstanding != null || r.recent_issues.length || ("code" in r && r.average_term != null)).length}</strong></span>
      <span>{bi("Émissions recensées", "Reported issues")} <strong>{rows.reduce((total, row) => total + row.recent_issues.length, 0)}</strong></span>
    </div>
    <div className={styles.profileGrid}>{richestProfilesFirst<ProvinceProfile | MunicipalityProfile>(rows).map((row) => {
    const provincial = "code" in row;
    const programs = !provincial && row.bond_programs?.length ? row.bond_programs.join(" · ") : row.green_social_sustainable_program;
    return <article key={provincial ? row.code : row.slug}>
      <h3>{provincial ? row.name : row.city} <small>{provincial ? row.code : row.province}</small></h3>
      <p>{quality(row.quality)}</p>
      {row.borrowing_program_amount != null && <p>{bi("Programme d’emprunt", "Borrowing program")}: <strong>{amount(row.borrowing_program_amount)}</strong>{row.fiscal_year && <> · {row.fiscal_year}</>}</p>}
      {row.debt_outstanding != null && <p>{bi("Dette en cours", "Debt outstanding")}: <strong>{amount(row.debt_outstanding)}</strong></p>}
      {provincial && row.average_term != null && <p>{bi("Terme moyen", "Average term")}: <strong>{row.average_term} {bi("ans", "years")}</strong></p>}
      {!provincial && row.recent_issues.length > 0 && <p>{bi("Émissions vérifiées", "Verified issues")}: <strong>{row.recent_issues.length}</strong></p>}
      {latestIssue(row.recent_issues)}
      {row.recent_issues.length > 0 && <a href={"/taux-obligations?tab=issues&" + (provincial ? "province=" + row.code : "city=" + encodeURIComponent(row.city))}>{bi("Voir les émissions", "View issues")} →</a>}
      {programs && <p>{bi("Programmes obligataires", "Bond programs")}: <strong>{programs}</strong></p>}
      {!hasDebtFacts(row) && <p>{profileFallback(row)}</p>}
      <div className={styles.profileSources}>{[...new Set(row.source_urls)].map((url) => <span key={url}>{link(url, "Source officielle", "Official source")}</span>)}</div>
    </article>;
  })}</div></>;
}
async function api<T>(path: string): Promise<T | null> {
  const base = process.env.ANATOLE_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
  try {
    const response = await fetch(base.replace(/\/$/, "") + "/api/v1/fixed-income" + path, { next: { revalidate: 900 }, signal: AbortSignal.timeout(path === "/provinces" || path === "/municipalities" ? 6000 : 8000) });
    return response.ok ? await response.json() as T : null;
  } catch { return null; }
}
function param(params: Params, key: string) { const value = params[key]; return typeof value === "string" ? value.slice(0, 80) : ""; }
function issueSource(row: BondIssue) {
  return <>
    {link(row.official_url, "Émission officielle", "Official issue")}
    {row.yield_source && row.yield_percent != null && row.yield_source !== row.official_url && <>
      {" · "}{link(row.yield_source, "Rendement publié", "Published yield")}
    </>}
  </>;
}
function issueTable(rows: BondIssue[]) {
  return <div data-issues className={styles.tableScroll}><table data-mobile-scroll><thead><tr><th>{bi("Émetteur", "Issuer")}</th><th>{bi("Règlement ou émission", "Settlement or issue")}</th><th>{bi("Échéance", "Maturity")}</th><th>Coupon</th><th>{bi("Émission", "Issue amount")}</th><th>{bi("Encours", "Outstanding")}</th><th>CUSIP</th><th>{bi("Rendement à l’émission", "Issue yield")}</th><th>{bi("Rendement marché", "Market yield")}</th><th>{bi("Source", "Source")}</th></tr></thead>
    <tbody>{rows.map((row, index) => <tr key={String(row.cusip) + String(row.settlement_date) + index}><td>{row.issuer}</td><td>{row.settlement_date ?? (row.issue_date ? <>{row.issue_date} · {bi("émission", "issue")}</> : missing())}</td><td>{row.maturity_date ?? missing()}</td><td>{pct(row.coupon_percent)}</td><td>{row.issue_amount == null ? missing() : amount(row.issue_amount, row.currency ?? "")}</td><td>{row.outstanding_amount == null ? missing() : amount(row.outstanding_amount, row.currency ?? "")}</td><td>{row.cusip ?? missing()}</td><td>{row.yield_source && row.yield_percent != null ? pct(row.yield_percent) : "—"}</td><td>—</td><td>{issueSource(row)}</td></tr>)}</tbody></table></div>;
}

function issueResults(issues: BondIssue[], filters: URLSearchParams, requested: string) {
  const pages = Math.max(1, Math.ceil(issues.length / 12));
  const page = Math.min(pages, Math.max(1, parseInt(requested, 10) || 1));
  const url = (p: number) => "/taux-obligations?" + new URLSearchParams({
    tab: "issues", ...Object.fromEntries(filters), p: String(p),
  }) + "#emissions";
  const rows = issues.slice((page - 1) * 12, page * 12);
  return <>
    {issueCards(rows)}{issueTable(rows)}
    {pages > 1 && <nav className={styles.issuePages} aria-label="Émissions / Issues">
      {page > 1 && <a href={url(page - 1)}>← {bi("Précédentes", "Previous")}</a>}
      <span>{page} / {pages}</span>
      {page < pages && <a href={url(page + 1)}>{bi("Suivantes", "Next")} →</a>}
    </nav>}
  </>;
}

function simulator() {
  const initial = scenario(10000,4,5,4,50);
  function entry(name: string, title: ReactNode, initial: number, min: number, max: number, step: number) {
    return <label>{title}<input type="number" name={name} min={min} max={max} step={step}
      defaultValue={initial} required /></label>;
  }
  function result(name: string) {
    const [fr,en] = initial.labels.get(name) ?? ["—", "—"];
    return <strong data-result={name}><span data-fr className={styles.fr}>{fr}</span><span data-en className={styles.en}>{en}</span></strong>;
  }
  return <section className={styles.section}>
    <h2>{bi("Quel effet aurait une variation des taux ?", "What if yields change?")}</h2>
    <p>{bi("Modifiez le rendement exigé pour estimer le prix d’une obligation fictive à taux fixe. Une hausse de 100 pb équivaut à un point de pourcentage.", "Change the required yield to reprice a hypothetical fixed-rate bond. A rise of 100 bp equals one percentage point.")}</p>
    <form data-bond className={styles.simulator}>
      <div className={styles.inputs}>
        {entry("face",bi("Valeur nominale (CAD)", "Face value (CAD)"),10000,1,100000000,0.01)}
        {entry("coupon",bi("Coupon annuel (%)","Annual coupon (%)"),4,0,50,0.001)}
        {entry("years",bi("Années avant l’échéance","Years to maturity"),5,0.5,100,0.5)}
        {entry("yield",bi("Rendement initial (%)","Initial yield (%)"),4,-5,50,0.001)}
        {entry("shock",bi("Variation du rendement (pb)","Yield change (bp)"),50,-500,500,1)}
        <div><button type="submit">{bi("Calculer","Calculate")}</button> <button type="reset">{bi("Réinitialiser","Reset")}</button></div>
      </div>
      <div>
        <p role="status" data-warning hidden>{bi("Vérifiez les montants et les taux. La durée doit être un multiple de six mois.", "Check the amounts and rates. Use six-month increments for the term.")}</p>
        <div data-results>
          <div className={styles.results} aria-live="polite">
            <div>{bi("Prix initial", "Initial price")}{result("price")}</div>
            <div>{bi("Prix simulé", "Simulated price")}{result("scenario")}</div>
            <div>{bi("Gain ou perte", "Gain or loss")}{result("gain")}</div>
            <div>{bi("Variation du prix", "Price change")}{result("change")}</div>
            <div>{bi("Nouveau rendement", "New yield")}{result("rate")}</div>
            <div>{bi("Coupon semestriel", "Semiannual coupon")}{result("interest")}</div>
          </div>
          <h3>{bi("Écart au prix initial", "Change from initial price")}</h3>
          {[-100,-50,-25,0,25,50,100].map(n => <div className={styles.shift} key={n}>
            <span>{bp(n)}</span><div><i data-shift={n} style={{width:initial.widths.get(n)}} data-up={n<0 || undefined}/></div>{result("move"+n)}
          </div>)}
          <p>{bi("Durée modifiée", "Modified duration")} · {result("duration")} {bi("ans", "years")}</p>
        </div>
      </div>
    </form>
    <p className={styles.caption}>{bi("Simulation en CAD à une date de coupon, juste après le versement. Coupons et capital actualisés semestriellement, remboursement au pair. Hors impôts, frais et risque de défaut. Aucune cotation de marché.", "CAD illustration immediately after a coupon payment. Semiannual coupons and discounting, principal repaid at par. Excludes tax, fees and default risk. Hypothetical prices only.")}</p>
  </section>;
}

function issueCards(rows: BondIssue[]) {
  return <div className={styles.issueCards}>{rows.map((row,i) => <div key={i}>
    <h3>{row.issuer}</h3>
    <small>{row.cusip} {row.settlement_date ?? row.issue_date}</small>
    {row.maturity_date && <p>{bi("Échéance", "Maturity")} <b>{row.maturity_date}</b></p>}
    {row.issue_amount != null && <p>{bi("Émission", "Issue size")} <b>{amount(row.issue_amount,row.currency ?? "")}</b></p>}
    {row.outstanding_amount != null && <p>{bi("Encours", "Outstanding")} <b>{amount(row.outstanding_amount, row.currency ?? "")}</b></p>}
    {row.coupon_percent != null && <p>Coupon <b>{pct(row.coupon_percent)}</b></p>}
    {row.yield_percent != null && row.yield_source && <p>{bi("Rendement à l’émission","Issue yield")} <b>{pct(row.yield_percent)}</b></p>}
    {issueSource(row)}
  </div>)}</div>;
}

function canadaPanel(curve: CanadaCurve | null, history: CurveHistory | null, period: string, params: Params) {
  const rows = periodRows(history?.observations ?? [], period);
  const selected = param(params, "tenor");
  const tenor = tenors.includes(selected) ? selected : "10Y";
  const requested = param(params, "compare");
  const compare = requested === "off" ? "" : tenors.includes(requested) && requested !== tenor
    ? requested : tenor === "2Y" ? "10Y" : "2Y";
  const common = compare ? rows.filter(r => Number.isFinite(r.yields_percent[tenor]) && Number.isFinite(r.yields_percent[compare])).at(-1) : null;
  const pageCount = Math.max(1, Math.ceil(rows.length / 12));
  const page = Math.min(pageCount, Math.max(1, parseInt(param(params, "p"), 10) || 1));
  const url = (range = period, key = tenor, index = 1, other = compare === key ? tenor : compare) =>
    "/taux-obligations?tab=canada&period=" + range + "&tenor=" + key + "&p=" + index + "&compare=" + (other || "off");
  const validRows = rows.filter(row => Number.isFinite(row.yields_percent[tenor]));
  const series = validRows.map(row => row.yields_percent[tenor]);
  const ten = curve?.points.find(p => p.tenor === "10Y");
  const two = curve?.points.find(p => p.tenor === "2Y");
  const sameDay = ten?.observed_at && ten.observed_at === two?.observed_at;
  const hasCurve = curve?.points.some(point => point.latest != null);
  const levels = [
    { name: bi("Taux directeur", "Policy rate"), point: curve?.policy_rate },
    { name: term("2Y"), point: two }, { name: term("10Y"), point: ten },
  ];
  return <>
    {curve && <div className={styles.headlines}>
      {levels.map(({name, point}, i) => point && point.latest != null && <div key={i}>
        <div>{name}</div><strong>{pct(point.latest)}</strong>
        <small>{point.bp_change != null && <>{bp(point.bp_change)} · </>}{point.observed_at?.slice(0,10)} {point.freshness === "stale" && label("stale")}</small>
      </div>)}
      {sameDay && curve.spread_2s10s_bps != null && <div>
        <div>{bi("Écart 10 ans − 2 ans", "10Y − 2Y spread")}</div><strong>{bp(curve.spread_2s10s_bps)}</strong>
        <small>{bi("Courbe", "Curve")} {label(curve.curve_shape)}</small>
      </div>}
    </div>}
    <section className={styles.section} id="courbe">
      <div className={styles.toolbar}>
        <h2>{bi("Courbe de référence du Canada", "Government of Canada benchmark curve")}</h2>
        <nav className={styles.periods} data-ranges aria-label="History period / Période">{PERIODS.map(item =>
          <a key={item} data-period={item} href={url(item) + "#courbe"} aria-current={period === item ? "page" : undefined}>{rangeLabel(item)}</a>)}</nav>
      </div>
      {hasCurve && curve ? <>
        {sameDay && curve.spread_2s10s_bps != null && <p className={styles.reading}>
          {curve.spread_2s10s_bps === 0 ? bi("Les taux à 2 et 10 ans sont identiques.", "The 2Y and 10Y yields are equal.") :
            <>{bi("Le taux à 10 ans est", "The 10Y yield is")} <b>{bi(Math.abs(curve.spread_2s10s_bps).toLocaleString("fr-CA")+" pb",Math.abs(curve.spread_2s10s_bps).toLocaleString("en-CA")+" bp")}</b>{" "}
            {curve.spread_2s10s_bps > 0 ? bi("au-dessus du taux à 2 ans.", "above the 2Y yield.") : bi("sous le taux à 2 ans.", "below the 2Y yield.")}</>}
          {" "}{bi("Sélectionnez une échéance pour explorer son historique.", "Select a term to explore its history.")}
        </p>}
        <div className={styles.overview}>
          <div><BenchmarkChart curve={curve} first={rows[0]} period={period} /></div>
          <div className={styles.ladder}>
            <div>{bi("Échéance", "Term")}<span>{bi("Taux", "Yield")}</span><span>{bi("Variation", "Change")}</span></div>
            {curve.points.map(point => <div key={point.tenor}>
              <a href={url(period, point.tenor) + "#historique"}>{term(point.tenor)}</a>
              <b>{pct(point.latest)}</b><span className={point.bp_change ? (point.bp_change>0 ? styles.rise : styles.fall) : undefined}>{bp(point.bp_change)}</span>
            </div>)}
          </div>
        </div>
        <div className={styles.metrics}>
          {[["2s10s", sameDay ? curve.spread_2s10s_bps : null], ["2s5s", curve.spread_2s5s_bps],
            ["5sLong", curve.spread_5s_long_bps], ["10sLong", curve.spread_10s_long_bps]].map(([key, value]) =>
            typeof value === "number" && <span key={key}>{key} <strong>{bp(value)}</strong></span>)}
        </div>
        <p className={styles.caption}>{bi("Variation depuis la clôture précédente. Un point de base (pb) vaut 0,01 point de pourcentage.", "Change since the previous close. One basis point (bp) equals 0.01 percentage points.")}</p>
        <details><summary>{bi("Dates et sources par échéance", "Dates and sources by term")}</summary>
          <div className={styles.curveGrid}>{[...curve.points, curve.policy_rate].map(point => point && <article key={point.tenor}>
            <b>{point.tenor === "Policy" ? bi("Taux directeur", "Policy rate") : term(point.tenor)}</b>
            <small>{point.observed_at?.slice(0, 10)} · {label(point.freshness)}</small>
            {link(point.source_url, "Série Valet", "Valet series")}
          </article>)}</div>
        </details>
      </> : <p role="status">{quality(null)}</p>}
    </section>
    <section className={styles.section} id="historique" data-rates={JSON.stringify({
      keys: [tenor,compare], columns: tenors, days: rows.map(row => [row.observed_at,...tenors.map(key => row.yields_percent[key])])
    })}>
      <div className={styles.toolbar}>
        <h2>{bi("Historique officiel", "Official history")} · {rangeLabel(period)}</h2>
        <nav className={styles.periods} data-terms aria-label="Échéance / Term">{tenors.map(key =>
          <a key={key} href={url(period, key) + "#historique"} aria-current={key === tenor ? "page" : undefined}>{term(key)}</a>)}</nav>
      </div>
      <div className={styles.comparison}>
        <b>{bi("Comparer avec", "Compare with")}</b>
        {tenors.filter(k => k !== tenor).concat("").map(k => <a key={k} href={url(period, tenor, 1, k)+"#historique"}
          aria-current={compare === k ? "true" : undefined}>{k ? term(k) : bi("Aucun", "None")}</a>)}
      </div>
      {series.length > 0 && <div className={styles.metrics}>
        <span>{bi("Dernier taux", "Last yield")} <strong>{pct(series[series.length-1])}</strong> · {validRows[series.length-1].observed_at}</span>
        <span>Min <strong>{pct(Math.min(...series))}</strong></span><span>Max <strong>{pct(Math.max(...series))}</strong></span>
        {series.length > 1 && <span>{bi("Depuis le", "Since")} {validRows[0].observed_at} <strong>{bp(Math.round((series[series.length-1] - series[0]) * 10000)/100)}</strong></span>}
      </div>}
      <div className={styles.toolbar}>
        <div className={styles.legend}>
          <span>{term(tenor)}</span>
          {compare && <span>{term(compare)}</span>}
        </div>
        {common ? <small>{common.observed_at} · {term(tenor)} − {term(compare)} <b>{bp(Math.round((common.yields_percent[tenor] - common.yields_percent[compare])*10000)/100)}</b></small>
         : compare && rows.length > 0 ? <small>{bi("Aucune date commune","No common date")}</small> : null}
        {rows.length > 0 && <button type="button" className={styles.exportCsv} data-csv>{bi("Exporter","Export")} CSV ↓</button>}
      </div>
      {rows.length ? <HistoryChart rows={rows} tenor={tenor} compare={compare}/> : <p role="status">{bi("Historique temporairement indisponible.", "History temporarily unavailable.")}</p>}
      <div className={styles.toolbar} id="observations">
        <small>{rows.length} {bi("dates disponibles", "available dates")} · {quality(history?.quality)}</small>
        {pageCount > 1 && <div className={styles.periods}>
          {page > 1 && <a href={url(period, tenor, page - 1) + "#observations"}>← {bi("Plus récentes", "Newer")}</a>}
          <span>{page} / {pageCount}</span>
          {page < pageCount && <a href={url(period, tenor, page + 1) + "#observations"}>{bi("Plus anciennes", "Older")} →</a>}
        </div>}
      </div>
      <div className={styles.tableScroll}><table data-mobile-scroll><thead><tr><th>Date</th>{tenors.map(key => <th key={key}>{term(key)}</th>)}</tr></thead>
        <tbody>{[...rows].reverse().slice((page-1)*12, page*12).map(row =>
          <tr key={row.observed_at}><td>{row.observed_at}</td>{tenors.map(key =>
            <td key={key} data-selected={tenor === key || undefined}>{pct(row.yields_percent[key])}</td>)}</tr>)}</tbody></table></div>
    </section>
    {curve && (curve.marketable_averages.some(p => p.latest != null) || curve.real_long_yield?.latest != null) &&
      <section className={styles.section}><h2>{bi("Moyennes négociables et rendement réel", "Marketable averages and real yield")}</h2>
        <div className={styles.curveGrid}>{[...curve.marketable_averages, curve.real_long_yield].map(point => point && point.latest != null &&
          <article key={point.tenor}><span>{point.tenor === "Real Long" ? bi("Réel long terme", "Real long-term yield") : term(point.tenor)}</span>
            <strong>{pct(point.latest)}</strong><small>{point.bp_change != null && <>{bp(point.bp_change)} · </>}{point.observed_at?.slice(0,10)} · {label(point.freshness)}</small>
            {link(point.source_url, "Série Valet", "Valet series")}</article>)}</div>
      </section>}
    <p className={styles.notice}>{bi("Banque du Canada · Clôtures différées · Échéances approximatives. La courbe est classée selon l’écart 2s10s (±5 pb).", "Bank of Canada · Delayed closes · Approximate terms. Classification uses the 2s10s spread (±5 bp).")}
      {" "}{link(curve?.debt_management_url ?? "https://www.canada.ca/en/department-finance/services/publications/debt-management.html", "Gestion de la dette fédérale", "Federal debt management")} · {quality(curve?.quality)}</p>
  </>;
}

export default async function FixedIncomePage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const requestedTab = param(params, "tab");
  const tab = ["provinces", "municipalities", "issues", "simulator"].includes(requestedTab) ? requestedTab : "canada";
  const requestedPeriod = param(params, "period");
  const period = PERIODS.includes(requestedPeriod) ? requestedPeriod : "1M";
  const [curve, history] = tab === "canada" ? await Promise.all([api<CanadaCurve>("/canada/curve"), api<CurveHistory>("/canada/history?period=" + period)]) : [null, null];
  const provinces = tab === "provinces" ? await api<ProvinceProfile[]>("/provinces") : null;
  const municipalities = tab === "municipalities" ? await api<MunicipalityProfile[]>("/municipalities") : null;
  const filters = new URLSearchParams();
  for (const key of ["province", "city", "maturity_year", "currency", "type", "query"]) { const value = param(params, key); if (value) filters.set(key, value); }
  const issues = tab === "issues" ? await api<{ issues: BondIssue[]; quality: DataQuality }>("/issues?" + filters) : null;
  return <main className={styles.page}>
    <header className={styles.hero}><span className="eyebrow">ANATOLE · {bi("REVENU FIXE", "FIXED INCOME")}</span><h1>{bi("Taux & Obligations", "Rates & Bonds")}</h1><p>{bi("Suivez les taux fédéraux et explorez les emprunts des provinces et des villes.", "Track Canadian yields and explore provincial and municipal borrowing.")}</p></header>
    <nav className={styles.tabs} aria-label="Rates and bonds sections / Taux et obligations">{(["canada", "provinces", "municipalities", "issues", "simulator"]).map((item) => <a key={item} href={"/taux-obligations?tab=" + item} aria-current={tab === item ? "page" : undefined}>{item === "canada" ? "Canada" : item === "provinces" ? "Provinces" : item === "municipalities" ? bi("Municipalités", "Municipalities") : item === "simulator" ? bi("Simulateur", "Simulator") : bi("Émissions", "Issues")}</a>)}</nav>
    <Explore markets="deals" links={["curve","heatmap","international","registry","auctions","wall","risk","ladder","funds","finance","transmission","alerts"]} />
    {(tab === "canada" || tab === "simulator") && <script type="module" async src="/anatole-bonds.mjs" />}
    {tab === "simulator" && simulator()}
    {tab === "canada" && canadaPanel(curve, history, period, params)}
    {tab === "provinces" && <section className={styles.section}><h2>{bi("Profils de dette provinciale", "Provincial debt profiles")}</h2><p>{bi("Rendements secondaires provinciaux : source de marché non configurée. Seules les données officielles vérifiées sont présentées.", "Provincial secondary-market yields: no market source configured. Only verified official data is shown.")}</p>{profileCards(provinces?.length ? provinces : fallbackProvinceProfiles)}{!provinces && <p role="status">{quality(null)}</p>}</section>}
    {tab === "municipalities" && <section className={styles.section}><h2>{bi("Dette municipale", "Municipal debt")}</h2><p>{bi("Programmes et émissions publiés par les villes. La couverture dépend des données officielles disponibles.", "Programs and issues published by cities. Coverage depends on available official data.")}</p>{profileCards(municipalities?.length ? municipalities : fallbackMunicipalityProfiles)}{!municipalities && <p role="status">{quality(null)}</p>}</section>}
    {tab === "issues" && <section className={styles.section}><h2>{bi("Émissions officielles", "Official issues")}</h2><p>{bi("Le coupon n’est pas un rendement de marché. Le rendement à l’émission est indiqué uniquement lorsque l’émetteur le publie. Les tirets signalent les rendements indisponibles.", "Coupon is not a market yield. Issue yields are shown only when published by the issuer. Dashes indicate unavailable yields.")}</p>
      <form className={styles.filters} method="get" action="/taux-obligations"><input type="hidden" name="tab" value="issues" />
        <label>{bi("Émetteur ou CUSIP", "Search an issue")}<input name="query" aria-label="Émetteur ou CUSIP / Search an issue" placeholder="Toronto 2036" maxLength={80} defaultValue={param(params, "query")} /></label>
        <label>Province<select name="province" aria-label="Province" defaultValue={param(params, "province")}><option value="">Province</option><option value="ON">Ontario</option><option value="BC">Colombie-Britannique / British Columbia</option><option value="NB">Nouveau-Brunswick / New Brunswick</option><option value="NL">Terre-Neuve-et-Labrador / Newfoundland and Labrador</option></select></label>
        <label>{bi("Ville", "City")}<input name="city" aria-label="Ville / City" placeholder="Toronto" maxLength={40} defaultValue={param(params, "city")} /></label>
        <label>{bi("Année d’échéance", "Maturity year")}<input name="maturity_year" aria-label="Année d’échéance / Maturity year" inputMode="numeric" placeholder="2036" pattern="19[0-9]{2}|2[01][0-9]{2}|2200" defaultValue={param(params, "maturity_year")} /></label>
        <label>{bi("Devise", "Currency")}<select name="currency" aria-label="Devise / Currency" defaultValue={param(params, "currency")}><option value="">Devise / Currency</option><option value="CAD">CAD</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="CHF">CHF</option></select></label>
        <label>Type<select name="type" aria-label="Type" defaultValue={param(params, "type")}><option value="">Type</option><option value="green">Verte / Green</option><option value="social">Social</option></select></label>
        <button type="submit">{bi("Filtrer", "Filter")}</button><a href="/taux-obligations?tab=issues">{bi("Réinitialiser", "Reset")}</a></form>
      <p>{bi("Sources suivies · Toronto, Vancouver, Nouveau-Brunswick et Terre-Neuve-et-Labrador.", "Sources tracked · Toronto, Vancouver, New Brunswick and Newfoundland and Labrador.")}</p>
      <p id="emissions">{issues?.issues.length ?? 0} {bi("émissions correspondant aux filtres", "issues matching filters")} · {quality(issues?.quality)}</p>{!issues?.issues.length && <p role="status">{!issues || issues.quality.status === "unavailable" ? bi("Aucune donnée disponible pour ces sources.", "No data available from these sources.") : bi("Aucune émission trouvée. Essayez d’élargir les filtres.", "No matching issues. Try broader filters.")}</p>}
      {issues?.quality.freshness === "stale" && <p role="status">{bi("Certaines données proviennent de publications antérieures. Vérifiez les dates et les sources.", "Some data comes from earlier publications. Check dates and sources.")}</p>}
      {issueResults(issues?.issues ?? [], filters, param(params, "p"))}</section>}
  </main>;
}
