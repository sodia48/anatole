# Institutions 3.0

## Sources, publication et limites

La recherche sépare cotation, identité et observation. L’instantané TSX 60 et les 300 entrées de secours TSXV sont complétés par les caches déjà chargés du Composite et du répertoire canadien. Le Composite est représenté par le portefeuille XIC et peut différer de l’indice. Un nom ou un symbole seul ne permet pas d’assigner une ligne de portefeuille. Les classes A et B ont des identifiants distincts. Les émetteurs connus via les publications ne représentent pas toute la Bourse.

Les observations publiques de six fonds sont extraites des fichiers XML [EDGAR](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data). Le répertoire source est constitué des numéros de dépôt. Les données du formulaire sont obtenues par lecture du XML et des métadonnées de soumission, sans reprise des totaux fournis à titre de test. Pour reconstruire le lot initial, depuis apps/api, exécuter `python -m app.services.institution_funds`. Le manifeste de chaque publication donne l’URL du document, la date du dépôt, la série et la date d’observation. Pour les fonds multiséries, seule la série surveillée est intégrée.

Le traitement de production `python scripts/sync_institution_store.py --if-new` conserve son comportement 13F. Il initialise la table additive institution_fund_reports via la migration idempotente existante. Avant cette initialisation, les six rapports embarqués restent lisibles. Le complément N-PORT limite les lectures à un appel par seconde, six registres et huit documents par registre par passage. Les dépôts déjà vérifiés, y compris les autres séries de la même fiducie, ne sont pas retéléchargés. Un échec est journalisé et les lectures s’arrêtent sur restriction ou limitation de débit. Le lot vérifié précédent reste accessible. Des délais sont possibles pour les grandes fiducies et les anciens dépôts qui ne sont plus dans le flux récent.

Seules les positions longues de type EC, en actions NS, avec CUSIP et ISIN concordants sont retenues. Les valeurs en USD proviennent de valUSD, sans conversion supplémentaire. Une nouvelle déclaration de même série et même date d’observation remplace la version lue. Les versions originales restent stockées. Le pourcentage de variation 13F se rapporte à la quantité déclarée précédemment si elle est positive et comparable. Aucune ligne N-PORT ou exposition de retraite ne participe aux agrégats 13F.

## Extraits de publications canadiennes

Extraits factuels datés et contrôlés, sans collecte automatique de ces documents, sans redistribution des fichiers. Ne pas utiliser ces données pour reconstituer une pondération manquante ou une participation globale. Les documents publiés sous un lien stable peuvent être remplacés par une édition plus récente.

- iShares XIC conserve ses trois extraits de novembre 2026.
- [ZCN](https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20S%26PTSX%20Capped%20Composite%20Index%20ETF_Factsheet_EN_ZCN.pdf#page=2) au 31 octobre 2026 et [VCN](https://www.vanguard.ca/en/product/etf/equity/9561/vanguard-ftse-canada-all-cap-index-etf) au 30 novembre 2026. Les poids sont des pourcentages du fonds.
- [HBNK](https://www.globalx.ca/wp-content/uploads/2026/11/HBNK-SOI-Summary-2026_Q3.pdf#page=1) au 30 septembre 2026. Les poids proviennent du portefeuille du fonds. Aucune attribution des positions d’un indice synthétique.
- [FCCL](https://www.fidelity.ca/content/dam/fidelity/en/documents/etf/fact-sheet-fccl-en.pdf#page=1) au 30 septembre 2026. Rangs seulement.
- [CPP Investments](https://www.cppinvestments.com/wp-content/uploads/2025/05/Canadian-Public-Disclosure_ibfs-Q4F25.html) au 31 mars 2025. Exposition arrondie en millions de dollars canadiens pouvant inclure des dérivés. Aucun cumul avec les positions 13F.

Les licences des gestionnaires ne sont pas assimilées à une autorisation de republication automatisée. Voir [BlackRock](https://www.blackrock.com/corporate/compliance/terms-and-conditions), [Vanguard](https://www.vanguard.ca/en/website-terms-of-use/), [Global X](https://www.globalx.ca/terms-of-use) et [Fidelity](https://www.fidelity.ca/en/legal/). Aucune licence de collecte de masse BMO ou des caisses n’est présumée. Les caisses canadiennes restent visibles via les dépôts 13F lorsqu’elles sont dans le périmètre. Le communiqué Agnico sur Maple Gold demeure distinct. Pas de robot SEDAR+ ni de contournement des restrictions d’accès.

## Mesures

Sur le lot 13F du deuxième trimestre 2026, 100 gestionnaires, 9 titres canadiens avec quantité positive pour 11 identifiants initiaux. Avec les mêmes lignes 13F, 62 sur 92 identifiants. Au moins une observation 13F ou N-PORT sur 90 des 92 identifiants, toutes dates couvertes. 387 symboles avec suffixe distincts hors caches vivants. La présence dans le répertoire ne vaut pas confirmation d’une position.
