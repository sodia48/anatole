# Marchés privés 4.0 · Bilan de livraison

[PR #222](https://github.com/sodia48/anatole/pull/222) · [Contrôles et déploiements](https://github.com/sodia48/anatole/pull/222/checks) · [Historique de main](https://github.com/sodia48/anatole/commits/main/) · [Investisseurs](https://anatole-mu.vercel.app/marches-prives?view=investors)

Base 42cefc7008c75995dc529488827ec3653ad40583. Les chiffres comparent deux reconstructions locales avec les mêmes fichiers réglementaires, après contrôle du point d’entrée public de la version 3.0. Le nombre de titres ou d’entreprises dans le répertoire ne mesure pas la couverture des transactions.

Ce document est versionné avant la fusion de l’unique PR. Le [champ merge_commit_sha](https://api.github.com/repos/sodia48/anatole/pulls/222) après fusion, les statuts Vercel et Render, la première actualisation distante et les captures du site final sont à lire dans le relevé de livraison après déploiement. Les résultats ci-dessous ne constituent pas une attestation de déploiement.

## Résultats

|Indicateur|Avant|Après|Écart|
|---|---:|---:|---:|
|Entités|776251|776367|+116|
|Investisseurs avec participation|59|137|+78|
|Opérations distinctes|3232|4300|+1068|
|Opérations avec investisseurs|18|1087|+1069|
|Participations|82|1273|+1191|
|Participations chiffrées|3|1040|+1037|
|Bénéficiaires distincts avec investisseur|13|637|+624|
|Aides (registre séparé)|180125|180125|+0|
|Flux transactionnels externes interrogés automatiquement (hors devises et veille de versions)|1|2|+1|
|Répétitions de clé du nouveau flux, avant arbitrage|Sans flux|32|Non comparable|

**Périmètre économique.** Hors production culturelle, 67 opérations avec participants, 253 participations, dont 20 chiffrées. Quarante-neuf annonces contrôlées apportent 48 nouvelles opérations et enrichissent un dépôt existant. Les 1 020 engagements SODEC concernent des productions et ne sont ni des rondes de financement d’entreprises ni des actions. Parmi eux, 785 figurent déjà au registre des aides et 235 ne s’y rattachent pas par la clé stricte. Ne pas sommer les deux registres. Les objectifs de 500 investisseurs et 3 000 participations ne sont pas atteints. Les seuils de 1 000 opérations liées et 300 montants ne sont franchis qu’en comptant les productions.

**Contrôles.** 1 095 lignes de neuf ressources, 1 063 clés, 30 conflits conservés hors publication et 13 identités non résolues ou incohérentes avec leur date. 1Password conserve la vente du 5 mai 2021 et la publication du 27 juillet dans une seule opération. Pour [Morphocell](https://www.investquebec.com/fr/salle-de-presse/morphocell-technologies-finalise-son-financement-de-serie-de-50-millions-us), les 50 M USD comprennent les 10 M de prolongation. Aucun des deux montants n’est attribué à IQ. NVIDIA et NVentures ont des identifiants distincts. Ni les cotations actuelles ni les acquisitions ne reconstituent à elles seules le statut historique.

## Vingt premiers investisseurs par opérations

Montants individuels convertis en CAD lorsque connus. Pour SODEC, le chiffre représente des engagements de production. Les dates sont celles des opérations disponibles, la seconde indique la plus récente. ND signifie non documenté.

|Investisseur|Avant|Après|Bénéficiaires|Chiffrées|CAD|Première|Dernière|Sources|
|---|---:|---:|---:|---:|---:|---|---|---|
|[SODEC](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-sodec-66d78f)|0|1020|584|1020|394 064 768,00|2015-08-06|2025-03-12|SODEC · Données Québec|
|[Investissement Québec](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-investissement-quebec-7b5587)|4|25|24|4|40 521 000,00|2017-10-18|2026-12-02|Investissement Québec, Fondaction, vopemed · CNW, investquebec.com, prod.cf.investquebec.com, fondsftq.com, fondaction.com, prnewswire.com, newswire.ca|
|[Fonds de solidarité FTQ](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-fonds-de-solidarite-ftq-50188f)|0|15|14|3|93 386 500,00|2022-11-22|2026-12-07|investquebec.com, fondsftq.com, prod.cf.investquebec.com|
|[Fondaction](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-fondaction-ad6904)|3|14|14|7|79 100 000,00|2018-07-06|2026-08-18|Fondaction, investquebec.com, fondaction.com, newswire.ca|
|[Export Development Canada](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-export-development-canada-f2eac5)|2|6|4|0|ND|2022-11-22|2026-01-28|Waabi, investquebec.com, fondsftq.com|
|[Inovia Capital](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-inovia-capital-79ff5d)|3|6|4|0|ND|2017-10-18|2025-08-14|Cohere, Novisto, prnewswire.com, cohere.com, newswire.ca|
|[Desjardins Capital](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-desjardins-capital-bb1f1c)|1|5|5|0|ND|2022-11-22|2026-04-02|Investissement Québec, investquebec.com, fondsftq.com, prod.cf.investquebec.com|
|[La Caisse](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-la-caisse-0a2d18)|1|5|5|2|369 809 600,00|2017-10-18|2026-05-20|Novisto, investquebec.com, prnewswire.com, fondaction.com, newswire.ca|
|[White Star Capital](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-white-star-capital-ddcb43)|3|4|2|0|ND|2021-05-25|2025-05-20|Novisto, prnewswire.com|
|[Accel](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-accel-3277c5)|1|3|2|0|ND|2021-05-05|2022-01-19|1Password, SEC EDGAR · Form D/A, prweb.com|
|[BDC](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-bdc-07157f)|0|3|3|0|ND|2021-06-15|2026-12-07|fondsftq.com, fondaction.com, applyboard.com|
|[BDC Capital](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-bdc-capital-c16dc2)|0|3|3|0|ND|2022-03-16|2025-05-06|investquebec.com, xanadu.ai, newswire.ca|
|[Bessemer Venture Partners](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-bessemer-venture-partners-a7e201)|1|3|3|0|ND|2021-05-07|2026-01-19|Georgian, prweb.com, xanadu.ai|
|[CTI Life Sciences](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-cti-life-sciences-b3e162)|0|3|3|0|ND|2024-10-24|2026-02-10|prod.cf.investquebec.com, investquebec.com|
|[Georgian](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-georgian-9ef3f1)|1|3|3|0|ND|2022-05-10|2026-01-19|Georgian, xanadu.ai, prnewswire.com|
|[Khosla Ventures](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-khosla-ventures-c27106)|2|3|1|0|ND|2021-06-08|2026-01-28|Waabi, globenewswire.com|
|[NVIDIA](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-nvidia-0890f4)|2|3|2|0|ND|2023-06-08|2025-08-14|Cohere, Waabi, cohere.com|
|[Porsche Automobil Holding SE](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-porsche-automobil-holding-se-5a6624)|2|3|2|0|ND|2022-11-09|2026-01-28|Waabi, xanadu.ai|
|[Radical Ventures](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-radical-ventures-60715b)|2|3|2|0|ND|2021-06-08|2025-08-14|Cohere, Waabi, globenewswire.com|
|[Uber](https://anatole-mu.vercel.app/marches-prives/investisseur/inv-uber-3cfbdb)|2|3|1|0|ND|2021-06-08|2026-01-28|Waabi, globenewswire.com|

## Exploitation et limites

- [Données Québec, interventions SODEC](https://donneesquebec.ca/recherche/dataset/interventions-sodec), CC BY 4.0. Extraction et normalisation des investissements d’entreprises uniquement, sans coordonnées ni texte de projet. Deux passages réels en 18,82 s puis 1,75 s, mêmes enregistrements. SEC Form D et D/A, devises et vérification des versions du répertoire existants conservés.
- Même cycle que le service existant, 24 h ou 6 h après avertissement. Requêtes conditionnelles et contrôle de révision, cache persistant, verrou et remplacement atomique. Les archives amendées conservent l’ancienne valeur. Si un identifiant disparaît, une revue est nécessaire. Aucune collecte depuis le navigateur. Les communiqués restent sélectionnés manuellement. Les contrôles hebdomadaires des portefeuilles et l’audit mensuel ne sont pas automatisés.
- Pas de collecte massive sur [FTQ](https://www.fondsftq.com/fr-ca/informations-generales/mentions-legales/conditions-utilisation), [Fondaction](https://www.fondaction.com/note-legale/) ou [La Caisse](https://www.lacaisse.com/fr/avis-juridique). Droits d’exploitation automatique non établis pour IQ, BDC et Desjardins. Pas de collecte SEDAR+, PitchBook, Crunchbase ou CVCA. Les liens de vérification des faits ponctuels sont dans pm_rounds.json.
- 59 tests API et 13 tests web ciblés réussis. Vérification de l’index SQLite, des agrégats sur vingt profils, des extensions, des amendements et des interruptions. Reconstruction sous Windows en 237,17 s. Pic du processus isolé 51,24 Mio contre 24,57 Mio avant indexation. Médiane de lecture des vingt fiches 4,89 ms en local, hors réseau. Ces mesures ne décrivent pas la mémoire totale du serveur. Des 502 intermittents ont été observés sur la version antérieure. Cache SQLite limité à 4 Mio pendant la construction et mappage à 2 Mio par lecture.
- Aucun abonnement, service, niveau de capacité ni tâche payante ajouté. Coût supplémentaire engagé 0 $. Budgets inchangés. En cas de régression critique, revenir au commit stable via le processus de réversion contrôlé de la PR et le déploiement habituel. Pas de migration destructive.

## Validation individuelle

✅ vérifié dans le périmètre cité · 🟡 partiel · 🔴 droits ou documentation bloquants · ⚪ absent

|Nº|État|Demande|Constat|
|---:|---|---|---|
|1|🟡|Auditer l'ensemble du système Marchés privés.|Audit du dépôt, de la route publique et des vues centrales. Comptes privés non parcourus.|
|2|✅|Examiner les mécanismes d'importation et d'indexation existants.|Flux de démarrage et de synchronisation tracés.|
|3|✅|Examiner notamment `pm_editorial.json`, `pm_index.py`, `pm_runtime.py` et `pm_queries.py`.|Quatre fichiers comparés sur main et dans cette branche.|
|4|✅|Mesurer la couverture réelle en production.|Référence publique recoupée avec une reconstruction figée.|
|5|✅|Identifier les limites actuelles de la collecte.|Seulement 18 opérations liées malgré le volume réglementaire.|
|6|🟡|Réduire la dépendance aux opérations saisies manuellement.|SODEC et SEC automatisés. Communiqués encore révisés manuellement.|
|7|🟡|Créer une architecture de collecte multisource extensible.|Adaptateur CKAN indépendant du flux SEC et du référentiel éditorial.|
|8|🟡|Centraliser la normalisation des noms d'entreprises.|Clés de nom et juridiction partagées. Les raisons sociales successives restent délicates.|
|9|🟡|Centraliser la normalisation des investisseurs.|Alias contrôlés au chargement des nouvelles annonces. Aucun regroupement approximatif.|
|10|✅|Attribuer des identifiants internes stables.|Identifiants dérivés de la source, de la société et de la date. Le changement d’une identité impose une révision.|
|11|🟡|Conserver les anciens noms et alias vérifiés.|Alias existants conservés. Pas de registre exhaustif des changements de nom.|
|12|🟡|Séparer les entreprises, investisseurs, fonds, opérations et participations.|Relations distinctes. Véhicules nommés, hiérarchie des fonds incomplète.|
|13|🟡|Historiser les modifications de données.|Archives, révisions et historique Git. Pas de journal universel.|
|14|🟡|Conserver les preuves documentaires associées aux informations.|URL, attribution et date de consultation. Certaines sources anciennes ne ventilent pas les apports.|
|15|✅|Permettre la reconstruction complète et reproductible de l'index.|Reconstruction intégrale depuis les lots versionnés. Résultats comparés par identifiant et décompte.|
|16|✅|Intégrer les investisseurs gouvernementaux.|Investissement Québec, SODEC et autres organismes publics.|
|17|✅|Intégrer les sociétés de capital de risque.|Inovia, White Star et Radical Ventures.|
|18|✅|Intégrer les sociétés de capital-investissement.|Vista Equity Partners et acquéreurs identifiés.|
|19|✅|Intégrer les fonds de capital de développement.|Desjardins Capital et autres fonds.|
|20|✅|Intégrer les fonds de travailleurs.|FTQ et Fondaction.|
|21|✅|Intégrer les grandes caisses de retraite.|La Caisse et Ontario Teachers’.|
|22|✅|Intégrer les sociétés de gestion d'actifs.|Schroders Capital et Goldman Sachs Asset Management.|
|23|🟡|Intégrer les accélérateurs et incubateurs disposant d'investissements documentés.|adMare et Plug and Play Ventures. Aucun annuaire systématique.|
|24|⚪|Intégrer les réseaux d'investisseurs providentiels.|Aucune participation nouvelle validée au nom d’un réseau d’anges.|
|25|✅|Intégrer les investisseurs stratégiques industriels.|Oracle et Hammond Power Solutions.|
|26|✅|Intégrer les divisions de capital de risque des grandes entreprises.|NVentures, Salesforce Ventures et CapitalG.|
|27|✅|Intégrer les investisseurs étrangers actifs au Canada.|Les associés étrangers sont conservés sur les opérations canadiennes.|
|28|🟡|Distinguer les fonds individuels de leurs gestionnaires.|Véhicules nommés séparés de leurs gestionnaires lorsqu’ils sont précisés.|
|29|🟡|Distinguer les filiales de leurs sociétés mères.|NVIDIA et NVentures séparés. Aucun cumul automatique par groupe.|
|30|🟡|Automatiser la découverte de nouveaux investisseurs à partir des opérations collectées.|Investisseurs issus des participations. Les nouveaux noms tirés de communiqués exigent une revue.|
|31|🔴|Développer un collecteur des communiqués officiels accessibles d'Investissement Québec.|IQ, annonces vérifiées individuellement. Réutilisation automatisée non confirmée.|
|32|🔴|Développer un collecteur des publications accessibles de La Caisse.|La Caisse, pas de collecte automatique autorisée établie.|
|33|🔴|Développer un collecteur des publications accessibles de Fondaction.|Fondaction, avis juridique restrictif.|
|34|🔴|Développer un collecteur des publications accessibles du Fonds de solidarité FTQ.|FTQ, conditions restrictives.|
|35|🔴|Développer un collecteur des publications accessibles de Desjardins Capital.|Desjardins Capital, flux réutilisable non établi.|
|36|🔴|Développer un collecteur des publications accessibles de BDC Capital.|BDC Capital, flux réutilisable non établi.|
|37|🟡|Intégrer les annonces accessibles des principales sociétés de capital de risque.|Rondes historiques documentées via les émetteurs. Couverture sélective.|
|38|🔴|Exploiter les portefeuilles publics des investisseurs lorsque leur réutilisation est permise.|Portefeuilles non importés en masse faute de droits établis.|
|39|🟡|Exploiter les rapports annuels accessibles et réutilisables.|Exercices SODEC structurés. Pas de lecture systématique des rapports PDF.|
|40|✅|Exploiter les communiqués officiels des entreprises bénéficiaires.|Communiqués de bénéficiaires référencés directement.|
|41|✅|Exploiter les données ouvertes des gouvernements provinciaux.|Neuf fichiers annuels SODEC sous CC BY 4.0.|
|42|🟡|Exploiter les données ouvertes du gouvernement fédéral.|Répertoire et aides fédérales conservés. Pas de nouvelle ronde déduite des aides.|
|43|🟡|Améliorer le traitement des déclarations SEC Form D.|Lien explicite avec Form D/A de 1Password. Les autres cas ambigus restent en attente.|
|44|🟡|Développer un mécanisme de rapprochement entre les différentes sources.|Accession vérifiée, preuves secondaires et correspondances SODEC. Pas de fusion floue.|
|45|🟡|Détecter automatiquement les nouvelles annonces et les modifications d'annonces existantes.|Révisions CKAN et dépôts SEC. Pas de veille universelle des communiqués.|
|46|🟡|Reconstituer progressivement les opérations historiques depuis 2015 lorsque les données le permettent.|Engagements depuis 2015. Les rondes commerciales ne couvrent pas chaque année.|
|47|⚪|Identifier les financements de préamorçage.|Pré-série A ne signifie pas préamorçage. Aucun nouvel exemple validé.|
|48|✅|Identifier les financements d'amorçage.|Ability Biologics et autres amorçages.|
|49|✅|Identifier les séries A, B, C, D et suivantes.|Séries A à F distinctes.|
|50|✅|Identifier les financements de croissance.|Financements de croissance recensés.|
|51|✅|Identifier les financements par dette.|Dette dont Boralex et PMI Structures.|
|52|✅|Identifier les investissements en capitaux propres.|Capitaux propres et tours de financement.|
|53|🟡|Identifier les investissements en quasi-capitaux propres.|Dette subordonnée explicitée, sans inférence systématique de quasi-fonds propres.|
|54|🟡|Identifier les prises de participation majoritaires.|Les acquisitions ne prouvent pas toutes une prise majoritaire.|
|55|🟡|Identifier les prises de participation minoritaires.|Mention minoritaire si la source le précise.|
|56|🟡|Identifier les fusions et acquisitions.|Acquisition de Nuvei par son véhicule. Les fusions ne sont pas recensées systématiquement.|
|57|🟡|Identifier les investissements de suivi.|Suivis contrôlés dont UgoWork. Pas de déduction du maintien au capital.|
|58|⚪|Identifier les sorties documentées d'investisseurs.|Couverture des sorties non établie.|
|59|🟡|Identifier les opérations précédant une introduction en Bourse.|Rondes antérieures aux cotations, sans étiquette pré-IPO spéculative.|
|60|🟡|Historiser les modifications, annulations et clôtures d'opérations.|État et amendements conservés. Annulations non systématiques.|
|61|🟡|Enrichir automatiquement les fiches des investisseurs.|Profils calculés depuis les participations à chaque index.|
|62|✅|Afficher le nombre d'opérations distinctes recensées.|Décompte des opérations par participant.|
|63|✅|Afficher le nombre d'entreprises bénéficiaires distinctes.|Bénéficiaires distincts par identifiant.|
|64|✅|Afficher les montants individuels effectivement documentés.|Capital limité aux participations connues et convertibles.|
|65|✅|Afficher le nombre de participations dont le montant est connu.|Numérateur et total, sans confusion entre inconnu et zéro.|
|66|🟡|Présenter les principaux secteurs d'investissement observés.|Secteurs observés disponibles. Nombreuses classifications inconnues.|
|67|🟡|Présenter les principales régions d'investissement observées.|Provinces observées sans prétendre mesurer une préférence.|
|68|🟡|Présenter les stades de financement privilégiés lorsque les données sont suffisantes.|Répartition par stade. Pas de préférence imputée.|
|69|✅|Identifier les principaux co-investisseurs.|Partenaires classés par nombre de tours communs.|
|70|✅|Afficher les investissements récents.|Chronologie décroissante.|
|71|✅|Afficher les investissements historiques.|Pagination des historiques, deuxième page de SODEC contrôlée.|
|72|⚪|Présenter les sorties documentées.|Sorties non recensées de façon fiable.|
|73|✅|Calculer la valeur médiane des participations connues lorsque pertinente.|Médiane en CAD dès trois montants connus. Engagements SODEC séparés par libellé.|
|74|✅|Présenter l'évolution annuelle des opérations recensées.|Série des nombres annuels.|
|75|🟡|Enrichir le réseau interactif de relations entre entreprises et investisseurs.|Relations enrichies dans le réseau existant. Affichage borné.|
|76|✅|Identifier les relations de co-investissement documentées.|Co-investissements sur identifiant commun, sans voisinage présumé.|
|77|✅|Calculer le nombre d'opérations communes entre investisseurs.|Nombre d’opérations communes distinctes.|
|78|✅|Identifier les entreprises financées par plusieurs investisseurs.|Plusieurs investisseurs visibles par tour.|
|79|🟡|Présenter les réseaux d'investissement par secteur.|Périmètre sectoriel du réseau existant, échantillon limité.|
|80|🟡|Présenter les réseaux d'investissement par province.|Filtrage provincial existant. Localisation incomplète.|
|81|✅|Permettre la navigation entre une entreprise et ses investisseurs.|Liens des participants sur l’historique.|
|82|✅|Permettre la navigation entre un investisseur et ses entreprises.|Liens de la chronologie vers les bénéficiaires.|
|83|✅|Présenter les investissements successifs dans une même entreprise.|Tours successifs par entreprise et date.|
|84|🟡|Identifier les relations entre les marchés privés et les sociétés cotées.|Liens existants vers les entités cotées. Pas d’inférence du statut au jour de la ronde.|
|85|🟡|Intégrer ces données au module Écosystème existant lorsque les entités sont compatibles.|Module Écosystème du profil réutilisé. Pas d’intégration globale nouvelle.|
|86|🟡|Détecter les communiqués décrivant une même opération.|Fusion de références contrôlées et rejet de doublons. Pas de détection sémantique universelle.|
|87|🟡|Détecter les variations orthographiques des noms.|Normalisation et alias contrôlés. Homonymes écartés.|
|88|🟡|Distinguer les sociétés mères, filiales et fonds.|Véhicules et filiales distincts dans les cas documentés. Pas de graphe juridique complet.|
|89|🟡|Rapprocher les déclarations SEC et les communiqués correspondant à une même opération.|Rapprochement explicite du dossier 1Password avec sa publication. Autres correspondances à arbitrer.|
|90|🟡|Gérer les corrections et les amendements.|Historique conditionnel des corrections et amendements SEC. Tests d’interruption.|
|91|🟡|Éviter le double comptage des rondes prolongées.|Morphocell et Nord Quantique. Extension incluse une seule fois, sous contrôle éditorial.|
|92|🟡|Vérifier les conversions de devises à la date pertinente.|Dates, devise, taux et valeurs en CAD disponibles. Pas d’extrapolation de part inconnue.|
|93|✅|Détecter les incohérences de montants.|Somme excessive ou devise contradictoire refusée. Tests ciblés.|
|94|🟡|Conserver les conflits documentaires non résolus pour vérification.|Versions conflictuelles conservées dans les archives. Pas de file de revue dédiée.|
|95|✅|Empêcher la publication automatique des rapprochements insuffisamment fiables.|Homonymes et contradictions temporelles écartés, publication atomique si valide.|
|96|✅|Remplacer « Opérations » par « Opérations recensées ».|Libellé bilingue du tableau des investisseurs.|
|97|✅|Remplacer « Part attribuée » par « Capital attribué documenté ».|Capital documenté distingué du total de la ronde.|
|98|✅|Ajouter un indicateur de couverture des montants individuels.|Couverture des montants par investisseur.|
|99|🟡|Remplacer les tirets ambigus par des explications adaptées.|Explications sur les parts non documentées. Contrôle non exhaustif des autres vues.|
|100|🟡|Afficher la période de couverture et la dernière actualisation vérifiée.|Dates de couverture et actualisation du profil. La dernière vérification ne vaut pas pour tout le marché.|
