# Anatole Fonds 2.0 et calendrier canadien

État du 19 décembre 2026 • [PR #208](https://github.com/sodia48/anatole/pull/208) en brouillon. Les mesures ci-dessous concernent des essais locaux et des consultations publiques en lecture seule. Aucun déploiement.

## Comparateur et données diffusables

| Périmètre | [Version 1](anatole-funds-1.md) | Version 2 |
| --- | ---: | ---: |
| Fonds communs canadiens | 16 | 62 |
| Séries identifiées individuellement | 32 | 122 |
| ETF | 172 | 175 |
| Services de gestion distincts | 0 | 3 |

Les [justificatifs des 15 marques](funds-2-catalogue.md) couvrent 119 séries en CAD et 3 en USD. La recherche et la pagination portent sur 297 codes, hors mandats de gestion. Chaque série a son identité et sa référence. Là où un lien profond doit être autorisé, le gestionnaire et le code permettent de retrouver la fiche.

Deux causes expliquaient les N/D. Le catalogue public ne donne aucun droit de redistribution des chiffres d’un gestionnaire. Certaines colonnes restaient aussi absentes de la comparaison lorsque les chiffres existaient dans une source autorisée. Le comparateur présente maintenant les frais distincts, le risque, la VL datée, les rendements, le minimum, l’actif, jusqu’à dix positions et les distributions. Il explicite les séries purement documentaires. Les frais de gestion inclus dans le RFG ne sont jamais déduits une seconde fois.

* **Par défaut**, 122 fiches documentaires, aucune série chiffrée activée pour diffusion. La PR ne publie ni les observations privées ni une licence implicite. Les 90 séries ajoutées restent à alimenter depuis des sources dont les droits auront été confirmés.
* **Contrôle local hors Git** sur les 32 séries initiales. Les champs de chaque réponse HTTP du comparateur ont été confrontés au fichier source. RFG, minimum, actif, positions partielles et rendements annuels disponibles pour 32 séries, frais de gestion distincts, risque et distributions pour 30, une seule VL datée pour 24. Aucun historique de VL suffisant pour ces 32 séries. Les observations financières ne figurent pas dans les captures du catalogue public.
* **Actualisation** par [import incrémental](../scripts/update_fund_series.py) et fichier privé `FUNDS_APPROVED_FILE` après validation des droits. L’ajout ou la correction d’une année conserve les autres exercices. Les rendements glissants restent groupés par date de référence. Chaque lot est validé avant remplacement. Aucune requête à un gestionnaire lors de l’ouverture du répertoire.

## Historique et Wealthsimple

Les [sources et places de cotation](funds-2-wealthsimple.md) distinguent WSRI, WSRD et WSHR des mandats Classique, socialement responsable et halal. Ces derniers n’ont ni symbole de marché ni code Fundserv. La tarification du service dépend du compte et le RFG des fonds sous-jacents dépend de l’allocation.

Le comparateur accepte cinq codes. Il sépare les clôtures hors distributions, la VL par part et les rendements nets avec distributions réinvesties. Les courbes n’assemblent que les dates communes sur une même base et dans une même devise. Le calcul utilise les observations disponibles avant réduction à 360 points à l’écran. La fenêtre effective est indiquée. Une année incomplète ne donne pas de résultat annualisé. Les résultats calendaires publiés sont composés uniquement aux fins d’années consécutives. Ils ne créent aucune VL quotidienne.

Les neuf périodes couvrent le début de l’année, 1, 3 et 6 mois, 1, 3, 5 et 10 ans, puis MAX. Le graphique web permet de saisir un capital et de déplacer la date au clavier ou au toucher. Le montant reste dans le navigateur. Les [relevés HTTP](validation/funds-2/checks.json) donnent pour les trois ETF Wealthsimple en CAD 251 dates communes sur un an, 244 depuis la dernière clôture de 2025, 64 sur trois mois et 1 406 sur MAX. Une réponse vide ou un délai dépassé conserve l’ancienne série avec le statut périmé et l’écarte des comparaisons courantes.

## Calendrier économique

Le [diagnostic de la Banque du Canada](funds-2-bank-canada.md) distingue le refus HTTP 403 sur l’ancien accès HTML du HTTP 200 de l’API agrégée. La cause exacte du refus côté fournisseur n’est pas connue. Les flux RSS de la Banque sont lus directement en français et anglais, avec complément du calendrier officiel vérifié jusqu’au 8 décembre 2027. Un nouveau calendrier officiel sera nécessaire pour prolonger ce secours. Les événements de Statistique Canada restent indépendants. Un 403 bloque toute nouvelle tentative de ce flux pendant la durée du processus. Les données antérieures sont signalées comme telles.

| Contrôle de la source | FR | EN |
| --- | --- | --- |
| FastAPI locale puis réécriture Next locale, flux réseau réels | 96 StatCan + 16 Banque | 96 StatCan + 16 Banque |
| Répartition des 16 événements de la Banque | 6 flux + 10 calendrier | 6 flux + 10 calendrier |
| Préproduction Render existante, ancienne version | Échec du contrôle | Échec du contrôle |
| Préproduction Render avec le correctif | Non déployé | Non déployé |

La [sonde en lecture seule](../scripts/check_boc_calendar.py) appelle chaque langue une fois. Elle refuse un flux manquant, périmé ou limité au calendrier de secours, un dernier succès vieux de plus d’une heure, des références non officielles, des doublons d’identifiants ou la perte de StatCan. Elle a renvoyé 0 en local et 1 sur l’ancienne préproduction malgré deux HTTP 200. Après autorisation et mise à disposition de la bonne version sur une préproduction isolée, exécuter `python scripts/check_boc_calendar.py <origine-HTTPS-de-test>` sans identifiant. Vérifier les deux horodatages et rapprocher les prochaines dates des [publications officielles](https://www.banqueducanada.ca/medias/evenements-a-venir/). Le bon fonctionnement depuis le réseau de Render reste à démontrer.

## Performances

Mesures locales du même poste, hors Internet, via FastAPI TestClient, deux requêtes de chauffe puis 30 réponses avec le fichier de 32 séries. Le p95 est la 29e mesure triée. Les réponses intègrent la sérialisation.

| Cas | p50 | p95 | Octets JSON |
| --- | ---: | ---: | ---: |
| Répertoire, première page de 12 | 18,71 ms | 27,97 ms | 7 188 |
| Analyse RBF266 avec RBF607 | 10,87 ms | 15,72 ms | 2 916 |
| Comparaison RBF266 et RBF607 sur 3 ans | 17,61 ms | 25,94 ms | 2 778 |

La première comparaison réseau des trois ETF sur un an a demandé 1 570 ms. La collecte du calendrier avec les deux sources réelles a pris 2 405 ms en FR et 1 055 ms en EN puis environ 6 ms en cache ASGI. Mesures ponctuelles. Le build web local passe de 2 208 023 à 2 208 672 octets de JavaScript, soit +649 octets avec une marge de 1 105 octets sur 2 209 777. Le plafond reste inchangé. La carte ETF réutilise les libellés et les couleurs, les tracés SVG sont produits côté serveur.

## Validations locales

| Contrôle | Résultat |
| --- | --- |
| Suite FastAPI complète | 1 197 tests réussis en 199,37 s, dont 14 tests d’import. Seconde exécution dans [Anatole Quality Gate](https://github.com/sodia48/anatole/pull/208/checks) |
| Rendu du comparateur avec les réponses du pilote | 32 séries × 2 langues, 576 vérifications de présence ou d’absence de champs et 64 tracés annuels rendus |
| Tests web et partagés | 51 et 5 réussis |
| Application native | 318 tests Jest réussis dans 60 suites, types et lint sans erreur |
| Web | Compilation Next, types, ESLint et budget sans erreur |
| Playwright ciblé sans relance automatique | 57 réussis sur 63, les six exclusions correspondent aux vérifications de langue réservées à Chromium de bureau |
| Capture interactive sur trois profils | Capital de 15 000 CAD, date initiale puis déplacement du curseur, trois courbes, recherche de la Banque, aucun débordement horizontal de page |

Un test isolé de l’import a reproduit un dépassement de longueur du chemin Windows lorsque le répertoire temporaire est profond. L’import contrôle chaque composant avant de traiter les remontées de dossier. Les liens et les jonctions restent refusés.

Le contrôle du pilote transmet les réponses HTTP de FastAPI TestClient au composant React côté serveur en mémoire, avec transport local substitué. Il vérifie que les cellules du tableau sont remplies ou restent N/D selon les champs réellement disponibles. Les valeurs privées restent hors Git. Dans l’application native, la comparaison chiffrée donne accès au graphique interactif sur le web avec les codes et la période sélectionnés.

La sélection Playwright couvre le comparateur, les neuf périodes disponibles, les fiches documentaires, Wealthsimple, les états dégradés, les filtres de source, XIC, Actualités, Canada 360, les tendances et l’Assistant. Le premier passage en parallèle avec les autres vérifications a rencontré une indisponibilité du répertoire web sur ordinateur. Les deux sélections complètes suivantes ont passé ce scénario sans relance et sans changement de délai. L’origine de cet incident isolé reste indéterminée. Le lint signale des avertissements existants dans AdvisorV4 et PortfolioEditor, hors des fichiers modifiés.

## Captures locales

Les captures avant reprennent Fonds 1.0. Pour le calendrier initial, le navigateur a reçu la réponse réelle de l’ancienne préproduction. Les captures après utilisent le build local et l’API locale. Les mobiles sont des profils de navigateur émulés, WebKit iPhone 14 en français sombre et Chromium Pixel 7 en anglais clair.

| Parcours | Avant | Bureau après | iPhone | Pixel |
| --- | --- | --- | --- | --- |
| Calendrier | [403](validation/funds-2/calendar-before.png) | [112 événements](validation/funds-2/calendar-desktop.png) · [filtre Banque](validation/funds-2/events-desktop.png) | [FR](validation/funds-2/calendar-iphone.png) | [EN](validation/funds-2/calendar-pixel.png) |
| Comparateur | [V1](validation/funds-1/comparison.png) | [Sources](validation/funds-2/comparison-desktop.png) · [simulation](validation/funds-2/chart-desktop.png) | [FR](validation/funds-2/chart-iphone.png) | [EN](validation/funds-2/chart-pixel.png) |
| Gestionnaires | [Répertoire V1](validation/funds-1/bureau.png) | [Mandats gérés](validation/funds-2/managed-desktop.png) | [FR](validation/funds-2/managed-iphone.png) | [EN](validation/funds-2/managed-pixel.png) |
