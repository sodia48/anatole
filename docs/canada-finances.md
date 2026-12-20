# Canada 360 — finances publiques

`GET /api/v1/canada/public-finance` répond sans requête externe bloquante. L'option
`?include_maturities=true` ajoute les échéances du registre obligataire partagé.
La liste des budgets et perspectives par administration figure dans `budget_urls`.
Les publications budgétaires sont des liens de référence. Leurs prévisions ne sont
pas ajoutées aux réalisations observées.

## Couverture du 20 décembre 2026

L'édition initiale contient 487 vecteurs de Statistique Canada, 627 séries
brutes ou calculées et 12 005 observations annuelles, hors échéances.
Le rapprochement indépendant par numéro de vecteur et année a retrouvé
les 9 286 observations d'entrée dans les neuf archives CSV officielles,
sans écart après conversion des unités et des signes. Les 2 719 autres
observations sont les calculs d'Anatole.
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

## Lecture et comparabilité

- Suivant la [convention de Statistique Canada](https://www150.statcan.gc.ca/n1/daily-quotidien/261120/dq261120b-fra.htm), l'année fiscale 2025 renvoie à l'exercice clos le plus près du 31 décembre, généralement le 31 mars 2026. Les estimations sont révisables. Aucun résultat n'est marqué comme audité.
- Dette brute = passif à la valeur du marché. Dette nette = opposé de la valeur financière nette. Solde = solde net de gestion, positif pour un excédent. Les totaux et ventilations utilisent les lignes officielles, dont les arrondis peuvent différer. Les soldes des comptes publics ou des administrations consolidées peuvent différer sensiblement.
- Les ratios au PIB utilisent le PIB nominal du même millésime civil. Les valeurs par habitant utilisent la population de juillet de ce millésime. Aucun dénominateur nul ou année absente n'est remplacé. Inflation, croissance réelle et démographique comparent des années consécutives.
- Le besoin net de financement est l'opposé de la capacité nette de financement publiée dans les comptes économiques. Il n'inclut pas le refinancement brut. Les transferts fédéraux additionnent exclusivement les dépenses fédérales vers les provinces et territoires (coordonnées 108 et 133) ou les recettes provenant du fédéral (56 et 71). Le total 2025 de 137 005 millions CAD est identique dans les deux sens.
- Les échéances sont limitées aux encours positifs en CAD recensés, fédéraux et provinciaux. Les montants initiaux, coupons, émetteurs privés, monnaies étrangères et titres échus sont exclus. Une échéance fournie seulement à l'année est exclue de l'année en cours. Ces montants partiels ne constituent pas un plan de refinancement. Si la date de référence n'est pas publiée, `published_at` vaut null.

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

- Les classements de dette et de croissance utilisent la dernière année commune,
  ou l’année demandée. Les territoires ne sont inclus que sur demande explicite.
- À défaut d'horizon demandé, le refinancement couvre les cinq prochaines
  années civiles complètes, avec les seules échéances vérifiées.
- La corrélation logements/taux porte sur les niveaux mensuels contemporains
  (moyenne mensuelle du taux directeur, ou taux hypothécaire affiché à cinq ans).
  La fenêtre inclut de 24 à 120 mois communs terminés. Elle ne mesure pas la causalité.
- La sensibilité est l'approximation de premier ordre par durée modifiée,
  sous choc parallèle. Le paiement hypothécaire est une annuité mensuelle
  ordinaire à taux nominal fixe composé semestriellement, sans frais ni assurance.
  Aucune valeur personnelle manquante n'est présumée.

Tests ciblés avec `python -m pytest apps/api/tests/test_fixed_income_brief.py -q`.
