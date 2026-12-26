# PME 2.0 · guide de décision du pilote fictif

Dans le menu Anatole, ouvrir **PME** ou aller sur `/pme`. L’espace utilise un profil, une devise et cinq onglets. Les choix de langue et de thème sont ceux d’Anatole. Aucune donnée d’entreprise réelle, personnelle ou bancaire ne doit être saisie. Les champs restent en mémoire, liés à l’identité active. Sauvegarder avant de quitter. Une navigation, un changement de compte ou un rechargement peut effacer la saisie. Pas de synchronisation PME ni de conseil, demande de crédit, envoi, achat ou paiement.

## Une décision en 60 secondes

1. **0 à 15 s** — Dans **Fichiers**, ouvrir `tests/e2e/pme-mardi-v1.json`, vérifier la migration et confirmer. Au 4 janvier 2027, 8 000 CAD sont disponibles. Le solde prévu de mardi est de −2 000 CAD après le paiement de 10 000 CAD. Vendredi, le client verse 6 000 CAD et le solde remonte à 4 000 CAD. Ce sont des clôtures, jamais des minima intrajournaliers.
2. **15 à 30 s** — Ouvrir **F10**, vérifier la pièce et son échéance du 5 janvier puis annuler. Dans les décisions prioritaires, ouvrir le suivi confié à **Direction**. Delta joue les deux rôles. Les deux créances réciproques restent distinctes.
3. **30 à 45 s** — Depuis l’alerte, ajouter une hypothèse de décalage dans **Central**. Saisir l’identifiant `REPORT`, la cible `ACHAT`, le 11 janvier 2027 et un motif fictif. Le changement suppose l’accord du fournisseur. Le point bas devient 4 000 CAD et le besoin de financement tombe à zéro. Le solde de fin de plan, le résultat et la dette ne changent pas.
4. **45 à 60 s** — Revenir au diagnostic et vérifier le déficit inchangé du 5. Sauvegarder le JSON v2, recharger et restaurer. Le plan d’origine et le scénario sont distincts. Dans **Partenaires 360**, aucune quantité de réapprovisionnement ne peut être proposée sans stock, demande journalière et délai. Une échéance ou un montant restant inconnu exclut l’engagement de la prévision et appelle une vérification.

Ces temps guident la présentation. Ils ne mesurent pas la vitesse de saisie. Un fichier importé remplace l’espace après validation intégrale, aperçu puis confirmation. L’annulation ou le rejet conserve le dernier état. Le JSON v1 d’origine reste intact. Le format v2 ajoute le marqueur `anatole-pme` et peut inclure de nouvelles hypothèses. La v1 ne lit pas le v2.

## Lire et vérifier les résultats

- **Diagnostic financier** — Le besoin est le maximum entre zéro et l’écart réserve moins solde minimal. L’autonomie s’arrête au premier déficit. En l’absence de déficit, la durée affichée est bornée à la couverture déclarée. En précision journalière, les boutons présentent les soldes de fin de journée du premier et du dernier jour comportant un mouvement à partir du creux de la période concernée. Si plusieurs mouvements partagent une date, utiliser le détail de la période. Le graphique reste une série de clôtures hebdomadaires ou mensuelles. Une période sans couverture complète garde une clôture inconnue. Les flux saisis restent consultables. Un engagement exclu rend l’analyse partielle.
- **États financiers** — Les deux derniers exercices sont comparés si les périodes sont contiguës et de même durée, ou deux années civiles complètes consécutives. Les calculs s’appuient uniquement sur les postes saisis. Les éléments de résultat, de bilan et de flux ne constituent pas des états financiers certifiés. Le BFR d’exploitation correspond aux créances clients plus stocks moins dettes fournisseurs. Les moyennes de début et de fin de période servent au calcul des jours. Le point mort suppose des charges fixes et variables saisies séparément. Les formules des ratios sont consultables. Une base manquante ou un diviseur nul ou négatif donne N/D.
- **Intelligence sectorielle** — Vérifier le secteur, la zone, la structure, les revenus, la devise et l’exercice avant de lire l’écart. Le Canada est une option explicite. Les références couvrent deux ratios et ne classent pas l’entreprise.
- **Financement** — Partir du besoin résiduel et filtrer les pistes par objectif et type d’aide. La date de l’extrait ne garantit ni ouverture ni admissibilité. Vérifier les critères sur le site officiel.
- **Simulateur** — Chaque variante ajoute ses propres hypothèses à la même base. Un choc de vente est signé. La variation du résultat avant impôt correspond à la variation des ventes moins celle des coûts. Les coûts sont payés le jour d’effet et la vente encaissée à la date choisie. Un décalage déplace un flux une seule fois. Embauche et équipement sont des écritures ponctuelles. Seul l’entretien documenté s’ajoute au décaissement du matériel. L’amortissement est sans effet de trésorerie. Le principal tiré accroît la dette, le remboursement intégral la réduit et seuls les intérêts documentés affectent le résultat. Un effet comptable non documenté reste inconnu. Les écarts sont mesurés à la dernière clôture entièrement couverte.
- **Partenaires 360** — Une fiche peut réunir plusieurs rôles et une action suivie. Une commande comporte un état agrégé de livraison, une facture, un cumul déjà réglé à l’ouverture et une date de règlement du solde. Les retards utilisent l’échéance contractuelle, même en cas de report simulé. Les échéanciers clients et fournisseurs restent séparés. Le besoin brut de stock est la demande par jour multipliée par le délai moins le stock, avec un plancher de zéro, avant arrivages. Il ne déclenche aucune commande.

## Reproduire les contrôles

Depuis la racine, exécuter `pnpm --dir apps/web test:unit`, `pnpm typecheck:web`, `pnpm lint:web`, `pnpm build:web` puis `pnpm check:performance`. Utiliser la configuration Playwright du projet pour `tests/e2e/pme-pilot.spec.ts` sur une instance locale. Les requêtes API de ce parcours sont simulées. Pour le jeu d’essai plus complet intégré à la page, choisir **Explorer la démo** et confirmer. Les soldes suivants sont en milliers de CAD.

| Vue | S1 | S2 | S3 | S4 |
|---|---:|---:|---:|---:|
| Diagnostic | 28 | 19 | −7 | 3 |
| Prudent · R2 vers S4 | 28 | 12 | −14 | 3 |
| Central · P8 aussi en S4 | 28 | 12 | −6 | 3 |
| Ambitieux · tirage de 6 en S3 | 28 | 12 | 0 | 9 |

Une demande de 20 et une autorisation de 12 n’ajoutent aucune liquidité. Le tirage de 6 augmente la dette de 6 et laisse 6 de capacité théorique avant intérêt et remboursement. L’échéance de O3 représente uniquement 10 moins 3 déjà payés. Les mouvements physiques de stock n’entraînent aucun paiement. Ne pas saisir un flux indépendant pour une facture déjà liée à une commande. Les identifiants et les références de facture du même partenaire dans le même sens sont contrôlés, une seconde saisie libre avec un autre identifiant ne peut être rapprochée automatiquement.

Le mois de janvier clôture à 3. Le besoin hebdomadaire maximal reste de 7. L’horizon documenté s’arrête le 28 février. Les soldes suivants sont inconnus. Un mois ou une semaine de synthèse s’appuie sur les dates fournies. La précision hebdomadaire ne permet aucune conclusion sur un solde journalier. La précision quotidienne donne un solde de fin de journée. Le minimum intrajournalier demeure inconnu.

## Formats et limites

- **Fichiers** propose un modèle de saisie UTF-8, un CSV des flux pour le rapport et une sauvegarde JSON v2 non chiffrée pour la reprise. Conserver cette dernière confidentielle. Dans un second navigateur vide, importer le JSON puis le réimporter. Vérifier la confirmation de remplacement, le lien P1 → O3 → I3, le solde de 7 et les variantes. Refuser un identifiant cassé et conserver le relevé précédent. Tester Effacer.
- CSV de saisie au format long, colonnes `type;id;field;value`. Une ligne par champ, séparateur point-virgule ou virgule, sans guillemets ni séparateur intégré. Préférer le point-virgule avec une virgule décimale. Les montants sont lus en cents. Les dates sont au format AAAA-MM-JJ. Le modèle volontairement partiel ne déclare aucune date de couverture. Les limites sont de 500 000 octets par fichier et 500 fiches. Le dictionnaire bilingue et les choix contrôlés se trouvent dans `apps/web/app/pme/schema.ts`, les formules dans `model.ts` et `page.tsx`, la démonstration dans `demo.ts`.
- Les ratios excluent les dénominateurs nuls ou négatifs. Les durées utilisent le solde moyen début-fin et le nombre de jours inclusifs. Pour la croissance, deux années civiles consécutives restent comparables en présence d’une année bissextile. Les décalages, tirages, embauches et investissements sont des hypothèses datées de trésorerie. Aucun amortissement comptable ne décaisse de liquidités.
- Aucune donnée confidentielle à saisir dans ce prototype. Il ne protège pas contre un tiers ayant accès à la session ou au fichier téléchargé.

## Sources publiques du 25 décembre 2026

Contient de l’information visée par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada). Extraits et sélection d’Anatole. Aucune approbation gouvernementale.

- [ISDE, données sur la performance financière](https://open.canada.ca/data/en/dataset/3f9e1080-4a08-4c0f-ace7-1b94a1afd61d). Dictionnaire 2022 `20ab3b91-5184-48a0-bc42-90be8c325314`, descripteurs 2024 `bec18138-38e2-4908-ac3a-64a373c7a40a`, ratios 2024 `24dc5609-7f69-4710-b4a8-2d2e615a2a26`. Sociétés T2, 30 000 à 5 000 000 CAD, exercice civil 2024, marge brute et liquidité générale. 16 codes du SCIAN, 4 zones (QC, ON, BC et CA). Le choix national est explicite. Aucun bilan T1, aucune inférence sur un percentile, une année 2025 ou une future nomenclature. Effectifs et qualité par cellule non certifiés. Le fichier `62946c68-0f5f-4b08-9851-b6751c2f7af8` est exclu pour contradiction entre titre et nom du fichier.
- [Recherche d’aides aux entreprises](https://open.canada.ca/data/en/dataset/4e75337e-70d0-4ed7-92d1-3b85192ec6b1), ressource `d07f854d-1cac-4f18-b4f4-5b3c4c7ffa21`. Six pistes de juillet 2025. Vérifier auprès du programme les droits, le statut, les critères, le cumul, les montants et la date limite avant toute décision. Le lien du crédit québécois pour le design est en français.

Ces extraits sont statiques. Suspendre leur utilisation si les droits ou le périmètre deviennent incertains. Le prototype ne surveille pas automatiquement une révocation. Une diffusion nécessiterait une revue dédiée des droits et des budgets.
