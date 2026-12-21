# Anatole Private Markets Database 1.0

## Périmètre et résultats

Campagne du 20 décembre 2016 au 21 décembre 2026 à 0 h, heure de Toronto. Couverture partielle. Les opérations sont comptées par date d'annonce. Les années civiles du site couvrent toute l'année sélectionnée. Pour reproduire la première ligne, filtrer aussi avec `since=2016-12-20`.

L'inventaire SQLite et son équivalent HTML concordent sur 71 opérations, 66 bénéficiaires, 125 participations dont 23 chiffrées et 77 références. Contrôles d'intégrité SQLite, clés étrangères et rapprochement des enregistrements par identifiant. Sur la référence `dface32`, 65 annonces étaient déjà représentées dans Marchés privés. Les six autres rejoignent 355 opérations supplémentaires. Les 361 ajouts pointent vers 482 URL distinctes. SmartD conserve son identifiant après correction de la devise avec la publication de l'émetteur.

|Groupe|Inventaire|Après|Au-delà de l'inventaire|Ajouts à main|Participations chiffrées du groupe|Total absent ou devise incertaine|Bénéficiaires|
|---|---:|---:|---:|---:|---:|---:|---:|
|IQ|33|127|94|97|11|81|116|
|FTQ|23|113|90|94|14|87|107|
|Fondaction|21|79|58|60|10|62|76|
|Desjardins|16|74|58|59|2|54|65|
|BDC|20|83|63|65|5|36|76|
|La Caisse|10|91|81|83|20|70|88|
|Total|71|426|355|361|62|305|392|

Les 567 présences par groupe représentent 426 opérations distinctes après rapprochement. Un véhicule peut co-investir avec un autre du même groupe. Le fichier `apps/api/app/data/pm_families.json` sert à compter les présences, sans attribuer les montants à la maison mère. Les fiches du site présentent les entités nommées séparément. Les 751 participations incluent les autres co-investisseurs identifiés, pour 161 noms distincts et 68 montants individuels connus. Pour 121 opérations le total est chiffré et la devise confirmée. Les 305 autres comprennent les prix absents, les limites, les enveloppes d'une autre portée et les dollars sans devise établie. Aucune répartition au prorata.

## Matrice annuelle

|Année|IQ|FTQ|Fondaction|Desjardins|BDC|La Caisse|Opérations distinctes|
|---|---:|---:|---:|---:|---:|---:|---:|
|2016|0|0|0|1|1|0|2|
|2017|9|10|10|2|5|7|37|
|2018|17|9|11|7|5|8|47|
|2019|11|17|13|6|9|9|47|
|2020|9|17|1|3|8|9|37|
|2021|14|14|3|12|14|15|60|
|2022|13|9|8|15|10|13|44|
|2023|14|6|8|7|7|4|31|
|2024|15|17|9|8|8|8|43|
|2025|13|6|8|6|5|11|35|
|2026|12|8|8|7|11|7|43|

Un zéro indique une absence de preuve retenue. En décembre 2016, le rachat des actions de TeraXion documente une intervention de BDC et des sorties distinctes. Les vendeurs ne figurent pas parmi les nouveaux souscripteurs. L'autre annonce concerne une fusion Desjardins. La cible indicative de 3 800 présences reste éloignée. Une annonce ne prouve ni décaissement ni participation actuelle.

### Lacunes et prochaines recherches

- IQ — séparer davantage les apports propres et les mandats ESSOR, Impulsion et Fonds du développement économique. Le gestionnaire est conservé dans le libellé des mandats. Les coûts d'usines ne sont pas des apports.
- FTQ — approfondir les fonds régionaux, les successions et l'immobilier, particulièrement en 2023 et 2025. Vérifier les changements de véhicule avant de lier des entités.
- Fondaction — priorité à 2020 et 2021 et aux véhicules d'économie sociale. Une liste de placements au bilan ne date pas une nouvelle souscription.
- Desjardins — couverture plus limitée en 2017 et 2020. Poursuivre CRCD et le financement de relève. Ne pas assimiler la prestation bancaire courante à une prise de participation.
- BDC — vérifier les anciens fonds technologiques et les financements indirects. Distinguer banque, gestionnaire, fonds et souscripteurs de fonds. L'enveloppe d'un programme ne donne pas le détail de ses investissements.
- La Caisse — approfondir les ventes et infrastructures internationales, notamment en 2023. Conserver les véhicules immobiliers, la géographie de l'actif et les pourcentages publiés quand établis.

Les recherches par année, groupe et langue, les annonces d'émetteurs et de conseils, les archives de presse et les recoupements de devises enrichissent les fiches au cas par cas. Les [examens de fusions au Canada](https://open.canada.ca/data/en/dataset/c85cc13e-c571-4b02-845c-897e8e63db4d) et les [dossiers européens](https://data.europa.eu/data/datasets/cc7e224e-6569-40f0-8037-d3389aa0fae7?locale=en) ont servi au repérage. Une notification réglementaire seule ne suffit pas à attester la réalisation. Neuf rapprochements incertains avec des émetteurs ou opérations SEC restent en file privée, hors du registre livré en production.

Pas de robot sur les six sites. Les archives indisponibles, contenus payants, annexes sans autorisation établie et tableaux propriétaires ne sont pas reproduits. Il n'existe pas de relevé exhaustif des indisponibilités temporaires. Seuls les faits ponctuels et les liens sont retenus dans le registre. Le marqueur `facts-links` délimite cet usage et ne donne aucun droit sur les documents liés. Voir les [principes canadiens](https://www.ised-isde.canada.ca/site/ised/en/about-copyright) et les [conditions de Québec](https://www.quebec.ca/droit-auteur). Vérifier séparément tout nouvel usage ou toute redistribution des documents. Conserver en dehors du dépôt les pièces et informations dont la réutilisation reste incertaine.

## Vérifications documentaires

Sources par opération dans `pm_rounds.json` et `pm_history.jsonl`. Les références en français et en anglais d'un même événement sont rattachées à une seule opération.

|Annonce|Traitement retenu|
|---|---|
|Lightspeed POS, 2017|166 M USD|
|La Coop fédérée, 2017|100 M CAD souscrits, sans ajouter la tranche conditionnelle|
|Fonderie Poitras, 2019|8,6 millions de dollars en valeur documentaire, devise non établie, aucune conversion|
|Stradigi AI, 2019|53 M CAD, dont 26,4 M conjoints IQ et FTQ sans ventilation|
|Spring Lane Capital Fund I, 2019|Engagements de 29 M USD, dont 15, 7,5, 3,5 et 3 M. Taille totale du fonds exclue|
|Nuvei, 2019|270 M USD distincts de la valorisation|
|CIF Métal, 2020|Montant inconnu|
|AddÉnergie, 2020|Série C de 53 M CAD|
|UgoWork, 2022 et 2024|Deux opérations de 22,8 puis 51 M CAD. Le second montage inclut du crédit|
|FIND Therapeutics, 2024|11 M CAD, convertible, une annonce bilingue|
|Germain Hôtels, 2025|160 M CAD|
|Morphocell, 2025|50 M USD, extension incluse|
|Vention, 2026|150 M CAD, équivalent en USD non additionné|

## Modèle et maintenance

Le registre versionné complète les flux existants sans remplacer les fichiers SEC, SODEC ou les comptes. Chaque événement contient un identifiant permanent `pmh-…`, le bénéficiaire, la date ISO, la catégorie, le statut, les participants nommés, la revue et les liens. Conserver `legacy_id` et `issuer_id` lorsqu'ils existent. Les noms d'usage, mandats, départs, engagements conjoints, valeurs d'entreprise et tranches sont des attributs séparés. Un champ absent reste inconnu. Le classement par catégorie reste distinct des levées. Seuls les financements en capital, dette, capital-investissement, croissance et montages mixtes admissibles alimentent ces dernières. Les enveloppes indéterminées, les opérations secondaires signalées, les fonds et les annonces annulées en sont exclus.

L'index SQLite est généré côté serveur. Il relie bénéficiaires, opérations, investisseurs et participations. Les sources sont attachées aux événements. Les agrégats, filtres, relations et séries des écrans existants se recalculent à la lecture de l'index paginé. Les aides et le radar conservent leurs conditions propres. Aucun signal pré-IPO, aide versée, statut boursier ou code SCIAN n'est inféré d'une annonce. Les cours [Banque du Canada](https://www.bankofcanada.ca/valet/observations) en CAD par unité sont recherchés à la date ou dans les cinq jours antérieurs. La série USD et les points EUR et AUD vérifiés sont versionnés. Une devise inconnue ou un cours absent ne produit pas de CAD.

1. Depuis la racine, dans l'environnement Python de l'API, exécuter `python scripts/prepare_pm_history.py --output ../modeles` dans un dossier inexistant. Adapter `example.csv` ou `example.json`. Dans le CSV, les colonnes structurées comme `sources` et `participants` contiennent du JSON. Utiliser des montants en unités entières ou décimales et des codes monétaires explicites. Omettre les valeurs absentes.
2. Avant publication, vérifier les droits, le bénéficiaire, l'instrument, les devises, les dates réelles et les extensions. Comparer aussi aux annonces existantes de dates proches et aux alias. Les règles automatiques ne peuvent pas trancher tous les cas. Pour un investisseur supplémentaire, saisir son nom documenté dans les participants, ajouter les variantes confirmées à `pm_rounds.ALIASES` et le rattachement statistique justifié à `pm_families.json`.
3. Prévisualiser avec `python scripts/prepare_pm_history.py ../modeles/example.csv` ou son équivalent JSON. Ajouter `--correct` seulement pour une correction vérifiée du même identifiant et `--output ../revision` pour produire un candidat complet, son empreinte et le journal avant/après. Une répétition identique produit zéro changement. Le script n'écrit jamais dans l'index actif.
4. Inspecter localement `changes.json`, les écarts de volumes et les sources. Ne versionner que le registre validé, son empreinte et les adaptations nécessaires dans une branche. Les tests `python -m pytest apps/api/tests/test_pm_history.py` et `node --test apps/web/tests/pm-history.test.mjs` couvrent notamment la répétition, la correction, l'annulation, les années, les erreurs et la restauration. Lancer aussi les suites Marchés privés et reconstruire avec les mêmes instantanés des sources. Le chargement contrôle l'empreinte et les relations avant publication atomique de l'index.
5. Pour restaurer, annuler le commit concerné avec `git revert` sur une branche, contrôler ensemble registre, empreinte et taux, reconstruire, comparer identifiants et totaux, puis passer par PR, tests et déploiement normal. Ne jamais écraser une base active avec un export ou une copie de travail.
