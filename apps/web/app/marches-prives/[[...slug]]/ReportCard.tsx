import "server-only";

type Resource = { url: string; page: number };
export type Report = {
  item: string; kind: "asset_report" | "entity_report"; reviewed_on: string; revision: number;
  edition_month: string; announced_month: string; effective_month: string | null;
  published_on: null; effective_on: null; site_region: "YT"; site: string;
  parties: string[]; buyer: string; seller: string | null; price: null; currency: null;
  nonlisted: null; entity_jurisdiction: null;
  resources: { en: Resource; fr?: Resource };
};
export const reportLicense = "https://yukon.ca/en/your-government/open-government/open-government-licence-yukon";
const months = {
  fr: "janvier février mars avril mai juin juillet août septembre octobre novembre décembre",
  en: "January February March April May June July August September October November December",
};

// No point in time is implied by a document edition or a month-only event.
function month(value: string, lang: "fr" | "en") {
  const [year, number] = value.split("-");
  return <time dateTime={value}>{months[lang].split(" ")[Number(number) - 1]} {year}</time>;
}

export function validReport(row: Report) {
  const asset = row.kind === "asset_report";
  const validMonth = (v: string) => typeof v === "string" && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(v);
  return (asset || row.kind === "entity_report") && row.site_region === "YT" &&
    row.price === null && row.currency === null && row.nonlisted === null && row.entity_jurisdiction === null &&
    row.published_on === null && row.effective_on === null && validMonth(row.edition_month) &&
    validMonth(row.announced_month) && (asset ? row.effective_month === null && !!row.seller :
      row.effective_month !== null && validMonth(row.effective_month)) &&
    /^[a-f0-9-]{36}$/.test(row.item) && !!row.resources.en &&
    Object.values(row.resources).every(r => Number.isInteger(r.page) && r.page > 0 &&
      r.url.startsWith("https://open.yukon.ca/information/" + row.item + "/resource/") &&
      /^https:\/\/open\.yukon\.ca\/information\/[a-f0-9-]{36}\/resource\/[a-f0-9-]{36}\/download\/[\w.-]+\.pdf$/.test(r.url));
}

export function ReportCard({ row, lang }: { row: Report; lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const t = (a: string, b: string) => fr ? a : b;
  const asset = row.kind === "asset_report";
  const pdf = row.resources[lang] ?? row.resources.en;
  const edition = month(row.edition_month, lang);
  const announced = month(row.announced_month, lang);
  return <article className="pm-record">
    <div className="pm-record-line">
      <strong>{asset ? t("Actif minier", "Mining asset") : t("Entreprise", "Company")}</strong>
      <span>{t("Édition", "Edition")} · {edition}</span>
    </div>
    <h2>{asset ? t("Mine Minto", row.site) : row.parties[0]}</h2>
    {asset ? <p>
      {fr ? <>En {announced}, {row.buyer} a annoncé avoir acquis la mine auprès de {row.seller}</> :
        <>In {announced}, {row.buyer} reported it had acquired the mine from {row.seller}</>}
    </p> : <p>
      {fr ? <>{row.buyer} a annoncé l’acquisition en {announced}. Le rapport situe sa réalisation au début de {month(row.effective_month!, lang)}.</> :
        <>{row.buyer} announced the acquisition in {announced}. The report places completion in early {month(row.effective_month!, lang)}.</>}
    </p>}
    <p>{t("Site au Yukon", "Yukon site")} · {asset ? "Minto" : "Keno Hill"}</p>
    <p className="pm-record-note">{t("Jour d’effet, prix, devise et statut boursier N/D", "Effective day, price, currency and listing status N/A")}</p>
    <div className="pm-record-line pm-record-footer">
      <span>{t("Gouvernement du Yukon", "Government of Yukon")}</span>
      <a href={pdf.url} rel="noreferrer">{t("Rapport", "Report")} · PDF{fr && !row.resources.fr ? " (EN)" : ""} · p. {pdf.page} ↗</a>
    </div>
    <small>{t("Source consultée le", "Source accessed")} {new Intl.DateTimeFormat(lang + "-CA", {
      year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
    }).format(new Date(row.reviewed_on + "T00:00:00Z"))} · {t("Révision", "Revision")} {row.revision}</small>
  </article>;
}
