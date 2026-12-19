# Fonds canadiens indépendants — sources et méthode

La sélection initiale du [répertoire des séries](../apps/api/app/data/funds_directory.json) étudiée ici réunit deux séries en dollars canadiens par fonds. La sélection privilégie des fonds d’actions canadiennes comparables. Elle ne représente ni le marché ni toutes les options de souscription. Les références ont été consultées le 19 décembre 2026. Les gestionnaires peuvent remplacer un document à la même adresse.

## Conditions d’utilisation

Aucune licence de collecte automatisée, de redistribution ou de diffusion commerciale n’a été établie. Les références servent à la vérification manuelle. Avant toute diffusion, vérifier séparément les autorisations de stockage, d’affichage, de calcul et de lien direct, y compris pour les données de tiers. L’activation technique d’un gestionnaire ne confère aucun de ces droits.

- Fidelity, [Fonds Dynamique](https://dynamic.ca/en/regulatory/statutory-documents-applications-and-forms/legal.html), CI et [Franklin Templeton](https://www.franklintempleton.ca/en-ca/terms-of-use) réservent en principe leurs sites à un usage personnel et non commercial. Vérifier les conditions de CI également pour les documents AIMvest.
- Mackenzie impose notamment des restrictions au stockage, à la publication et aux liens. [Russell](https://russellinvestments.com/content/ri/ca/en/legal.html) limite le stockage et la reproduction. [AGF](https://www.agf.com/ca/en/terms-of-use/index.jsp) réserve les droits de copie et de distribution.

## Lecture des observations

- Chaque `code` identifie une option en CAD d’une série. Les lettres de série varient selon le gestionnaire. `alias` conserve le libellé français ou l’ancien nom. `category` est un regroupement interne. Les conditions résument quelques modalités du document et peuvent varier selon le courtier.
- `source_url` et `as_of` désignent le document principal et sa date de référence. Les dates `nav_date`, `assets_date`, `returns_date` et `holdings_date` priment pour les mesures correspondantes. `nav` est la valeur liquidative publiée par part. `minimum` est le placement initial usuel. `assets` est l’actif du fonds entier, converti en dollars en conservant la précision de la source. Le compter une seule fois par fonds et par date.
- Les frais, rendements et pondérations sont exprimés en pourcentage. `management_fee_pct` donne le taux de gestion de base. Le RFG publié (`mer_pct`) comprend les frais de gestion. Les honoraires de conseil payés séparément peuvent s’ajouter. Les dates du RFG figurent ci-dessous.
- `calendar_returns` retient les années civiles complètes communes de 2021 à 2025. `returns` reprend les rendements totaux publiés pour les horizons indiqués, annualisés au-delà d’un an, après dépenses du fonds et avec distributions réinvesties. Ne pas déduire à nouveau le RFG. Comparer à échéance et devise identiques. Les arrondis diffèrent entre les graphiques et les rapports. Voir la [rubrique 5 de l’Annexe 81-101A3, version anglaise](https://www.osc.ca/sites/default/files/2025-03/ni_20250303_81-101F3_unofficial-consolidation.pdf) et l’[article 15.11 du Règlement 81-102, version anglaise](https://www.osc.ca/sites/default/files/2024-10/ni_20240831_81-102_unofficial-consolidation-v2.pdf).
- Les compositions sont des extraits datés de titres, secteurs et pays, sans remise à l’échelle. Un élément absent a un poids inconnu. Les noms harmonisent la ponctuation et l’article placé en fin de nom. La catégorie d’action reste explicite quand elle est publiée. Aucun identifiant de titre n’a été déduit d’un nom. Les portefeuilles d’une même paire sont communs aux deux séries. Les conventions sectorielles et le traitement des liquidités peuvent différer entre sources.

## Références complémentaires aux documents de chaque série

| Séries | Période de référence du RFG | Vérifications complémentaires |
| --- | --- | --- |
| FID265 et FID665 | Juin 2026 | Le rapport annuel fournit les frais de gestion, valeurs liquidatives, rendements composés, indice spécifique et pondérations au 30 juin. Les aperçus de novembre donnent l’actif et les rendements civils. Voir aussi l’aperçu français. |
| MFC2946 et MFC4153 | Mars 2026 | Les profils d’octobre datent les rendements du dernier jour de négociation dans leur note de calcul. Les états financiers donnent l’actif de mars en milliers de dollars. Le prospectus précise l’admissibilité et le minimum au tableau 12. Voir le profil français. |
| DYN1040 et DYN1840 | Juin 2026 | Les aperçus [A](https://dynamic.ca/content/dam/docs/regulatory/fund-facts/H6JK_A_EN.pdf) et [F](https://dynamic.ca/content/dam/docs/regulatory/fund-facts/H6JK_F_EN.pdf) du 25 novembre précisent les conditions, le risque, l’actif et les secteurs. Les profils mensuels donnent les rendements composés, les pays, les titres et le tarif avant réductions. Voir l’[aperçu français](https://dynamic.ca/content/dam/docs/regulatory/fund-facts/H6JK_F_FR.pdf). |
| CIG11112 et CIG11012 | Mars 2026 | Utiliser le répertoire de CI pour les préfixes. Le rapport annuel fournit les frais de gestion, les rendements composés et les positions de mars. Les aperçus de juillet donnent l’actif de mai et les rendements civils. Voir la fiche française. |
| AIM1553 et AIM1557 | Juin 2026 | CI confirme le changement de nom et la conservation des codes AIM. Les aperçus A et F signalent le changement de stratégie de juillet 2021 et la reprise par CI en juin 2026. Les profils de septembre actualisent le RFG. L’indice provient du rapport annuel antérieur au transfert. |
| FRC501 et FRC502 | Mars 2026 | Profils anglais B et français F du même mois, août 2026. Les codes de fiducie diffèrent des codes de catégorie de société. Les positions peuvent inclure les titres sous-jacents d’autres fonds Russell. Le [prospectus](https://russellinvestments.com/content/dam/ri/files/ca/en/legal/Russell-Investments-Funds-SP-2025.pdf) précise les minimums, frais de gestion et distributions. |
| TML202 et TML232 | Décembre 2025 | Le [rapport annuel](https://www.franklintempleton.ca/download/en-ca/AMRFP/96e9257b-5263-434c-bb64-5d00ab76b0e1/2541-amrfp-en-ca.pdf) donne les frais de gestion, valeurs liquidatives, indice et rendements composés. Les aperçus de mai 2026 précisent les autres champs. Voir le [libellé français](https://www.franklintempleton.ca/download/fr-ca/factsheet/2bf6d534-6baf-472b-94b1-9ac5af80ed64/Factsheet-FranklinClearBridgeCanadianEquityFund-2541-CA-fr-CA.pdf). |
| AGF799 et AGF185 | Septembre 2025 | Le [rapport annuel](https://www.agf.com/agf-files/en/regulatory-documents/mrfps-and-quarterly-disclosures/annual/799.pdf) documente les rendements composés et l’indice. Le [rapport intermédiaire](https://www.agf.com/agf-files/en/regulatory-documents/mrfps-and-quarterly-disclosures/semi-annual/799.pdf) donne les valeurs liquidatives et les frais de gestion de mars 2026. Le [profil anglais](https://www.agf.com/agf-files/en/monthly-fund-profile/agf-0799-mfp-mon-en.pdf) abrège la série de fonds communs en MF, le [profil français](https://www.agf.com/agf-files/fr/monthly-fund-profile/agf-0799-mfp-mon-fr.pdf) en OPC. |

## Références documentaires à consulter manuellement

Pour ces trois marques, les références sont consignées sans lien actif. Vérifier les autorisations de lien et de diffusion séparément avant publication.

- Fidelity · Conditions · `www.fidelity.ca/en/legal/`
- CI · Conditions · `www.cifinancial.com/ci-gam/ca/en/legal/terms-of-use.html`
- Mackenzie · Conditions · `www.mackenzieinvestments.com/en/legal-and-privacy/legal-disclaimers`
- Fidelity · rapport annuel · `www.fidelity.ca/content/dam/fidelity/en/documents/mrfp-annual/FICL_CGC_MRFPA.PDF`
- Fidelity · aperçu français · `www.fidelity.ca/content/dam/fidelity/fr/documents/fund-facts/cg/FF_CG_F_fr.pdf`
- Mackenzie · états financiers · `www.mackenzieinvestments.com/content/dam/mackenzie/en/financial-statements/fs-annual-02946-en.pdf`
- Mackenzie · prospectus · `www.mackenzieinvestments.com/content/dam/mackenzie-investments/en/public-sites/mi/legal/mi-prospectus-2025-sept-29-en.pdf`
- Mackenzie · profil français · `www.mackenzieinvestments.com/content/dam/mackenzie/fr/mackenzie-fundprofiles/fundprofile-canadian-equity-fund-f-04153-fr.pdf`
- CI · répertoire de CI · `funds.cifinancial.com/en/pub-fund-codes`
- CI · rapport annuel · `funds.cifinancial.com/en/documents/static/1/1/2599/FinancialReports-CICanadianDividendFund.pdf`
- CI · fiche française · `funds.cifinancial.com/fr/produits/fonds-communs-de-placement/FondscanadiendedividendesCI.html`
- CI · CI confirme le changement de nom et la conservation des codes AIM · `www.cifinancial.com/ci-gam/ca/en/newsroom/press-releases/ci-global-asset-management-announces-name-changes-for-37-former-invesco-mutual-funds-and-etfs.html`
- CI · Aperçu AIMvest A · `funds.cifinancial.com/en/documents/static/Fund_ETF_Facts_%28POS%29/Mutual_Funds/377571/CIAIMvestPureCanadianEquityFund_Fund_fact_document.pdf`
- CI · Aperçu AIMvest F · `funds.cifinancial.com/en/documents/static/Fund_ETF_Facts_%28POS%29/Mutual_Funds/377574/CIAIMvestPureCanadianEquityFund_Fund_fact_document.pdf`
- CI · rapport annuel antérieur au transfert · `funds.cifinancial.com/en/documents/static/Financial_Reports/Mutual_Funds/378072/InvescoPureCanadianEquityFund_Annual_Management_Report_of_Fund_Performance_-_Financial_Reports.pdf`
