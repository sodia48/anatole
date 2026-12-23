# Alertes économiques 3.1

## Ce qui continue quand le navigateur ferme

Sur `/canada/observatoire?view=alerts`, une règle locale reste sur l’appareil. Une copie explicite vers le compte déclenche le suivi sur le serveur sans effacer la règle locale. La déconnexion ferme la session interactive et laisse ce suivi actif. Une règle suspendue ou une catégorie désactivée arrête le suivi correspondant. Un compte accepte 100 règles distinctes.

Le processus FastAPI existant lance le moteur au démarrage. Il cherche les règles dues toutes les dix secondes, par lots de 250. Il programme la prochaine vérification cinq minutes après un relevé utilisable et retente après une minute si la source manque. Cette cadence ne rend pas instantanées les séries différées. Les observations annuelles conservent leur millésime. Les sources publiques ne reçoivent jamais les seuils ni les identifiants d’un compte.

- Les règles de seuil signalent la première observation satisfaisante. Une sortie mesurée de la zone réarme la règle. Une indisponibilité, une série périmée ou une nouvelle date au-dessus du même seuil ne la réarme pas.
- Le changement du taux directeur utilise la dernière décision de la Banque du Canada et une fenêtre de sept jours. La courbe 10 ans moins 2 ans rapproche les dates communes. Les variations de rendement sont exprimées en points de base.
- Pour une adjudication, une échéance ou une décision, le moteur cherche le prochain événement. Pour les émissions et les budgets, il cherche la dernière publication recensée. Le compte à rebours ne produit pas un nouvel avis quotidien.
- Les variations annuelles du score provincial exigent au moins six provinces complètes. Les trois territoires ont leur propre indice fourni par les finances publiques. Aucune capitale ne remplace une province dans les rangs.
- Un arrêt de l’API interrompt l’évaluation. Au retour, le moteur reprend les règles dues avec les derniers relevés disponibles. Il ne reconstitue pas chaque franchissement intermédiaire lors d’une absence prolongée.

## Stockage, reprise et confidentialité

Les tables additives `macro_alert_rules`, `macro_alert_preferences`, `macro_alert_history` et `macro_alert_devices` s’installent avec la base des comptes. L’installation PostgreSQL est sérialisée par verrou consultatif transactionnel. Les évaluateurs réservent les règles par bail de 90 secondes. La requête externe se fait après libération des verrous. Le moteur revalide le compte, le bail, les préférences et l’état de la règle avant de modifier son état et d’ajouter l’événement au centre de notifications dans une même transaction. Une interruption libère les règles à la fin du bail.

Les routes privées `/api/v1/notifications/macro` exigent la session et la concordance de `X-Anatole-Account` avec le compte authentifié. L’historique est paginé par 50. Marquer les avis macro comme lus ne change pas les autres catégories. L’export du compte contient les règles, les préférences et l’historique. Il exclut les adresses d’abonnement. La fermeture du compte supprime ses données macro dans la transaction existante.

**Retour arrière.** Arrêter le processus 3.1 avant de rétablir la version précédente pour ne pas laisser tourner un évaluateur. Conserver les quatre tables et les événements, sans restauration de la base des comptes. Une version antérieure ignore ces tables. Maintenir la suppression des données macro dans le traitement des comptes fermés pendant tout retour arrière prolongé.

## Web Push facultatif

La boîte de réception interne fonctionne sans fournisseur additionnel. Le [protocole Web Push](https://www.rfc-editor.org/rfc/rfc8030) permet de réveiller le navigateur avec un message vide. Le serveur signe la requête [VAPID](https://www.rfc-editor.org/rfc/rfc8292) avec [py-vapid](https://pypi.org/project/py-vapid/), sans mettre la règle, les montants ou le profil dans le message. Le navigateur affiche un avis générique. La réception dépend du navigateur et de son système d’exploitation.

Sur l’API seulement, les paramètres facultatifs sont `MACRO_VAPID_PRIVATE_KEY` (clé P-256 brute ou DER, encodée base64url), `MACRO_VAPID_SUBJECT` (contact `mailto:` de l’exploitant) et `MACRO_PUSH_STORAGE_KEY` (clé Fernet indépendante et stable). Ne jamais mettre les clés côté client ou dans le dépôt. Sans configuration complète, seule la réception interne est disponible. Une rotation demande de réinscrire les appareils concernés.

Le navigateur demande la permission et l’abonnement est consenti par appareil. Les destinations acceptées sont les chemins Web Push attendus de Firebase, Mozilla et Apple en HTTPS uniquement. Aucun suivi de redirection. Le stockage chiffre les adresses, limite les appareils à cinq par compte et retire un abonnement expiré sur HTTP 404 ou 410. Un refus du fournisseur ne rejoue pas l’alerte interne et ne prouve jamais une réception sur appareil.

## Vérification

`python -m pytest apps/api/tests/test_macro_alerts.py apps/api/tests/test_accounts.py apps/api/tests/test_notifications.py -q` a validé 46 tests avec données synthétiques. Le test `test_browser_closed_and_signed_out_worker_restart_and_persistence` ferme la session et le client HTTP, rouvre le fichier SQLite sur un nouveau moteur, lance sa boucle sans client, puis vérifie le résultat dans une nouvelle session. Le test de signature utilise une clé jetable et un transport local sans expédition. Ces essais ne prouvent ni une réception Web Push réelle, ni le fonctionnement d’un PostgreSQL de production.
