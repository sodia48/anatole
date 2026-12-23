# Taux et courbes 3.0

Les vues sont accessibles depuis `/taux-obligations/marches?view=curve`, `heatmap`, `international`, `real`, `decisions`, `spreads` ou `funds`. Les chemins de l’API ci-dessous sont relatifs à `/api/v1/fixed-income`. Les contrats `/canada/curve` et `/canada/history` de la 2.1 sont inchangés.

## Vérification locale des fournisseurs publics

Le 20 décembre 2026 (UTC), appels réels depuis le service Python local, sans clé ni collecte de données personnelles. Durées d’une exécution séquentielle, caches partagés entre les appels. Les durées excluent la sérialisation HTTP et le rendu dans le navigateur. Elles ne mesurent pas la production.

| Route | Observations effectivement reçues | Durée |
|---|---|---|
| `/rates?zero_coupon=true` | 15 séries Valet et 1 courbe zéro-coupon à 30 ans. 2 530 dates par obligation fédérale, 2 531 par bon, 2 511 pour le zéro-coupon | 5,35 s à froid |
| `/references` | 8 séries de prêts et de taux affichés en plus des 15 séries précédentes | 0,51 s |
| `/spreads` | 7 écarts domestiques et 3 internationaux. 2 482 dates communes Canada–États-Unis | 0,64 s |
| `/international` | 2 courbes quotidiennes et 8 séries souveraines mensuelles à 10 ans | 1,62 s |
| `/decisions` | 12 décisions publiées, 8 annonces à venir. Dernière décision le 9 décembre 2026 et première date future le 27 janvier 2027 | 0,21 s |

Le paramètre `history=false` allège les réponses de taux, références et écarts. Le navigateur charge le 30 ans distinct à la demande via `/rates/zero-coupon?history=false` pour ne pas retarder le reste de la courbe.

## Séries et bases de comparaison

- [Banque du Canada, API Valet](https://www.bankofcanada.ca/valet/). Bons `TB.CDN.30D.MID`, `90D`, `180D`, `1Y` au 17 décembre. [Obligations de référence](https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/) 2, 3, 5, 7, 10 ans, long terme et rendement réel indexé au 16 décembre. Les indicateurs de tête montrent les dernières dates individuelles. La courbe animée s’appuie sur les dates communes. La convention 2.1 qualifie la courbe de plate entre −5 et +5 pb. Les passages de signe du 10 ans moins 2 ans utilisent les clôtures observées.
- [Courbe zéro-coupon](https://www.bankofcanada.ca/rates/interest-rates/bond-yield-curves/). `ZC3000YR`, taux modélisé à 30 ans, publié en décimal puis multiplié par 100. Dernière observation du 2 décembre. Publication hebdomadaire avec environ deux semaines de retard. La valeur reste séparée du rendement de référence long terme.
- [Inflation implicite](https://www.bankofcanada.ca/rates/indicators/capacity-and-inflation-pressures/expectations/). L’écart officiel nominal–réel `STATIC_ATABLE_V122544_V122553` et l’IPC annuel `STATIC_TOTALCPICHANGE` sont mensuels. Dernière période observée novembre 2026. La correction indicative par Fisher emploie le dernier IPC annuel publié. Les primes de liquidité et de risque limitent l’interprétation de l’écart comme anticipation.
- [Taux prêts](https://www.bankofcanada.ca/rates/banking-and-financial-statistics/interest-rates-for-new-and-existing-lending-by-chartered-banks/). V80691311 et V80691335 sont des taux hebdomadaires affichés au 16 décembre. Les taux mensuels de fonds avancés en octobre concernent les prêts hypothécaires résidentiels non assurés V122667781, assurés V122667775, non assurés fixes de 5 ans et plus V122667786, crédit à la consommation hors hypothèques V122667803, prêts personnels V122667804 et prêts aux entreprises V122667816. Ils ne constituent pas des offres commerciales. `CADUSD` est l’inverse de la cotation Valet `FXUSDCAD`, en dollars américains par dollar canadien.
- [U.S. Treasury](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates) et [archives](https://home.treasury.gov/interest-rates-data-csv-archive/). Courbe au pair USD au 18 décembre. Comparaison avec les références CAD, sans rendement de change ni supposition de clôtures simultanées. Au 16 décembre 2026, différentiels Canada moins États-Unis de −158, −146 et −132 pb à 2, 5 et 10 ans. L’absence de cotations provinciales secondaires comparables exclut les écarts province–Canada. Un coupon ou un taux à l’émission ne remplace jamais une cotation courante.
- OCDE (2026), [Financial markets, DF_FINMARK, IRLT](https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/CAN+USA+GBR+FRA+DEU+JPN+AUS+CHE.M.IRLT.PA.....?startPeriod=2016-10&format=csvfile), consulté le 20 décembre 2026. Huit pays couverts sur huit au terme de [dix ans](https://www.oecd.org/en/data/indicators/long-term-interest-rates.html). France jusqu’en octobre, sept autres pays jusqu’en novembre. Comparaisons mensuelles sur mois identiques uniquement. Les courbes quotidiennes multi-échéances se limitent au Canada et aux États-Unis. Les calculs dérivés sont d’Anatole.
- [Décisions monétaires](https://www.bankofcanada.ca/core-functions/monetary-policy/key-interest-rate/). Le tableau officiel fait foi pour les hausses, baisses et maintiens. Le taux journalier V39079 peut entrer en vigueur après l’annonce. Les liens de communiqués et de rapports proviennent du calendrier lorsqu’ils y figurent. La réaction mesure l’écart entre la clôture du jour et la précédente, sans attribution causale. Aucun maintien déduit d’une séance inchangée.

Les séries sont actualisées à la demande via le cache partagé, avec requêtes mutualisées, délai maximal par source et conservation des valeurs précédentes en cas d’échec. Les comparaisons périodiques utilisent la dernière valeur publiée au plus tard à la borne calendaire, à six jours près. Les écarts quotidiens exigent la même date. Le rang centile donne la part des observations inférieures ou égales à la dernière valeur. Un cache de secours périmé est signalé comme tel.

## FNB obligataires, périmètre des fonctionnalités 14 et 51

Les dix identités ciblées sont vérifiées avec liens vers leurs fiches respectives dans `eco-funds.mjs`. iShares XBB, XSB, XLB, XCB, XGB, Vanguard VAB, VSB et BMO ZAG, ZFL, ZCS. Le code [ZCS](https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20Short%20Corporate%20Bond%20Index%20ETF_Factsheet_EN_ZCS.pdf) désigne le court terme de sociétés. [ZSB](https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20Short-Term%20Bond%20Index%20ETF_Factsheet_EN_ZSB.pdf) contient plusieurs segments. Les 175 identités du répertoire initial sont préservées.

Pour un maximum de cinq titres sélectionnés, les prix CAD proviennent du service historique ETF existant. Les clôtures communes avec l’obligation choisie servent à comparer les variations de cours hors distributions et les replis maximaux. Au moins 30 variations sont nécessaires pour la volatilité annualisée sur 252 séances, la corrélation et la pente historique des variations de cours en % par point de taux. Ce coefficient est distinct de la duration. Les cours absents, devises inconnues ou symboles incompatibles sont exclus.

Les fiches de gestionnaires ne sont pas importées automatiquement en l’absence de flux approuvé pour ces caractéristiques. La comparaison du rendement à l’échéance, du taux de distribution, du RFG, de la duration, de l’échéance, des pondérations et de la qualité de crédit repose sur des saisies datées, explicitement manuelles et locales à l’onglet. L’estimation de choc parallèle par duration est une approximation linéaire. Aucun frais n’est redéduit des cours.

## Tests dédiés

- `python -m pytest apps/api/tests/test_rates_intelligence.py apps/api/tests/test_etf_history.py apps/api/tests/test_etf_catalog.py -q` a réussi les 30 tests.
- `node --test apps/web/tests/fi-curves.test.mjs apps/web/tests/eco-funds.test.mjs` a réussi les huit tests.
- `tests/e2e/economic-rates.spec.ts` exerce quatre parcours avec fixtures contrôlées, y compris la navigation clavier, le CSV et la simulation de duration. Ces fixtures sont réservées aux tests.
