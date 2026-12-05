# Smart Match — couverture réelle et parcours hypothécaires

> Mise à jour du 5 décembre 2026 : [présentation des sources et nouveau connecteur de comptes Simplii](smart-match-source-presentation.md). Les relevés ci-dessous restent datés de leur lot initial.

État au 4 décembre 2026. Livraison progressive dans la PR #203, sans fusion ni production.

## Correction prioritaire

Le repli visuel filtrait uniquement terme/type et pouvait réafficher des offres d’achat dans un refinancement. Il conserve désormais obligatoirement le projet et la province. Une absence d’offre produit un état explicite et des liens vers les prêteurs pour demander une soumission. Aucun adaptateur de refinancement validé n’est actuellement disponible.

Achat : montant demandé et mise de fonds. Renouvellement : solde existant et statut d’assurance du contrat. Refinancement : solde, capital supplémentaire, valeur du bien, autres dettes garanties, taux/type actuels, terme/amortissement restants, frais/pénalité connus ou inconnus et objectif. Le capital est dérivé du projet, jamais d’une ancienne réponse d’achat.

Le ratio inclut les autres dettes garanties. Le seuil de 80 % est un filtre indicatif, pas une approbation. Les frais sont supposés payés comptant. Le gain net compare les intérêts sur le même horizon, déduction faite des frais confirmés, uniquement sans capital supplémentaire. Aucune économie n’est annoncée si les données manquent. Source : [ACFC](https://www.canada.ca/en/financial-consumer-agency/services/mortgages/borrow-home-equity.html).

## Catégories

| Catégorie | État réel | Données / dépendance restante |
|---|---|---|
| Comptes chèques | Partiellement couverte | Connecteurs publics EQ et Tangerine ; catalogue historique conservé et repliable |
| Épargne / intérêt élevé | Partiellement couverte | Taux de base EQ collecté ; pas de classement certain avec une seule offre et des frais inconnus |
| Cartes de crédit | Partiellement couverte | Tangerine / TD : frais annuels et taux d’achat collectés ; avantages non chiffrés |
| Hypothèques achat / renouvellement | Partiellement couverte | RBC et Desjardins collectés ; conditions des produits seulement |
| Hypothèques refinancement | Partiellement couverte | Questionnaire/calculs ; aucune offre bancaire de refinancement vérifiée |
| Prêts personnels | Partiellement couverte | Produits sur soumission |
| Marges personnelles | Partiellement couverte | Parcours prêt/marge historique ; taux personnalisés non obtenus |
| Financement automobile | En attente de sources | L’assurance automobile existante n’est pas du financement |
| Prêts/marges étudiants | Partiellement couverte | Catalogue historique, admissibilité et soumission à confirmer |
| CPG | En attente de sources | Pas de courbe de taux collectée |
| CELI / REER / CELIAPP bancaires | En attente de sources | Ne pas confondre enveloppe fiscale et produit rémunéré |
| Marges hypothécaires | En attente de sources | Pas de taux personnalisé collecté |
| Assurances / fiscalité | Conservées, couverture partielle | Produits, guides et liens existants |

## Inventaire par institution

Les nombres ci-dessous comptent des fiches du catalogue statique, **pas des tarifs actuels vérifiés**. Leur date de vérification stockée est le 24 septembre 2026. Les montants peuvent être périmés. Les scores précis des fiches de plus de 30 jours sont masqués et le catalogue porte un avertissement. Le classement historique reste une orientation ; les moteurs explicables propres aux catégories restent à développer.

| Institution | Catégorie | Fiches | Indicateurs numériques présents dans le catalogue |
|---|---|---:|---|
| Beneva | auto_insurance | 1 | Aucun tarif numérique |
| CAA-Quebec | auto_insurance | 1 | Aucun tarif numérique |
| Desjardins Insurance | auto_insurance | 1 | Aucun tarif numérique |
| Intact | auto_insurance | 1 | Aucun tarif numérique |
| Sonnet | auto_insurance | 1 | Aucun tarif numérique |
| TD Insurance | auto_insurance | 1 | Aucun tarif numérique |
| belairdirect | auto_insurance | 1 | Aucun tarif numérique |
| BMO | banking | 1 | monthlyFee, minimumBalance, transactions |
| CIBC | banking | 1 | Aucun tarif numérique |
| Desjardins | banking | 1 | monthlyFee, minimumBalance, transactions |
| National Bank | banking | 1 | Aucun tarif numérique |
| RBC | banking | 1 | Aucun tarif numérique |
| Scotiabank | banking | 1 | monthlyFee, minimumBalance, transactions |
| Simplii Financial | banking | 1 | monthlyFee, minimumBalance, transactions |
| TD | banking | 1 | monthlyFee, minimumBalance, transactions |
| Tangerine | banking | 1 | monthlyFee, minimumBalance, transactions |
| American Express | credit_card | 1 | annualFee, purchaseRate |
| BMO | credit_card | 2 | annualFee |
| CIBC | credit_card | 2 | annualFee, purchaseRate |
| Canadian Tire Bank | credit_card | 1 | annualFee, purchaseRate |
| Desjardins | credit_card | 2 | annualFee, purchaseRate |
| MBNA | credit_card | 1 | annualFee, purchaseRate |
| National Bank | credit_card | 1 | annualFee |
| PC Financial | credit_card | 1 | annualFee, purchaseRate |
| RBC | credit_card | 3 | annualFee, purchaseRate |
| Rogers Bank | credit_card | 1 | annualFee, purchaseRate |
| Scotiabank | credit_card | 2 | annualFee, purchaseRate |
| TD | credit_card | 1 | annualFee, purchaseRate |
| Tangerine | credit_card | 1 | annualFee, purchaseRate |
| Beneva | life_insurance | 1 | Aucun tarif numérique |
| Canada Life | life_insurance | 1 | Aucun tarif numérique |
| Desjardins Insurance | life_insurance | 1 | Aucun tarif numérique |
| Manulife | life_insurance | 1 | Aucun tarif numérique |
| RBC Insurance | life_insurance | 1 | Aucun tarif numérique |
| Sun Life | life_insurance | 1 | Aucun tarif numérique |
| iA Financial Group | life_insurance | 1 | Aucun tarif numérique |
| BMO | mortgage | 1 | Aucun tarif numérique |
| CIBC | mortgage | 1 | Aucun tarif numérique |
| Desjardins | mortgage | 1 | Aucun tarif numérique |
| National Bank | mortgage | 1 | Aucun tarif numérique |
| RBC | mortgage | 1 | Aucun tarif numérique |
| Scotiabank | mortgage | 1 | Aucun tarif numérique |
| TD | mortgage | 1 | Aucun tarif numérique |
| BMO | personal_loan | 1 | Aucun tarif numérique |
| CIBC | personal_loan | 1 | Aucun tarif numérique |
| Desjardins | personal_loan | 1 | Aucun tarif numérique |
| National Bank | personal_loan | 1 | Aucun tarif numérique |
| RBC | personal_loan | 1 | Aucun tarif numérique |
| Scotiabank | personal_loan | 1 | Aucun tarif numérique |
| TD | personal_loan | 1 | Aucun tarif numérique |
| BMO | student_loan | 1 | Aucun tarif numérique |
| CIBC | student_loan | 1 | Aucun tarif numérique |
| National Bank | student_loan | 1 | Aucun tarif numérique |
| RBC | student_loan | 1 | Aucun tarif numérique |
| Scotiabank | student_loan | 2 | rateSpread |
| TD | student_loan | 1 | rateSpread |
| CloudTax | tax | 1 | Aucun tarif numérique |
| GenuSource Consulting | tax | 1 | Aucun tarif numérique |
| H&R Block | tax | 1 | Aucun tarif numérique |
| Intuit | tax | 1 | Aucun tarif numérique |
| StudioTax | tax | 1 | Aucun tarif numérique |
| UFile | tax | 1 | Aucun tarif numérique |
| Wealthsimple | tax | 1 | Aucun tarif numérique |

La collecte hypothécaire distincte couvre six offres RBC/Desjardins lors de la dernière mesure Preview. BMO est intégré défensivement mais indisponible lorsque sa page ne publie pas les valeurs numériques dans le HTML reçu. Les autres institutions ne sont pas déclarées opérationnelles.

## Validation du lot

13 tests unitaires ciblés passent : séparation des projets, conservation des réponses, calcul du capital et du ratio, coûts inconnus, économies comparables, données périmées et égalités. Le test E2E de refinancement vérifie l’absence de cartes d’achat et la persistance. Le précédent E2E du score échouait parce que les fixtures BMO/TD conservaient le nom RBC ; les noms sont maintenant propres à chaque fixture, sans réduire les assertions. Les quatre contrôles doivent être revérifiés sur le nouveau commit.

Le chantier national reste incomplet : collecte par catégorie, comparaison des offres actualisées et scoring spécifique doivent être livrés progressivement. Les questionnaires seuls ne constituent pas une couverture opérationnelle.

Validation locale : 44 tests web, lint ciblé et build réussis. JavaScript : 2 209 496 / 2 209 777 octets, marge de 281 octets seulement. Aucun plafond relevé. Cette marge impose une réduction structurelle du code embarqué avant de poursuivre l’extension nationale.


## Actualisation des connecteurs — 4 décembre 2026

Ce relevé remplace les anciens constats de couverture opérationnelle et de marge JS ci-dessus ; l'inventaire historique reste conservé.

| Catégorie | Collecte opérationnelle vérifiée | Comparaison possible | Couverture restante |
|---|---|---|---|
| Chèques / épargne | Tangerine frais mensuels 0 $, EQ taux de base 1,50 % | Calculs partiels ; données essentielles manquantes, donc aucun score | Autres institutions et conditions complètes |
| Cartes | Tangerine Money-Back et TD Cash Back : frais annuels + taux d'achat | Coût connu du solde reporté ; pas de classement des récompenses inconnues | Récompenses, assurances et autres institutions |
| Hypothèques | RBC / Desjardins conservés ; BMO refusé si page sans chiffres | Achat / renouvellement selon critères publiés | Refinancement et autres sources non validés |
| Prêts / marges | Simplii, conditions de soumission, hors Québec | Aucun coût ni score sans tarif individuel | Tarifs personnels non publiés ; autres institutions |
| CPG | EQ non enregistré, non rachetable, 1 à 5 ans | Intérêt annuel indicatif, même échéance ; un seul émetteur donc aucun score | Autres émetteurs et modalités complètes |

Les registres institution/catégorie utilisent le service commun borné et dédupliqué. Sources officielles, faits observés, restrictions et tests sont détaillés dans `smart-match-3-delivery.md`. L'objectif de couverture nationale complète n'est pas atteint ; les produits sur soumission ne sont jamais comptés comme offres tarifées.
