# Anatole Funds 1.0 — calcul des indicateurs historiques

Le [module de calcul](../apps/api/app/services/fund_metrics.py) traite les données transmises par le service. L’appelant vérifie la source, la série de parts, la devise, la période couverte et le traitement des distributions et des fractionnements. Chaque résultat indisponible vaut `null`. Les limites figurent dans `warnings`.

## Ce que mesure le rendement

| Base | Niveau fourni | Interprétation |
| --- | --- | --- |
| `price` | Cours de clôture du FNB | Variation du cours hors réinvestissement des distributions |
| `nav` | Valeur liquidative par part | Variation de la valeur liquidative hors réinvestissement des distributions |
| `total_return` | Série de rendement total vérifiée | Évolution avec distributions réinvesties selon la source |

Une distribution peut faire baisser le cours ou la valeur liquidative. Cette baisse entre dans les mesures de risque calculées sur ces bases. La source détermine les frais déjà inclus. Le calcul ne soustrait jamais le ratio des frais de gestion. L’[Autorité des marchés financiers du Québec](https://lautorite.qc.ca/grand-public/investissements/fonds/frais-lies-aux-fonds-communs-de-placement) précise que le rendement publié d’un fonds commun tient déjà compte des frais de gestion et d’exploitation.

`metrics` trie les niveaux positifs et finis par date civile `AAAA-MM-JJ`. Deux valeurs identiques à une même date comptent une seule fois. Une date invalide, des valeurs contradictoires ou une cadence incohérente interrompent le calcul. Aucune interpolation, conversion de devise ou substitution de série n’est effectuée.

Le rendement simple d’une période est `r = niveau final / niveau initial − 1`. Sur l’ensemble de l’historique, `return_pct` vaut `100 × (G − 1)`, où `G` est le rapport du dernier niveau au premier. À partir du premier anniversaire, `annualized_return_pct` vaut `100 × (G^(365 / jours écoulés) − 1)`. La base de 365 jours est une convention d’Anatole.

`calendar_metrics` accepte uniquement des rendements d’années civiles complètes et consécutives exprimés en pourcentage. L’appelant écarte l’année en cours et les années partielles. Sur `n` années, `G = produit(1 + rendement annuel / 100)` et le taux composé annuel vaut `100 × (G^(1/n) − 1)`. Ainsi, +10 % puis −10 % donnent −1 % sur deux ans. Ces données annuelles ne permettent pas de reconstituer les replis en cours d’année. Voir le [manuel GIPS du CFA Institute sur la capitalisation géométrique](https://www.gipsstandards.org/wp-content/uploads/2021/03/gips_standards_handbook_for_asset_owners.pdf#page=136).

## Fréquence et qualité des observations

Les seuils ci-dessous sont des choix de calcul internes. Le nombre `observations` compte les rendements, soit un de moins que le nombre de niveaux distincts. Un historique court et régulier permet de calculer la variation sur la période. Les mesures de risque et les comparaisons exigent davantage d’observations.

| Fréquence | Périodes par an P | Minimum de rendements | Contrôles |
| --- | ---: | ---: | --- |
| Quotidienne | 252 | 60 | Du lundi au vendredi, écart maximal de 5 jours civils et densité annualisée de 210 à 275 rendements pour le risque |
| Hebdomadaire | 52 | 52 | Intervalles de 4 à 10 jours, moyenne de 6,8 à 7,2 jours |
| Mensuelle | 12 | 36 | Mois consécutifs, intervalles de 23 à 37 jours |

Ces contrôles tolèrent des jours fériés. Ils ne vérifient pas le calendrier officiel de chaque place boursière. Les mesures annualisées de dispersion supposent que les rendements successifs sont décorrélés. Cette approximation peut être fragile pour des actifs peu liquides.

## Risque et référence

Les rendements entrent en décimales dans les formules. Les champs en `_pct` expriment des points de pourcentage. L’écart type `s`, la variance et la covariance d’échantillon utilisent le diviseur `n − 1`. Les ratios sont sans unité. Un écart type ou écart à la baisse inférieur ou égal à 10⁻¹² ne peut servir de diviseur.

| Champ | Calcul |
| --- | --- |
| `volatility_pct` | `100 × s(r) × √P`, selon l’[écart type d’échantillon du NIST](https://itl.nist.gov/div898/handbook/eda/section3/eda356.htm) |
| `max_drawdown_pct` | `100 × min(niveau / sommet atteint jusque-là − 1)`. Le [repli maximal](https://morningstardirect.morningstar.com/clientcomm/customcalculations.pdf#page=13) observé est négatif ou nul |
| `sharpe` | `√P × (moyenne(r) − f) / s(r)`, selon [William F. Sharpe](https://web.stanford.edu/~wfsharpe/art/sr/SR.htm) |
| `sortino` | `√P × (moyenne(r) − f) / √moyenne(min(r − f, 0)²)`. La moyenne du risque de baisse inclut toutes les périodes, avec zéro au-dessus de la cible. Voir le [CFA Institute sur les variantes du ratio de Sortino](https://rpc.cfainstitute.org/-/media/documents/code/gips/the-sortino-ratio.pdf#page=2) |
| `covariance` | `P × cov(r, b)` en décimales au carré. Pour des points de pourcentage au carré, multiplier par 10 000 |
| `correlation` | `cov(r, b) / (s(r) × s(b))`, selon le [coefficient de Pearson du NIST](https://itl.nist.gov/div898/software/dataplot/refman2/ch2/correlat.pdf#page=1) |
| `beta` | `cov(r, b) / variance(b)`. La référence est la série de droite |
| `alpha_pct` | `100 × P × (moyenne(r) − f − bêta × (moyenne(b) − f))`. Annualisation arithmétique de l’[alpha de Jensen par régression des excédents de rendement](https://pages.stern.nyu.edu/~adamodar/pdfiles/acf3E/ch4.pdf#page=29) |

Le taux sans risque annuel `risk_free_pct` est une hypothèse constante, explicite, adaptée à la devise et supérieure à −100 %. Le taux périodique `f = (1 + risk_free_pct / 100)^(1/P) − 1` sert aussi de cible au Sortino. En son absence, Sharpe, Sortino et alpha restent indisponibles. Zéro est accepté lorsqu’il est fourni.

`pair_metrics` et les comparaisons de `metrics` exigent une devise, une base et une fréquence identiques. Les deux dates de chaque intervalle doivent coïncider. Les statistiques relatives utilisent uniquement ces intervalles pour le fonds `r` et sa référence `b`. Les champs `benchmark_start_date`, `benchmark_end_date` et `benchmark_observations` en précisent la portée. Les intervalles communs doivent être consécutifs, sauf au quotidien où une interruption de cinq jours civils au plus est tolérée sous réserve de la densité minimale. Une référence constante rend le bêta et l’alpha indéfinis. La corrélation exige une dispersion des deux séries.

## Chevauchement des positions

`overlap` exige deux compositions à la même date vérifiée, avec des poids positifs en pourcentage de l’actif. Les poids nuls sont ignorés. Les ventes à découvert, les doublons ambigus et les totaux supérieurs à 100 % empêchent le calcul. L’appelant fournit des identifiants comparables entre sources, de préférence un ISIN ou un CUSIP. Un symbole boursier doit désigner le même titre sur les deux marchés.

Le rapprochement privilégie l’identifiant exact. Si l’un manque, un nom unique identique après uniformisation de la casse et des espaces suffit et déclenche un avertissement. Deux identifiants distincts restent distincts. Une ligne ne peut servir deux fois.

Le poids commun `overlap_pct` additionne le minimum des deux poids de chaque titre apparié, selon la [méthode de Morningstar](https://www.morningstar.com/content/dam/marketing/shared/pdfs/Research/unattractive-share.pdf#page=17). Le calcul conserve les poids publiés. Si un titre représente 8 % du premier fonds et 5 % du second, il contribue pour 5 points. Les champs `left_coverage_pct` et `right_coverage_pct` somment les positions disponibles de chaque côté. Lorsque `partial` vaut vrai, zéro indique qu’aucun titre commun n’a été identifié dans les extraits fournis. Des positions non publiées ou des libellés différents peuvent masquer d’autres recoupements.
