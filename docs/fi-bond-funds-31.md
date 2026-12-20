# FNB obligataires 3.1

## Couverture mesurable

Le comparateur de `/taux-obligations/marches?view=funds` conserve les dix titres ciblés en 3.0 et leurs liens officiels. Il permet de sélectionner cinq FNB simultanément. Les cours proviennent du service historique déjà en place. Les chiffres transmis par un gestionnaire, les calculs sur clôtures et les hypothèses manuelles sont présentés séparément.

**Aucune convention de redistribution des fiches n’a été fournie.** En l’absence d’autorisation, `GET /api/v1/fixed-income/bond-funds` renvoie `unconfigured`, 0 FNB alimenté automatiquement sur 10 et 0 valeur autorisée pour chaque champ. Le moteur n’interroge alors aucun gestionnaire. Les dix identités, le catalogue historique des ETF et les simulations de prix restent accessibles. Un lien officiel, un cours de marché ou une valeur saisie par un visiteur ne comptent pas comme une donnée importée du gestionnaire.

## Sources examinées

Le tableau donne la portée observée des textes publics. Il ne tient pas lieu d’avis juridique ni de licence. Pour chaque source, la publication automatisée exige une autorisation couvrant cette utilisation et les données de tiers incorporées. Seules les trois premières lignes figurent dans les dix titres du comparateur initial.

| Gestionnaire et exemple officiel | Vérification de la réutilisation |
|---|---|
| iShares / BlackRock Canada, [XBB](https://www.blackrock.com/ca/investors/en/products/239493/), XSB, XLB, XCB et XGB | Les [conditions canadiennes](https://www.blackrock.com/ca/investors/en/terms-and-conditions) réservent le contenu à l’usage personnel non commercial. Obtenir les droits de diffusion publique. |
| BMO Gestion mondiale d’actifs, [ZAG](https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20Aggregate%20Bond%20Index%20ETF_Factsheet_EN_ZAG.pdf), ZFL et ZCS | Le [portail FNB](https://www.bmoetfs.ca/) distingue le gestionnaire de la banque et mentionne les droits des fournisseurs d’indices. Les [mentions de la banque](https://www.bmo.com/en-ca/main/personal/legal/) ne constituent pas une licence du gestionnaire. |
| Vanguard Canada, [VAB](https://www.vanguard.ca/en/product/etf/fixed-income/9552/vanguard-canadian-aggregate-bond-index-etf) et VSB | Les [conditions](https://www.vanguard.ca/en/website-terms-of-use/) exigent une autorisation pour dépasser les usages personnels décrits. |
| Global X Canada, [HBB](https://www.globalx.ca/product/hbb) | Les [conditions, article 8](https://www.globalx.ca/terms-of-use) réservent les droits du gestionnaire et de tiers. |
| RBC Gestion mondiale d’actifs, [RBO](https://funds.rbcgam.com/pdf/fund-facts/etfs/rbo_e.pdf) | [Consentement écrit requis](https://www.rbcgam.com/en/ca/products/important-investor-information-wm3-v3) pour reproduire ou publier le contenu. |
| Desjardins, [DCU](https://www.desjardins.com/en/news/desjardins-announces-november2026-cash-distributions-etfs.html) | Les [mentions légales](https://www.desjardins.com/fr/conditions-utilisation-notes-legales/competence-legislative.html) encadrent l’exploitation commerciale et le stockage. Faire confirmer les droits sur chaque série. |
| Mackenzie, [QBB](https://www.mackenzieinvestments.com/en/products/etfs/mackenzie-canadian-aggregate-bond-index-etf-qbb) | Les [restrictions](https://www.mackenzieinvestments.com/en/about/legal/prospectus) limitent les usages personnels et éducatifs à des usages non commerciaux. |
| Fidelity Canada, [FCCB](https://www.fidelity.ca/en/products/etfs/fccb/) | Les [mentions légales](https://www.fidelity.ca/en/legal/) limitent la copie et la réutilisation sans consentement écrit. |
| Placements TD, [TDB](https://www.td.com/content/dam/tdam/ca/en/pdf/tdbe-en.pdf) | Les [conditions du site](https://www.td.com/ca/en/about-td/customer-care/legal-notices-and-disclaimers) réservent les republications hors usage personnel. |
| Banque Nationale Investissements, [NSCB](https://www.nbinvestments.ca/about-us/press-releases/nbi-announces-december-2026-cash-distributions-nbi-etfs-nbi-funds-etf-series.html) | Les [conditions indiquées par BNI](https://www.nbc.ca/terms-of-use.html) imposent l’accord préalable écrit hors usage personnel non commercial. |

[Fundata](https://www.fundata.com/data-feeds) propose des flux pour les redistributeurs. Cette piste exige de confirmer le catalogue canadien, les champs autorisés, la conservation, les calculs dérivés, les droits d’affichage public et le coût. Aucun contrat, abonnement ou appel à ce service n’a été lancé. Une publication publique ou un fichier téléchargeable ne prouve pas ces droits. Les sept gestionnaires supplémentaires sont documentés et ne sont pas présentés comme des connecteurs activés.

## Contrat d’import contrôlé

L’équipe d’exploitation peut configurer `BOND_ETF_APPROVAL_FILE` sur l’API après validation d’une convention. Le manifeste privé JSON est distinct des observations et inaccessible par les routes publiques. Le fournisseur ne peut pas s’attribuer des droits via son flux. Les noms des attributs sont précis.

| Champ du manifeste | Exigence |
|---|---|
| `agreement_ref` | Référence interne de la licence vérifiée. |
| `valid_from`, `valid_until` | Dates inclusives `AAAA-MM-JJ`, calendrier de Toronto. |
| `automated_collection`, `public_redistribution`, `durable_retention`, `derived_analytics` | Quatre booléens explicitement vrais. L’autorisation de conservation doit couvrir le cache persistant après la période de diffusion. |
| `scope` | Objet dont chaque clé est un symbole pris en charge et chaque valeur une liste de champs autorisés. |
| `feed` | Chemin absolu local d’un fichier préparé par un canal autorisé ou URL HTTPS JSON d’un domaine explicitement permis. Aucun secret dans l’adresse. |

Les URL sont limitées aux hôtes définis dans `bond_fund_data.HOSTS`, sans paramètres ni redirection. Ce sont des limites d’accès, et non une liste de flux sous licence. Les fournisseurs imposant une authentification peuvent livrer un fichier par un canal d’exploitation autorisé. Le connecteur accepte un lot JSON complet de 1 Mo au maximum. Les symboles doivent être uniques, chaque objet doit contenir `manager`, `currency` égal à `CAD` et `metrics`. Chaque métrique exige `as_of`, `unit` et `value`. Les liens affichés sont les documents de référence des émetteurs. Le lot doit correspondre à ces instruments et les données doivent pouvoir être rapprochées de ces publications.

| Champs | Base et validité maximale |
|---|---|
| `nav`, `price` | CAD par part, 5 jours calendaires. La VL et le cours sont distincts. |
| `ytm`, `coupon`, `distribution` | Pourcentage publié, 62 jours. |
| `duration`, `effective_duration`, `maturity` | Années `yr`, 62 jours. Duration modifiée et duration effective sont distinctes. |
| `aum`, `holdings` | Actif en CAD et nombre entier de positions `#`, 62 jours. |
| `mer`, `management_fee` | Pourcentage annuel, 460 jours. La vérification du flux reste programmée toutes les six heures. |
| `quality`, `sectors`, `geography` | Dictionnaire de poids en pourcentage, total positif ≤ 100,15 % avec tolérance d’arrondi, 62 jours. Les allocations partielles ne sont pas renormalisées. |
| `performance` | Rendements totaux nets cumulés, en %, publiés par période. `basis=cumulative_net_total` avec `periods`. Une performance annualisée ou de cours seuls est refusée. Validité de 62 jours. |
| `distributions` | `CAD/unit` avec `basis=cash_per_split_adjusted_unit`, `complete_from` et `payments`. Chaque paiement porte `ex_date`, `pay_date`, `cash` et `reinvest_price`, éventuellement nul. L’historique complet est attesté jusqu’à `as_of`. Validité de 62 jours. |

Le déclencheur commun tente une mise à jour toutes les six heures. Le cache `bond-etf-approved-v1` mutualise les appels, conserve les lots validés et peut utiliser la table SQL partagée de données publiques. Un lot incomplet ou régressif face au lot en mémoire est rejeté. En cas d’échec, les observations du cache utilisables pendant sept jours portent `stale` et sont exclues des simulations dépendant des publications. Lors d’une modification du manifeste, son empreinte change, ce qui isole les anciennes entrées. Une autorisation absente, invalide ou expirée bloque l’accès aux observations même après redémarrage. Les champs hors périmètre portent `rights_required` et ceux autorisés mais absents portent `unavailable`.

## Calculs et limites

- Seules les clôtures CAD de la série attendue sont retenues. La requête de trois ans demande explicitement des observations quotidiennes en devise native. La route historique conserve son comportement hebdomadaire par défaut pour les autres écrans.
- La comparaison aligne les dates communes sans interpolation. En l’absence d’obligation de référence, les variations de prix et le repli maximal restent calculables. La corrélation et la sensibilité exigent 30 variations de taux et de cours communes.
- Le capital final sur prix seuls suppose des fractions de parts. Les distributions encaissées sont les sommes dues aux parts initiales dont le détachement est strictement postérieur à l’achat. Le réinvestissement exige une couverture complète, les paiements intervenus dans la fenêtre et les prix de réinvestissement correspondants. Les nouvelles parts n’entrent dans les droits ultérieurs qu’après le paiement.
- Le revenu sur 12 mois applique les distributions historiques par part au nombre de parts théoriquement achetables au dernier cours. Il ne représente pas une promesse de revenu. Les frais et le RFG sont présentés à part, sans double déduction.
- Les exemples de données sont uniquement dans `apps/api/tests/test_bond_fund_data.py`. Les tests couvrent notamment le retrait de l’autorisation après mise en cache, les dates, les unités, la reprise du cache SQL sur SQLite isolé et la requête quotidienne sur trois ans. Les simulations sont vérifiées dans `apps/web/tests/eco-funds.test.mjs` et `tests/e2e/economic-rates.spec.ts`. Une fixture ne constitue pas une preuve de couverture commerciale.
