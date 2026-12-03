# Smart Match 3.0 — validation de la PR #203

## Portée et limites des sources

Le service conserve RBC et Desjardins. Un adaptateur BMO indépendant accepte uniquement les quatre lignes du tableau officiel « Special Rates for Amortization under 25 years », avec taux nominal **et** APR numériques. Si la page dynamique ne fournit pas ces valeurs au backend, BMO est signalée `unavailable` et aucune offre BMO n'est publiée. Aucun taux n'est inscrit en dur.

Les pages officielles [BMO](https://www.bmo.com/en-ca/main/personal/mortgages/mortgage-rates/), [TD](https://www.td.com/ca/en/personal-banking/products/mortgages/mortgage-rates) et [Banque Nationale](https://www.nbc.ca/personal/mortgages/rates.html) ont été vérifiées le 2 décembre 2026. Leur version HTML accessible sans navigateur ne contient actuellement pas toujours les taux numériques résolus. Les offres de ces établissements, ainsi que CIBC, Scotiabank et First National, ne doivent donc pas être présentées comme couvertes avant une validation de lecture automatisée et des conditions. La [page First National](https://www.firstnational.ca/residential-mortgages/mortgage-rates) consultable par moteur de recherche porte une date de septembre 2026 et ne justifie pas une offre courante en décembre.

Les règles de remboursement anticipé associées aux offres RBC et BMO proviennent respectivement de leurs [explications officielles RBC](https://www.rbcroyalbank.com/mortgages/product-advice/what-is-a-mortgage-and-how-it-works.html) et [BMO](https://www.bmo.com/en-ca/main/personal/mortgages/pay-mortgage-faster/). Les frais réels et les pénalités restent à confirmer auprès du prêteur.

## Cache et mesures

Chaque source possède au plus un rafraîchissement asynchrone de six secondes. Le cache validé est rendu sans attendre ces appels ; un démarrage sans cache attend une seule collecte partagée. Une erreur conserve la dernière valeur 24 heures maximum, marquée `stale`. La trace serveur indique la source, le résultat, la catégorie d'erreur et le nombre d'offres, sans données utilisateur. Le cache est local au processus : le backend Preview isolé ne dispose ni de Redis partagé ni d'une base dédiée autorisée. Les instances multiples feraient chacune leur première collecte.

Mesure reproductible locale sur dix requêtes simultanées, avec une source artificiellement lente de 200 ms (ancien service chargé depuis le commit de base et nouveau service, même fixture) :

| Situation | Ancien p50 / max | Nouveau p50 / max |
| --- | ---: | ---: |
| Cache frais | 0,01 / 0,05 ms | 0,01 / 0,03 ms |
| Cache de 7 h, rafraîchissement lent | 208,51 / 208,62 ms | 0,02 / 0,05 ms |

Il s'agit d'un microbenchmark de service avec réseau simulé, non d'une mesure p95 réelle du navigateur, de Render ou de Vercel. Les temps de démarrage à froid restent bornés par les sources externes et nécessitent une mesure Preview après déploiement de ce commit.

Sur le commit `142150e` déployé en Preview, dix réponses chaudes mesurées par un client HTTP persistant le 2 décembre 2026 donnent : Render API p50 **110,6 ms**, p95 **177,9 ms** ; proxy Vercel p50 **178,6 ms**, p95 **424,2 ms**. Deux requêtes d'amorçage ont été exclues de chaque échantillon. Cette petite mesure inclut le réseau depuis le poste de test et ne mesure ni le rendu de la page ni un démarrage réellement froid. L'API atteint la cible de 300 ms sur cet échantillon ; le proxy Vercel ne l'atteint pas au p95.

## Classement

Le score indicatif utilise par défaut 40 % d'intérêts estimés comparables, 30 % de compatibilité structurale des critères saisis, 20 % de privilèges annuels de remboursement anticipé publiés, 10 % de transparence APR/frais. Les poids sont configurables et totalisent 100. Les données manquantes ont une composante `null` et suppriment le score final ; leur couverture pondérée reste affichée séparément. Une donnée périmée ne reçoit jamais de score ni de désignation de meilleure offre. L'admissibilité crédit et le coût total ne sont jamais affirmés. Les égalités restent des égalités.

Exemples de justification produits par l'interface : taux nominal publié le plus bas parmi des offres comparables, durée/type conformes aux filtres, privilège annuel RBC de 10 % documenté ; compromis : pénalités de rupture et approbation personnelle inconnues. La sélection de mise de fonds peut rester inconnue pour l'exploration indicative, sans score final ni admissibilité présumée.

## Validation

- API : `python -m pytest apps/api/tests -q` — 1 003 tests réussis.
- Web : 39 tests unitaires, typecheck, lint et build réussis ; budget JavaScript 2 202 234 octets, sous le plafond de 2 209 777 (marge 7 543 octets, 0,34 %). La cible de marge de 5 % n'est pas atteinte ; une optimisation du bundle reste nécessaire avant une extension substantielle de l'interface.
- Mobile : typecheck, lint et 300/300 tests réussis après relance séquentielle. Une première exécution avec build et API parallèles avait expiré sur un test d'actualités sans rapport avec Smart Match ; ce test a passé seul puis avec toute la suite.
- E2E : le nouveau parcours vérifie score, raisons, ouverture des autres offres et absence de nouvelle requête au changement d'affichage. Le binaire Chromium Playwright 1.62.0 manque dans l'environnement Windows local ; aucun navigateur local n'a été exécuté. Le job E2E Linux GitHub reste la preuve requise pour desktop, Pixel et iPhone.
- Preview réelle : proxy HTTP 200, six offres actuelles (cinq RBC, une Desjardins), `bmo: unavailable` sans offre inventée. Après sélection d'une mise de fonds de 20 % ou plus, RBC 5 ans fixe affiche un score indicatif de 90/100, la couverture documentaire 100 %, ses raisons et ses limites. La vérification visuelle du résultat a relevé un résumé horizontal sur ordinateur ; les réponses passent désormais à la ligne sur tous les écrans. Sur la Preview, les largeurs mesurées du résumé sont 313/313 px (iPhone 390 px), 333/333 px (Pixel 412 px) et 1 105/1 105 px (ordinateur 1 440 px) pour `scrollWidth/clientWidth`. Les captures desktop, Pixel et iPhone du test E2E sont attachées au rapport Playwright du Quality Gate.

La PR reste en brouillon. Aucun changement Render/PostgreSQL/production et aucun relèvement de budget ne sont prévus.
