# Anatole Fonds • diffusion des données au 19 décembre 2026

[PR #208](https://github.com/sodia48/anatole/pull/208) • [Inventaire à la révision 4253d7e](https://github.com/sodia48/anatole/blob/4253d7e6a384de2473eda4338459c163b65da5c9/docs/funds-2-catalogue.md)

## Décision de diffusion

Le répertoire contient 122 séries de 62 fonds, 175 FNB et trois mandats gérés Wealthsimple hors du comparateur des titres. Aucun lot chiffré de fonds communs n’est activé par défaut. Aucune base de réutilisation n'a été établie pour extraire et rediffuser à cette échelle les RFG, frais de gestion et risques depuis les sources examinées.

Les guides sur le droit d’auteur distinguent les [faits et leur présentation protégée](https://ised-isde.canada.ca/site/office-propriete-intellectuelle-canada/fr/guide-droit-dauteur). Cette revue porte sur les canaux de collecte, les conditions d’utilisation affichées et les droits documentés dans le projet. Elle ne tranche pas le statut juridique de chaque fait isolé. Les conditions d’un gestionnaire ne régissent pas nécessairement les documents hébergés chez un tiers.

| Marque | Séries | Point à lever avant une diffusion dans Anatole |
|---|---:|---|
| RBC | 14 | [Conditions RBC](https://www.rbc.com/legal/) • accord pour extraction et réutilisation publique ou commerciale |
| TD | 13 | [Conditions TD](https://www.td.com/ca/en/about-td/customer-care/legal-notices-and-disclaimers) • accord écrit, collecte automatisée et liens profonds à clarifier |
| BMO | 14 | [Conditions BMO](https://www.bmo.com/en-ca/main/personal/legal/) • confirmer les droits sur la source précise et sur l’usage des noms de produits |
| Scotia | 10 | [1832](https://www.scotiafunds.com/en/home/legal-and-regulatory/1832-asset-management-lp-legal-disclosures.html) • limites de l’usage personnel et non commercial |
| CIBC | 12 | [Conditions CIBC](https://www.cibc.com/fr/legal/agreements/terms-of-use-cibc.html) • accord écrit pour publication et réutilisation |
| Desjardins | 6 | [Mentions légales](https://www.desjardins.com/en/terms-use-legal-notes/jurisdiction.html) • stockage, attribution et conditions commerciales |
| Banque Nationale | 8 | [Conditions BNC](https://www.nbc.ca/terms-of-use.html) • consentement écrit pour usage dépassant le cadre personnel |
| Manuvie | 7 | [Manulife Investment Management](https://www.manulifeim.com/retail/ca/en/legal) • vérifier séparément l’hébergeur des fiches et les liens autorisés |
| Fidelity | 10 | Référence seule. Vérifier accord écrit de diffusion et de lien auprès du gestionnaire, rubrique `fidelity.ca/en/legal/` |
| Mackenzie | 6 | Référence seule. Vérifier l’autorisation de reproduction et les liens, rubrique `mackenzieinvestments.com/en/legal-and-privacy/legal-disclaimers` |
| CI | 14 | Référence seule. Vérifier l’autorisation de constituer une base et de redistribuer, rubrique `cifinancial.com/ci-gam/ca/en/legal/terms-of-use.html` |
| Dynamique | 2 | [Conditions](https://dynamic.ca/en/regulatory/statutory-documents-applications-and-forms/legal.html) • usage personnel non commercial |
| Russell | 2 | [Conditions](https://russellinvestments.com/content/ri/ca/en/legal.html) • autorisation écrite de reproduction et de distribution |
| Franklin Templeton | 2 | [Conditions](https://www.franklintempleton.ca/en-ca/terms-of-use) • limites de l’usage personnel non commercial |
| AGF | 2 | [Conditions](https://www.agf.com/ca/en/terms-of-use/index.jsp) • autorisation de copie et diffusion à confirmer |

[Wealthsimple](https://www.wealthsimple.com/en-ca/legal/terms) • les mandats gérés ont des conditions et des renvois vers les sources. Le barème du service et le RFG des fonds sous-jacents sont distincts. Aucune licence supplémentaire de reprise de chiffres ou d’historiques n’a été trouvée.

## Accès au document depuis les vues Fonds

Sur le web et dans l’application, 92 séries disposent d’un lien vers l’une des 90 références HTTPS distinctes du catalogue. Deux documents Desjardins sont communs à plusieurs séries. Pour les 30 autres, la fiche indique où rechercher le code chez Fidelity, Mackenzie ou CI. La référence n’accorde aucun droit de rediffusion. Vérifier les conditions du gestionnaire avant d’ajouter ou de modifier un lien.

| Champ | Preuve demandée à la source autorisée | Utilisation |
|---|---|---|
| Ratio des frais de gestion (RFG) | Aperçu du fonds ou rapport de la série exacte, exercice clos, pourcentage et mention des exonérations éventuelles | Conserver la période et les hypothèses du simulateur. Ne jamais soustraire le ratio des rendements publiés déjà nets. |
| Frais de gestion | Document courant de la série et de l’option de souscription, assiette et taux applicables | Distinguer le tarif de gestion, les honoraires de conseil éventuels et les frais déjà inclus dans le RFG. Ne pas cumuler les mêmes frais. |
| Risque | Classification publiée dans l’Aperçu du fonds concerné, date et échelle du gestionnaire | Conserver le libellé d’origine. Ne pas substituer une volatilité calculée, ni transposer une classification voisine à une autre série. |

L’activation exige une autorisation qui couvre ces usages, la correspondance du code, de la série et de la devise, puis la validation du lot via [l’import existant](../scripts/update_fund_series.py). Conserver une valeur absente si le champ ne s’applique pas ou n’est pas vérifiable. Suspendre la diffusion si les droits cessent.

## Ce que l’interface peut réellement afficher

- Le catalogue public inclut l’identité, le gestionnaire, le code et la série, la devise, la catégorie et la référence documentaire. Les chiffres des 122 séries restent N/D par défaut.
- Le pilote local hors dépôt comporte 32 RFG, 30 observations de frais distincts et 30 classifications de risque sur 32 séries. Il contient 24 VL ponctuelles. Aucun historique quotidien de VL ne peut en être déduit. Aucun de ces chiffres n’a été transféré à Render.
- Les clôtures de FNB, quand le fournisseur les renvoie, alimentent la simulation de capital hors distributions. Les rendements annuels des fonds communs exigent une source chiffrée admissible. Aucun RFG n’est soustrait d’un rendement déjà net.

## Voie de licence à étudier

Le [service de distribution des ACVM](https://www.autorites-valeurs-mobilieres.ca/systemes-nationaux/services-de-distribution-de-donnees/) permet de négocier une licence commerciale sur les dépôts SEDAR+. Les [conditions de l’accès public](https://www.securities-administrators.ca/wp-content/uploads/2023/02/SEDARConditions_dutilisation.pdf#page=2) limitent l’extraction automatisée et la redistribution. L’accès public ne donne donc pas à lui seul la preuve attendue.

À confirmer par écrit avant activation, pour chaque série et chaque usage envisagé, la disponibilité des Aperçus du fonds, le rattachement des codes et devises, les dates de référence, les trois indicateurs, leur extraction, le stockage historique, les calculs dérivés, les droits web et mobile, les liens, les mentions obligatoires et le prix. Aucune souscription ni demande commerciale n’a été engagée.
