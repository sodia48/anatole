import type { Observation } from "@/lib/types";

export type AnatoleLanguage =
  | "fr"
  | "en";

export function localeFor(
  language: AnatoleLanguage,
): "fr-CA" | "en-CA" {
  return language === "en"
    ? "en-CA"
    : "fr-CA";
}

export function pick(
  language: AnatoleLanguage,
  french: string,
  english: string,
): string {
  return language === "en"
    ? english
    : french;
}

const NAV_ENGLISH: Record<string, string> = {
  "PME": "SME",
  "Marchés": "Markets",
  "Aujourd’hui": "Today",
  "Canada 360": "Canada 360",
  "Marchés privés": "Private Markets",
  "Taux & obligations": "Rates & bonds",
  "Actualités": "News",
  "Calendrier": "Calendar",
  "IPO & insiders": "IPO & insiders",
  "Fonds": "Funds",
  "Analyse": "Analysis",
  "Comparateur": "Comparator",
  "Psychologie": "Psychology",
  "Psychologie & Terminal Pro": "Psychology & Terminal Pro",
  "Mon espace": "My workspace",
  "Portefeuille": "Portfolio",
  "Alertes": "Alerts",
  "Compte & paramètres": "Account & settings",
  "Intelligence": "Intelligence",
  "Anatole Conseil": "Anatole Advisor",
  "Anatole Institutionnel": "Anatole Institutional",
  "Administration": "Administration",
  "Console bêta": "Beta console",
};

export function navLabel(
  language: AnatoleLanguage,
  frenchLabel: string,
): string {
  if (language === "fr") {
    return frenchLabel;
  }

  return (
    NAV_ENGLISH[frenchLabel] ??
    frenchLabel
  );
}

const SOURCE_ENGLISH: Record<string, string> = {
  "Banque du Canada": "Bank of Canada",
  "Statistique Canada": "Statistics Canada",
  "Gouvernement du Québec": "Government of Quebec",
  "Gouvernement de la Saskatchewan": "Government of Saskatchewan",
  "Nouvelle-Écosse": "Nova Scotia",
  "Finances": "Finance",
  "Île-du-Prince-Édouard": "Prince Edward Island",
  "Développement économique": "Economic development",
  "Colombie-Britannique": "British Columbia",
  "Économie": "Economy",
  "Emploi et croissance": "Jobs and growth",
  "Terre-Neuve-et-Labrador": "Newfoundland and Labrador",
};

const CATEGORY_ENGLISH: Record<string, string> = {
  "Politique monétaire": "Monetary policy",
  "Communiqués": "Press releases",
  "Comptes économiques": "Economic accounts",
  "Travail": "Labour",
  "Commerce international":
    "International trade",
  "Énergie": "Energy",
  "Indicateurs clés": "Key indicators",
  "événements": "events",
  "Tous les sujets": "All topics",
  "Économie provinciale": "Provincial economy",
  "Finances publiques": "Public finances",
  "Investissement": "Investment",
  "Commerce": "Trade",
  "Énergie et ressources": "Energy & resources",
  "Logement et construction": "Housing & construction",
};

export function localizeSource(
  value: string,
  language: AnatoleLanguage,
): string {
  if (language === "fr") {
    return value;
  }

  return value
    .split(" — ")
    .map(
      (part) =>
        SOURCE_ENGLISH[part] ??
        CATEGORY_ENGLISH[part] ??
        part,
    )
    .join(" — ");
}

export function localizeCategory(
  value: string,
  language: AnatoleLanguage,
): string {
  if (language === "fr") {
    return value;
  }

  return (
    CATEGORY_ENGLISH[value] ??
    value
  );
}

export function localizeSentiment(
  value: string,
  language: AnatoleLanguage,
): string {
  if (language === "fr") {
    return value;
  }

  if (value === "Positif") {
    return "Positive";
  }

  if (value === "Négatif") {
    return "Negative";
  }

  if (value === "Neutre") {
    return "Neutral";
  }

  return value;
}

export function localizeImportance(
  value: string,
  language: AnatoleLanguage,
): string {
  if (language === "fr") {
    return value;
  }

  if (value === "Très élevée") {
    return "Very high";
  }

  if (value === "Élevée") {
    return "High";
  }

  if (value === "Moyenne") {
    return "Medium";
  }

  return value;
}

export function cleanRelayMention(
  value: string | null | undefined,
): string {
  return (value ?? "")
    .replace(
      /\s*—\s*relayés?\s+par\s+Vercel/gi,
      "",
    )
    .replace(
      /\s*—\s*relayed\s+(?:through|by)\s+Vercel/gi,
      "",
    )
    .trim();
}

export function localizeFeedDetail(
  value: string | null | undefined,
  language: AnatoleLanguage,
): string {
  const cleaned =
    cleanRelayMention(value);

  if (/HTTP\s*[45]\d\d|XML invalide|réponse HTML reçue|racine XML non reconnue/i.test(cleaned)) {
    return pick(language, "Source temporairement indisponible", "Source temporarily unavailable");
  }

  if (
    language === "fr" ||
    !cleaned
  ) {
    return cleaned;
  }

  const countItems =
    cleaned.match(
      /^(\d+)\s+éléments$/i,
    );
  if (countItems) {
    return `${countItems[1]} items`;
  }

  const countEvents =
    cleaned.match(
      /^(\d+)\s+événements$/i,
    );
  if (countEvents) {
    return `${countEvents[1]} events`;
  }

  const attempts =
    cleaned.match(
      /^(.+)\saprès\s(\d+)\stentatives$/i,
    );
  if (attempts) {
    return `${attempts[1]} after ${attempts[2]} attempts`;
  }

  const known: Record<string, string> = {
    "Flux vide ou format non reconnu":
      "Empty feed or unrecognized format",
    "Aucune publication pertinente dans le flux officiel":
      "No relevant publication found in the official feed",
    "Calendrier officiel reçu, mais aucun événement futur n’a été extrait":
      "Official calendar received, but no future event could be extracted",
    "Page officielle reçue, mais aucun événement futur n’a été extrait":
      "Official page received, but no future event could be extracted",
    "Source indisponible":
      "Source unavailable",
  };

  return known[cleaned] ?? cleaned;
}

const observationLabels = {
  unknown: ["Inconnu", "Unknown"], stale: ["Périmé", "Stale"], fresh: ["Récent", "Fresh"],
  delayed: ["Différé", "Delayed"], closed: ["Marché fermé", "Market closed"], open: ["Marché ouvert", "Market open"],
  demo: ["Démo", "Demo"], missing_currency: ["Devise inconnue", "Currency unknown"],
  missing_exchange: ["Bourse inconnue", "Exchange unknown"], market_conflict: ["Marché incohérent", "Market mismatch"],
  missing_volume: ["Volume inconnu", "Volume unknown"], fx_unavailable: ["Change indisponible", "FX unavailable"],
  fx_indicative: ["Seuil suspendu", "Threshold paused"],
  history: ["Historique insuffisant", "History unavailable"], source_unavailable: ["Source indisponible", "Source unavailable"],
  cache_fallback: ["Repli sur cache", "Cached fallback"],
  available: ["Disponible", "Available"], unavailable: ["Indisponible", "Unavailable"],
  official: ["Officiel", "Official"], provider: ["Fournisseur", "Provider"], derived: ["Calcul", "Derived"], estimate: ["Estimation", "Estimate"],
};

export function observationText({ value, language, stale, source, timestamps = true }: {
  timestamps?: boolean;
  value?: Observation | null; language: "fr" | "en"; stale?: boolean; source?: boolean;
}) {
  const en = language === "en";
  const label = (key: keyof typeof observationLabels) => observationLabels[key]?.[+en];
  const date = (s: string) => new Date(s).toLocaleString(language + "-CA");
  const q = value;
  if (!q && !stale) return null;
  const fx = q?.fx;
  const parts = [
    (stale || q?.fallback) && label("cache_fallback"),
    q && (source || q.provenance === "demo") && label(q.provenance),
    q && source && label(q.availability),
    q?.reason && !["demo", "cache_fallback"].includes(q.reason) && label(q.reason),
    q && q.session !== "unknown" && label(q.session),
    q && (q.freshness === "unknown" ? (en ? "Freshness unknown" : "Fraîcheur inconnue") : label(q.freshness)),
    timestamps && q?.as_of && (en ? "Observed " : "Observation ") + date(q.as_of),
    timestamps && q && (en ? "Checked " : "Contrôle ") + date(q.checked_at),
    fx && [
      fx.eligible ? "FX" : en ? "Indicative FX" : "Change indicatif",
      fx.source === "BoC" ? (en ? "Bank of Canada" : "Banque du Canada") : "Yahoo",
      "1", fx.unit, "=", (fx.rate_to_cad * fx.unit_scale).toLocaleString(language + "-CA", { maximumSignificantDigits: 8 }), "CAD",
      fx.kind === "spot" ? date(fx.as_of) : fx.as_of.slice(0, 10),
      fx.kind === "close" ? (en ? "Close" : "Clôture") : fx.freshness === "stale" && label("stale"),
    ].filter(Boolean).join(" "),
  ];
  return parts.filter(Boolean).join(" · ");
}

export function sentimentLabel(value: string, language: AnatoleLanguage) {
  if (language === "fr") return value;
  return ({
    "Peur extrême": "Extreme fear", Peur: "Fear", Neutre: "Neutral",
    Confiance: "Confidence", "Confiance extrême": "Extreme confidence",
    Euphorique: "Euphoric", Optimiste: "Optimistic", Prudent: "Cautious", Craintif: "Fearful",
  } as Record<string, string>)[value] ?? "N/A";
}
