# Canada 360 et Taux et obligations 3.1

Point de départ [#212](https://github.com/sodia48/anatole/pull/212), version a5fefb6. Les résultats ci-dessous portent sur le code et les essais avant livraison. Le nombre d'émissions et la date de chaque flux peuvent varier. Les preuves de production seront relevées sur le SHA fusionné.

## Registre des 18 limites de la version 3.0

| N° | Fonction et cause de la limite initiale | Changement et critère vérifiable | Résultat ou limite avant production |
|---|---|---|---|
| 4 | Deux courbes souveraines quotidiennes | Vérifier les termes datés des trois sources supplémentaires, séparer les conventions | Allemagne 4, Australie 4, Japon 7. Canada et États-Unis conservés. Les huit pays restent comparables sur la base mensuelle à 10 ans. |
| 6 | Registre de 306 titres, pas d'historique étendu | Séparer actifs, échus, réouvertures, identifiants et encours | Plus de 1 800 fiches en essai. Le privé et les villes sont partiels. Un emprunt municipal indirect ne crée pas un second titre. |
| 10 | Alertes taux limitées au navigateur | Fermer le client, observer le contrôle serveur, rouvrir et suspendre | Évaluation indépendante du navigateur pour les comptes. Notification interne, Web Push conditionnel. |
| 11 | 12 décisions dans le flux courant | Rapprocher annonces et taux officiels par date effective, compter les annonces distinctes | 82 décisions consultables dans le test. Les annonces extraordinaires conservent leur date de publication. |
| 12 | Écarts de taux sans comparaison provinciale | Ajouter les écarts primaires documentés avec leur terme et date | Quatre observations ontariennes. Pas de courbe secondaire provinciale autorisée. |
| 14 | Seulement des prix de FNB | Séparer prix, distributions et données des gestionnaires | Les simulations de prix fonctionnent. Les caractéristiques détaillées restent conditionnées aux droits. |
| 15 | Peu d'obligations thématiques | Identifier par source les émissions et distinguer les rapports disponibles | Couverture élargie. Les retombées par projet ne sont pas publiées pour chaque titre. |
| 30 | Quatre échéanciers par titre | Afficher les plans publiés sans les additionner aux titres correspondants | Huit plans supplémentaires. Les dates, les tranches et les archives restent visibles. |
| 36 | 47 paires mensuelles, dates bilingues tronquées | Lire les deux formats et vérifier les fenêtres 6, 12 et 24 mois | 478 observations du BSF, dont 120 alignées avec les taux sur la période étudiée. |
| 41 | Trois territoires exclus des scores provinciaux | Calculer les variations de chaque territoire sur sa propre échelle et identifier la capitale pour l'IPC | 45 scores territoriaux sur quinze années. Dix provinces comparables entre elles. |
| 45 | Mur dépendant de quatre registres | Filtrer les échéances, exclure les dates incertaines et simuler le refinancement sur les montants connus | Le calcul exclut les titres sans encours et les montants agrégés incompatibles. Couverture du marché inconnue. |
| 48 | Sensibilité non agrégée | Calcul pondéré sur les seules lignes mesurables, fraîcheur, consentement et empreinte locale | Les positions sans bêta restent hors calcul, sans renormalisation. Aucune donnée de compte réel requise pour les tests. |
| 50 | Seul le fixe à cinq ans était rapproché | Apparier échéances, taux préférentiel et jour de l'offre, rejeter les données périmées | Six durées fixes admissibles et taux variable. Un repère ne constitue pas une offre. |
| 51 | Dix FNB avec données de gestion non autorisées | Fournir le nombre couvert par champ et contrôler les autorisations d'import | Aucun accord fournisseur configuré en essai. Les prix et sources restent consultables. |
| 52 | Calendriers budgétaires incomplets | Contrôler le périmètre fédéral, provincial et territorial, et le dédoublonnage | 14 budgets et 14 mises à jour documentés. Révision à chaque édition des publications budgétaires. |
| 53 | Synthèses sans adjudications détaillées | Montrer les valeurs adjugées et expliquer les secteurs concernés | Synthèses par terme, sans surprise de marché calculée faute de consensus vérifié. |
| 54 | Réponses des assistants limitées à du texte et des liens | Vérifier tableaux, chiffres, renvois, droits de diffusion et périodes | Réponses bilingues enrichies. Les courbes interactives restent dans les vues de détail. |
| 55 | Alertes économiques locales | Compte isolé, fermeture, redémarrage, dédoublonnage et préférences | Mêmes garanties que pour le n° 10. Un seuil public vérifie le moteur sans créer de compte ni d'envoi. |

## Sources et définitions

- Les [annonces de la Banque du Canada](https://www.bankofcanada.ca/press/press-releases/) sont recoupées avec le [taux directeur](https://www.bankofcanada.ca/rates/interest-rates/key-interest-rates/). Conserver le jour de l'annonce si l'entrée en vigueur suit un week-end. Le calendrier courant prime sur l'archive pour une même annonce.
- Les [séries de la Deutsche Bundesbank](https://api.statistiken.bundesbank.de/rest/data/BBSIS/D.I.ZST.ZI.EUR.S1311.B.A604.R02XX+R05XX+R10XX+R30XX.R.A.A._Z._Z.A?format=csv) sont des taux zéro modélisés en euros. [RBA F2](https://www.rba.gov.au/statistics/tables/csv/f2-data.csv) fournit des références australiennes. Le [ministère des Finances japonais](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/index.htm) fournit les JGB. Les méthodes nationales diffèrent. Aucune interpolation entre pays ou fréquences.
- Voir [finances et indices](canada-finances.md), [registre et adjudications](fi-registry.md), [FNB et autorisations de diffusion](fi-bond-funds-31.md) et [règles et consentement](fi-alerts-31.md). Les encours observés, les montants adjugés et les enveloppes de refinancement ne s'additionnent pas.
- La page /canada/observatoire?view=quality résume les réponses obtenues. Les ratios de fiches complètes ont pour dénominateur le catalogue suivi. Une source défaillante ou un retard n'autorise jamais un remplacement par zéro.

## Exploitation

L'API utilise le stockage existant, un cache borné par source publique et des tâches asynchrones. Le démarrage installe uniquement les tables additionnelles nécessaires. Les préchargements publics sont étalés et mutualisés avec les requêtes. Les règles sont réservées au titulaire connecté. Les listes locales ne sont pas téléversées sans son choix. Une empreinte ou un identifiant d'abonné ne doit pas figurer dans un rapport.

Les charges différées du laboratoire et les requêtes spéculatives du menu sont séparées de la navigation explicite. Les budgets de compilation, de fichiers publics et de l'application mobile restent inchangés. Comparer les mêmes pages en contexte navigateur vierge avant et après livraison. Distinguer les octets livrés du total de compilation, les mesures de laboratoire des données terrain et la réception d'un push du simple passage du moteur.

Pour revenir en arrière, redéployer les artefacts précédents de l'API et du frontend ou annuler le commit de fusion par une PR normale. L'ancienne API ignore les nouvelles tables et arrête les tâches 3.1. Conserver les tables et les préférences. Ne supprimer aucune donnée et ne restaurer aucune base de comptes. Vérifier la connexion, les lectures anonymes, les routes du laboratoire et les caches après retour arrière.
