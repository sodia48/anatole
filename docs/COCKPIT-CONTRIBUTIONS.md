# Cockpit · lecture des contributions

Dans `/cockpit` et l’écran Marchés mobile, une contribution de +0,21 % représente +0,21 point de pourcentage du rendement du panier indicatif. La variation du secteur est affichée séparément. Les poids, variations et contributions affichent au plus deux décimales. Les mouvements inférieurs à 0,005 point en valeur absolue conservent leur signe avec la mention « <0,01 % ». Le zéro et les valeurs indisponibles restent neutres. Les nombres de titres restent des entiers. Une ligne signale d’abord les séances mixtes et le nombre de cotations reprises, puis la couverture partielle et les poids indisponibles si ces limites coexistent. L’unité des contributions est précisée au survol et pour les lecteurs d’écran. Les métadonnées de calcul et de provenance restent disponibles dans l’API.

L’API déduplique les symboles et calcule le numérateur d’un secteur avec la somme des produits de chaque poids publié positif et de sa variation observée. Elle divise ce numérateur par le poids du secteur pour sa variation et par le poids total retenu pour sa contribution. La variation du panier additionne les contributions avant arrondi. Les clients s’en tiennent au formatage.

| Cas synthétique | Résultat |
|---|---|
| Poids 33,2 et hausse de 0,60 % sur 100 | +0,1992 pt |
| Poids 3,3 et hausse de 0,87 % sur 100 | +0,02871 pt |
| Poids 33,2 et hausse de 0,60 % sur 80 | +0,249 pt |
| Finance 75 reprise à +2 %, énergie 25 récente à −0,4 % | +1,5 et −0,1 pt, panier +1,4 % |
| Dernière séance isolée | 25 de poids, variation renormalisée −0,4 % |

Les dates sont celles des observations en heure de Toronto. Elles ne certifient ni un marché ouvert ni la fraîcheur d’une transaction. Une clôture conservée est datée. Le code distingue les tâches de cotation terminées, les réponses exploitables, les reprises de cache ou de relevé précédent et les valeurs absentes. Il n’élargit pas les requêtes fournisseur.

Les poids publiés nuls et les poids inconnus sont comptés séparément. Ils restent hors calcul pondéré. Si aucun poids n’est utilisable, le champ numérique historique contient une moyenne simple annoncée, sans contribution certifiée. Un ancien instantané sans le nouveau champ affiche N/D. Une date inconnue de composition ne doit pas être confondue avec la date de l’observation.

Rejouer `apps/api/tests/test_cockpit_contributions.py` hors réseau, puis les tests web et les tests mobiles `CriticalScreens` et `MarketHeatmap`. Sur les deux langues tester un panier à séances mixtes et un panier comportant un poids nul et un inconnu. Vérifier la lisibilité de chaque ligne sans recouvrement des actions mobiles. Refaire la mesure du budget sur toute combinaison ultérieure de branches.
