# Calendrier économique • Événements de la Banque du Canada

## Constat du 19 décembre 2026

L’API renvoie un calendrier HTTP 200 même lorsqu’une composante du calendrier est indisponible. Le diagnostic à contrôler se trouve dans `source_statuses`. La comparaison en lecture seule de `GET /api/v1/discovery/calendar?lang=fr` sur les anciennes versions de préproduction Render et de production donne 96 événements de Statistique Canada et une erreur amont HTTP 403 pour la Banque du Canada. Le client web reçoit déjà ce statut dégradé depuis FastAPI.

Le service interrogeait les pages officielles [Événements à venir](https://www.banqueducanada.ca/medias/evenements-a-venir/) et [Upcoming events](https://www.bankofcanada.ca/press/upcoming-events/) et en extrayait des titres HTML. Son en-tête User-Agent associait un navigateur Chrome à Anatole. Le relais `STATCAN_PROXY_URL` ne s’appliquait qu’à Statistique Canada. L’ancien client arrêtait bien sa tentative sur 403, mais toute reconstruction ultérieure du calendrier pouvait redemander la même page. Aucun autre canal de la Banque n’était prévu en cas de refus au premier chargement.

Les deux pages répondent HTTP 200 en local le même jour avec un client anonyme identifié comme Anatole, sans contournement. Les en-têtes de la réponse 403 côté fournisseur ne sont pas disponibles via l’API déployée. Il est donc impossible d’attribuer ce refus précisément à une adresse IP, à la fréquence, à un en-tête particulier ou à une règle de sécurité. Aucune modification de l’hébergement ou du réseau n’a été effectuée.

## Canal officiel et limites

- La Banque annonce ses [fils RSS français](https://www.banqueducanada.ca/fils-rss/) et ses [flux anglais](https://www.bankofcanada.ca/rss-feeds/). Le service lit uniquement les flux RSS 1.0 [FR](https://www.banqueducanada.ca/content_type/evenements-a-venir/feed/) et [EN](https://www.bankofcanada.ca/content_type/upcoming-events/feed/) dédiés aux événements. Le [guide Valet](https://www.bankofcanada.ca/valet-api-how-to/) documente les séries de données. Les observations de taux ne suffisent pas à déduire les dates des annonces futures. Les accès Valet existants de Canada 360 restent inchangés.
- La date vient de `cb:news/cb:occurrenceDate` et l’heure explicite HE ou ET du début de la description. Le fuseau `America/Toronto` détermine automatiquement le décalage UTC. Le 27 janvier 2027, le champ `dc:date` indique 09:45:44 UTC tandis que la description et le calendrier officiel concordent à 09 h 45 **heure de l’Est**. Convertir naïvement ce champ en heure locale aurait affiché 04 h 45. Aucun horaire n’est supposé pour les jours fériés ou les entrées sans heure fiable.
- Le communiqué du 27 juillet 2026 [en français](https://www.banqueducanada.ca/2026/07/banque-canada-publie-calendrier-2027-annonces-taux-directeur-autres-grandes-publications/) et [en anglais](https://www.bankofcanada.ca/2026/07/bank-canada-publishes-2027-schedule-policy-interest-rate-announcements-other-major-publications/) fournit les dates fixes de 2027. Cette transcription vérifiée le 19 décembre 2026 comporte 13 rendez-vous, dont huit décisions de taux. Quatre décisions comprennent le rapport simultané. Les enquêtes publiées à la même heure sont regroupées. Le calendrier daté complète uniquement la période **après** le dernier jour couvert par le flux. En cas d’échec sans cache, il fournit les dates futures vérifiées et signale explicitement le repli. Il expire avec la dernière échéance du 8 décembre 2027. L’année suivante devra être vérifiée à partir du prochain communiqué. Les dates ne sont jamais décalées automatiquement d’un an.
- Source et attribution à la Banque du Canada. Les dates sont normalisées et les intitulés du calendrier annuel abrégés par Anatole. Les données d’origine sont accessibles gratuitement sur le site de la Banque. Respecter les [conditions de la Banque](https://www.bankofcanada.ca/terms/), dont le préavis aux acheteurs avant une éventuelle diffusion payante. Les droits des tiers et des éléments graphiques sont exclus. Les règles publiques robots.txt des deux domaines observées le 19 décembre n’excluaient pas les chemins des flux.

## Premier contrôle local avant déduplication

FastAPI isolé en local, route de découverte de la branche et transport ASGI en mémoire. Les appels HTTPS aux deux organismes ont réellement été effectués sans simulation, clé, relais applicatif ni accès à une base réelle. Ces premières mesures locales précèdent le test depuis Render et la correction du décompte de Statistique Canada.

| 19 décembre 2026, UTC | Réponse du flux | Banque du Canada | StatCan | API, première lecture | API, lecture identique en cache |
| --- | --- | ---: | ---: | ---: | ---: |
| 19 h 27 min 17 s, FR | HTTP 200, 239 ms | 6 RSS + 10 calendrier | 96 | 2 404,72 ms | 6,31 ms |
| 19 h 27 min 18 s, EN | HTTP 200, 240 ms | 6 RSS + 10 calendrier | 96 | 1 054,58 ms | 5,71 ms |

Les deux langues renvoient chacune 112 événements, dont 16 identifiants Banque distincts. Premières échéances du flux vérifiées en heure de Toronto, le 23 décembre à 13 h 30 pour les délibérations, le 18 janvier à 11 h 30 pour les enquêtes et le 27 janvier à 9 h 45 pour la décision et le rapport. Les deux appels par langue ont produit le même corps JSON. Les deux premières lectures du prototype RSS avant optimisation avaient pris 7 023,30 ms et 6 100,81 ms. Les archives StatCan sont désormais écartées avant la classification géographique. Les deux langues partagent le contexte TLS vérifié de HTTPX, chargé hors de la boucle asynchrone. Mesures ponctuelles sur poste local, français en premier, sans garantie de latence en production.

## Comparaison des canaux de Statistique Canada

Le 19 décembre 2026, les deux langues comptaient 51 entrées JSON et 21 titres de publication HTML. L’ancien décompte de 96 additionnait 51 entrées, 18 titres et 27 liens extérieurs au calendrier. La lecture des blocs de titre du calendrier, y compris quand une balise de liste ne se ferme pas explicitement, récupère trois annonces ignorées et écarte les liens de navigation ainsi que les coordonnées des contacts.

Sources de Statistique Canada, [calendrier FR](https://www150.statcan.gc.ca/n1/dai-quo/cal2-fra.htm), [calendrier EN](https://www150.statcan.gc.ca/n1/dai-quo/cal2-eng.htm), [indicateurs FR](https://www150.statcan.gc.ca/n1/dai-quo/ssi/homepage/schedule-key_indicators-fra.json) et [indicateurs EN](https://www150.statcan.gc.ca/n1/dai-quo/ssi/homepage/schedule-key_indicators-eng.json).

Les trois recoupements concernent les voyages du 21 décembre et deux publications du 23 décembre, le PIB par industrie et l’emploi salarié. Leur période de référence est octobre 2026. Ces entrées futures n’ont pas encore d’identifiant d’article. Le rapprochement exige donc le libellé complet avec sa période de référence, le même instant à Toronto et la même couverture géographique. Les URL génériques du calendrier ne sont jamais des identifiants. Quand un article du Quotidien est disponible, son code `dq…` distingue les publications. Deux identifiants contradictoires ou une correspondance ambiguë restent séparés.

**Résultat FR et EN** • 51 + 21 − 3 = 69 publications, dont 28 identifiées pour chaque filtre provincial selon les règles existantes. Les 16 événements de la Banque s’ajoutent à ces résultats. Les 85 identifiants sont distincts. Ce relevé ne fixe aucun quota pour les jours suivants.

## Délais mesurés

| Origine et version | FR à froid | EN à froid | FR en cache | EN en cache |
|---|---:|---:|---:|---:|
| Render Ohio, commit `4253d7e`, avant optimisation | 17,02 s | 1,15 s | 72,89 ms | 65,46 ms |
| [FastAPI locale après optimisation](validation/funds-2/calendar-final.json) | 1,904 s | 0,855 s | 10,09 ms | 10,20 ms |

Le relevé Render du 19 décembre à 20 h 42 UTC a confirmé les deux RSS en HTTP 200. Le service isolé a été suspendu après cet essai. Les mesures locales suivantes, à 20 h 56 UTC, utilisent un processus FastAPI dédié au calendrier et les six flux HTTPS officiels sans simulation. Premier appel par langue sur serveur démarré, français en premier, puis médiane de cinq lectures HTTP identiques. Les deux langues partagent la préparation TLS. Les environnements et les conditions réseau diffèrent. La nouvelle latence sur Render reste à mesurer lors du prochain déploiement autorisé.

Les journaux Render montraient un délai de lecture du JSON français de 15 secondes, suivi d’une seconde tentative réussie. Les appels en parallèle sont conservés. Chaque canal StatCan dispose désormais de 2,5 secondes par tentative, avec au plus une reprise après 200 ms sur échec transitoire, relais compris. Les réponses 429 et 503 imposent une pause d’au moins une heure tenant compte de `Retry-After`. Pour les autres échecs, seul le canal à reprendre devient rééligible après 90 secondes. Les tests simulent un blocage, la reprise du JSON, les consultations concurrentes et la perte partielle des sources.

## Actualisation

Les deux canaux StatCan conservent chacun la dernière liste valide par langue. Après 30 minutes, les consultations du calendrier complet reçoivent immédiatement la dernière réponse disponible pendant une actualisation mutualisée. Les dates expirées sont filtrées et les statuts indiquent les canaux périmés ou partiels. Le dernier succès d’ensemble retient le plus ancien horodatage des canaux utilisés. Un canal StatCan en échec ne peut fournir ses anciennes annonces au-delà de 24 heures à la reconstruction. Le calendrier annuel daté reste un dernier recours distinct et ne remplace jamais un succès des flux. Le navigateur attend la préférence linguistique avant le premier appel.

### Banque du Canada

Les tâches de préchauffage existantes et les consultations utilisent le même service. La durée ordinaire du cache est de 30 minutes par langue. Chaque processus sérialise l’actualisation du calendrier par langue. Une indisponibilité StatCan n’entraîne aucune réinterrogation anticipée de la Banque. La dernière liste valide reste en mémoire et les échéances expirées sont retirées lors de la reconstruction. Un redémarrage perd le cache mémoire et conserve le calendrier annuel daté.

- Une seule demande identifiée `Anatole/2.0`, sans redirection. Lecture bornée à cinq secondes et 512 Kio. Aucun envoi d’identifiants. Aucun proxy ajouté.
- Sur timeout, absence de réseau ou contenu inexploitable, nouvelle tentative après 15 minutes au plus tôt. Pour HTTP 429 et 503, attendre au moins une heure et respecter une éventuelle échéance `Retry-After` plus longue.
- Sur HTTP 401, 403, 404 ou 410, plus aucune demande à ce flux dans ce processus. Examiner d’abord les conditions d’accès et les adresses publiées par la Banque. Ne pas redémarrer en boucle. La prochaine initialisation du service ouvre un nouveau cycle.
- Rechercher `boc_calendar_sync` dans les journaux pour la langue, le statut, la durée, le type d’erreur et la prochaine tentative. La page Qualité des données dégrade la couverture du calendrier lorsqu’une source est en repli. Le diagnostic détaillé reste hors de l’interface principale.
- Lors du prochain contrôle autorisé, interroger une seule fois par langue `/api/v1/discovery/calendar?lang=fr` et `?lang=en` sur la nouvelle préproduction. Vérifier `status=ok`, l’heure `last_success_at`, les liens officiels de chaque événement et la présence d’événements issus du flux. Un calendrier HTTP 200 limité au secours daté ou en état `stale` ne valide pas la récupération du flux. En cas de refus sur le réseau distant, demander à la Banque les conditions d'accès applicables.
- Non-régression hors ligne avec `python -m pytest apps/api/tests/test_boc_calendar.py apps/api/tests/test_calendar_language.py apps/api/tests/test_discovery.py apps/api/tests/test_provincial_macro.py apps/api/tests/test_canada_360.py apps/api/tests/test_canada360_statcan_resilience.py apps/api/tests/test_reliability.py -q`.
