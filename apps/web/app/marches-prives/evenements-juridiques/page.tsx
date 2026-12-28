import Link from "next/link";
import {notFound} from "next/navigation";
import { ArchiveHistory } from "@/components/MarketsPanel";
import "../legal.css";

const path = "/marches-prives/evenements-juridiques";
const terms = "https://www.gleif.org/en/meta/lei-data-terms-of-use";
const labels = {
  DISSOLUTION: ["Dissolution", "Dissolution"],
  CHANGE_HQ_ADDRESS: ["Changement de siège", "Headquarters address change"],
  CHANGE_LEGAL_ADDRESS: ["Changement d’adresse légale", "Legal address change"],
};
type Source = {golden_copy:string; received_at:string; population:number; sha256:string; terms:string; license:string};
type Item = {
  id:string; lei:string; organization:string|null; category:string; jurisdiction:string;
  effective:string; recorded:string; updated:string; kind:keyof typeof labels; evidence:Source;
  status:string; registration:string; economic_transaction:boolean; funding:boolean; version:number;
};
type Feed = {
  status:string; source:Source; page:number; total:number; more:boolean; version:string; items:Item[];
};

function Events({data, language, lei, error}: {data?:Feed; language:"fr"|"en"; lei:string; error:number}) {
  const fr = language === "fr";
  const t = (a:string, b:string) => fr ? a : b;
  const day = (iso:string) => <time dateTime={iso}>{new Intl.DateTimeFormat(language+"-CA",
    {year:"numeric", month:"short", day:"numeric", timeZone:"UTC"}).format(new Date(iso))}</time>;
  const nav = (page:number) => path + "?" + new URLSearchParams({lei, page:String(page), version:data!.version});
  return <section lang={language} className="pm-legal">
    <Link prefetch={false} href="/marches-prives">← {t("Marchés privés","Private Markets")}</Link>
    <header>
      <strong>CANADA · GLEIF</strong>
      <h1>{t("Événements juridiques","Legal events")}</h1>
      <p>{t("Les changements au registre des LEI ne confirment ni acquisition ni financement. Le statut privé ou coté reste inconnu.",
        "LEI register changes confirm neither acquisitions nor financings. Listing status is unknown.")}</p>
    </header>
    {!data ? <div role="status">
      <p>{error === 422 ? t("Vérifiez le LEI à 20 caractères.", "Check the 20-character LEI.") :
          error === 409 ? t("La sélection a changé.", "The selection has changed.") :
          t("Registre indisponible.", "Register unavailable.")}</p>
      <a href={path}>{t("Revenir au registre","Return to the register")}</a>
    </div> : <>
      <div className="gl-window">
        <b>{t("Édition du","Edition dated")} {day(data.source.golden_copy)}</b>
        <p>{t("Suivi partiel parmi les cinq derniers LEI mis à jour par relevé, adresse légale au Canada et enregistrement retiré. Dates en UTC, par ordre d’inscription.",
          "Partial monitoring within the five latest LEI updates per snapshot, with a Canadian legal address and retired registration. Dates in UTC, ordered by recording date.")}</p>
        {!["published","unchanged"].includes(data.status) && <b role="status">{t(
          "Mise à jour suspendue · dernier relevé validé", "Update suspended · last validated snapshot")}</b>}
      </div>
      <form action={path} method="get">
        <label>{t("Identifiant de l’entité","Entity identifier")} (LEI)
          <input type="search" name="lei" maxLength={20} defaultValue={lei} autoComplete="off" />
        </label>
        <button type="submit">{t("Rechercher","Search")}</button>
        {lei && <a href={path}>{t("Tout voir","Show all")}</a>}
      </form>
      <div className="gl-head"><b>{data.total} {data.total===1 ? t("événement","event") : t("événements","events")}</b>
        <a href={terms} rel="noreferrer">GLEIF · CC0 1.0 ↗</a></div>
      {!data.items.length && <p>{t("Aucune correspondance dans ce relevé partiel.", "No match in this partial snapshot.")}</p>}
      {data.items.map(row => <article key={row.id}>
        <div className="gl-head"><strong>{labels[row.kind][fr?0:1]}</strong>
          <span>{t("Inscrit le","Recorded")} {day(row.recorded)}</span></div>
        <h2>{row.organization ?? (row.category==="FUND" ? t("Fonds","Fund") : t("Entité","Entity"))} · {row.jurisdiction}</h2>
        <div className="gl-id">LEI <a href={path+"?lei="+row.lei}>{row.lei}</a></div>
        <p>{t("Date d’effet","Effective date")} · {day(row.effective)}</p>
        <details>
          <summary>{t("Source et chronologie","Source and timeline")}</summary>
          <p>{t("Événement réalisé · Enregistrement LEI retiré","Completed event · Retired LEI registration")}</p>
          <div>{t("Mise à jour du LEI","LEI updated")} · {day(row.updated)}</div>
          <div>GLEIF Golden Copy · {row.evidence.golden_copy}</div>
          <div>{t("Collecte","Retrieved")} · {row.evidence.received_at}</div>
          <div>{t("Révision locale","Local revision")} {row.version} · SHA-256 {row.evidence.sha256}</div>
        </details>
      </article>)}
      {(data.more || data.page>1) && <nav className="gl-head">
        {data.page>1 && <a href={nav(data.page-1)}>← {t("Précédente", "Previous")}</a>}
        <span>Page {data.page}</span>
        {data.more && <a href={nav(data.page+1)}>{t("Suivante","Next")} →</a>}
      </nav>}
    </>}
  </section>;
}

export default async function LegalRegistry({searchParams}: {
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  if ((process.env.PM_GLEIF_LEGAL ?? "1") !== "1") notFound();
  const params = new URLSearchParams();
  for (const [k,v] of Object.entries(await searchParams)) {
    if (typeof v === "string") params.append(k,v);
    else if (v) for (const x of v) params.append(k,x);
  }
  const origin = (process.env.ANATOLE_API_URL ?? process.env.NEXT_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://anatole-api.onrender.com").replace(/\/+$/, "");
  let data:Feed|undefined, error = 503;
  try {
    const response = await fetch(origin+"/api/v1/private-markets/legal-events?"+params,{
      cache:"no-store", redirect:"error", signal:AbortSignal.timeout(8000),
    });
    error = response.status;
    if (response.ok) {
      const d = await response.json() as Feed;
      if (d.source.terms===terms && d.source.license==="CC0-1.0" && Array.isArray(d.items) &&
          d.items.every(e => Object.prototype.hasOwnProperty.call(labels,e.kind) && e.status==="COMPLETED" &&
            e.registration==="RETIRED" && /^[A-Z0-9]{20}$/.test(e.lei) && e.economic_transaction===false && e.funding===false &&
            e.evidence.terms===terms && e.evidence.license==="CC0-1.0")) data=d;
    }
  } catch { /* An unavailable registry is distinct from an empty selection. */ }
  const lei = data ? params.get("lei") ?? "" : "";
  return <><ArchiveHistory/>{(["fr","en"] as const).map(language => <Events key={language} {...{data,language,lei,error}}/>)}</>;
}
