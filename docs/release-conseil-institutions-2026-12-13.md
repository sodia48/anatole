# Release unifiée Conseil et Institutions

Branche : `codex/release-conseil-institutions`, cible `main`.
Base : `6c3d7999faaf4b12685dd884378ccadc77465527`.

## Assemblage unique

Deux fusions de branches cumulatives, sans rejouer leurs commits historiques :

1. Institutions `27d053c8779304166739e16f7966d5cca957ece4` (#199 + #204).
2. Conseil/Smart Match `eab177c55ae7b1ce1b2b03860e6c739553f30d39` (#200 à #203).

Les trois correctifs indépendants du candidat `c93694e` sont repris : COPY dans la même
transaction, stabilité des interactions et tests E2E, attente de redirection avant axe,
protection des clics Conseil avant hydratation. Aucun moteur historique supprimé.
Les conflits se limitaient aux listes de branches CI et aux exclusions Vercel.

Le code applicatif, les tests et les scripts PostgreSQL correspondent au candidat déjà validé.
Seules les listes de branches CI/Vercel et ce document changent. La nouvelle branche est exclue
des déploiements Vercel ; elle exécute les quatre gates et les 162 répétitions sans retries.
Les six PR d'origine ne sont ni fusionnées, ni réécrites, ni fermées par cette opération.
Cette PR de release devient le point d'intégration unique proposé vers main.

## Validation

Référence réutilisée, non présentée comme un nouveau benchmark : PostgreSQL 18.7 isolé,
1,2 million de positions synthétiques sur trois trimestres, persistance après redémarrage,
amendements historiques/NEW HOLDINGS, reprise, couverture 97→99→100, exclusion des écrivains,
rollback après doublon COPY/lock timeout/processus tué. Pic Python 339,33 Mio ; transactions
20,215–40,781 s. Profil comparable INSERT→COPY : 24,84→11,30 s, republication 33,56→16,40 s.

Le banc PostgreSQL disposait de 1 Gio, la production de 256 Mio : capacité de publication réelle
non garantie. L'ancien pic de 146 s n'est pas imputé à une cause production non mesurée.
Les trois gestionnaires réellement manquants et les accessions SEC réelles ne sont pas corrigés
par des données inventées ; leur disponibilité sera vérifiée lors d'une collecte autorisée.

Les quatre gates sont relancés sur le SHA de cette release, ainsi que les six parcours instables
sur trois appareils, trois répétitions et trois runners indépendants, zéro retry.
Les résultats finaux et liens des runs sont fournis avec la PR / l'artefact final ; aucun lancement
de workflow ne vaut succès. Les budgets et retries restent inchangés.

## Sécurité opérationnelle

Aucun export réel ou restauration risquée n'est autorisé par ce document. La méthode Windows
précédemment bloquée n'est pas répétée. Le PITR fournisseur reste une possibilité de récupération,
pas une restauration testée : sa destination est une nouvelle instance payante et reprend la liste
IP source. Sans preuve d'isolement préalable et sans dépense autorisée, ne pas déclencher ce clone.
Ne pas remplacer ce contrôle par une base logique sur une instance partageant les privilèges.

Le Cron existant conserve sa commande `python scripts/sync_institution_store.py --if-new`.
Les notifications d'échec sont configurées, mais leur réception effective n'est pas prouvée.
Ne pas déclencher un run manuel pendant un run actif ni provoquer une erreur dans une collecte réelle.
Aucun service ou Cron de diagnostic supplémentaire, aucun nouveau forfait.

## Opération de livraison unique proposée

Seulement si les conditions de sécurité sont démontrées et les opérations sensibles autorisées :

1. Consigner sauvegarde récupérable, restauration testée, opérateur et versions actuellement servies.
2. Geler Auto-Deploy de l'API et du Cron ; attendre l'écrivain puis suspendre le calendrier du Cron.
   Bloquer les builds Git Vercel sans mettre le site en pause ; examiner les queues existantes.
   `anatole-public-beta` suit un autre dépôt et est déjà suspendu : ne pas le réactiver.
3. Fusionner **une seule PR de release**, normalement, après quatre gates verts. Aucun merge
   intermédiaire des six PR historiques. Relancer les gates sur le SHA main résultant et vérifier
   que son arbre applicatif correspond exactement à la release testée.
4. Déployer ce SHA précis sur l'API ; contrôler health, comptes, sessions et ancien frontend.
   Les correctifs Institutions ici sont compatibles avec le schéma existant ; aucune migration
   destructive ni nouvelle migration non examinée.
5. Déployer le même SHA Cron, puis une première collecte supervisée explicitement autorisée.
   Surveiller mémoire/transactions/verrous, périodes, manifestes, trimestres historiques et erreurs.
6. Déployer/promouvoir le frontend final ; vérifier Conseil, Smart Match et ses sources/fraîcheur,
   comptes/consentements, Institutions, desktop/Pixel/iPhone. Réactiver seulement les déclencheurs approuvés.

Seuils opérateur proposés, non configurés : transaction 60 s avertissement / 120 s critique ;
mémoire Cron 512 Mio / 1 Gio soutenus ; PostgreSQL 75 % / 90 %. Ne jamais tuer automatiquement
la base, modifier les timeouts globaux ou supprimer un bail. Une annulation du seul collecteur
nécessite identification certaine, autorisation et vérification du rollback.

Retour arrière : avant commit, rollback transactionnel ; après commit, conserver les preuves,
arrêter les collectes suivantes et revenir aux artefacts applicatifs compatibles. Aucun rollback
de code ne rétablit des données. Jamais de restauration globale écrasant les comptes utilisateurs,
ni de `down`. Toute réparation Institutions doit être ciblée, isolément validée et autorisée.

Si la restauration sécurisée ou la réception d'alerte restent non démontrées, finaliser cette release
et ses preuves mais **ne pas fusionner/déployer automatiquement** : NO-GO production, sans bloquer
la livraison du code. Aucun secret, dump réel ou contenu de compte dans la PR ou ses artefacts.
