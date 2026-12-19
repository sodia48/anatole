# Fonds • mise en service des observations datées

## État vérifié le 19 décembre 2026

Les deux API publiques, directement sur Render et par le site, ont retourné 62 fonds communs, 122 séries documentaires et 175 ETF. Les fiches et le comparateur concordent pour RBF270 A, RBF266 A, RBF607 F et TDB900 e. Aucun chiffre n’y est chargé. La liste des clés directes de `anatole-api` ne contient pas `FUNDS_APPROVED_FILE`. Le connecteur ne voit pas les groupes hérités. Le service déployé renvoie `stale=false` et 122 fois `document_only=true`. Cela démontre l’absence de données chargées sans prouver l’absence physique d’un fichier.

| Champ | Production | Essai privé sur 122 séries | Dont dans le délai indicatif |
|---|---:|---:|---:|
| VL | 0 | 25 | 1 |
| RFG | 0 | 33 | 33 |
| Frais de gestion | 0 | 31 | 31 |
| Risque | 0 | 31 | 31 |
| Rendements glissants | 0 | 32 | 2 |

Les colonnes privées décrivent un essai sur boucle locale. Le lot pilote de 32 séries, déjà présent hors Git, a été complété par les quatre observations RBF270 fournies pour ce contrôle. Les chiffres et les fichiers privés restent hors du dépôt et du déploiement. Ces résultats vérifient la chaîne technique. Ils ne certifient ni la réutilisation ni l’exactitude de tout le pilote. Les [conditions par gestionnaire et canaux de diffusion](funds-data-permissions.md) restent déterminantes.

## Activation après accord écrit

1. Obtenir le périmètre par code, série, devise, champ, durée, historique, calculs dérivés et canal de diffusion. Vérifier notamment les droits de mise en cache et de retrait. Le fournisseur ou son adaptateur doit livrer un tableau JSON conforme au modèle [Series](../apps/api/app/services/funds.py). La correspondance avec le document du [catalogue](../apps/api/app/data/funds_directory.json) est stricte. Aucun robot ne lit les sites des banques.
2. Installer une seule fois [le schéma dédié](../scripts/funds_storage.sql) dans le PostgreSQL existant après autorisation. Aucun DDL au démarrage. Réserver sa propriété et l’écriture des permissions à l’administrateur. Utiliser deux rôles sans droits sur les comptes, sans appartenance privilégiée et sans création de schéma. Tous deux ont besoin de USAGE sur funds_data. Le lecteur a uniquement SELECT sur la vue active. Le rédacteur lit permissions et series, insère et actualise series et insère dans imports. Vérifier les permissions effectives, y compris celles héritées de PUBLIC. Utiliser les connexions privées et les secrets du service. Ne pas réutiliser la connexion des comptes.
3. Enregistrer dans `funds_data.permissions` le code, une référence interne d’accord, les champs explicitement couverts et la date de fin incluse en UTC. La VL et sa conservation exigent `nav` et `nav_history`. Le nom de l’indice, sa devise, les rendements annuels, les références ETF et les autres observations exigent chacun leur autorisation. Un accord modifié requiert un examen de l’historique. Aucune permission n’est créée par un flux. Les fichiers locaux existants restent réservés à un usage approuvé et isolé.
4. Configurer `FUNDS_WRITER_DATABASE_URL` pour l’import et `FUNDS_DATABASE_URL` pour la lecture. Un premier import privé s’exécute par `python scripts/update_fund_series.py --source chemin-prive --postgres`. Le fichier source peut ensuite disparaître. Le stockage PostgreSQL est prioritaire sur le chargeur historique de fichiers. Les identités publiques seules restent disponibles si aucune publication n’a été approuvée.
5. Pour un fournisseur sous contrat, définir `FUNDS_FEED_URL` sur son point de livraison HTTPS sans paramètres, et si nécessaire `FUNDS_FEED_TOKEN` pour l’en-tête Bearer. Vérifier `python scripts/update_fund_series.py --remote --postgres` sur un échantillon autorisé. Les données reçues doivent être du JSON normalisé. Aucun protocole propriétaire n’est supposé pris en charge. Le transport refuse les redirections et les lots de plus de 24 Mio.
6. Avec un unique processus chargé de la synchronisation, activer explicitement `FUNDS_SYNC_ENABLED=1` pour une lecture au démarrage puis toutes les six heures. Avec plusieurs processus, préférer la commande ponctuelle depuis un ordonnanceur autorisé afin d’éviter des téléchargements répétés. L’import sérialise les publications PostgreSQL, ignore les répétitions et écrit les dates, les sources et l’empreinte du lot dans le journal. Une erreur conserve la dernière publication. Surveiller les journaux `funds_sync_failed` et `funds_refresh_failed` ainsi que la couverture. Aucune notification externe n’est configurée par le code.
7. Contrôler `/api/v1/discovery/funds/coverage`, puis exécuter `python scripts/check_funds_coverage.py --url https://anatole-api.onrender.com/api/v1/discovery/funds`. Le contrôle de livraison retourne un code non nul si un champ est manquant ou périmé, si l’inventaire a diminué ou si les témoins divergent. La CI valide ce refus sur le catalogue vide sans utiliser d’identifiants réels.

## Intégrité et retrait

Les dates de VL, RFG, frais, risque et rendements sont distinctes. Les frais exprimés en points de pourcentage sont déjà pris en compte dans les rendements nets. Le format historique local emploie la date du document lorsque les dates des frais ou du risque manquent. Le flux PostgreSQL exige les dates explicites. Les seuils indicatifs sont de 4 jours calendaires pour les VL, 45 pour les rendements glissants et 400 pour les frais et le risque. Ces délais ne démontrent pas que le dernier document du fournisseur est disponible.

Les graphiques de VL excluent les distributions. Les comparaisons de rendements totaux réinvestis exigent des années consécutives, la même devise et les mêmes périodes. Aucune interpolation quotidienne à partir d’un rendement glissant. Les mentions de période partielle indiquent les observations effectivement utilisées.

Pour retirer des droits, couper la synchronisation, raccourcir les permissions concernées et invalider immédiatement les caches de lecture des processus. Le cache se recharge normalement en cinq minutes. Pendant une panne, un instantané en mémoire reste consultable jusqu’à son échéance connue. Si un retrait anticipé ne peut être relu, arrêter la diffusion des chiffres ou redémarrer les lecteurs sans flux tant que la révocation n’est pas propagée. La révocation masque les données. Appliquer séparément les obligations contractuelles de suppression et de rétention dans le seul schéma dédié.
