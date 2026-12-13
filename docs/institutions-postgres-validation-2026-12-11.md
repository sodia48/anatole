# Institutions — validation PostgreSQL isolée du correctif

Validation du 11 décembre 2026 (America/Toronto). Branche `codex/institutions-readonly-diagnosis`, dépendante de #199 (`cd854e0bcdbe084d6e531a36b27aba8c45a79566`). Ce document complète le diagnostic du 10 décembre ; ses limites PostgreSQL sont désormais levées pour le jeu synthétique décrit ici, pas pour les données réelles.

## Résultat et périmètre

**GO pour revue du correctif en brouillon ; aucune intégration ou production autorisée par ces essais.** PostgreSQL 18.7 a conservé trois trimestres de **400 000 positions et 100 gestionnaires chacun**, soit 1 200 000 positions. La sentinelle de compte synthétique est inchangée et aucun index n'est invalide. Aucune connexion à Render, aucun dump réel, aucune migration distante, aucun déploiement et aucune ressource payante.

Deux conteneurs locaux : PostgreSQL limité à 1 CPU/1 Gio, processus de validation à 1 CPU/2 Gio. PostgreSQL utilise `--network none`, aucun port publié ; le processus de validation partage seulement son espace réseau et son loopback. Code monté en lecture seule, `/tmp` temporaire. Identifiant de base et mot de passe exclusivement synthétiques, fixés dans le script ; aucune URL de base externe acceptée. Le script refuse un `.env` et purge les variables de connexion héritées.

## Preuves mesurées

Résultat structuré : [publication à grand volume](institutions-postgres-synthetic-2026-12-11.json), [redémarrage et arrêt brutal](institutions-postgres-restart-2026-12-11.jsonl). Les temps sont des observations locales uniques, pas des percentiles ni une prévision du temps SEC réel. Le réseau SEC est simulé, et certains tests API tournaient simultanément sur la machine.

| Phase | Temps total | CPU Python | Pic RSS Python cumulé |
|---|---:|---:|---:|
| Publication initiale T1, 400 000 positions | 21,565 s | 17,544 s | 93,98 Mio |
| Collecte/reprise T2 et T3 partiels | 154,180 s | 126,134 s | 229,13 Mio |
| Récupération de deux gestionnaires | 152,186 s | 105,431 s | 229,98 Mio |
| Récupération du dernier dépôt disponible | 74,398 s | 48,650 s | 234,98 Mio |
| Amendement historique RESTATEMENT T2 | 87,031 s | 62,464 s | 338,74 Mio |
| Nouvelle exécution idempotente | 3,688 s | 1,940 s | 338,74 Mio |
| Échec injecté pendant publication / rollback | 0,744 s | 0,441 s | 338,74 Mio |
| NEW HOLDINGS après redémarrage, processus distinct | 103,089 s | non relevé | 269,73 Mio |

Les transactions de publication T2/T3 ont duré de 40,189 à 58,032 s. Les durées totales incluent découverte simulée, staging et passes de calcul ; la transaction seule n'est pas le temps de collecte. Le RSS est le maximum du processus depuis son lancement, pas l'allocation de chaque phase.

Taille PostgreSQL après le premier cycle : **775 935 679 octets**, incluant index et espace conservé après réécritures, sans prétendre mesurer l'espace minimal après maintenance. À un relevé pendant charge : deux connexions actives (dont la requête de mesure) et une inactive. Ce n'est pas un maximum de connexions échantillonné en continu. Pool du test : 5 + 5 de débordement.

À un relevé simultané : PostgreSQL 517,8 Mio / CPU 80,03 %, Python 223,8 Mio / CPU 47,50 %. Le pic cgroup PostgreSQL est de 1 074 946 048 octets, **incluant cache et mémoire noyau**, donc différent du RSS du serveur. Aucun OOM constaté sur les deux conteneurs. Pas de mesure fine du throttling, ni benchmark HTTP ou p95 dans cette mission.

Python 3.12 ; bibliothèques mesurées : SQLAlchemy 2.1.10, psycopg 3.3.10, Pydantic 2.14.4, FastAPI 0.167.0. Tests locaux avec pytest 9.2.0 / pytest-asyncio 1.5.0 ; la CI conserve les contraintes du projet, dont pytest <9.

## Scénarios vérifiés

- Trois trimestres successifs, 100 gestionnaires, 4 000 positions par gestionnaire. Les CUSIP sont synthétiques ; valeurs et parts ne représentent aucun investisseur réel.
- Interruption après 19 tables vérifiées : staging durable, ancien trimestre toujours publié ; reprise sans recommencer les dépôts déjà validés.
- Erreur réseau simulée : statut `failed/PartialSEC`, publication autorisée au seuil existant de 95 %, couverture explicitement partielle à 97/100. Reprise 99/100 puis 100/100 uniquement après disponibilité des dépôts correspondants.
- RESTATEMENT identifié par accession, CIK et période ; remplacement T2 validé ; empreinte SHA-256 des détails T3 strictement inchangée.
- NEW HOLDINGS après RESTATEMENT : ajout aux positions effectives, sans réintroduire l'original remplacé ; valeur synthétique contrôlée et T3 inchangé.
- STALE lié à l'absence d'une accession dans le manifeste publié. Une erreur ou la publication d'un autre gestionnaire ne fait pas disparaître un amendement non incorporé. Amendements du même jour couverts par tests ciblés.
- Rollback sur exception au milieu de l'itérateur de publication ; puis **processus écrivain réellement terminé avant commit**. Le lecteur concurrent ne voit que les données validées, identiques après arrêt du processus.
- Redémarrage du conteneur PostgreSQL : trois fois 400 000 positions et sentinelle intacte.
- Cinq prétendants simultanés refusés pendant un bail actif. Expiration/reprise enregistrée `LeaseExpired` ; ancien propriétaire interdit de publication. Verrou de ligne maintenu pendant la transaction.
- Réexécution idempotente : aucune nouvelle récupération de table SEC.
- Tests ciblés existants conservés : lecture des endpoints sans collecte SEC, seuil, périodes historiques, ajout/remplacement, accès aux données précédemment publiées.

La suite API complète a passé **1 012 tests** avant l'ajout du dernier test du signal d'échec après publication ZIP. Les **59 tests ciblés finaux** passent également. Les quatre contrôles GitHub doivent être vérifiés sur le commit final ; les résultats de #199 seuls ne valident pas ce correctif. Le workflow `api-tests` ajoute PostgreSQL 18 éphémère et rejoue les mêmes scénarios avec 100 gestionnaires × 10 positions pour tenir le temps de CI. Ce scénario a aussi réussi localement sur une base synthétique neuve ; il ne remplace pas la mesure à grand volume.

## Changements et automatisation

- Lecture du XML SEC brut, classification stricte RESTATEMENT / NEW HOLDINGS, aucune classification inventée.
- Réessai des gestionnaires absents, découverte des quatre derniers trimestres publiés et nouveaux trimestres, archives officielles bornées à huit pages par CIK. Un dépassement échoue explicitement au lieu d'ignorer silencieusement des archives.
- Association accession/CIK/période contrôlée ; concordance entre détail et résumé validé ; staging historique non supprimé par la publication d'un autre trimestre.
- Renouvellement et contrôle du bail ; prise en compte des anciennes exécutions interrompues ; publication atomique conservée.
- Échec SEC signalé par code de sortie non nul, **même si un ZIP a été publié**, car ce ZIP ne prouve pas la réparation de chaque amendement historique en échec.
- Workflow GitHub de contrôle SEC conservé **manuel et sans base de données**, avec installation des dépendances manquantes. Aucun nouveau collecteur planifié ajouté.
- Déploiements Vercel automatiques désactivés uniquement pour cette branche dans les configurations Git. Aucune modification des réglages Render ou de la production.

Alertes sans nouvelle infrastructure : utiliser le statut d'échec du Cron existant et ses notifications Render ; vérifier leur destinataire lors d'une intégration ultérieure autorisée. Examiner `PartialSEC`, `LeaseExpired`, absence de vérification complète depuis 36 h, couverture incomplète et accession non incorporée. Les exécutions restent en base et les endpoints exposent un message d'erreur sans secret. **La livraison effective d'une notification n'a pas été testée** ; aucun canal n'a été créé ou configuré. Un simple « 200 » ou un classement disponible ne prouve pas la réussite de la collecte.

## Limites et ordre d'intégration

1. Revoir #199 puis cette PR corrective. Garder les deux non fusionnées jusqu'à autorisation ; ne modifier aucune branche existante.
2. Après accord distinct, intégrer #199 puis retargeter le correctif vers `main`, examiner le diff cumulé et relancer les quatre contrôles sur le résultat exact. Éviter un déploiement intermédiaire de #199 seul : coordonner API et Cron sur le commit final approuvé.
3. Avant toute collecte réelle : sauvegarde récupérable, fenêtre hors Cron, vérification du verrou et du dernier snapshot, notifications existantes. Aucune nouvelle migration n'est requise par ce patch.
4. Après une collecte autorisée : vérifier manifestes des amendements, couverture T3, historique T2, code de sortie et consommation mémoire. Ne pas forcer 100/100 : RBC et American Century nécessitent des tables SEC vérifiées ; Jupiter/Janus Henderson exige un dépôt sous le CIK suivi ou une preuve de succession validée séparément.
5. Si échec avant commit, ancien snapshot conservé. Si anomalie métier après commit, arrêter les collectes et rétablir une sauvegarde Institutions approuvée ; revenir au code précédent ne supprime pas à lui seul les données déjà publiées. Aucun `down` ou changement des comptes.

La taille extrême d'un gestionnaire individuel et le chemin d'import ZIP complet ne sont pas plafonnés par ce benchmark ; le jeu contient 4 000 positions par gestionnaire. Les quatre derniers trimestres constituent une fenêtre explicite, pas une garantie de redécouverte illimitée de tous les amendements historiques. Les comparaisons des trimestres ultérieurs sont conservées telles que publiées, pas recalculées silencieusement après correction d'un trimestre ancien. La disponibilité SEC et l'identité du troisième gestionnaire manquant restent des dépendances externes.

## Reproduire et nettoyer

Construire l'image locale avec `docker build -f scripts/institutions-validation.Dockerfile -t anatole-institutions-validation:local scripts`. Démarrer PostgreSQL 18 dans un conteneur jetable nommé, réseau `none`, aucun port, base `institutions_synthetic`. Exécuter le script dans un second conteneur partageant exclusivement ce namespace réseau, code monté en lecture seule : `python scripts/validate_institutions_postgres.py --synthetic-only`. Après redémarrage PostgreSQL, lancer `--synthetic-only --verify-only`.

Conserver uniquement les résultats synthétiques et ce rapport. Supprimer les conteneurs nommés de validation et leur volume PostgreSQL jetable après les contrôles ; ne jamais utiliser `docker system prune` ni toucher à un volume non identifié. Coût de ressource distante : **0**.
