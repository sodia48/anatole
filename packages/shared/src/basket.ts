import type { CockpitSnapshot } from "./contracts";

export const sectorNames: Record<string, string> = {
  Financials: "Finance", Energy: "Énergie", Materials: "Matériaux", Industrials: "Industrie",
  "Information Technology": "Technologies de l’information", Utilities: "Services publics",
  "Consumer Staples": "Consommation de base", "Consumer Discretionary": "Consommation discrétionnaire",
  "Communication Services": "Communications", "Real Estate": "Immobilier", "Health Care": "Santé", Other: "Autres",
};

// Format what the API measured. Old snapshots have no denominators or contributions.
export function basketView(s: CockpitSnapshot, fr: boolean, names: Record<string, string>) {
  const c = s.coverage;
  const t = (a: string, b: string) => fr ? a : b;
  const na = t("N/D","N/A");
  const fmt = (v: number | null | undefined, signed = false) =>
    v == null || !Number.isFinite(v) ? na : v.toLocaleString(fr ? "fr-CA" : "en-CA", {
      maximumFractionDigits: 2, minimumFractionDigits: signed ? 2 : 0, signDisplay: signed ? "exceptZero" : "auto",
    });
  const percent = (value: number | null | undefined, signed = true) => {
    if (value == null || !Number.isFinite(value)) return na;
    if (value !== 0 && Math.abs(value) < .005) {
      const sign = value < 0 ? "−" : signed ? "+" : "";
      return sign + "<" + fmt(.01) + " %";
    }
    return fmt(value === 0 ? 0 : value, signed) + " %";
  };
  const sign = (v: number | null | undefined) =>
    v != null && Number.isFinite(v) && v !== 0 ? Math.sign(v) : 0;
  const mixed = c && c.first_session !== c.last_session;
  const simpleLabel = c?.method === "unweighted"
    ? t("Moyenne simple – poids indisponibles", "Simple average – weights unavailable")
    : null;
  const warnings: string[] = [];
  const compact: string[] = [];
  const warn = (label: string, short = label) => {
    warnings.push(label);
    compact.push(short);
  };
  if (!c) warn(t("Couverture inconnue", "Unknown coverage"));
  else {
    if (mixed) warn(t("Séances mixtes", "Mixed sessions"));
    if (c.carried) {
      const count = fmt(c.carried);
      warn(t("Cotations reprises", "Carried quotes") + " · " + count,
        count + t(c.carried === 1 ? " reprise" : " reprises", " carried"));
    }
    const dated = mixed || c.carried > 0;
    if (c.missing || c.unknown_weights || c.zero_weights || c.used_weight < c.known_weight - .0001) {
      const partial = t("Couverture partielle", "Partial coverage");
      warn(partial, !dated ? partial : simpleLabel ? t("Partiel", "Partial") : t("Panier partiel", "Partial basket"));
    }
    if (simpleLabel) {
      const unavailable = t("Poids indisponibles", "Weights unavailable");
      warn(unavailable, dated ? t("Sans poids", "No weights") : unavailable);
    }
  }
  const basket = t("Panier indicatif", "Indicative basket");
  if (compact.length === 1) compact.unshift(basket);
  // Preserve the diagnostic metadata separately from the short visible warning.
  const note = [t("Panier indicatif, hors indice officiel", "Basket proxy, not the official index")];
  if (c) {
    note.push(simpleLabel ?? t("Poids retenu / connu", "Included / known weight")+" "+percent(c.used_weight,false)+" / "+percent(c.known_weight,false),
      t("Demandés","Requested")+" "+c.requested+" · "+t("terminés","finished")+" "+fmt(c.completed)+
      " · "+t("valides","valid")+" "+c.valid+" · "+t("repris","carried")+" "+c.carried+" · "+t("manquants","missing")+" "+c.missing);
    if(c.zero_weights || c.unknown_weights) note.push(t("Exclus du calcul pondéré","Excluded from weighting")+" · "+
      t("zéro publié","reported zero")+" "+c.zero_weights+" · "+t("inconnus","unknown")+" "+c.unknown_weights);
    if (mixed) note.push(t("Séances mixtes","Mixed sessions")+" · "+c.first_session+" → "+c.last_session+" · "+
      t("Dernière seule, renormalisée","Latest only, normalized")+" ("+percent(c.latest_weight,false)+") "+percent(c.latest_change_percent));
    else note.push(t("Séance","Session")+" "+c.last_session);
    if(s.universe_source) note.push(s.universe_source+" · "+s.universe_as_of);
  }
  note.push(t("Les contributions en % indiquent des points de pourcentage du rendement du panier. Le total est arrondi après addition.",
    "Contributions in % show percentage points of basket return. The total is rounded after summation."));
  return {
    unit: t("Contribution en points de pourcentage", "Contribution in percentage points"),
    notice: compact.join(" · ") || null,
    warningLabel: [basket, ...warnings].join(" · "),
    simpleLabel, note, mixed, score: percent(s.weighted_change_percent), scoreSign: sign(s.weighted_change_percent),
    rows:s.sectors.map(x=>{
      const v = c?.method === "unweighted" ? null : x.contribution_pp;
      const missingWeight = c && !x.weight;
      return {
        name:fr ? names[x.sector] ?? x.sector : x.sector,
        weight:t("Poids","Weight")+" "+percent(missingWeight ? null : x.weight,false),
        change:t("Variation","Change")+" "+percent(missingWeight ? null : x.change_percent),
        sign: sign(v),
        contribution: percent(v),
        breadth:x.advancers+" ↑  "+x.decliners+" ↓"+(x.carried ? " · "+x.carried+t(" repris"," carried"):""),
      };
    }),
  };
}
