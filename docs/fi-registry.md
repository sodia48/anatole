# Obligations canadiennes et calendrier des publications

## Périmètre et mesures

Les mesures du 20 décembre 2026 proviennent de deux appels de service locaux consécutifs aux sources réelles. Elles excluent le transport jusqu’au navigateur et la sérialisation de la réponse HTTP.

| Service sous `/api/v1/fixed-income` | Première demande | Cache en mémoire | Résultat observé |
| --- | ---: | ---: | --- |
| `/registry` | 1,45 s | 1,78 ms | 306 titres, 9 émetteurs, 301 encours chiffrés |
| `/auctions` | 0,31 s | 1,02 ms | 429 résultats historiques et 18 lignes futures ou provisoires |
| `/publications` | — | — | 23 décisions FOMC, 19 dates SCHL et 16 annonces budgétaires |

Le registre couvre un échantillon. Les 301 encours représentent 98,4 % des fiches du relevé. La proportion du marché canadien couvert reste inconnue. Des émetteurs déclarent leurs encours à des dates différentes. Le tableau des échéances signale son périmètre et les dates de chaque fiche restent consultables.

| Émetteur | Titres | Source et limites |
| --- | ---: | --- |
| Gouvernement du Canada | 83 | [Banque du Canada](https://www.banqueducanada.ca/marches/adjudications-de-titres-du-gouvernement/encours-bons-tresor-obligations-gouvernement/), au 16 décembre 2026. Le total du nominal avant ajustement d’inflation est rapproché de celui publié. 19 bons du Trésor, 57 obligations à taux fixe et 7 obligations à rendement réel. |
| Québec | 22 | [Ministère des Finances](https://www.finances.gouv.qc.ca/ministere/financement/relations_investisseurs/emprunts_quebec.asp). Si le contrôle de navigateur de l’émetteur bloque la lecture automatique, le dernier tableau vérifié du 29 juin 2026 est signalé comme ancien. L’émetteur fournit des années sans jour exact. |
| Ontario | 146 | [Office ontarien de financement](https://www.ofina.on.ca/borrowing_debt/bondissues.htm). Consultation publique du formulaire « All Bonds », montants en millions dans chaque devise. Date de consultation distincte de la date comptable, absente. |
| Nouveau-Brunswick | 28 | [Relations avec les investisseurs](https://www.gnb.ca/en/topic/your-gov/budget-finance/investor-relations.html), au 4 décembre 2026. Les deux lignes de la série RL publient des soldes contradictoires, son encours est exclu. Les identifiants incohérents et les dates impossibles sont écartés. |
| Terre-Neuve-et-Labrador | 1 | [Dernière émission publiée](https://investorrelations.gov.nl.ca/), au 12 novembre 2026. Le montant de la tranche ne constitue pas l’encours total. |
| Toronto | 23 | [Émissions réglées](https://www.toronto.ca/city-government/budget-finances/city-finance/investor-relations/recently-settled-bond-issues/). Le dernier encours publié par CUSIP remplace les tranches précédentes. Les coupons contradictoires d’une même souche sont exclus. |
| Vancouver | 1 | [Emprunt vert inaugural](https://vancouver.ca/your-government/investor-relations.aspx). Conditions historiques du 21 septembre 2018, actualisation bloquée lors de la mesure. Le symbole dollar seul ne fixe pas la devise. La note crédit correspond à la fiche d’émission de 2018. |
| iA et TELUS | 2 | Conditions historiques de [iA](https://ia.ca/-/media/files/ia/developpement-durable/pdf/2025/f82-148a_annualreport_sustainabilitybonduseofproceeds_2023-2024_acc.pdf) et de [TELUS](https://www.telus.com/en/about/investor-relations/investor-services/bondholder-services). Pas d’encours courant attribué à ces deux émissions. |

Les 23 titres thématiques du relevé comprennent 18 obligations vertes, 3 sociales, une durable et une liée à des objectifs. La classification repose sur les codes nommés dans les publications des émetteurs et sur les fiches des deux sociétés. Elle est révisée sur pièces. Le détail renvoie aux rapports des programmes [fédéral](https://www.canada.ca/en/department-finance/programs/financial-sector-policy/securities/debt-program/green-bond-allocation-impact-report-2024-25.html), [ontarien](https://www.ofina.on.ca/sustainablebonds/issues.htm), [vert de Toronto](https://www.toronto.ca/city-government/budget-finances/city-finance/investor-relations/green-debenture-program/) et [social de Toronto](https://www.toronto.ca/city-government/budget-finances/city-finance/investor-relations/social-debenture-program/). Aucun montant par projet n’est attribué à une tranche à partir du seul rapport d’un programme.

## Règles de calcul et de fraîcheur

- Le mur des échéances utilise un seul encours par titre et une seule devise choisie. Il écarte les montants inconnus, les échéances déjà passées et les échéances de l’année courante sans jour connu.
- La concentration annuelle divise le nominal de l’année par celui des échéances sélectionnées. Le scénario simule un refinancement intégral de **cette année uniquement**, au taux saisi. Les coupons fixes connus servent au calcul pondéré et à la comparaison à périmètre identique. Les bons à escompte et les titres indexés ou à taux variable sont exclus de cette comparaison. Les frais, le calendrier intra-annuel, les rachats futurs et le cumul pluriannuel ne sont pas modélisés.
- Le [calendrier indicatif et les résultats](https://www.banqueducanada.ca/marches/adjudications-de-titres-du-gouvernement/appels-de-soumissions-resultats/) proviennent des CSV Valet AUC_SCHED, AUC_BOND, AUC_TBILL, AUC_TBILL_C, AUC_BOND_RR et AUC_BOND_U. Les émissions actives couvrent l’année courante et la précédente. Les historiques moins fréquents à rendement réel et très long terme remontent à 1998 lorsque disponibles.
- Le montant issu d’un appel est indiqué comme proposé, celui d’un résultat comme adjugé. Le montant arrivant à échéance ne sert jamais à remplir ces champs. Une date de précisions sur l’émission reste prévisionnelle. Les soumissions utilisent l’heure de Toronto, y compris les changements saisonniers. Sans heure de clôture publiée, seul le nombre de jours est affiché. Le taux d’adjudication à prix unique est distinct du rendement moyen.
- Les données se renouvellent à la demande par le cache partagé existant. Durée de 30 minutes pour les émetteurs, 15 minutes pour les adjudications courantes, 24 heures pour les deux historiques peu actifs. Le dernier lot valide peut être réutilisé en cas de panne pendant sept jours. Le navigateur mutualise les demandes pendant deux minutes. Aucun service payant ajouté.

## Calendrier et décryptage

Le calendrier élargi combine les calendriers StatCan et Banque du Canada existants avec les échéances de soumission, les [réunions de la Fed](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), les [publications de la SCHL](https://www.cmhc-schl.gc.ca/professionals/housing-markets-data-and-research/news-releases-reports-calendar) et les avis budgétaires sourcés. La réunion de stratégie des 26 et 27 octobre 2027 ne donne pas lieu à une décision selon le [calendrier révisé](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm). Le filtre provincial charge à la demande le calendrier local disponible. Les avis budgétaires datés de 2026 couvrent le fédéral, les dix provinces, le Yukon et les Territoires du Nord-Ouest. Une édition ultérieure nécessite un avis officiel daté. Le Nunavut reste absent faute de date de dépôt suffisamment vérifiée.

Les résumés comparent uniquement des périodes contiguës. La variation observée du rendement canadien à dix ans nécessite une date de diffusion réelle, un cours de clôture à cette date et une observation antérieure distante d’au plus sept jours. Aucune relation causale ni aucun consensus de marché ne sont imputés. Les données en cache sont identifiées. Les dates de référence ne remplacent jamais les dates de publication absentes.
