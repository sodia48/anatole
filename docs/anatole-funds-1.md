# Anatole Fonds 1.0

L’entrée **Fonds / Funds** réutilise `/etf` et les fiches `/etf/[ticker]`. Le type de produit, les filtres, le code analysé et la sélection du comparateur sont encodés dans le lien. Les hypothèses du simulateur de frais et les seuils d’alerte personnels restent dans le navigateur.

## Couverture au 19 décembre 2026

Le répertoire public comprend les 172 ETF existants et [32 séries CAD de 16 fonds communs](../apps/api/app/data/funds_directory.json). Il s’agit d’une sélection de documents vérifiés. Deux séries d’un même fonds restent deux placements distincts. Les noms officiels et les codes de série restent inchangés en français et en anglais.

| Gestionnaire ou marque | Codes des séries |
| --- | --- |
| RBC | RBF266, RBF607 |
| TD | TDB900, TDB437 |
| BMO | BMO70703, BMO95703 |
| Scotia | BNS386, BNS586 |
| CIBC | ATL500, ATL279 |
| Desjardins | DJT00068, DJT03868 |
| Fidelity | FID265, FID665 |
| Mackenzie | MFC2946, MFC4153 |
| Dynamique / Dynamic | DYN1040, DYN1840 |
| Manuvie | MMF4539, MMF4639 |
| CI | CIG11112, CIG11012 |
| CI AIMvest, anciennement Invesco Canada | AIM1553, AIM1557 |
| Russell | FRC501, FRC502 |
| Banque Nationale | NBC815, NBC715 |
| Franklin Templeton | TML202, TML232 |
| AGF | AGF799, AGF185 |

Les deux produits CI représentent quatre séries sous une seule marque actuelle. [CI confirme le changement de nom et la continuité des codes AIM](https://www.cifinancial.com/ci-gam/ca/en/newsroom/press-releases/ci-global-asset-management-announces-name-changes-for-37-former-invesco-mutual-funds-and-etfs.html). L’alias Invesco permet de les retrouver. Le filtre de catégorie couvre sept groupes de fonds communs, dont 20 séries d’actions canadiennes et deux séries dans chacun des six autres groupes.

### Deux niveaux de disponibilité

- **Dans la PR publique** figurent les identités, catégories, codes, liens et dates des documents. Les sources sont consignées dans les registres [banques et assurance](funds-banks-sources.md) et [autres gestionnaires](funds-independent-sources.md). Les frais et rendements des fonds communs restent N/D sans fichier dont la diffusion a été autorisée. Les liens officiels et la comparaison des identités et des séries restent accessibles. Un filtre chiffré exclut les valeurs absentes.
- **Vérification locale** sur un jeu documentaire hors Git. Sur 32 séries, 32 ont un RFG, un actif, un minimum, des conditions, des rendements publiés et des positions au moins partielles. 30 ont des frais de gestion distincts, 30 une classification de risque, 30 une fréquence de distribution, 26 une répartition sectorielle, 24 un indice, 24 une seule VL datée et 12 une répartition géographique. Aucune série ne dispose encore d’une courbe historique de VL assez longue pour estimer son risque. Les cinq rendements calendaires par série ne servent jamais à fabriquer des VL. Les droits de collecte automatisée et de redistribution des données financières des gestionnaires restent à confirmer source par source.
- **ETF** conserve les services existants de cotations, d’historique et de composition. La carte peut évoluer en séance avec un délai. La fiche de recherche prend les clôtures dans la devise de cotation. La fréquence de rafraîchissement du cache n’est pas une garantie de fraîcheur du marché.

## Parcours et conventions

| Outil web | Fonctionnement et limites |
| --- | --- |
| Vue d’ensemble et gestionnaires | Trois filtres de type, carte ETF et fournisseurs. Les anciennes fiches ETF conservent leurs actions. |
| Screener | Recherche, catégorie, gestionnaire, devise, risque, RFG maximal, tri et pagination de 12 entrées. |
| Comparateur | Cinq codes distincts au plus. Périodes de 1, 3 ou 5 ans. Les variations de clôtures ETF et les rendements nets publiés des fonds communs occupent des lignes différentes. Le calcul des ETF utilise deux dates communes. Les rendements de fonds communs exigent la même devise et la même date de fin pour le même horizon. |
| Analyse | Historique de clôture ou de VL, rendement, conditions, RFG, composition, secteurs, régions, distributions, séries apparentées et référence par code. La volatilité, Sharpe, Sortino, alpha, bêta, le repli maximal, la corrélation, la covariance et le chevauchement suivent la [méthode et ses tests](funds-metrics.md). Une composition partielle reste partielle. |
| Simulation | Le capital initial croît chaque année au taux brut choisi, puis le RFG hypothétique est appliqué une fois. Aucun prélèvement supplémentaire sur les rendements nets publiés. |
| Assistant et alertes | L’assistant distingue le contexte d’une série de celui d’un titre coté. Les réponses sur les séries proviennent du répertoire local. Les alertes de valeur et de RFG se réévaluent à l’ouverture de la fiche web sur cet appareil. Pas d’envoi en arrière-plan. |

L’application native conserve sa carte ETF, ajoute les types de fonds, la recherche paginée, les fiches de série et la comparaison. Le simulateur, les seuils locaux et la référence personnalisée sont proposés sur le web mobile et ordinateur. Pour le Portefeuille, Conseil et Institutions, conserver la clé composée du type, du code et de la devise. Les codes de fonds communs ne sont jamais convertis en tickers boursiers ou en CUSIP. Aucun portefeuille, compte, dépôt 13F ou consentement existant n’est modifié.

## Actualisation des séries

La consultation ne lance aucune collecte auprès des gestionnaires. Les ETF conservent leur cache existant. Les services de recherche utilisent trois routes sous `/api/v1/discovery/funds` avec le répertoire paginé, `/compare?selected=XIC,XIU` et `/{code}/analysis`. Les requêtes lourdes ne partent qu’en comparaison ou en analyse. Next.js réutilise les résultats du répertoire pendant 60 secondes et ceux des analyses pendant 120 secondes.

Après vérification contractuelle, l’exploitant peut fournir les seules séries autorisées. Utiliser un répertoire privé, en dehors des fichiers publics et de Git. Le chemin absolu `FUNDS_APPROVED_FILE` sur le serveur API désigne le lot complet. Le delta doit respecter le [schéma Series](../apps/api/app/services/funds.py), y compris les identifiants, les dates d’observation et les unités. Fournir des rendements totaux nets avec distributions réinvesties, annualisés au-delà d’un an. Les taux et les pondérations utilisent des points de pourcentage. Les montants sont dans la devise de la série.

```sh
python scripts/update_fund_series.py --source funds.private.delta.json --target funds.private.json
```

Un seul rédacteur doit mettre à jour le fichier. À chaque publication autorisée, traiter les nouvelles VL après valorisation et les documents de frais ou de composition à leur propre date. Le service vérifie le fichier local au plus une fois toutes les cinq minutes lors des requêtes. Le dernier lot valide reste disponible lors d’une erreur de lecture. Une nouvelle version acceptée reprend les points antérieurs. Un retrait de licence exige aussi le retrait des valeurs concernées du lot complet et la purge des caches. Aucun robot de collecte ni nouvel hébergement n’est activé.

## Mesures locales

Les mesures du 19 décembre 2026 reposent sur FastAPI TestClient, avec le lot documentaire privé de 32 séries en mémoire. Chaque série de mesures comprend deux requêtes de chauffe exclues puis 30 lectures séquentielles. Le p95 est la 29e valeur triée. Il inclut la sérialisation et le coût du client de test. Ces résultats locaux ne mesurent ni le réseau utilisateur ni les performances de production.

| Lecture | Médiane | p95 | Octets du corps |
| --- | ---: | ---: | ---: |
| Première page, 12 résultats sur 204 | 22,31 ms | 45,91 ms | 6 856 |
| Analyse RBF266 avec RBF607 | 32,43 ms | 74,58 ms | 2 767 |
| Comparaison des deux séries sur trois ans | 38,68 ms | 76,55 ms | 1 664 |

Les deux séries RBC ont renvoyé un rendement comparable et six positions communes sur l’extrait daté. Un contrôle indépendant sur XIC et XIU a renvoyé HTTP 200 avec 252 clôtures pour XIC et des bornes communes du 18 décembre 2025 au 18 décembre 2026. Volatilité et bêta calculables, Sharpe calculable avec une hypothèse explicite de 2 % par an. Le chevauchement ETF est resté indisponible. Aucun taux sans risque implicite.

Le JavaScript du build local passe de 2 204 874 à 2 208 023 octets, soit +3 149 octets. Marge de 1 754 octets sous le plafond inchangé de 2 209 777. Les graphiques SVG et le comparateur sont calculés côté serveur. Les formulaires locaux, les interactions et la carte ETF utilisent React côté client.

## Vérification visuelle

Captures locales du répertoire public, sans les chiffres du pilote. Les éventuelles cotations de la carte illustrent l’interface de test. Les tests mobile web utilisent des profils de navigateurs émulés.

[Ordinateur](validation/funds-1/bureau.png) · [iPhone](validation/funds-1/iphone.png) · [Pixel](validation/funds-1/pixel.png) · [Comparateur](validation/funds-1/comparison.png)
