# Marchés privés · Base 2.0

État de référence du 21 décembre 2026. Les comparaisons se font avec la branche principale au commit `d321b54`. La campagne 1.0 et les décomptes de production ont des dénominateurs différents. Les dates antérieures au 20 décembre 2016 restent consultables dans MAX.

## Périmètre des chiffres

| Mesure de l’index | Avant | Après |
|---|---:|---:|
| Transactions, tous périmètres | 4 693 | 4 776 |
| Transactions avec participants, hors productions culturelles | 460 | 543 |
| Bénéficiaires distincts de celles-ci | 410 | 480 |
| Participations hors productions culturelles | 861 | 1 113 |
| Parts avec montant et devise | 70 | 79 |
| Noms distincts hors productions culturelles | 223 | 386 |
| Opérations liées au Canada, hors productions culturelles | 414 | 498 |
| Hors Canada | 45 | 44 |
| Lien non déterminé | 1 | 1 |

Le registre historique passe de 361 à 444 opérations. Aux 83 opérations nouvelles s’ajoutent deux enrichissements. La ronde de [RegenEAU](https://www.newswire.ca/news-releases/regeneau-receives-support-from-fondaction-cycle-h2o-c3e-groupe-mcf-and-desjardins-to-advance-wastewater-heat-recovery-in-support-of-building-energy-efficiency-862285457.html) conserve son identifiant, avec trois participants supplémentaires. [Northvolt AB](https://www.newswire.ca/news-releases/cdpq-invests-in-northvolt-847231816.html) conserve son pays suédois et entre dans le périmètre Canada par le projet au Québec. Les 1 020 productions culturelles et les engagements par exercice de la Nouvelle-Écosse restent séparés.

## Comment lire les résultats

- L’origine repose sur le siège documenté de l’investisseur direct ou du gestionnaire identifié. Le véhicule, son domicile éventuel, la famille statistique, le pays du bénéficiaire et la province de l’actif ont des champs distincts. Une origine inconnue reste visible. Une présence commerciale, une cotation ou un fonds global ne démontrent aucune exposition indirecte.
- Les filtres géographiques utilisent la déclaration à la date de l’opération puis les informations du bénéficiaire en l’absence de valeur sur l’annonce. La province d’un actif n’est pas recopiée dans le domicile de son bénéficiaire. Une ligne étrangère n’entre au Canada que si un actif canadien est identifié. Les preuves d’opération sont affichées ligne par ligne, les preuves d’identité sur les fiches.
- Les présences par origine se recoupent. Les montants par origine n’utilisent que les parts expressément chiffrées et convertibles. Une part conjointe reste sans ventilation. Les parts de plusieurs véhicules d’un groupe sur une même opération sont consultables séparément et hors cumul de groupe et de pays si elles peuvent se recouper. Cela concerne notamment Somavrac et DalCor. Une garantie, une aide, une production ou un vendeur ne fournit aucun flux de capital privé attribuable.
- Tri des montants en équivalents CAD, montants sans conversion en fin de liste. Les montants sont conservés dans leur devise d’origine avec la date et le taux de référence quand ils existent. Un signe dollar seul sans devise corroborée reste hors cumul. Les tours annoncés, engagements et facilités ne sont pas assimilables à des décaissements. Le filtre temporel porte sur la date documentée. Une absence de preuve ne permet pas de conclure à une absence d’activité.
- La présence d’une origine est évaluée sur les participations filtrées. Le sélecteur Entité ou Groupe compte les opérations distinctes. Les graphes annuels conservent les autres filtres, les trimestres montrent l’année sélectionnée et la liste applique le trimestre choisi. Les sorties ont une liste séparée sur la fenêtre temporelle.

## Contrôles sur des cas réels

| Cas | Résultat vérifiable |
|---|---|
| Desjardins Capital | 57 opérations auprès de 50 bénéficiaires, 56 au Québec, une en Ontario, 36 secteurs renseignés et 21 sans secteur. Une seule part chiffrée, Ni2 le 16 avril 2018, 6 M CAD. |
| Groupe Desjardins | 12 entités, 75 opérations, 66 bénéficiaires, 2 parts pour 21 M CAD. Lussier ajoute une opération sans part chiffrée. |
| [TouchBistro](https://www.omers.com/news/omers-growth-equity-leads-cusd158-million-funding-for-touchbistro) | Une opération pour deux véhicules OMERS. 85 M CAD attribués à OMERS Growth Equity sur 158 M CAD. |
| [WestJet](https://www.westjet.com/en-ca/news/2025/onex-partners-and-investors-close-sale-of-equity-stake-in-westJet-to-delta-korean-air-air-france-klm) | L’annonce et la clôture sont rapprochées. La [déclaration annuelle de Delta](https://www.sec.gov/Archives/edgar/data/27904/000002790426000013/dal-20251231.htm) établit 276 M USD. Le vendeur n’est pas un investisseur entrant. |
| [Projet PAK](https://www.newswire.ca/news-releases/frontier-lithium-and-mitsubishi-corporation-complete-joint-venture-transaction-861299854.html) | Mitsubishi Corporation, 25 M CAD sur la tranche initiale en Ontario. |
| GT Gold | Le placement de 2019 et le rachat du solde de 2021 restent deux événements. La dénomination de Newmont a changé. |

## Limites et reprise

Les 13 provinces et territoires ont fait l’objet de recherches, avec une couverture très variable. Des annonces de Coveo, Dominion Dynamics, Can-Explore, Lefebvre Industri-AL, Nexus Innovations, Icentia et Solutions NovAxis ont été retrouvées sans créer de nouvelle opération identique. Les correspondances encore ambiguës avec des dépôts SEC, notamment Dapper Labs, Sanctuary, Svante, ABK Biomedical, Paper et AbCellera, restent à rapprocher. Les identités dont le pays ou le véhicule n’a pas été établi ne reçoivent pas d’origine par déduction. La preuve du gestionnaire ne suffit pas à établir le domicile du véhicule.

Aucun robot ajouté aux sites des six groupes. Les publications, tableaux sous licence, captures d’articles et références incertaines restent en dehors du dépôt. Le registre conserve des faits ponctuels et des liens. Le marqueur `facts-links` ne confère aucun droit de redistribution sur les documents sources. Les changements ne nécessitent aucun service payant, abonnement ou appel externe à l’ouverture d’une fiche.

La procédure de [relecture et publication de la base 1.0](ANATOLE_PRIVATE_MARKETS_DATABASE_1_0.md) reste applicable. Rejouer le lot deux fois avec `scripts/prepare_pm_history.py`, exiger un second différentiel vide et vérifier le condensat avant publication. Les corrections exigent `--correct`. Générer les ressources publiques avec `pnpm --dir apps/web pm:build`. Les sources de fi-curves et fi-registry restent identiques au commit de référence. Seule leur minification change dans le navigateur. Vérifier avec `node apps/web/private-markets/build.mjs --check` puis `pnpm check:performance` après compilation.

Pour revenir à l’index précédent, annuler la livraison dans une PR contrôlée et laisser le déploiement normal reconstruire l’index à partir de l’instantané antérieur. L’index est publié par remplacement atomique après audit. Aucune migration des comptes, des favoris ou des alertes n’est requise.
