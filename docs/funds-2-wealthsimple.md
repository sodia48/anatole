# Fonds 2.0 — Wealthsimple

## Trois FNB cotés en dollars canadiens

Le [communiqué de Placements Mackenzie du 14 décembre 2026](https://www.mackenzieinvestments.com/en/media-centre/press-releases/_2026/2026-dec-14-mackenzie-investments-announces-december-2026-quarte?userRole=advisor) confirme les trois identités, les places de cotation, la devise et les distributions annoncées. Wealthsimple est la marque de recherche. Le répertoire passe de 172 à 175 FNB.

Le 19 décembre 2026, le service local d’historique a demandé un an de clôtures à Yahoo Finance en devise native, sans conversion. Chaque symbole a fourni une série en CAD. Ces résultats décrivent la disponibilité constatée ce jour-là.

| Fiche officielle | Place | Symbole chez le fournisseur | Clôtures reçues | Première date | Dernière date |
| --- | --- | --- | ---: | --- | --- |
| [WSRI](https://www.wealthsimple.com/en-ca/quote/tsx/wsri) | TSX | [WSRI.TO](https://finance.yahoo.com/quote/WSRI.TO/history/) | 252 | 2025-12-18 | 2026-12-18 |
| [WSRD](https://www.wealthsimple.com/en-ca/quote/tsx/wsrd) | TSX | [WSRD.TO](https://finance.yahoo.com/quote/WSRD.TO/history/) | 252 | 2025-12-18 | 2026-12-18 |
| [WSHR](https://www.wealthsimple.com/en-ca/quote/neo/wshr) | Cboe Canada | [WSHR.NE](https://finance.yahoo.com/quote/WSHR.NE/history/) | 251 | 2025-12-18 | 2026-12-17 |

La recherche affiche Cboe Canada pour WSHR. La carte, l’historique et la composition utilisent le suffixe NEO `.NE` de Yahoo pour ce titre. Les clôtures ne comprennent pas le réinvestissement des distributions. L’existence d’un historique ne prouve pas la disponibilité des positions détaillées.

Contrôle HTTP local de l’API FastAPI avec les historiques réels du fournisseur. Le filtre `/api/v1/discovery/funds?q=Wealthsimple` a renvoyé les trois FNB et `/api/v1/discovery/funds/managed` les trois services gérés, tous deux avec HTTP 200. La comparaison `/api/v1/discovery/funds/compare?selected=WSRI,WSRD,WSHR&window=1y` a également renvoyé HTTP 200, avec 251 dates de clôture communes en CAD du 18 décembre 2025 au 17 décembre 2026. Le dernier jour observé uniquement pour WSRI et WSRD a donc été exclu de la comparaison.

## Portefeuilles gérés

Le [répertoire distinct](../apps/api/app/data/wealthsimple_managed.json) présente les mandats [Classique](https://help.wealthsimple.com/hc/fr-ca/articles/35584545350555-Ouvrir-un-portefeuille-Classique), [socialement responsable](https://help.wealthsimple.com/hc/en-ca/articles/360058461173-Socially-Responsible-Investing) et [Halal](https://help.wealthsimple.com/hc/fr-ca/articles/360058456273-Placements-halal). Chaque mandat peut couvrir plusieurs [profils de risque](https://help.wealthsimple.com/hc/fr-ca/articles/360059844573-Envisager-les-risques-et-les-d%C3%A9lais-en-mati%C3%A8re-de-placements). Aucune attribution de symbole, de code Fundserv, de valeur liquidative ou de rendement unique au service. Ces mandats sont exclus du décompte des FNB et des séries de fonds communs.

Les [frais de gestion du service](https://www.wealthsimple.com/en-ca/legal/fees/invest) dépendent du statut et du conseil choisi. Le [RFG indicatif des instruments sous-jacents](https://help.wealthsimple.com/hc/fr-ca/articles/360056584334-Ratio-des-frais-de-gestion-RFG-pour-les-comptes-g%C3%A9r%C3%A9s) reflète leur poids dans le portefeuille. Additionner à ce RFG les frais des FNB qui le composent créerait un double comptage. La performance d’un FNB isolé ne représente pas celle du compte géré.

Les [conditions d’utilisation de Wealthsimple, article 7](https://www.wealthsimple.com/en-ca/legal/terms) restreignent la copie, la collecte automatisée et la redistribution. Les fiches fournissent des repères de lecture et des liens vers les barèmes à vérifier au moment de la consultation. Aucun tableau tarifaire, portefeuille détaillé ou flux de cotations de Wealthsimple n’est reproduit. Les références ont été vérifiées le 19 décembre 2026. Les éventuels droits de diffusion de nouvelles données devront être confirmés séparément.

## Vérification locale

Dans l’application native, ouvrir **Fonds → Tous → Wealthsimple · Portefeuilles gérés**. Les fiches chargent leurs données à l’ouverture. Le comparateur des titres propose neuf horizons et transmet la sélection et la période au simulateur du site web.

Les tests de [catalogue](../apps/api/tests/test_etf_catalog.py) et de [carte](../apps/api/tests/test_etf_service_snapshot.py) contrôlent le routage, l’appariement des cotations hors ordre, les liens bilingues et la séparation des portefeuilles gérés. Les valeurs simulées des tests ne sont jamais chargées dans le répertoire public.
