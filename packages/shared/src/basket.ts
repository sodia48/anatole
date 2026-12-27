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
  const fmt = (v: number | null | undefined, digits = 2, signed = false) =>
    v == null || !Number.isFinite(v) ? na : v.toLocaleString(fr ? "fr-CA" : "en-CA", {
      maximumFractionDigits: digits, minimumFractionDigits: signed ? 2 : 0, signDisplay: signed ? "exceptZero" : "auto",
    });
  const move = (v: number | null | undefined) => v == null ? na : fmt(v,2,true)+" %";
  const mixed = c && c.first_session !== c.last_session;
  const note = [t("Panier indicatif, hors indice officiel", "Basket proxy, not the official index")];
  if (c) {
    note.push(c.method === "unweighted" ? t("Moyenne simple, poids indisponibles", "Simple mean, weights unavailable")
      : t("Poids retenu / connu", "Included / known weight")+" "+fmt(c.used_weight,4)+" / "+fmt(c.known_weight,4)+" %",
      t("Demandés","Requested")+" "+c.requested+" · "+t("terminés","finished")+" "+fmt(c.completed)+
      " · "+t("valides","valid")+" "+c.valid+" · "+t("repris","carried")+" "+c.carried+" · "+t("manquants","missing")+" "+c.missing);
    if(c.zero_weights || c.unknown_weights) note.push(t("Exclus du calcul pondéré","Excluded from weighting")+" · "+
      t("zéro publié","reported zero")+" "+c.zero_weights+" · "+t("inconnus","unknown")+" "+c.unknown_weights);
    if (mixed) note.push(t("Séances mixtes","Mixed sessions")+" · "+c.first_session+" → "+c.last_session+" · "+
      t("Dernière seule, renormalisée","Latest only, normalized")+" ("+fmt(c.latest_weight,4)+" %) "+move(c.latest_change_percent));
    else note.push(t("Séance","Session")+" "+c.last_session);
    if(s.universe_source) note.push(s.universe_source+" · "+s.universe_as_of);
  }
  return {
    note, mixed, score: move(s.weighted_change_percent),
    rows:s.sectors.map(x=>({
      name:fr ? names[x.sector] ?? x.sector : x.sector,
      weight:t("Poids","Weight")+" "+(c && !x.weight ? na : fmt(x.weight,4)+" %"),
      change:t("Variation","Change")+" "+move(c && !x.weight ? null : x.change_percent),
      contribution:x.contribution_pp == null ? na : fmt(x.contribution_pp,5,true)+t(" pt"," pp"),
      breadth:x.advancers+" ↑  "+x.decliners+" ↓"+(x.carried ? " · "+x.carried+t(" repris"," carried"):""),
    })),
  };
}
