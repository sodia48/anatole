import { LegalPage } from "@/components/legal/LegalPage";

export default function Page() {
  return <LegalPage
    intro={[
      ["ANATOLE · INFORMATION FINANCIÈRE", "ANATOLE · FINANCIAL INFORMATION"],
      ["Avis financier", "Financial notice"],
      ["Les contenus d’Anatole servent à comprendre et organiser l’information. Ils ne constituent pas un conseil financier, juridique, fiscal ou comptable.", "Anatole content helps users understand and organize information. It is not financial, legal, tax, or accounting advice."],
      ["Version du 1er août 2026", "Version dated August 1, 2026"],
    ]}
    sections={[
      {
        tone: "notice",
        title: ["Aucune recommandation de placement", "No investment recommendations"],
        body: [
          ["Anatole Conseil, le Screener, Terminal Pro, les alertes et les indicateurs décrivent des données, des scénarios et des risques. Ils ne disent pas à l’utilisateur quoi acheter ou vendre.", "Anatole Advisor, the Screener, Terminal Pro, alerts, and indicators describe data, scenarios, and risks. They do not tell users what to buy or sell."],
        ],
      },
      {
        tone: "section",
        title: ["Risques", "Risks"],
        body: [
          ["La valeur des titres et des ETF peut fluctuer fortement. Les performances passées, scores, consensus, indicateurs techniques et simulations ne garantissent aucun résultat futur.", "The value of securities and ETFs may fluctuate significantly. Past performance, scores, consensus, technical indicators, and simulations do not guarantee future results."],
        ],
      },
      {
        tone: "section",
        title: ["Décisions importantes", "Important decisions"],
        body: [
          ["Pour une décision adaptée à une situation personnelle, l’utilisateur devrait consulter un professionnel autorisé dans sa juridiction.", "For decisions tailored to a personal situation, users should consult an authorized professional in their jurisdiction."],
        ],
      },
    ]}
    links={[
      ["/conditions", "Conditions", "Terms"],
      ["/confidentialite", "Confidentialité", "Privacy"],
      ["/cockpit", "Retour à Anatole", "Back to Anatole"],
    ]}
  />;
}
