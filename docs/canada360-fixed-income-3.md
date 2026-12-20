# Canada 360 et Taux & Obligations 3.0

Les deux pages historiques restent accessibles. Les routes de détail se partagent
un seul panneau, côté serveur, avec un module public chargé selon la vue. Les liens
peuvent être enregistrés dans les favoris. Les CSV sont construits dans le navigateur.

* [Sources, conventions et comparabilité des taux](fi-curves.md)
* [Couverture des émetteurs et des publications](fi-registry.md)
* [Comptes publics et vérification indépendante des vecteurs](canada-finances.md)

## Indicateurs et périodes

L'API `/api/v1/canada/economic-series` charge un instantané vérifié des séries
mensuelles et trimestrielles. Elle actualise séparément en arrière-plan les vecteurs
de [Statistique Canada](https://www.statcan.gc.ca/en/developers/wds) et le
[classeur du Bureau du surintendant des faillites](https://open.canada.ca/data/en/dataset/746709f1-c729-44a1-ba84-7be5eadd3664).
Une révision remplace l'observation de même date. Si la source est inaccessible,
le dernier jeu vérifié subsiste avec un état de fraîcheur explicite. Les mises
à jour sont déclenchées par la consultation après expiration du cache. Le cache
en mémoire est propre au processus. Les instantanés versionnés survivent à son
redémarrage. Aucune infrastructure supplémentaire.

Les données sont une adaptation de Statistique Canada. La carte emploie les
[limites administratives Natural Earth](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-1-states-provinces/)
au 1/50 millions en projection conique de Lambert. Les montants par personne
nécessitent la population de la même année. Le tableau reste utilisable sans la carte.

Le laboratoire « Taux et économie » retient les moyennes des observations disponibles
au mois ou au trimestre commun. L'étiquette correspond au début de période.
Le décalage avance A par rapport à B en mois civils. Il faut tous les mois
composant un trimestre pour agréger les séries mensuelles. Le premier couple
strictement positif dans la fenêtre sert de base 100. La corrélation de Pearson
utilise au moins six couples de niveaux observés, ou une fenêtre mobile complète.
Les récessions 2008–09 et 2020 sont datées par le
[Conseil des cycles économiques](https://cdhowe.org/council/business-cycle-council/).
Les plages ne donnent aucune prévision.

Le moniteur applique des règles descriptives éditoriales, publiées avec chaque
signal. Une lecture nécessite huit des dix signaux. La zone indique la part
des tensions observées. Les seuils de 30, 50 et 70 % ne sont pas des probabilités.
L'indice annuel exige les sept composantes et au moins six régions complètes.
Pour chaque composante orientée favorablement, le score est
100 × (nombre de valeurs inférieures + (nombre d'ex æquo − 1) / 2) / (effectif − 1).
Les poids sont 20/20/20/15/10/10/5. L'investissement est mesuré en croissance,
l'inflation en proximité de 2 %. Un changement d'échantillon peut faire évoluer le rang.

## Calculs et simulations

* Les prix obligataires actualisent chaque flux au taux nominal divisé par le nombre
  de périodes par an. La durée est la moyenne pondérée des temps d'encaissement.
  La duration modifiée divise cette moyenne par un plus le taux périodique.
  La DV01 est le prix plein multiplié par cette duration et par 0,0001.
  La convexité est la dérivée seconde du prix divisée par le prix. Les scénarios
  réévaluent les flux complets. Le prix propre retranche le coupon couru déclaré.
* L'échelle illustre des obligations régulières achetées au pair, sans défaut.
  L'intérêt placé, le principal reconduit et les sommes retirées sont suivis
  séparément. Dates calendaires théoriques hors jours fériés. Les coupons des
  titres recensés ne servent jamais à déduire un rendement de marché.
* Le renouvellement utilise un taux effectif par versement de
  (1 + j / m)^(m / f) − 1, pour un taux nominal j, une capitalisation m et
  f versements annuels. Vérifier le contrat et la convention de taux avec le
  prêteur. [ACFC, intérêts hypothécaires](https://www.canada.ca/fr/agence-consommation-matiere-financiere/services/hypotheques/interets-hypotheques.html).
  Les scénarios de choc sont des entrées pédagogiques éditables et indépendantes.
  La variation du coût porte uniquement sur le principal saisi à renouveler.
* Les prix d'actions utilisent les clôtures réelles dans la devise du titre.
  Les rendements de prix excluent les distributions. La pente de régression
  univariée exige 24 variations mensuelles communes. Elle ne donne aucune
  garantie de performance. La réaction du jour d'une décision utilise la dernière
  clôture disponible dans les quatre jours précédents.
* Les préférences de comparaison et les règles macro sont locales à l'appareil.
  Les règles sont évaluées à l'ouverture du centre puis toutes les cinq minutes
  lorsqu'il est ouvert. Les notifications dépendent de la permission du navigateur.
  Les avis budgétaires se limitent aux publications référencées. Les portefeuilles
  exigent une action volontaire avant consultation des symboles. Les montants
  et quantités ne sont pas transmis par la vue macro.

## Validation et repli

Vérifier les pages historiques, les nouvelles vues, les téléchargements CSV, la
navigation clavier, les assistants et les dates sur le même commit. Contrôler le
registre par émetteur et par devise. Comparer les observations d'une même période
sur la carte et sur les fiches. Examiner chaque échec de source isolément.

Aucune migration ni configuration de production à appliquer. En cas de régression
critique, rétablir les deux déploiements antérieurs sur le même commit stable,
puis préparer une réversion du commit de fusion via une PR contrôlée.
Conserver les préférences existantes. Ne restaurer aucune base utilisateur.
