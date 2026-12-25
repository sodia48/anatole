# PME 1.0 · guide du prototype local

L’entrée **PME** ouvre `/pme`. L’espace utilise un profil fictif, une devise et cinq onglets. Les choix de langue et de thème sont ceux d’Anatole. Les valeurs du formulaire restent dans la mémoire du composant, liée à l’identité active. Fermer la page ou recharger peut les faire perdre. Il n’y a ni compte bancaire connecté, ni conseil, ni synchronisation.

## Reproduire les contrôles

Depuis la racine, exécuter `pnpm --dir apps/web test:unit`, `pnpm build:web` et `pnpm check:performance`. Utiliser uniquement les exemples synthétiques. Dans une session vierge, vérifier le profil vide au clavier. Explorer la démo et confirmer. Les montants ci-dessous sont en milliers de CAD.

| Vue | S1 | S2 | S3 | S4 |
|---|---:|---:|---:|---:|
| Diagnostic | 28 | 19 | −7 | 3 |
| Prudent · R2 vers S4 | 28 | 12 | −14 | 3 |
| Central · P8 aussi en S4 | 28 | 12 | −6 | 3 |
| Ambitieux · tirage de 6 en S3 | 28 | 12 | 0 | 9 |

Une demande de 20 et une autorisation de 12 n’ajoutent aucune liquidité. Le tirage de 6 augmente la dette de 6 et laisse 6 de capacité théorique avant intérêt et remboursement. L’échéance de O3 représente uniquement 10 moins 3 déjà payés. Les mouvements physiques de stock n’entraînent aucun paiement. Ne pas saisir un flux indépendant pour une facture déjà liée à une commande. Les identifiants et les références de facture du même partenaire dans le même sens sont contrôlés, une seconde saisie libre avec un autre identifiant ne peut être rapprochée automatiquement.

Le mois de janvier clôture à 3. Le besoin hebdomadaire maximal reste de 7. L’horizon documenté s’arrête le 28 février. Les soldes suivants sont inconnus. Un mois ou une semaine de synthèse s’appuie sur les dates fournies. La précision hebdomadaire ne permet aucune conclusion sur un solde journalier. La précision quotidienne donne un solde de fin de journée. Le minimum intrajournalier demeure inconnu.

## Formats et limites

- **Fichiers privés** propose un modèle de saisie UTF-8, un CSV des flux pour le rapport et une sauvegarde JSON v1 non chiffrée pour la reprise. Conserver cette dernière confidentielle. Dans un second navigateur vide, importer le JSON puis le réimporter. Vérifier la confirmation de remplacement, le lien P1 → O3 → I3, le solde de 7 et les variantes. Refuser un identifiant cassé et conserver le relevé précédent. Tester Effacer.
- CSV de saisie au format long, colonnes `type;id;field;value`. Une ligne par champ, séparateur point-virgule ou virgule, sans guillemets ni séparateur intégré. Préférer le point-virgule avec une virgule décimale. Les montants sont lus en cents. Les dates sont au format AAAA-MM-JJ. Le modèle volontairement partiel ne déclare aucune date de couverture. Les limites sont de 500 000 octets par fichier et 500 fiches. Le dictionnaire bilingue et les choix contrôlés se trouvent dans `apps/web/app/pme/schema.ts`, les formules dans `model.ts` et `page.tsx`, la démonstration dans `demo.ts`.
- Les ratios excluent les dénominateurs nuls ou négatifs. Les durées utilisent le solde moyen début-fin et le nombre de jours inclusifs. La croissance exige deux périodes contiguës de même durée. Les décalages, tirages, embauches et investissements sont des hypothèses datées de trésorerie. Aucun amortissement comptable ne décaisse de liquidités.
- Aucune donnée confidentielle à saisir dans ce prototype. Il ne protège pas contre un tiers ayant accès à la session ou au fichier téléchargé.

## Sources publiques du 25 décembre 2026

Contient de l’information visée par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada). Extraits et sélection d’Anatole. Aucune approbation gouvernementale.

- [ISDE, données sur la performance financière](https://open.canada.ca/data/en/dataset/3f9e1080-4a08-4c0f-ace7-1b94a1afd61d). Dictionnaire 2022 `20ab3b91-5184-48a0-bc42-90be8c325314`, descripteurs 2024 `bec18138-38e2-4908-ac3a-64a373c7a40a`, ratios 2024 `24dc5609-7f69-4710-b4a8-2d2e615a2a26`. Sociétés T2, 30 000 à 5 000 000 CAD, exercice civil 2024, marge brute et liquidité générale. 16 codes du SCIAN, 4 zones (QC, ON, BC et CA). Le choix national est explicite. Aucun bilan T1, aucune inférence sur un percentile, une année 2025 ou une future nomenclature. Effectifs et qualité par cellule non certifiés. Le fichier `62946c68-0f5f-4b08-9851-b6751c2f7af8` est exclu pour contradiction entre titre et nom du fichier.
- [Recherche d’aides aux entreprises](https://open.canada.ca/data/en/dataset/4e75337e-70d0-4ed7-92d1-3b85192ec6b1), ressource `d07f854d-1cac-4f18-b4f4-5b3c4c7ffa21`. Six pistes de juillet 2025. Vérifier auprès du programme les droits, le statut, les critères, le cumul, les montants et la date limite avant toute décision. Le lien du crédit québécois pour le design est en français.

Ces extraits sont statiques. Suspendre leur utilisation si les droits ou le périmètre deviennent incertains. Le prototype ne surveille pas automatiquement une révocation. Une diffusion nécessiterait une revue dédiée des droits et des budgets.
