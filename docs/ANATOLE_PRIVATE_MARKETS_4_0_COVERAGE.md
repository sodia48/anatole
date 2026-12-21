# Marchés privés 4.0 · Suivi de la couverture

Complément au [rapport initial](ANATOLE_PRIVATE_MARKETS_4_0_DELIVERY_REPORT.md) sur la base de main 63a53f0. Les mesures comparent deux index reconstruits avec les mêmes jeux de données d’origine. Les résultats de production sont à confirmer après le déploiement normal.

|Indicateur|Avant|Après|
|---|---:|---:|
|Investisseurs avec opérations datées|137|181|
|Opérations|4 300|4 332|
|Opérations avec investisseur hors productions|67|99|
|Participations hors productions|253|356|
|Participations chiffrées hors productions|20|27|
|Entreprises avec investisseur identifié|637|663|
|Exercices du portefeuille de Nouvelle-Écosse|0|5|

Les 1 020 engagements culturels restent hors des levées. Les 83 lignes par exercice de Nouvelle-Écosse ne sont ajoutées à aucun décompte de transactions. [Catalogue fédéral](https://open.canada.ca/data/en/dataset/b32b993d-9d05-8895-e89f-e82350160de7) · [Source provinciale](https://data.novascotia.ca/datasets/qbpb-7r4c) · [Contains information licensed under the Open Government Licence – Nova Scotia](https://novascotia.ca/opendata/licence.asp). La seule tranche déjà souscrite de La Coop fédérée est retenue. Pour Axya, le total sur douze mois ne devient pas le montant du second amorçage.

## Contrôles et exploitation

- 66 tests API et 15 tests web ciblés réussis, 32 opérations confrontées au SQL. Double lecture de l’API Socrata en 0,95 puis 0,71 s, mêmes montants et aucune révision. Reconstruction locale de 93,07 s, pic du processus de 51,22 Mio. Médiane locale des 20 premières fiches de 2,35 ms, hors réseau.
- Portefeuille vérifié au premier passage puis chaque semaine. Réessai après six heures si la collecte échoue. Publication atomique et conservation du dernier instantané. Audit à la construction puis mensuel. Le calendrier SEC et SODEC reste indépendant. Les journaux pm_portfolio et pm_monthly_audit distinguent ces contrôles.
- [Conditions BDC](https://www.bdc.ca/en/legal-notice), [La Caisse](https://www.lacaisse.com/fr/avis-juridique), [Fondaction](https://www.fondaction.com/note-legale/), [FTQ](https://www.fondsftq.com/fr-ca/informations-generales/mentions-legales/conditions-utilisation). Aucune collecte massive activée faute de droit établi. Les liens des annonces sont dans pm_rounds.json. Aucun service payant ni relèvement des budgets. Retour arrière possible par réversion contrôlée de la PR, sans migration de base.

## Les 57 points repris

22 vérifiés sur le périmètre documenté, 29 partiels et six collecteurs bloqués. Les 43 points antérieurs ne sont pas comptabilisés une seconde fois.

|Nº|État|Demande|Contrôle ou limite|
|---:|---|---|---|
|1|🟡|Auditer l'ensemble du système Marchés privés.|Audit de la publication, des consultations et des jobs. Les fonctions liées aux comptes privés n’ont pas été parcourues exhaustivement.|
|6|✅|Réduire la dépendance aux opérations saisies manuellement.|Le portefeuille NSFF est désormais importé et contrôlé chaque semaine sans ressaisie. Les communiqués restent éditoriaux.|
|7|✅|Créer une architecture de collecte multisource extensible.|SEC, CKAN et Socrata avec checkpoints séparés, recalcul commun et publication atomique.|
|8|🟡|Centraliser la normalisation des noms d'entreprises.|Normalisation commune sur le registre et les annonces. Les noms commerciaux sans numéro de registre restent séparés.|
|9|🟡|Centraliser la normalisation des investisseurs.|Les alias validés sont utilisés pour la recherche et l’import. Toutes les raisons sociales étrangères ne sont pas réconciliées.|
|11|✅|Conserver les anciens noms et alias vérifiés.|L’ancien nom SoftTech VC retrouve Uncork Capital. La preuve du changement est attachée à Poka.|
|12|🟡|Séparer les entreprises, investisseurs, fonds, opérations et participations.|Véhicule et gestionnaire distincts pour WR Transformateurs et Espace CDPQ. Les rôles ne sont pas exhaustifs.|
|13|🟡|Historiser les modifications de données.|Les corrections NSFF et SODEC conservent les montants antérieurs. Pas de journal universel.|
|14|🟡|Conserver les preuves documentaires associées aux informations.|Liens, date de consultation et provenance secondaire conservés. Les preuves restent accessibles chez les éditeurs.|
|23|🟡|Intégrer les accélérateurs et incubateurs disposant d'investissements documentés.|Les fonds d’accompagnement sont présents, sans inventaire général des incubateurs.|
|24|✅|Intégrer les réseaux d'investisseurs providentiels.|Anges Québec, réseau distinct des fonds, est documenté chez Scopia, Workstaff et Zilia.|
|28|🟡|Distinguer les fonds individuels de leurs gestionnaires.|Fonds d’amorçage BDC, Thrive, Espace CDPQ et fonds d’innovation industrielle séparés. Les mandats non précisés restent inconnus.|
|29|🟡|Distinguer les filiales de leurs sociétés mères.|Lien de SE Ventures à Schneider Electric. Pas de consolidation juridique automatique.|
|30|🟡|Automatiser la découverte de nouveaux investisseurs à partir des opérations collectées.|Un nom nouveau dans un tour validé crée un profil. La source fiscale ne nomme qu’un fonds.|
|31|🔴|Développer un collecteur des communiqués officiels accessibles d'Investissement Québec.|IQ. Financements vérifiés via les documents des bénéficiaires. Pas de permission générale établie pour aspirer la salle de presse.|
|32|🔴|Développer un collecteur des publications accessibles de La Caisse.|La Caisse. Réutilisation automatisée non établie. Couverture ponctuelle par les bénéficiaires.|
|33|🔴|Développer un collecteur des publications accessibles de Fondaction.|Fondaction. Droits restreints, recoupement de plusieurs annonces d’entreprises.|
|34|🔴|Développer un collecteur des publications accessibles du Fonds de solidarité FTQ.|FTQ. La permission de copie interne ou non commerciale ne couvre pas le flux public demandé.|
|35|🔴|Développer un collecteur des publications accessibles de Desjardins Capital.|Desjardins Capital. Annonces des bénéficiaires intégrées, droits de collecte du site non établis.|
|36|🔴|Développer un collecteur des publications accessibles de BDC Capital.|BDC. Autorisation écrite requise pour l’usage commercial des contenus du site.|
|37|✅|Intégrer les annonces accessibles des principales sociétés de capital de risque.|Publication d’Inovia sur sa sortie de Poka référencée et rapprochée de celle d’IFS.|
|38|✅|Exploiter les portefeuilles publics des investisseurs lorsque leur réutilisation est permise.|Nova Scotia First Fund. Flux public réutilisable, 83 lignes, cinq exercices et 29 452 751 CAD. Aucune date inventée.|
|39|🟡|Exploiter les rapports annuels accessibles et réutilisables.|Séries par exercice intégrées, sans extraction générale des rapports PDF.|
|42|🟡|Exploiter les données ouvertes du gouvernement fédéral.|Référentiel fédéral préservé et répertoire fédéral des jeux de données utilisé pour trouver le portefeuille provincial.|
|43|🟡|Améliorer le traitement des déclarations SEC Form D.|Dossier amendé de 1Password maintenu avec ses dates distinctes. Pas de rapprochement généralisé des montants voisins.|
|44|✅|Développer un mécanisme de rapprochement entre les différentes sources.|Groupe de preuves explicite et contrôle des contradictions sur Find Therapeutics. Test complémentaire à quatre sources.|
|45|🟡|Détecter automatiquement les nouvelles annonces et les modifications d'annonces existantes.|Révision automatique des jeux autorisés, pas de veille des salles de presse protégées.|
|46|✅|Reconstituer progressivement les opérations historiques depuis 2015 lorsque les données le permettent.|Couverture des annonces étendue au 21 janvier 2015 avec Poka. Pas de présomption d’exhaustivité.|
|47|✅|Identifier les financements de préamorçage.|Scopia, 2,65 M CAD. La pré-série A reste un stade distinct.|
|53|🟡|Identifier les investissements en quasi-capitaux propres.|Débentures convertibles identifiées pour Find, Orbite et Taiga. Aucune classification comptable présumée au-delà de l’instrument.|
|54|✅|Identifier les prises de participation majoritaires.|Quatre acquisitions majoritaires dont Globe Electric et Otodata. Les porteurs conservant des titres ne sont pas des acquéreurs.|
|55|✅|Identifier les prises de participation minoritaires.|Entrée minoritaire de BDC Capital chez TeraXion distincte du refinancement bancaire.|
|56|🟡|Identifier les fusions et acquisitions.|Acquisition de Poka par IFS et plusieurs acquisitions majoritaires. Couverture incomplète des fusions.|
|57|✅|Identifier les investissements de suivi.|Deux opérations Hopper et deux opérations Axya avec leurs investisseurs respectifs. Maintien d’une position jamais déduit.|
|58|✅|Identifier les sorties documentées d'investisseurs.|Sortie d’Inovia documentée par le vendeur, après deux entrées vérifiées chez Poka. IFS seul acquéreur de cette opération.|
|59|✅|Identifier les opérations précédant une introduction en Bourse.|Série D de Lightspeed antérieure au PAPE TSX clôturé le 15 mars 2019 selon la FAQ de l’émetteur.|
|60|🟡|Historiser les modifications, annulations et clôtures d'opérations.|Dates de clôture disponibles et états d’annonces conservés. Annulations non systématiques.|
|61|✅|Enrichir automatiquement les fiches des investisseurs.|Fiches issues de la reconstruction automatique des participations. Le portefeuille fiscal ne gonfle aucun profil.|
|66|✅|Présenter les principaux secteurs d'investissement observés.|Décomptes par secteur classés selon les opérations connues, avec la classification de la période quand disponible.|
|67|✅|Présenter les principales régions d'investissement observées.|Même contrôle par province. Les juridictions non renseignées ne sont pas imputées.|
|68|🟡|Présenter les stades de financement privilégiés lorsque les données sont suffisantes.|Distribution des stades, libellés seed unifiés. Aucune préférence déduite sur de petits effectifs.|
|72|✅|Présenter les sorties documentées.|Sortie dans la fiche Inovia et l’historique de Poka, lien vers le document du vendeur.|
|75|✅|Enrichir le réseau interactif de relations entre entreprises et investisseurs.|Réseau ciblé depuis une fiche puis filtres interactifs. Le rendu est borné à neuf noms par côté.|
|79|✅|Présenter les réseaux d'investissement par secteur.|Réseau Québec et Logiciels testé en français et en anglais sur les relations de Poka.|
|80|✅|Présenter les réseaux d'investissement par province.|Filtrage par province sur la même requête, sans charger le répertoire complet.|
|84|🟡|Identifier les relations entre les marchés privés et les sociétés cotées.|Liens chronologiques avec la cotation de Lightspeed et le placement privé de Taiga. Pas de rattachement automatique par nom.|
|85|🟡|Intégrer ces données au module Écosystème existant lorsque les entités sont compatibles.|Les nouvelles relations alimentent le module existant. Pas de synchronisation globale avec tous les autres modules.|
|86|🟡|Détecter les communiqués décrivant une même opération.|Les communiqués réconciliés partagent une clé examinée. Les sources réutilisées pour le même émetteur sont contrôlées. Pas de classement automatique du texte libre.|
|87|🟡|Détecter les variations orthographiques des noms.|Les variantes contrôlées CDPQ et SoftTech VC sont reconnues. CDPQ Infra reste distincte. Les rapprochements approximatifs demeurent exclus.|
|88|🟡|Distinguer les sociétés mères, filiales et fonds.|Séparation des fonds, véhicules et parents dans les cas prouvés. Les participations indirectes restent hors regroupement.|
|89|🟡|Rapprocher les déclarations SEC et les communiqués correspondant à une même opération.|Contrôle du lien explicite entre la vente réglementaire et l’annonce 1Password. Les autres cas sont à arbitrer.|
|90|🟡|Gérer les corrections et les amendements.|Archives par révision, contrôle des retraits et des montants antérieurs. Couverture limitée aux sources surveillées.|
|91|✅|Éviter le double comptage des rondes prolongées.|Taiga, 40,15 M puis 6,6 M pour un seul total de 46,75 M CAD. Le contrôle des tranches complète Morphocell.|
|92|🟡|Vérifier les conversions de devises à la date pertinente.|Montants individuels convertibles surveillés par audit. La devise de certaines annonces reste à confirmer et le montant exact est alors absent.|
|94|🟡|Conserver les conflits documentaires non résolus pour vérification.|Les conflits d’archives restent dans les fichiers source. Les nouveaux lots contradictoires sont rejetés, sans file complète d’arbitrage.|
|99|🟡|Remplacer les tirets ambigus par des explications adaptées.|Prêteurs, extensions, monnaie à confirmer et total non précisé mieux différenciés. Toutes les causes d’absence ne sont pas documentées.|
|100|🟡|Afficher la période de couverture et la dernière actualisation vérifiée.|Périodes historiques, dates de contrôle et exercices fiscaux séparés. La dernière vérification d’un profil ne garantit pas la fraîcheur de toutes ses preuves.|
