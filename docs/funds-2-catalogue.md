# Anatole Fonds 2.0 — registre des séries canadiennes

## Couverture du 19 décembre 2026

Le [catalogue](../apps/api/app/data/funds_directory.json) recense **62 fonds communs et 122 séries** chez 15 gestionnaires ou marques. Les 32 lignes initiales sont conservées. L’extension apporte 46 fonds et 90 séries sur la base de 88 documents officiels distincts. Deux aperçus Desjardins réunissent chacun deux catégories de parts. Les portefeuilles gérés et les ETF cotés sont décomptés séparément.

Le nombre de séries mesure la couverture documentaire. Les droits de diffusion des observations financières et la disponibilité d’un historique exploitable se vérifient séparément pour chaque série. Aucun taux, frais, actif, classement de risque, rendement ou historique n’a été repris dans le fichier d’identités. Celui-ci contient les références nécessaires à la vérification des données autorisées.

| Marque | Fonds | Séries | Ajouts | Nouveaux codes vérifiés |
| --- | ---: | ---: | ---: | --- |
| RBC | 7 | 14 | 12 | RBF269, RBF609, RBF271, RBF636, RBF270, RBF601, RBF448, RBF602, RBF477, RBF1077, RBF5477, RBF587 |
| TD | 8 | 13 | 11 | TDB162, TDB406, TDB966, TDB909, TDB164, TDB911, TDB443, TDB905, TDB952, TDB2558, TDB908 |
| CIBC | 5 | 12 | 10 | ATL8008, ATL113, ATL311, ATL8048, ATL317, ATL8087, ATL237, ATL238, ATL8011, ATL117 |
| BMO | 7 | 14 | 12 | BMO70144, BMO95144, BMO70160, BMO95160, BMO70142, BMO95142, BMO70146, BMO95146, BMO70725, BMO95725, BMO70700, BMO95700 |
| Scotia | 5 | 10 | 8 | BNS384, BNS584, BNS372, BNS572, BNS385, BNS585, BNS357, BNS557 |
| Banque Nationale | 4 | 8 | 6 | NBC302, NBC5402, NBC840, NBC440, NBC867, NBC767 |
| Desjardins | 3 | 6 | 4 | DJT02104, DJT02404, DJT02106, DJT02406 |
| Manuvie | 3 | 7 | 5 | MMF4522, MMF4622, MMF4529, MMF4629, MMF9579 |
| Fidelity | 5 | 10 | 8 | FID229, FID635, FID233, FID633, FID226, FID626, FID7615, FID7618 |
| Mackenzie | 4 | 6 | 4 | MFC027, MFC2823, MFC1531, MFC1551 |
| Dynamic | 1 | 2 | 0 | — |
| CI | 7 | 14 | 10 | CIG837, CIG726, CIG649, CIG472, CIG11118, CIG11018, CIG624, CIG129, CIG70159, CIG80159 |
| Russell | 1 | 2 | 0 | — |
| Franklin Templeton | 1 | 2 | 0 | — |
| AGF | 1 | 2 | 0 | — |
| **Total** | **62** | **122** | **90** | |

Les groupes de recherche comprennent 41 séries d’actions canadiennes, 24 de revenu fixe, 19 de marché monétaire, 13 d’actions mondiales, 11 équilibrées, 9 d’actions internationales et 5 d’actions américaines. Ils décrivent le mandat des produits et ne constituent pas une classification réglementaire. La sélection couvre 119 séries en CAD et 3 en USD sur des fonds canadiens. Elle ne prétend pas couvrir le marché entier.

## Sources et décisions d’identification

Chaque fiche de référence conserve le nom officiel, la marque, la catégorie de parts, le code, la devise, la catégorie de recherche, la référence du document et sa date. `as_of` désigne la date imprimée sur l’aperçu, ou la date de référence du profil consulté. La valeur liquidative, les rendements, les positions et l’actif ont leurs propres dates. Les gestionnaires peuvent remplacer les PDF à la même adresse.

- **RBC.** Aperçus du 30 juin 2026. Le document [RBF587](https://funds.rbcgam.com/pdf/fund-facts/funds/rbf587_e.pdf) distingue deux codes de souscription et précise que les rendements sont exprimés en USD. Seul le code USD a été retenu. Pour [RBF477](https://funds.rbcgam.com/pdf/fund-facts/funds/rbf477_e.pdf) et [RBF1077](https://funds.rbcgam.com/pdf/fund-facts/funds/rbf1077_e.pdf), ce sont les codes CAD qui correspondent aux rendements du document.
- **TD.** Aperçus du 23 juillet 2026. Les documents [TDB952](https://www.td.com/content/dam/tdam/ca/en/pdf/tdb902e-en.pdf) et [TDB2558](https://www.td.com/content/dam/tdam/ca/en/pdf/tdb439e-en.pdf) affichent respectivement les séries e et F en USD. Leurs noms de fichiers reprennent les variantes CAD TDB902 et TDB439. Les chiffres de ces documents sont explicitement exprimés en USD. La devise ne se déduit jamais du fichier ou du pays où le fonds investit.
- **BMO.** Aperçus du 26 mai 2026. [BMO70144](https://fundfacts.bmo.com/RetailEnglish/BMO_Canadian_Equity_ETF_Fund-EN-Series_A.pdf) et [BMO95144](https://fundfacts.bmo.com/RetailEnglish/BMO_Canadian_Equity_ETF_Fund-EN-Series_F.pdf) sont des parts de fonds communs investies en ETF. Le mot « ETF » dans le nom ne transforme pas un code de fonds en symbole boursier.
- **Scotia.** Aperçus du 11 juin 2026. Les séries A et F sont identifiées séparément, par exemple [BNS372](https://www.scotiafunds.com/content/dam/scotiafunds/documents/fund-facts/scotia_canadian_growth_a_en.pdf) et [BNS572](https://www.scotiafunds.com/content/dam/scotiafunds/documents/fund-facts/scotia_canadian_growth_f_en.pdf).
- **CIBC.** Aperçus du 18 juin 2026. Les catégories A, F et F-Premium d’un même fonds ont chacune leur identifiant, dont [ATL8008](https://www.cibcassetmanagement.com/email/fund-facts/pdf/atl-8008-en.pdf), [ATL113](https://www.cibcassetmanagement.com/email/fund-facts/pdf/atl-113-en.pdf) et [ATL311](https://www.cibcassetmanagement.com/email/fund-facts/pdf/atl-311-en.pdf).
- **Banque Nationale.** Aperçus du 14 mai 2026. Les codes de l’option à frais initiaux ont été retenus pour [NBC5402](https://www.nbinvestments.ca/content/dam/bni/en/fund/regulatory/fund-facts/NBC5402-T5-fund-facts.pdf) et [NBC440](https://www.nbinvestments.ca/content/dam/bni/en/fund/regulatory/fund-facts/NBC440-Advisor-fund-facts.pdf). Un autre mode de frais de la même série n’est pas compté comme une nouvelle série.
- **Desjardins.** Aperçus du 12 novembre 2026. Les catégories A et K du [portefeuille Growth](https://www.desjardinsfunds.com/information/02104_adf_a_en.pdf) et du [portefeuille Aggressive](https://www.desjardinsfunds.com/information/02106_adf_a_en.pdf) ont chacune leur propre code et peuvent avoir des dates de lancement différentes. L’historique A ne doit jamais compléter la série K.
- **Manuvie.** Aperçus du 22 mai et du 10 septembre 2026. Choix des codes ordinaires ou à frais initiaux indiqués par le gestionnaire. La série C réservée à certains transferts est écartée. Exemples de documents hébergés pour Manuvie par FundExpress, [MMF4529](https://fundexpressweb.dfsco.com/manulife/files/Library/MK5456E.pdf) et [MMF4622](https://fundexpressweb.dfsco.com/manulife/files/Library/MK5652E.pdf).
- **Fidelity.** Aperçus des 24 avril et 9 novembre 2026. Les numéros CAD de série ont été contrôlés avec leur préfixe FID dans le [répertoire de codes CANNEX](https://www.cannex.com/public/fp030ie.html). Les catégories de société et les fonds sous-jacents sont des produits distincts.
- **Mackenzie.** Profils d’octobre 2026. Lecture de la colonne CAD FE. Les zéros initiaux du code officiel sont conservés, notamment MFC027. Les anciennes options à frais différés ne sont pas ajoutées en tant que séries supplémentaires.
- **CI.** Aperçus du 24 juillet 2026 et profils du 31 août, du 30 septembre, du 30 octobre et du 30 novembre 2026. Les codes ont été confrontés au répertoire « Fund codes » de CI. Les deux anciennes références Invesco restent sous CI AIMvest. Aucun historique n’est transféré entre deux séries dont les observations n’ont pas les mêmes dates.

## Diffusion et actualisation

Les références officielles détaillées, série par série, sont consignées dans le [registre source](../apps/api/app/data/funds_directory.json). Les notes [banques et assurance](funds-banks-sources.md) et [autres gestionnaires](funds-independent-sources.md) documentent les critères de réutilisation du pilote. Les documents publics consultés ne démontrent aucune autorisation générale de publication commerciale de leurs tableaux ou d’interrogation automatisée des sites.

Le droit d’afficher un lien direct mérite aussi une vérification distincte. Les conditions de Fidelity et de Mackenzie prévoient une autorisation écrite. Les conditions de CI limitent les liens à la page d’accueil. Les références de conformité sont indiquées ci-dessous sous forme de texte.

- `www.fidelity.ca/en/legal/`, rubrique « Copyright policy, linking policy and trademarks ».
- `www.mackenzieinvestments.com/en/legal-and-privacy/legal-disclaimers`, rubrique relative aux droits de propriété intellectuelle.
- `www.cifinancial.com/ci-gam/ca/en/legal/terms-of-use.html`, rubrique relative aux liens.

Pour appliquer une mise à jour chiffrée, vérifier d’abord les droits de stockage, d’affichage, de redistribution et de calcul. Vérifier la devise des rendements, les modalités de distribution, les dates des observations et la continuité de la série avant d’utiliser [l’import incrémental](../scripts/update_fund_series.py). La pagination et la recherche exploitent les données locales. La consultation du catalogue n’appelle aucun gestionnaire.

## Contrôle reproductible

Depuis la racine du projet, exécuter `python -m pytest apps/api/tests/test_funds_directory.py -q`. Les tests inspectent toutes les pages, vérifient l’unicité des codes et des identités, les devises, les références communes à plusieurs séries, les zéros initiaux et la séparation des 172 ETF historiques et des trois ETF Wealthsimple. Ils n’exigent aucune connexion à une base de production.
