import { ExternalLink, Info } from "@/components/layout/AppIcons";
import { localeFor, pick } from "@/lib/i18n";
import type { InstitutionHoldingStatus, InstitutionSourceStatus } from "@/lib/types";
import {useCopy} from "./Copy";
import styles from "./InstitutionsClient.module.css";

export type CountryFilter = "all" | "canada" | "usa" | "other";
export const movements = ["new","increased","reduced","closed"] as const;

export function options(items:string[][]) {
  return items.map(([value,label])=><option key={value} value={value}>{label}</option>);
}

export function formatDate(value: string | null, locale: string): string {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function quarterLabel(value: string | null, language: "fr" | "en"): string {
  if (!value) return "—";
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  const quarter = Math.ceil(month / 3);
  return `${language === "fr" ? "T" : "Q"}${quarter} ${year}`;
}

export function normalizedCountry(country: string): CountryFilter {
  const normalized = country
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (normalized === "canada") return "canada";
  if (normalized.includes("etats-unis") || normalized.includes("united states")) {
    return "usa";
  }
  return "other";
}

export function countryLabel(country: string, language: "fr" | "en"): string {
  const normalized = normalizedCountry(country);
  if (normalized === "canada") return "Canada";
  if (normalized === "usa") {
    return language === "fr" ? "États-Unis" : "United States";
  }
  if (country === "Non déterminé" || !country) {
    return language === "fr" ? "Non déterminé" : "Undetermined";
  }
  return country;
}

export function statusLabel(status: InstitutionHoldingStatus, language: "fr" | "en"): string {
  const labels: Record<InstitutionHoldingStatus, [string, string]> = {
    new: ["Nouvelle position", "New position"],
    increased: ["Position augmentée", "Increased position"],
    reduced: ["Position réduite", "Reduced position"],
    closed: ["Position fermée", "Closed position"],
    unchanged: ["Position inchangée", "Unchanged position"],
  };
  return pick(language, ...labels[status]);
}

export function Disclosure({ language }: { language: "fr" | "en" }) {
  const tr=useCopy(language);
  return (
    <aside className={styles.disclosure}>
      <Info aria-hidden="true" size={17} />
      <div>
        <strong>
          {tr.readingchanges}
        </strong>
        <p>
          {tr.sharechangescomparetwo}
        </p>
        <details>
          <summary>{tr.text13Ffiling}</summary>
          <p>
            {tr.a13Freportscertain}
          </p>
        </details>
      </div>
    </aside>
  );
}

export function SourcePanel({
  sources,
  generatedAt,
  extractedAt,
  validatedAt,
  language,
}: {
  sources: InstitutionSourceStatus[];
  generatedAt: string;
  extractedAt?: string | null;
  validatedAt?: string | null;
  language: "fr" | "en";
}) {
  const tr=useCopy(language);
  const locale = localeFor(language);
  return (
    <section className={styles.sources} aria-label={"Sources"}>
      <div>
        <span className={styles.eyebrow}>{tr.oFFICIALSOURCES}</span>
        <h2>SEC EDGAR — Form 13F-HR</h2>
        <p>
          {tr.generatedon} {formatDate(generatedAt, locale)}
        </p>
        {extractedAt && <p>{tr.dataextractedon} {formatDate(extractedAt, locale)}</p>}
        {validatedAt && <p>{tr.validatedon} {formatDate(validatedAt, locale)}</p>}
      </div>
      <div className={styles.sourceList}>
        {sources.map((source) => (
          <a key={`${source.source}-${source.url}`} href={source.url} target="_blank" rel="noreferrer">
            <span className={`${styles.sourceStatus} ${styles[`source_${source.status}`]}`}>
              {source.status.toUpperCase()}
            </span>
            <span>{source.source}</span>
            <ExternalLink aria-hidden="true" size={14} />
          </a>
        ))}
      </div>
    </section>
  );
}
