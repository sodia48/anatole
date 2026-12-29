import Link from "next/link";
import "server-only";
import { ArchiveHistory } from "@/components/MarketsPanel";
import { notFound } from "next/navigation";
import { ReportCard, reportLicense, validReport, type Report } from "./ReportCard";
import "./archives.css";

const base = "/marches-prives/archives";
type Language = "fr" | "en";
type Params = Record<string, string | string[] | undefined>;
type Notice = {
  item: string; kind: "asset_agreement" | "investment_links" | "bond_offer" | "reported_transfer";
  published_on: string; effective_on: string | null; reviewed_on: string; revision: number;
  source: string; province: string; parties: string[];
  event_year?: number; seller?: string; stake_percent?: number; price_units?: number;
  buyer?: string; scope?: number; facilities?: number; fund?: string; nominal?: number; city?: string;
};
type Acquisition = {
  item: string; kind: "share_acquisition"; buyer: string; target: string; included: string;
  published_on: string; effective_on: string; source: string; reviewed_on: string;
};
type Page = {
  collection: "documents" | "acquisitions" | "reports"; items: (Notice | Acquisition | Report)[]; more: boolean; total: number; page: number; latest_year: number;
  attribution: string; license_url: string; version: string;
};
const labels = {
  asset_agreement: ["Accord de cession d’actifs", "Asset transfer agreement"],
  investment_links: ["Investissements signalés", "Reported investments"],
  reported_transfer: ["Cession rapportée", "Reported transfer"],
  bond_offer: ["Offre obligataire", "Bond offering"],
};

function formatDate(day: string, language: Language) {
  return new Intl.DateTimeFormat(language + "-CA", {
    year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
  }).format(new Date(day + "T00:00:00Z"));
}

function NoticeCard({ row, lang }: { row: Notice; lang: Language }) {
  const fr = lang === "fr";
  const t = (a: string, b: string) => fr ? a : b;
  const dates = (s: string) => formatDate(s, lang);
  const name = row.parties[0];
  const fund = row.kind === "investment_links";
  const sale = row.kind === "asset_agreement";
  const amount = row.nominal?.toLocaleString(lang + "-CA", { maximumFractionDigits: 2 });
  return <article className="pm-record">
    <div className="pm-record-line">
      <strong>{labels[row.kind][fr ? 0 : 1]}</strong>
      <span>{t("Publié le", "Published")} <time dateTime={row.published_on}>{dates(row.published_on)}</time></span>
    </div>
    <h2>{sale ? name + " → " + row.buyer : fund ? row.fund : name}</h2>
    {row.kind === "reported_transfer" ? <>
      {row.stake_percent !== undefined ? <>
        <p>{t(
          `Cession rapportée d’une participation de ${row.stake_percent} %.`,
          `Reported transfer of a ${row.stake_percent}% stake.`,
        )}</p>
        <p className="pm-record-note">{t(
          `Prix indiqué de ${row.price_units?.toLocaleString("fr-CA")} $ · Devise non confirmée`,
          `Reported price $${row.price_units?.toLocaleString("en-CA")} · Currency unconfirmed`,
        )}</p>
      </> : <>
        <p>{row.event_year ? t(
          `${row.buyer} a acquis l’entreprise en ${row.event_year}. Le jour de clôture reste inconnu.`,
          `${row.buyer} acquired the company in ${row.event_year}. The closing day is unknown.`,
        ) : t(
          `${row.buyer} a racheté la participation de ${row.seller}. La part cédée est inconnue.`,
          `${row.buyer} bought the stake held by ${row.seller}. The size of the stake is unknown.`,
        )}</p>
        <p className="pm-record-note">{t("Prix N/D", "Price N/A")}</p>
      </>}
    </> : sale ? <>
      <p>{t(
        `L’accord prévoit l’achat de ${row.facilities} installations résidentielles sur ${row.scope}.`,
        `The agreement covers the planned purchase of ${row.facilities} of ${row.scope} residential facilities.`,
      )}</p>
      <p className="pm-record-note">{t("Clôture non confirmée · Prix N/D", "Closing unconfirmed · Price N/A")}</p>
    </> : fund ? <>
      <p>{t("Le fonds avait investi dans les entreprises suivantes à la date du communiqué.", "The fund had invested in these companies by the publication date.")}</p>
      <ul>{row.parties.map(n => <li key={n}>{n}</li>)}</ul>
      <p className="pm-record-note">{t("Montants, instruments et dates de chaque investissement N/D", "Amounts, instruments and individual investment dates N/A")}</p>
    </> : <>
      <p>{t(`Émission Grow Bond annoncée à ${row.city}. Valeur nominale de l’offre de ${amount} $.`,
        `Grow Bond issue announced in ${row.city}. Nominal offering value of $${amount}.`)}</p>
      <p className="pm-record-note">{t("Devise non confirmée · Ventes et versements N/D", "Currency unconfirmed · Sales and payments N/A")}</p>
    </>}
    <div className="pm-record-line pm-record-footer">
      <span>{t("Date d’effet", "Effective date")} · {row.effective_on ? dates(row.effective_on) : t("N/D", "N/A")}</span>
      <a href={row.source} rel="noreferrer">{t("Communiqué du Manitoba", "Manitoba release")} ↗</a>
    </div>
    <small>{t("Source consultée le", "Source accessed")} {dates(row.reviewed_on)} · {t("Révision", "Revision")} {row.revision}</small>
  </article>;
}

function TransferCard({ row, lang }: { row: Acquisition; lang: Language }) {
  const t = (a: string, b: string) => lang === "fr" ? a : b;
  return <article className="pm-record">
    <div className="pm-record-line">
      <strong>{t("Acquisition d’actions conclue", "Completed share acquisition")}</strong>
      <span>{t("Clôture", "Closed")} · <time dateTime={row.effective_on}>{formatDate(row.effective_on, lang)}</time></span>
    </div>
    <h2>{row.buyer} → {row.target}</h2>
    <p>{t(
      "Babkirk est incluse dans la même acquisition. Site dans le nord-est de la Colombie-Britannique.",
      "Babkirk was included in this acquisition. The site is in northeastern British Columbia.",
    )}</p>
    <p className="pm-record-note">{t("Prix, devise, siège et statut boursier N/D", "Price, currency, headquarters and listing status N/A")}</p>
    <div className="pm-record-line pm-record-footer">
      <span>{t("Jugement", "Judgment")} · <time dateTime={row.published_on}>{formatDate(row.published_on, lang)}</time></span>
      <a href={row.source} rel="noreferrer">{t("Cour suprême du Canada", "Supreme Court of Canada")} · § 7 ↗</a>
    </div>
    <p>{t(
      "Le paragraphe 7 date la clôture du 7 janvier 2011. Le résumé du paragraphe 1 évoque février 2010. La chronologie détaillée des paragraphes 5 à 7 est retenue.",
      "Paragraph 7 dates closing to January 7, 2011. The summary in paragraph 1 refers to February 2010. We use the detailed chronology in paragraphs 5–7.",
    )}</p>
    <small>{t("L’ordonnance de dessaisissement a été annulée. La vente demeure conclue.",
      "The divestiture order was set aside. The sale remained completed.")} {t("Source consultée le", "Source accessed")} {formatDate(row.reviewed_on, lang)}.</small>
  </article>;
}

function Reader({ data, params, error, lang }: {
  data?: Page; params: URLSearchParams; error: number; lang: Language;
}) {
  const fr = lang === "fr";
  const t = (a: string, b: string) => fr ? a : b;
  const closed = params.get("collection") === "acquisitions";
  const reports = params.get("collection") === "reports";
  const initial = closed ? base + "?collection=acquisitions" : reports ? base + "?collection=reports" : base;
  function page(n: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(n));
    next.set("version", data!.version);
    return base + "?" + next;
  }
  return <section className="pm-records" lang={lang}>
    <Link prefetch={false} href="/marches-prives">← {t("Marchés privés", "Private Markets")}</Link>
    <nav className="pm-record-line pm-report-tabs"
      aria-label={t("Registre des archives", "Archive collection")}>
      <Link href={base} prefetch={false} aria-current={closed || reports ? undefined : "page"}>Documents</Link>
      <Link href={base + "?collection=reports"} prefetch={false} aria-current={reports ? "page" : undefined}>
        {t("Rapports", "Reports")}
      </Link>
      {(process.env.PM_HISTORICAL_TRANSFERS ?? "1") === "1" &&
        <Link href={base + "?collection=acquisitions"} prefetch={false} aria-current={closed ? "page" : undefined}>
          {t("Acquisitions conclues", "Closed acquisitions")}
        </Link>}
    </nav>
    <header><div className="pm-record-eyebrow">{reports ? "Yukon" : closed ? t("Canada · Historique", "Canada · History") : "Manitoba · OpenMB"}</div>
      <h1>{reports ? t("Rapports économiques", "Economic reports") : closed ? t("Acquisitions conclues", "Closed acquisitions") : t("Archives documentées", "Documented archives")}</h1>
      <p>{reports ? t("Classement par mois d’édition. Les sites sont au Yukon. Les sièges sociaux restent inconnus. Ces mentions sont exclues des totaux d’opérations et de financements.",
          "Sorted by edition month. Sites are in Yukon. Headquarters are unknown. These reports are excluded from deal and financing totals.") : closed ? t("Sélection partielle par date de clôture, du 1er janvier 1996 au 19 décembre 2016. Décompte séparé des indicateurs de Marchés privés.",
        "Partial selection by closing date, January 1, 1996 to December 19, 2016. Counted separately from Private Markets indicators.") :
        t("Sélection partielle par date de publication. Ces documents sont exclus des totaux d’opérations et de financements.",
            "Partial selection sorted by publication date. These documents are excluded from deal and financing totals.")}</p>
    </header>
    {data ? <>
      <form key={params.toString()} action={base} method="get">
        {(closed || reports) && <input type="hidden" name="collection" value={reports ? "reports" : "acquisitions"}/>}
        <label>{reports ? t("Organisation ou site", "Organization or site") : closed ? t("Organisation", "Organization") : t("Organisation ou ville", "Organization or city")}
          <input type="search" name="q" maxLength={80} defaultValue={params.get("q") ?? ""}/>
        </label>
        <label>{reports ? t("Année d’édition", "Edition year") : closed ? t("Année de clôture", "Closing year") : t("Année de publication", "Publication year")}
          <select name="year" defaultValue={params.get("year") ?? ""}>
            <option value="">{t("Depuis 1996", "Since 1996")}</option>
            {Array.from({length: data.latest_year - 1995}, (_,i) => data.latest_year - i).map(y => <option key={y}>{y}</option>)}
          </select>
        </label>
        {!closed && !reports && <label>{t("Nature du document", "Document type")}
          <select name="kind" defaultValue={params.get("kind") ?? ""}>
            <option value="">{t("Toutes", "All")}</option>
            {Object.entries(labels).map(([k,label]) => <option value={k} key={k}>{label[fr ? 0 : 1]}</option>)}
          </select>
        </label>}
        <button type="submit">{t("Rechercher", "Search")}</button>
      </form>
      <div className="pm-record-line"><b>{data.total} {reports ? (data.total === 1 ? t("rapport", "report") : t("rapports", "reports")) : closed ? (data.total === 1 ? "acquisition" : "acquisitions") : (data.total === 1 ? "document" : "documents")}</b>
        <a href={initial}>{t("Effacer les filtres", "Clear filters")}</a>
      </div>
      {data.items.length ? data.items.map(row => "resources" in row
        ? <ReportCard key={row.item} row={row} lang={lang}/> : row.kind === "share_acquisition"
        ? <TransferCard key={row.item} row={row} lang={lang}/> : <NoticeCard key={row.item} row={row} lang={lang}/>) :
        <p>{closed ? t("Aucune acquisition dans cette sélection. La couverture est partielle.", "No acquisitions in this selection. Coverage is partial.") :
           t("Aucun document dans cette sélection. La couverture est partielle.", "No documents in this selection. Coverage is partial.")}</p>}
      {(data.page > 1 || data.more) && <nav className="pm-record-line" aria-label={t("Pages des archives", "Archive pages")}>
        {data.page > 1 && <a href={page(data.page-1)}>← {t("Précédente", "Previous")}</a>}
        <span>Page {data.page}</span>
        {data.more && <a href={page(data.page+1)}>{t("Suivante", "Next")} →</a>}
      </nav>}
      {closed ? <footer>{t("Résumé non officiel", "Unofficial summary")} · {data.attribution} · <a href={data.license_url} rel="noreferrer">SI/97-5 ↗</a></footer>
        : <footer><span lang="en">{data.attribution}</span> · <a href={data.license_url} rel="noreferrer">{reports ? "OGL Yukon 2.0" : t("Licence", "License") + " OpenMB 1.0"} ↗</a></footer>}
    </> : <div role="status">
      <p>{error === 409 ? t("Les archives ont changé. Reprenez la recherche.", "The archive has changed. Start your search again.") :
        error === 422 || error === 404 ? t("Vérifiez les filtres ou la page.", "Check the filters or page number.") :
        t("Vérification des archives indisponible. Réessayez dans un instant.", "Archive verification unavailable. Try again shortly.")}</p>
      <a href={initial}>{t("Revenir aux archives", "Return to archives")}</a>
    </div>}
  </section>;
}

export async function Archive({ query }: { query: Params }) {
  const params = new URLSearchParams();
  for (const [k,v] of Object.entries(query)) {
    if (typeof v === "string") params.append(k,v);
    else if (v) for (const entry of v) params.append(k,entry);
  }
  if (params.getAll("collection").includes("acquisitions") && (process.env.PM_HISTORICAL_TRANSFERS ?? "1") !== "1") {
    notFound();
  }
  const origin = (process.env.ANATOLE_API_URL ?? process.env.NEXT_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://anatole-api.onrender.com").replace(/\/+$/, "");
  let data: Page | undefined, error = 503;
  try {
    const res = await fetch(origin + "/api/v1/private-markets/archives?" + params, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    error = res.status;
    if (res.ok) {
      const result = await res.json() as Page;
      if (Array.isArray(result.items) && result.attribution && result.latest_year >= 1996 && result.latest_year <= 9999 &&
          result.collection === (params.get("collection") ?? "documents") &&
          (result.collection === "acquisitions"
            ? result.license_url === "https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/" &&
              result.items.every(x => x.kind === "share_acquisition" &&
                x.source === "https://decisions.scc-csc.ca/scc-csc/scc-csc/en/14603/1/document.do#page=16")
            : result.collection === "reports" ? result.license_url === reportLicense &&
              result.items.every(x => "resources" in x && validReport(x))
            : result.collection === "documents" && result.items.every(x => "source" in x && Object.prototype.hasOwnProperty.call(labels,x.kind) &&
          (x.source === "https://news.gov.mb.ca/news/index.fr.html?item=1238&posted=2007-02-22" ||
          /^https:\/\/news\.gov\.mb\.ca\/news\/(print,)?index\.html\?item=\d+&posted=\d{4}-\d{2}-\d{2}$/.test(x.source))) &&
          result.license_url === "https://www.gov.mb.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf"))
        data = result;
    }
  } catch { /* No cached archive on authority or transport failure. */ }
  return <><ArchiveHistory/>{(["fr","en"] as const).map(lang => <Reader key={lang} {...{lang, data, params, error}}/>)}</>;
}
