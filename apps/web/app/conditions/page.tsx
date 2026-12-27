import { LegalPage } from "@/components/legal/LegalPage";

export default function Page() {
  return <LegalPage
    intro={[
      ["ANATOLE · DOCUMENT LÉGAL", "ANATOLE · LEGAL DOCUMENT"],
      ["Conditions d’utilisation", "Terms of use"],
      ["Anatole est une plateforme d’information financière et d’aide à l’organisation. Elle ne fournit pas de recommandation personnalisée d’achat, de vente ou de conservation.", "Anatole is a financial information and organization platform. It does not provide personalized recommendations to buy, sell, or hold investments."],
      ["Version du 1er août 2026", "Version dated August 1, 2026"],
    ]}
    sections={[
      {
        tone: "section",
        title: ["Utilisation du service", "Use of the service"],
        body: [
          ["L’utilisateur demeure responsable de ses décisions. Les données peuvent être retardées, incomplètes ou temporairement indisponibles. Anatole peut modifier, suspendre ou retirer une fonction bêta afin de protéger la stabilité du service.", "Users remain responsible for their decisions. Data may be delayed, incomplete, or temporarily unavailable. Anatole may modify, suspend, or remove a beta feature to protect service stability."],
        ],
      },
      {
        tone: "section",
        title: ["Compte et sécurité", "Account and security"],
        body: [
          ["Un compte doit utiliser une adresse courriel valide.", "An account must use a valid email address."],
          ["Le mot de passe et les sessions ne doivent pas être partagés.", "Passwords and sessions must not be shared."],
          ["Toute utilisation abusive, automatisée ou destinée à contourner les limites techniques peut entraîner une suspension.", "Abusive or automated use intended to bypass technical limits may result in suspension."],
        ],
      },
      {
        tone: "section",
        title: ["Données et disponibilité", "Data and availability"],
        body: [
          ["Les cotations, historiques, estimations, nouvelles et indicateurs proviennent de sources externes. Anatole affiche leur fraîcheur lorsque cette information est disponible, sans garantir une disponibilité continue.", "Quotes, histories, estimates, news, and indicators come from external sources. Anatole displays freshness when available but does not guarantee continuous availability."],
        ],
      },
    ]}
    links={[
      ["/confidentialite", "Confidentialité", "Privacy"],
      ["/avis-financier", "Avis financier", "Financial notice"],
      ["/parametres?section=account", "Retour au compte", "Back to account"],
    ]}
  />;
}
