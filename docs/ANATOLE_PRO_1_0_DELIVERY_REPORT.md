# Anatole Pro 1.0 · Rapport de livraison

**[PR #220](https://github.com/sodia48/anatole/pull/220) · Version de validation avant fusion** sur `codex/anatole-pro-1-0` vers [main](https://github.com/sodia48/anatole/tree/main). La base initiale `db9b952ae4d5039c61692b8004d7bfcf075f6e07` intègre Taux 4.0 et Institutions 3.0. La mise à jour sur `3742341303b0ef3b360694960fcfc8dd3f6766b1` préserve également les PR #221 et #222. Le budget de cette deuxième référence est de 2 205 052 octets de JavaScript et 521 616 octets de scripts publics. La clôture après fusion rapporte les identifiants effectivement déployés et les captures dans les preuves jointes à la livraison. Aucun état de production n’est présumé dans cette révision.

## Résultats et méthode

Le contrôle de non-régression a conduit à conserver le tableau standard du Screener, à mesurer la zone réellement dessinée lors de la restauration de l’axe de comparaison et à protéger l’éditeur de notes de la barre de navigation mobile. Le test de sauvegarde vérifie aussi la zone tactile. Les douze contrôles ciblés ont réussi en local et la sauvegarde a été répétée trois fois sur chaque profil. Les traductions du Screener, des notifications et du comparateur sont fournies par page.

Les validations incluent les calculs sur séries synthétiques, la non-confusion des cotations US et TSX, le refus des bornes incohérentes, l’absence de résultats inventés, le maintien du dernier calcul lors d’une panne, la persistance locale, les vues liées et le masquage du futur. Les [exécutions du Quality Gate](https://github.com/sodia48/anatole/actions/workflows/quality-gate.yml) fournissent la preuve sur le commit exact. Les tests locaux ont identifié un décalage des bornes au redimensionnement de l’échelle de prix et une interaction avant hydratation sur iPhone. Le test de zoom exige maintenant un changement de plage et le même résultat dans les quatre vues. Les tests web incluent aussi les comparateurs de fonds et les parcours historiques de Taux.

Budget initial du JavaScript de production sur `main` de 2 203 406 octets pour un plafond de 2 209 777. Scripts publics de 519 234 octets pour 524 288 autorisés. Les libellés bilingues propres à une page sont désormais passés depuis le serveur. Ils peuvent augmenter le poids initial RSC de la page concernée. Ni seuil ni contrôle modifié.

### Preuves obtenues avant publication

Sur [le premier commit de la PR](https://github.com/sodia48/anatole/actions/runs/50695746060), GitHub a validé 1 504 tests API, 322 tests mobiles, 132 tests web et 5 contrôles complémentaires. La mesure JavaScript était de 2 204 790 octets avant l’ajout des dernières graduations et de la légende. La référence de déploiement reste le dernier commit validé par les quatre contrôles sur [la PR](https://github.com/sodia48/anatole/pull/220/checks).

Les 21 scénarios locaux Pro répartis sur trois profils ont réussi après correction de la synchronisation des graphiques, dont un scénario iPhone à relancer isolément après un dépassement du délai lors d’un test concurrent. La durée isolée de ce scénario a été de 48,1 s. Les limites et le nombre de tentatives du projet restent inchangés.

La première prévisualisation Vercel a rendu les onze pages contrôlées en HTTP 200. Le premier essai local du nouveau comparateur appelait encore l’ancienne API et recevait un 404. Une reconstruction de Next.js avec l’URL de l’API de la même branche a permis de vérifier les 17 contrôles du parcours de Banque Nationale sur les flux publics. Ne valider la disponibilité publique du comparateur qu’après la mise à jour des deux services.

La relecture prend ses décisions à la clôture et exécute les ordres simulés à l’ouverture observée suivante. Elle reconstitue les unités à partir des fractionnements connus, sans distribution réinvestie, comblement des séances absentes ou change aux taux actuels. Les historiques peuvent subir des corrections du fournisseur.

### Données et calculs

- Comparaisons en devise native des cours non réinvestis. Les cours historiques du fournisseur peuvent être ajustés des fractionnements. Le prix d’un contrat à terme continu n’est pas la performance d’une stratégie de roulement.
- Dernière observation disponible dans chaque période commune, avec la date réelle pour chaque ligne. Le pas le moins fréquent détermine les regroupements. Aucun remplissage des cotations manquantes. Les périodes des indicateurs macroéconomiques ne donnent pas leur date de publication. Ces indicateurs ne servent jamais de signal anticipé dans la relecture.
- Base 100 par division par la première valeur si celle-ci est positive. Variations relatives des cours en pourcentage et variations absolues des taux en points de base. Recul mesuré depuis le maximum courant. Écart-type échantillonnal annualisé sur 252, 52 ou 12 intervalles selon le pas. Pour le risque, exclusion des écarts supérieurs à 7, 12 ou 42 jours. Pearson sur variations, au moins 20 intervalles non constants. La corrélation n’implique aucune causalité.
- Essai local sur flux publics de NA.TO, ^GSPTSE et BOC:10Y, 247 variations communes du 18 décembre 2025 au 16 décembre 2026 en CAD, points et %. Sur Apple, XIU, WTI, CAD/USD et IPC, seulement 10 variations mensuelles communes, donc aucune corrélation. Les tests de calculs emploient séparément des valeurs synthétiques.
- Services existants de cours Yahoo Finance, [Valet](https://www.bankofcanada.ca/valet/docs), dépôts réglementaires [SEC](https://www.sec.gov/edgar/search/), rapports des émetteurs, compositions datées iShares XIU et XIC. Couverture partielle. Le répertoire de fonds n’est pas une liste exhaustive de détenteurs. Aucun nouveau contrat, aucune nouvelle API payante ni nouvel appel IA obligatoire. Les droits de redistribution commerciale des flux tiers ne sont pas présumés. Les exports sont limités aux résultats dérivés et aux informations locales.

## Suivi des 90 demandes

✅ vérifié en production · 🟡 partiel ou preuve de production manquante · 🔴 bloqué · ⚪ absent. Les limites restent applicables aux périmètres vérifiés. Les numéros désignent les exigences et non des boutons.

### Cockpit et espace de travail

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 1 | Permettre le déplacement des widgets par glisser-déposer | 🟡 | Mode Personnaliser, poignée sur ordinateur, boutons Monter et Descendre au clavier et sur mobile. |
| 2 | Permettre le redimensionnement des cartes et graphiques | 🟡 | Deux largeurs sur grille adaptative. Pas de taille libre en pixels. |
| 3 | Permettre de masquer et de réafficher les widgets | 🟡 | Masquage par widget. La configuration minimale conserve les commandes de restauration. |
| 4 | Permettre la création de plusieurs espaces de travail personnalisés | 🟡 | Huit modèles duplicables, renommables et réinitialisables. |
| 5 | Créer un modèle d'espace consacré aux dividendes | 🟡 | Modèle Dividendes. Un taux absent ne devient jamais un taux nul. |
| 6 | Créer un modèle consacré aux matières premières et aux ressources naturelles | 🟡 | Modèle Ressources avec le périmètre de marché disponible. |
| 7 | Créer un modèle consacré à l'économie canadienne | 🟡 | Modèle Canada, accès au contexte économique. |
| 8 | Permettre l'affichage simultané de plusieurs listes de surveillance | 🟡 | Groupes multiples par étiquettes dans le suivi. La liste source reste unique. |
| 9 | Synchroniser les widgets lorsqu'un utilisateur sélectionne une entreprise | 🟡 | Le sélecteur de société pilote les blocs compatibles et le bandeau de recherche. |
| 10 | Restaurer automatiquement le dernier espace de travail utilisé | 🟡 | Le dernier espace est mémorisé. Vérifier aussi le cas d’un stockage local refusé. |

### Comparateur multi-actifs

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 11 | Comparer plusieurs actions sur un même graphique | 🟡 | Jusqu’à cinq séries. Comparaison de titres existante et panneau Marchés et économie. |
| 12 | Comparer une action avec un FNB | 🟡 | XIU et VFV en accès rapide. Les distributions ne sont pas réinvesties. |
| 13 | Comparer une action avec un indice boursier | 🟡 | Indices TSX, S&P 500 et Nasdaq en points. |
| 14 | Comparer une entreprise avec une matière première | 🟡 | WTI, Brent et or via contrats continus. Le roulement peut influencer les cours. |
| 15 | Comparer un titre avec un indicateur macroéconomique | 🟡 | Séries Valet, taux directeur, Canada 2 et 10 ans, IPC annuel, préférentiel et hypothèque. Pas de série de consommation des ménages raccordée. |
| 16 | Généraliser les comparaisons en base 100 | 🟡 | Rebasage à la première observation commune strictement positive. Si la base est nulle ou négative, aucun indice relatif n’est publié pour la série. |
| 17 | Calculer les corrélations historiques | 🟡 | Pearson sur les variations alignées. Au moins vingt intervalles et deux séries non constantes. |
| 18 | Ajouter une matrice de corrélation interactive | 🟡 | Cellules de la matrice sélectionnables au toucher, à la souris et au clavier. |
| 19 | Comparer la volatilité, les performances et les pertes maximales | 🟡 | Rendements nominaux en devise native, volatilité et recul maximal. Les taux sont en points de base. |
| 20 | Enregistrer et restaurer les comparaisons favorites | 🟡 | Dix configurations locales, choix de période et bornes personnalisées. |

### Tableaux et dispersion

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 21 | Permettre la personnalisation des colonnes du Screener | 🟡 | Colonnes mémorisées, ratios limités aux instantanés disponibles en cache pour éviter des centaines de requêtes. |
| 22 | Permettre l'enregistrement de modèles de ratios | 🟡 | Nommage, rappel et retour aux colonnes standard, sans inscription. |
| 23 | Créer des tableaux financiers personnalisables | 🟡 | Sélection persistante des colonnes des états financiers. |
| 24 | Transformer une ligne financière en graphique en un clic | 🟡 | Sélection directe de la ligne dans les états. |
| 25 | Afficher les moyennes historiques sur 3, 5 et 10 ans lorsque disponibles | 🟡 | Moyennes sur exercices terminés uniquement. Une fenêtre incomplète reste indisponible. |
| 26 | Afficher les percentiles historiques de valorisation | 🟡 | Rang observé sur 5 à 252 dates distinctes par processus. Aucun historique rétrospectif inventé. Une série durable reste nécessaire pour survivre aux redémarrages. |
| 27 | Comparer les ratios avec les médianes sectorielles | 🟡 | Médianes des pairs éligibles du module Pairs. Aucune substitution par un autre secteur. |
| 28 | Ajouter des graphiques de dispersion interactifs | 🟡 | Axes, taille et couleur, secteur, marché, seuil de capitalisation CAD et période du momentum. Les ratios non chargés restent absents. |
| 29 | Ajouter des graphiques miniatures dans les tableaux | 🟡 | Séries courtes issues des cours du Screener, sans requête par ligne. |
| 30 | Permettre l'exportation des analyses en CSV et PDF dans le respect des droits de redistribution | 🟡 | CSV dérivé des scores et signaux Anatole. PDF via impression du navigateur. Les cotes et agrégats de tiers sont exclus. |

### Traçabilité

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 31 | Rendre les chiffres financiers interactifs | 🟡 | Indicateurs du Diagnostic et lignes des états. Certains chiffres tiers ne portent pas de détail de calcul. |
| 32 | Permettre de consulter leur source originale lorsqu'elle est connue | 🟡 | Liens HTTPS du document lorsqu’ils sont disponibles. Une source générique ne prouve pas la publication primaire. |
| 33 | Afficher la date de publication | 🟡 | Date déclarée par la source. Les dates inconnues ne sont pas remplacées par la date de lecture. |
| 34 | Afficher la période comptable | 🟡 | Période d’exercice et dates des observations sous-jacentes. |
| 35 | Afficher la devise et l'unité d'origine | 🟡 | Unités et devise de présentation. L’original n’est indiqué que si le fournisseur le communique. |
| 36 | Expliquer les formules des ratios financiers | 🟡 | Formules déterministes des indicateurs internes. Les ratios opaques restent identifiés comme tels. |
| 37 | Présenter les données utilisées dans chaque calcul | 🟡 | Entrées des calculs internes et rapprochement indépendant lorsque les entrées sont disponibles. |
| 38 | Identifier les données retraitées ou corrigées | 🟡 | Évolutions et amendements de dépôt. Un amendement ne prouve pas à lui seul un retraitement. |
| 39 | Afficher la fraîcheur des données | 🟡 | Horodatage ou avertissement si l’instantané est ancien. |
| 40 | Présenter le niveau de couverture financière de chaque entreprise | 🟡 | Couverture observée rapportée aux possibilités du diagnostic, sans note de qualité globale. |

### Indicateurs sectoriels

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 41 | Banques — CET1, marge nette d'intérêt, provisions, prêts | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 42 | Assurances — Ratio combiné, primes, solvabilité | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 43 | Immobilier — FFO, AFFO, occupation, durée des baux | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 44 | Mines — Production, réserves, AISC, coûts | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 45 | Pétrole et gaz — Production, réserves, coûts d'exploitation | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 46 | Technologies — ARR, MRR, rétention, revenus récurrents | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 47 | Télécommunications — ARPU, désabonnement, abonnés | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 48 | Transport aérien — Taux de remplissage, RASM, CASM | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 49 | Commerce de détail — Ventes comparables, magasins, rotation des stocks | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |
| 50 | Services publics — Base tarifaire, investissements, endettement | 🟡 | Extraction limitée aux libellés explicites des rapports admissibles. Voir le relevé réel par émetteur. Aucune extrapolation à partir du secteur. |

### Analyse financière

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 51 | Détecter les accélérations et ralentissements de croissance | 🟡 | Variation de la croissance entre exercices comparables. |
| 52 | Détecter les améliorations et détériorations des marges | 🟡 | Variation des marges en points de pourcentage. |
| 53 | Détecter les hausses inhabituelles de l'endettement | 🟡 | Seuil explicite de vigilance de 20 % sur un an, hors banques et assurances. |
| 54 | Détecter la dilution des actionnaires | 🟡 | Évolution du nombre d’actions comme indice de dilution possible. La cause n’est pas déduite. |
| 55 | Identifier les rachats d'actions documentés | 🟡 | Rachats uniquement sur publication officielle exploitable. |
| 56 | Comparer automatiquement deux publications trimestrielles | 🟡 | Comparaison des publications quand deux périodes admissibles existent. |
| 57 | Identifier les changements financiers les plus importants | 🟡 | Variations classées par signal documenté et sans objectif de cours. |
| 58 | Générer une synthèse financière structurée | 🟡 | Synthèse déterministe issue des données présentes. Aucun appel IA requis. |
| 59 | Présenter les forces et les risques financiers observables | 🟡 | Forces et risques observés, sans interprétation en recommandation. |
| 60 | Générer une fiche de recherche financière téléchargeable | 🟡 | Fiche locale au format texte. Les valeurs secondaires non redistribuables restent exclues. |

### Graphiques et configurations

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 61 | Permettre l'affichage simultané de deux, trois ou quatre graphiques | 🟡 | Deux à quatre panneaux sur ordinateur. Le mobile privilégie un panneau sélectionnable à la fois. |
| 62 | Synchroniser les curseurs entre les graphiques | 🟡 | Synchronisation sur l’axe temporel. Pas d’invention d’une bougie manquante. |
| 63 | Synchroniser le zoom, les périodes et les plages temporelles | 🟡 | Les plages et la période sont liées entre vues compatibles. |
| 64 | Enregistrer des configurations graphiques complètes | 🟡 | Paramètres et disposition associés au titre. Les anciennes dispositions restent lisibles. |
| 65 | Ajouter ou perfectionner le véritable mode plein écran | 🟡 | Plein écran natif si pris en charge. Vérifier le comportement de repli sur navigateur mobile. |
| 66 | Améliorer la précision des outils de dessin | 🟡 | Accrochage aux cotations et outils existants. |
| 67 | Mesurer le rendement entre deux points sélectionnés | 🟡 | Mesure entre points sélectionnés. |
| 68 | Mesurer la durée et l'amplitude d'un mouvement | 🟡 | Distance temporelle et amplitude du mouvement. |
| 69 | Ajouter des annotations personnelles persistantes | 🟡 | Annotations conservées dans la configuration. |
| 70 | Afficher les événements financiers sur les graphiques | 🟡 | Événements sourcés quand disponibles. Si la date de dépôt 13F manque, la fin de période ne constitue pas une date de publication. |

### Relecture et simulations

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 71 | Permettre de rejouer une période boursière passée | 🟡 | Relecture locale des observations datées, en devise d’origine. |
| 72 | Masquer les données futures pendant la simulation | 🟡 | Écran de relecture dédié. L’historique est chargé côté navigateur, ce n’est pas un environnement sécurisé d’examen. |
| 73 | Permettre de régler la vitesse de lecture | 🟡 | Sélection de vitesse et pause. |
| 74 | Permettre d'avancer bougie par bougie | 🟡 | Avance manuelle d’une séance. |
| 75 | Simuler des achats et ventes historiques | 🟡 | Ordres simulés uniquement. Pas de courtage. Dividendes exclus. |
| 76 | Enregistrer les résultats des simulations | 🟡 | Dernier bilan local par compte et par symbole. Archivage multiple possible par téléchargement. |
| 77 | Comparer la stratégie simulée avec un indice | 🟡 | Comparaison avec l’indice sur données compatibles. Pas de conversion FX implicite. |
| 78 | Afficher les pertes maximales et les périodes de recul | 🟡 | Pertes maximales et périodes de recul observées. |
| 79 | Intégrer les frais de transaction simulés | 🟡 | Coût saisi par ordre. Aucune hypothèse de commission réelle imposée. |
| 80 | Produire un rapport détaillé de simulation | 🟡 | Rapport local de simulation avec hypothèses et opérations. |

### Suivi et alertes

| Nº | Fonction | État | Preuve, limite et suite |
|---:|---|:---:|---|
| 81 | Organiser les listes de surveillance par secteur | 🟡 | Groupes construits à partir des secteurs disponibles. |
| 82 | Permettre l'ajout d'étiquettes de couleur personnalisées | 🟡 | Étiquettes personnalisées et couleur. |
| 83 | Ajouter des notes personnelles pour chaque titre | 🟡 | Notes propres à chaque symbole, sans transfert automatique à un assistant. |
| 84 | Afficher des graphiques miniatures dans les listes | 🟡 | Miniatures sur demande à partir de l’historique disponible. |
| 85 | Afficher les résultats financiers à venir lorsqu'ils sont confirmés | 🟡 | Une date unique non estimée est nécessaire. Le calendrier peut fournir exclusivement des estimations. |
| 86 | Créer des alertes combinant plusieurs conditions | 🟡 | Deux conditions par règle. Vérification dans le moteur de surveillance existant. |
| 87 | Détecter les croisements de moyennes mobiles | 🟡 | Croisements sur observations suffisantes. Pas de déclenchement si la fenêtre manque. |
| 88 | Détecter les volumes inhabituels | 🟡 | Volume relatif comparé à l’historique admissible. |
| 89 | Détecter les nouveaux sommets et creux sur 52 semaines | 🟡 | Sommets et creux annuels sous réserve de séries suffisantes. |
| 90 | Générer un résumé quotidien personnalisé | 🟡 | Résumé lié à la planification existante. Aucun envoi réel déclenché pendant la validation. |

## Navigation interconnectée

🟡 Parcours à confirmer sur les services publiés.

La cotation explicite est prioritaire. Le stockage de session contient l’identité du titre, la période, les pairs et la référence lorsque disponibles. Le contexte ne transporte ni coût, ni quantité, ni position privée. L’accès à l’assistant reste une action de l’utilisateur. Une sélection épinglée est conservée lorsqu’un autre lien explicite est ouvert.

| Accès | Vérification et limite |
|---|---|
| Cockpit et Focus | Sélecteur, identité, graphique, états, diagnostic et écosystème du titre. |
| Institutions | Recherche par valeur. Une déclaration 13F ne prouve pas l’actionnariat canadien complet. |
| Canada 360 et Taux | Six pistes économiques documentées et courbe canadienne. Le siège n’est pas assimilé à la répartition des revenus. |
| Comparateur | Groupe de banques canadiennes ou titre et indice, période compatible, panneau de séries. |
| Fonds | Deux compositions datées. NA.TO figure dans les instantanés XIU du 16 juillet et XIC du 18 décembre 2026 vérifiés localement. |
| Initiés, Actualités | Filtrage disponible pour les déclarations et les publications couvertes. |
| Portefeuille et Assistant | Repérage d’une ligne existante sans ordre, partage de position ou autorisation implicite. |

Les émissions de notifications réelles, les modifications d’un compte tiers et les souscriptions sont exclues de la campagne de vérification. Les tests mobiles utilisent des navigateurs émulés.

## Retour arrière

En cas de panne critique, identifier le SHA publié et suspendre les opérations de validation. Préparer depuis le dernier état de main une PR annulant exclusivement le commit de fusion Pro avec `git revert -m 1 <SHA-de-fusion>`. Vérifier les modifications intervenues depuis, les quatre contrôles, la compatibilité des préférences et les réponses sur un compte de test. Vérifier ensuite les versions Render et Vercel, les parcours historiques et les budgets. Aucune suppression de comptes, restauration de base ou réécriture de main.
