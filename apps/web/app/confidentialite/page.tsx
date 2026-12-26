import { LegalPage } from "@/components/legal/LegalPage";

export default function Page() {
  return <LegalPage
    intro={[
      ["ANATOLE · VIE PRIVÉE", "ANATOLE · PRIVACY"],
      ["Politique de confidentialité", "Privacy policy"],
      ["Anatole limite la collecte aux données nécessaires au compte, à la synchronisation et à la fiabilité de la plateforme.", "Anatole limits collection to data required for accounts, synchronization, and platform reliability."],
      ["Version du 1er août 2026", "Version dated August 1, 2026"],
    ]}
    sections={[
      {
        tone: "section",
        title: ["Données du compte", "Account data"],
        body: [
          ["Adresse courriel et nom affiché facultatif.", "Email address and optional display name."],
          ["Mot de passe stocké uniquement sous forme dérivée et salée.", "Password stored only as a salted derived value."],
          ["Watchlist, portefeuille de suivi, alertes, préférences et profil Anatole Conseil lorsque la synchronisation est activée.", "Watchlist, tracking portfolio, alerts, preferences, and Anatole Advisor profile when synchronization is enabled."],
        ],
      },
      {
        tone: "section",
        title: ["Ce qui n’est pas demandé", "What Anatole does not request"],
        body: [
          ["Anatole ne demande aucun identifiant bancaire, numéro de carte, accès à un compte de courtage, pièce d’identité ou numéro d’assurance sociale.", "Anatole does not request banking credentials, card numbers, brokerage access, identity documents, or social insurance numbers."],
        ],
      },
      {
        tone: "section",
        title: ["Contrôle de l’utilisateur", "User control"],
        body: [
          ["L’utilisateur peut exporter ses données, fermer ses sessions et supprimer définitivement son compte depuis le Centre de contrôle.", "Users can export their data, close sessions, and permanently delete their account from the Control Center."],
        ],
      },
    ]}
    links={[
      ["/conditions", "Conditions", "Terms"],
      ["/avis-financier", "Avis financier", "Financial notice"],
      ["/parametres?section=account", "Gérer mon compte", "Manage my account"],
    ]}
  />;
}
