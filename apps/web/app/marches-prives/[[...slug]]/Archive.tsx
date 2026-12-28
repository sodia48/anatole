import Link from "next/link";
import "server-only";
import "./archives.css";

const base = "/marches-prives/archives";
type Language = "fr" | "en";
type Params = Record<string, string | string[] | undefined>;
type Notice = {
  item: string; kind: "asset_agreement" | "investment_links" | "bond_offer";
  published_on: string; effective_on: string | null; reviewed_on: string; revision: number;
  source: string; province: string; parties: string[];
  buyer?: string; scope?: number; facilities?: number; fund?: string; nominal?: number; city?: string;
};
type Page = {
  items: Notice[]; more: boolean; total: number; page: number; latest_year: number;
  attribution: string; license_url: string; version: string;
};
const labels = {
  asset_agreement: ["Accord de cession d’actifs", "Asset transfer agreement"],
  investment_links: ["Investissements signalés", "Reported investments"],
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
    {sale ? <>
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

function Reader({ data, params, error, lang }: {
  data?: Page; params: URLSearchParams; error: number; lang: Language;
}) {
  const fr = lang === "fr";
  const t = (a: string, b: string) => fr ? a : b;
  function page(n: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(n));
    next.set("version", data!.version);
    return base + "?" + next;
  }
  return <section className="pm-records" lang={lang}>
    <Link prefetch={false} href="/marches-prives">← {t("Marchés privés", "Private Markets")}</Link>
    <header><div className="pm-record-eyebrow">Manitoba · OpenMB</div>
      <h1>{t("Archives documentées", "Documented archives")}</h1>
      <p>{t("Sélection partielle par date de publication. Ces documents sont exclus des totaux d’opérations et de financements.",
            "Partial selection sorted by publication date. These documents are excluded from deal and financing totals.")}</p>
    </header>
    {data ? <>
      <form action={base} method="get">
        <label>{t("Organisation ou ville", "Organization or city")}
          <input type="search" name="q" maxLength={80} defaultValue={params.get("q") ?? ""}/>
        </label>
        <label>{t("Année de publication", "Publication year")}
          <select name="year" defaultValue={params.get("year") ?? ""}>
            <option value="">{t("Depuis 1996", "Since 1996")}</option>
            {Array.from({length: data.latest_year - 1995}, (_,i) => data.latest_year - i).map(y => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label>{t("Nature du document", "Document type")}
          <select name="kind" defaultValue={params.get("kind") ?? ""}>
            <option value="">{t("Toutes", "All")}</option>
            {Object.entries(labels).map(([k,label]) => <option value={k} key={k}>{label[fr ? 0 : 1]}</option>)}
          </select>
        </label>
        <button type="submit">{t("Rechercher", "Search")}</button>
      </form>
      <div className="pm-record-line"><b>{data.total} {data.total === 1 ? "document" : "documents"}</b>
        <a href={base}>{t("Effacer les filtres", "Clear filters")}</a>
      </div>
      {data.items.length ? data.items.map(row => <NoticeCard key={row.item} row={row} lang={lang}/>) :
        <p>{t("Aucun document dans cette sélection. La couverture est partielle.", "No documents in this selection. Coverage is partial.")}</p>}
      {(data.page > 1 || data.more) && <nav className="pm-record-line" aria-label={t("Pages des archives", "Archive pages")}>
        {data.page > 1 && <a href={page(data.page-1)}>← {t("Précédente", "Previous")}</a>}
        <span>Page {data.page}</span>
        {data.more && <a href={page(data.page+1)}>{t("Suivante", "Next")} →</a>}
      </nav>}
      <footer><span lang="en">{data.attribution}</span> · <a href={data.license_url} rel="noreferrer">{t("Licence", "License")} OpenMB 1.0 ↗</a></footer>
    </> : <div role="status">
      <p>{error === 409 ? t("Les archives ont changé. Reprenez la recherche.", "The archive has changed. Start your search again.") :
        error === 422 || error === 404 ? t("Vérifiez les filtres ou la page.", "Check the filters or page number.") :
        t("Archives indisponibles pour le moment.", "Archives currently unavailable.")}</p>
      <a href={base}>{t("Revenir aux archives", "Return to archives")}</a>
    </div>}
  </section>;
}

export async function Archive({ query }: { query: Params }) {
  const params = new URLSearchParams();
  for (const [k,v] of Object.entries(query)) {
    if (typeof v === "string") params.append(k,v);
    else if (v) for (const entry of v) params.append(k,entry);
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
      if (Array.isArray(result.items) && result.items.every(x => Object.prototype.hasOwnProperty.call(labels,x.kind) &&
          /^https:\/\/news\.gov\.mb\.ca\/news\/(print,)?index\.html\?item=\d+&posted=\d{4}-\d{2}-\d{2}$/.test(x.source)) &&
          result.attribution && result.latest_year >= 1996 && result.latest_year <= 9999 &&
          result.license_url === "https://www.gov.mb.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf")
        data = result;
    }
  } catch { /* No cached archive on authority or transport failure. */ }
  return <>{(["fr","en"] as const).map(lang => <Reader key={lang} {...{lang, data, params, error}}/>)}</>;
}
