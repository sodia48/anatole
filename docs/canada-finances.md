# Canada 360 — finances publiques

`GET /api/v1/canada/public-finance` répond sans requête externe bloquante. L'option
`?include_maturities=true` ajoute les échéances du registre obligataire partagé.
La liste des budgets et perspectives par administration figure dans `budget_urls`.
Les publications budgétaires sont des liens de référence. Leurs prévisions ne sont
pas ajoutées aux réalisations observées.

## Couverture du 20 décembre 2026

L'édition 3.1 contient 493 vecteurs de Statistique Canada, 647 séries
brutes ou calculées et 12 394 observations annuelles, hors échéances et indices.
Les six nouveaux vecteurs de l'IPC et de la MPC ont été rapprochés des archives
CSV par vecteur et année. Les 9 370 points d'entrée comprennent 84 nouveaux
points pour les trois capitales. Les indices de prix bruts servent au calcul
des variations, sans être comptés comme séries affichées.
Les codes CA, NL, PE, NS, NB, QC, ON, MB, SK, AB, BC, YT, NT et NU désignent
le Canada et les 13 provinces et territoires. Pour les administrations,
CA représente le fédéral seul. Pour les indicateurs économiques,
CA représente le territoire national. La dernière année commune est 2025.

| Source officielle | Périmètre et unité après conversion |
|---|---|
| [10-10-0016](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1010001601) et [10-10-0017](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1010001701) | SFPC fédérales et provinciales ou territoriales **non consolidées**. Encours dès 2007, flux dès 2008, millions convertis en CAD. |
| [36-10-0450](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=3610045001) | Comptes économiques 2007–2025, années civiles. Emprunt net, transferts courants et en capital au niveau de gouvernement concerné. |
| [36-10-0222](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=3610022201) | PIB courant et réel en dollars enchaînés de 2017, formation brute de capital fixe totale et construction résidentielle des entreprises. |
| [36-10-0608](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=3610060801) | Investissements en infrastructures, prix courants, tous actifs et fonctions. Administration fédérale hors santé et défense, administrations provinciales hors santé et éducation. |
| [17-10-0009](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1710000901) et [17-10-0008](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1710000801) | Population du 1er juillet jusqu'en 2026. Flux démographiques de juillet à juin, année de début. Solde international = immigrants − émigration nette + solde des résidents non permanents. |
| [14-10-0464](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1410046401) | EPA, moyennes annuelles 2011–2025. L'emploi est converti de milliers de personnes en personnes. Les taux sont déjà en %. L'agrégat canadien de l'EPA exclut les territoires. |
| [18-10-0005](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1810000501) | IPC d'ensemble annuel. Les trois capitales territoriales ne sont pas utilisées comme substituts à leurs territoires. |
| [11-10-0066](https://www150.statcan.gc.ca/t1/tbl1/fr/tv.action?pid=1110006601) | Mesure du panier de consommation (MPC). Seuil total annuel de la famille de référence, base 2023, dollars courants, par capitale. |

## Territoires

L'IPC annuel et le seuil de la MPC ont le périmètre `capital`. Seuls
Whitehorse, Yellowknife et Iqaluit sont représentés. L'IPC mesure une évolution
des prix. Le seuil de la MPC est un seuil de pauvreté, distinct du budget
moyen des ménages. La méthode du panier du [Yukon et des T.N.-O.](https://www150.statcan.gc.ca/n1/pub/75f0002m/75f0002m2021007-eng.htm)
diffère de celle du [Nunavut](https://www150.statcan.gc.ca/n1/pub/75f0002m/75f0002m2022003-eng.htm).
Les publications des bureaux du [Yukon](https://yukon.ca/sites/default/files/fin-yukon-monthly-statistical-review-november-2026.pdf#page=5),
des [T.N.-O.](https://www.statsnwt.ca/en/prices-and-expenditures/consumer-price-index)
et du [Nunavut](https://www.gov.nu.ca/sites/default/files/documents/2026-12/Consumer_Price__Index__Statistical_Brief_September_2026.pdf)
confirment la portée municipale des prix. Les [grands transferts de Finances Canada](https://www.canada.ca/en/department-finance/programs/federal-transfers/major-federal-transfers.html)
et les budgets territoriaux sont des références complémentaires. Leur addition
aux transferts des comptes économiques introduirait des doubles comptes.

Les 14 profils ont un PIB réel par habitant calculé en dollars enchaînés de
2017 par personne au 1er juillet. Chaque territoire a 47 séries annuelles.
L'indice territorial `territorial_index` couvre les trois territoires sur
15 années communes de 2011 à 2025. Il exclut les prix des capitales.
Pour chaque composante, chaque territoire est comparé aux deux autres. La
moyenne des résultats (−1 défavorable, 0 égalité, +1 favorable) est pondérée
selon les poids ci-dessous. Le score final divise la somme par 95 et reste
dans [−1, +1]. Aucun score n'est attribué pour une année incomplète. Un petit
écart de valeur peut changer le classement dans ce groupe de trois. Ce score
ne se compare pas aux centiles des dix provinces.

| Composante dans l'ordre du champ `components` | Sens favorable | Poids |
|---|---|---:|
| Croissance du PIB réel | Hausse | 20 |
| Chômage | Baisse | 20 |
| Dette nette / PIB | Baisse | 20 |
| Solde net de gestion / PIB | Hausse | 15 |
| Croissance démographique | Hausse | 10 |
| Croissance de l'investissement nominal | Hausse | 10 |

## Échéanciers fiscaux

Les 67 montants de `maturity_plan` proviennent des sources indiquées ci-dessous.
Chaque année est celle de la clôture de mars. `as_of` donne la date du bilan
et non sa date de publication. La devise de présentation est le dollar canadien.
Les tableaux ne sont pas ventilés par devise d'émission. Les montants couvrent
les exercices de clôture 2027 ou ultérieurs fournis individuellement. Les cases
vides et les blocs couvrant plusieurs années restent exclus. La présence d'un
exercice en cours ne donne pas le solde restant à rembourser.
Les échéanciers fiscaux sont spécifiques à chaque source. Les additionner aux
titres recensés ou entre eux conduirait à mélanger des périmètres incompatibles.
La mention archive est automatique après 366 jours. Les tableaux de comptes
publics sont à revalider à chaque édition, indépendamment du rafraîchissement
quotidien StatCan. La date du bilan reste affichée.

| Administration | Référence | Champ retenu |
|---|---|---|
| [Manitoba](https://www.gov.mb.ca/asset_library/en/finances/annual-report-and-public-accounts-2025-26.fr.pdf#page=133) | 2026-03-31, annexe 4 | Emprunts exigibles, y compris bons du Trésor, montants en millions |
| [Saskatchewan](https://publications.saskatchewan.ca/api/v1/products/130210/formats/157848/download#page=76) | 2026-03-31, annexe 9 | Dette brute, hors billets à court terme non affectés à une année |
| [Nouvelle-Écosse](https://notices.novascotia.ca/files/public-accounts/2026/pa-volume-1-financial-statements-2026.pdf#page=122) | 2026-03-31 | Remboursements nets du principal, hors contrats de location et PPP |
| [T.N.-O.](https://www.fin.gov.nt.ca/sites/fin/files/2025-2026_public_accounts_section_i_-_consolidated_financial_statements.pdf#page=46) | 2026-03-31, note 16 | Capital à long terme par exercice |
| [Yukon](https://open.yukon.ca/information/738d2113-b12d-4944-aa33-1f8ca6587b06/resource/35efd149-7287-4056-a0b1-63938ed3afff/download/fin-2025-26-public-accounts-government-yukon-consolidated-financial-statements.pdf#page=40) | 2026-03-31, note 19 | Deux obligations intérieures directes, décembre 2030 et juin 2035 |
| [Colombie-Britannique](https://www2.gov.bc.ca/assets/gov/british-columbians-our-governments/government-finances/debt-management/bc-net-debt-maturities.pdf#page=1) | 2025-06-30, archive | Colonne de dette brute avant fonds d'amortissement |
| [Nunavut](https://www.gov.nu.ca/sites/default/files/documents/2026-01/2024-25_Public_Accounts_with_FSDA_and_Audit_Opinion.pdf#page=42) | 2025-03-31, note 15, archive | Principal des prêts et hypothèques, hors intérêts |
| [Î.-P.-É.](https://www.princeedwardisland.ca/sites/default/files/publications/public_accounts_volume_i_2023.pdf#page=87) | 2023-03-31, note 12, archive | Émissions publiques converties des dates contractuelles aux années de clôture, hors RPC |

## Lecture et comparabilité

- Suivant la [convention de Statistique Canada](https://www150.statcan.gc.ca/n1/daily-quotidien/261120/dq261120b-fra.htm), l'année fiscale 2025 renvoie à l'exercice clos le plus près du 31 décembre, généralement le 31 mars 2026. Les estimations sont révisables. Aucun résultat n'est marqué comme audité.
- Dette brute = passif à la valeur du marché. Dette nette = opposé de la valeur financière nette. Solde = solde net de gestion, positif pour un excédent. Les totaux et ventilations utilisent les lignes officielles, dont les arrondis peuvent différer. Les soldes des comptes publics ou des administrations consolidées peuvent différer sensiblement.
- Les ratios au PIB utilisent le PIB nominal du même millésime civil. Les valeurs par habitant utilisent la population de juillet de ce millésime. Aucun dénominateur nul ou année absente n'est remplacé. Inflation, croissance réelle et démographique comparent des années consécutives.
- Le besoin net de financement est l'opposé de la capacité nette de financement publiée dans les comptes économiques. Il n'inclut pas le refinancement brut. Les transferts fédéraux additionnent exclusivement les dépenses fédérales vers les provinces et territoires (coordonnées 108 et 133) ou les recettes provenant du fédéral (56 et 71). Le total 2025 de 137 005 millions CAD est identique dans les deux sens.
- Le registre `maturities` est limité aux encours positifs en CAD recensés, fédéraux et provinciaux. Les montants initiaux, coupons, émetteurs privés, monnaies étrangères et titres échus sont exclus. Une échéance fournie seulement à l'année est exclue de l'année en cours. Ces montants partiels ne constituent pas un plan de refinancement. Sans date publiée, `published_at` est absent ou nul.

## Insolvabilités commerciales

Le [classeur historique du BSF](https://open.canada.ca/data/en/dataset/746709f1-c729-44a1-ba84-7be5eadd3664)
contient 135 dates Excel et 343 libellés mensuels bilingues. Chaque observation
de janvier 1987 à octobre 2026 a été rapprochée de la somme des faillites et
propositions commerciales ainsi que du total moins les dossiers de consommateurs.
Les 478 mois concordent, y compris les 90 mois précédemment lus. Une date
invalide reste absente. Des doublons contradictoires rejettent le nouveau
classeur. Le graphique conserve les trous dans le calendrier. Le calcul mobile
requiert une fenêtre complète de couples, décalés en mois civils.

Le contrôle local du 20 décembre 2026, sur les sources publiques réelles, a
retrouvé les 493 vecteurs StatCan et les 478 mois du BSF sans écart avec
l'instantané. Parmi les 2 634 taux quotidiens du flux Valet, les moyennes
mensuelles du taux directeur sur novembre 2016 à octobre 2026 donnent
120 couples avec les insolvabilités. Leur corrélation de niveaux sans décalage
est de 0,7827. Le chiffre est propre à cette fenêtre et aux éditions consultées,
sans attribution causale ni indication sur les valeurs futures.

## Actualisation et contrôle

Les identifiants stables par champ et région sont dans `apps/api/app/data/public_finance_vectors.json`.
Le [service WDS](https://www.statcan.gc.ca/en/developers/wds/user-guide) fournit les 22 dernières périodes annuelles ou 90 observations trimestrielles pour la population.
Les données sont récupérées par lots de 60 vecteurs. L'API vérifie le produit, l'unité d'échelle,
la fréquence, la diffusion publique, les dates, la complétude et les nombres finis.
Les champs `vectors` et `source_urls` exposent tous les intrants d'un résultat dérivé.
`published_at` correspond à la publication la plus récente des intrants et
`checked_at` à la dernière interrogation complète.

Le premier appel après 24 h lance une actualisation non bloquante, dédoublonnée
en mémoire et mutualisée via le cache existant quand il est disponible.
Une erreur conserve le dernier ensemble complet et marque la réponse `stale`.
Nouvel essai après une heure, sans nouveau service. Après un redémarrage, la référence
locale est le fichier versionné `apps/api/app/data/public_finance.json`.
Les budgets et leurs liens doivent être revus lors des nouvelles éditions.
Validation locale avec `python -m pytest apps/api/tests/test_public_finance.py -q`.

Adapté de Statistique Canada, tables et périodes indiquées ci-dessus, selon la
[Licence ouverte de Statistique Canada](https://www.statcan.gc.ca/fr/avis/licence-ouverte).
Les calculs et le regroupement sont ceux d'Anatole. Statistique Canada ne cautionne
ni cette adaptation ni le produit.

## Assistants

Les deux points d'entrée réutilisent les mêmes observations et les mêmes
calculs dans `fixed_income_brief.py`. Les résultats chiffrés restent déterministes.
La synthèse existante peut suggérer des questions de suivi sur les données
publiques. Les paramètres des simulations hypothécaires et de durée sont
exclus des appels au modèle et du contexte envoyé pour les questions suivantes.
Les actions renvoient aux graphiques de l'Observatoire ou des Marchés.

Les rapprochements affichent des tableaux échappés par les deux interfaces.
Les recherches ISIN et CUSIP reposent sur une correspondance exacte dans
le registre actif. Un coupon ne remplace jamais le rendement de marché.
Les demandes portant sur le rendement à échéance d’un FNB et sa durée
consultent uniquement les champs autorisés, datés et disponibles. Un champ
manquant ou sans droit confirmé conserve le lien du gestionnaire, sans
substitution du rendement historique.

- Les classements de dette et de croissance utilisent la dernière année commune,
  ou l’année demandée. Les territoires ne sont inclus que sur demande explicite.
- À défaut d'horizon demandé, le refinancement couvre les cinq prochaines
  années civiles complètes du registre ou, à défaut de registre, les cinq
  prochains exercices complets du calendrier fiscal. Seuls les montants
  publiés figurent dans les totaux et les parts.
- La corrélation logements/taux ou insolvabilités/taux porte sur les niveaux mensuels
  (moyenne mensuelle du taux directeur, ou taux hypothécaire affiché à cinq ans).
  La fenêtre de 120 mois se termine au dernier mois commun terminé, requiert
  au moins 24 couples et permet des avances de taux de 0, 3, 6, 12 ou 24 mois.
  Elle ne mesure pas la causalité.
- La sensibilité est l'approximation de premier ordre par durée modifiée,
  sous choc parallèle. Le paiement hypothécaire est une annuité mensuelle
  ordinaire à taux nominal fixe composé semestriellement, sans frais ni assurance.
  Aucune valeur personnelle manquante n'est présumée.

Tests ciblés avec `python -m pytest apps/api/tests/test_fixed_income_brief.py -q`.
