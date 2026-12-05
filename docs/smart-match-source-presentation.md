# Smart Match — sources et cartes, 5 décembre 2026

PR #203, conservée en brouillon. Aucune fusion ni modification de production.

## Présentation

| Avant | Après |
|---|---|
| Identifiants techniques et statuts sur une ligne | Compteurs de sources actuelles vérifiées, indisponibles et périmées |
| Dates de collecte seules | Dernière collecte réussie distincte de la dernière tentative, lien officiel par source |
| Rechargement pouvant vider les cartes | Dernières cartes conservées pendant la requête et en cas d’échec ; filtres et sélection préservés |
| Identité en texte simple | Monogramme textuel et nom de l’institution, sans téléchargement de logos |
| Estimations des comptes/cartes/CPG cachées | Estimations visibles, raisons de sélection, limites et conditions détaillées repliables |
| Message technique API | Message utilisateur distinguant service indisponible, prévisualisation non équipée et sources indisponibles |

« Actuelle » décrit la collecte récente d’une page officielle mise en cache, jamais un taux temps réel. Actualiser consulte le dernier état disponible ; la collecte respecte le délai de six heures et le délai de nouvelle tentative de quinze minutes après échec. Une collecte de fond conserve les dernières données ; son état figure dans le détail. Les données au-delà de vingt-quatre heures ne sont plus proposées. Le catalogue historique reste séparé et ne contribue pas aux compteurs.

Les scores et moteurs existants sont conservés. Une carte hypothécaire périmée ne peut plus revendiquer le taux actuel le plus bas. Les limites de couverture restent visibles.

## Couverture réelle

Relevé local des pages officielles le 5 décembre 2026. Ces résultats décrivent un instant de collecte, pas une disponibilité garantie.

| Catégorie | Données vérifiées | Limites |
|---|---|---|
| Comptes chèques | Tangerine : frais mensuels 0 $ ; **nouveau Simplii** : frais mensuels 0 $, opérations courantes illimitées | Simplii exclu au Québec ; frais spéciaux, découvert et promotions exclus ; taux créditeur Simplii non récupérable |
| Épargne | EQ Personal Account : taux de base 1,50 % | Bonus exclu ; frais et certaines conditions non récupérés ; pas de classement du marché |
| Cartes | Deux offres vérifiées, Tangerine et TD | Couverture limitée ; aucune rémunération de récompenses inventée |
| Hypothèques | Six offres RBC et Desjardins ; BMO interrogé | BMO indisponible au relevé du jour ; refinancement nécessite une soumission, pas une offre achat recyclée |
| Prêts et marges | Conditions Simplii conservées | Soumission personnelle ; pas de taux ou coût inventé ; exclusion Québec |
| CPG | Cinq durées EQ vérifiées | Un émetteur, pas cinq institutions concurrentes ; comparaisons à durée identique |

Sources ajoutées et vérifiées : [Simplii compte chèques](https://www.simplii.com/en/bank-accounts/no-fee-chequing.html), [admissibilité provinciale](https://www.simplii.com/en/faq.html). Le parseur exige le produit nommé et la section de frais ; une promotion ou un script seul ne suffit pas.

Pistes non activées : [Home Trust](https://www.hometrust.ca/en/deposits/rates) et [Tangerine taux](https://www.tangerine.ca/en/rates), faute de lignes de taux numériques exploitables dans les réponses HTML publiques examinées. La page Simplii des tarifs de carte ne livre pas le taux normal d’achat et date son récapitulatif de 2021 : elle n’a pas été intégrée comme nouvelle couverture de taux. Aucun pourcentage de pénalité n’est utilisé en remplacement.

## Validation

- Suite API complète : **1 016 tests réussis**, deux avertissements préexistants.
- Tests API ciblés : 19 réussis ; cache actuel, échec et dernière donnée périmée, expiration, mutualisation des requêtes, collecte de fond, métadonnées de sources, nouveau parseur et exclusion provinciale.
- Six endpoints réels via Next → FastAPI : HTTP 200, `offers`, `sources` et `source_details` cohérents (3 sources comptes, 3 hypothèques dont BMO indisponible, 2 cartes, 1 CPG, 1 prêt, 1 marge).
- Tests unitaires web : 51 réussis ; calculs et classements conservés.
- Suite E2E Smart Match : **48 réussis**, six duplications HTTP volontairement ignorées sur mobile (les routes réelles sont vérifiées sur desktop).
- Parcours E2E : comptes, hypothèques, cartes, CPG, prêts/marges ; endpoints réels et scénarios simulés distincts.
- Après l’allègement final des cartes et la correction du bouton iPhone : **21 tests ciblés réussis** sur les trois formats. Une erreur Windows d’écriture de capture a été corrigée en isolant les artefacts par test avec `testInfo.outputPath`, sans supprimer d’assertion ni de capture.
- Nouveau parcours : compteurs partiels, détail, liens et deux dates ; rafraîchissement lent puis HTTP 503 sans disparition des cartes ni des comparaisons ; reprise réussie.
- FR/EN, desktop Chromium, Pixel 7 et iPhone 14 ; contrôle de débordement horizontal.

Build final, TypeScript et lint ciblé réussis. Budget JavaScript local : **2 194 503 / 2 209 777 octets**, soit **15 274 octets (0,69 %) de marge**. La mutualisation économise 4 697 octets par rapport à la première version de ce lot (2 199 200). Le lot précédent pesait 2 186 654 octets : ce lot ajoute donc 7 849 octets. La cible de 5 % reste non atteinte ; aucun plafond modifié. Résultats GitHub à vérifier sur le commit final. Le détail des sources est chargé dans un module partagé pour éviter trois copies dans les catégories.

## Captures

Avant : [comptes réels desktop](smart-match-bank-live-desktop.png), [iPhone](smart-match-bank-live-iphone.png), [Pixel](smart-match-bank-live-pixel.png), conservées du lot précédent.

Après : [desktop](smart-match-sources-after-desktop-chromium.png), [Pixel](smart-match-sources-after-mobile-pixel-7.png), [iPhone](smart-match-sources-after-mobile-iphone-14.png). Ces captures des états partiels utilisent des fixtures explicitement nommées. Elles prouvent les états d’interface, pas la couverture bancaire réelle.

Captures avec les données réellement collectées, profil de test Ontario : [desktop](smart-match-sources-live-desktop.png), [Pixel](smart-match-sources-live-pixel.png), [iPhone](smart-match-sources-live-iphone.png). Trois comptes affichés, aucun débordement horizontal. Aucune donnée personnelle réelle.

Hypothèques : [avant](smart-match-after-desktop-chromium.png) et [après](smart-match-sources-mortgage-desktop.png), mêmes fixtures de parcours ; la ligne technique est remplacée par le résumé commun.
