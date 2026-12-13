# Anatole — fermeture des risques, 12 décembre 2026

Branche indépendante `codex/integration-hardening-2026-12-12`, issue de la répétition
`4660a6215537fc13ddb11822cfa296e84280c20a`. Les six PR et `main` restent intacts.
Aucune opération de production n'est autorisée par ce document.

## Corrections et preuves locales

- PostgreSQL : l'insertion des positions représentait l'essentiel du temps SQL.
  COPY psycopg remplace les INSERT individuels, par gestionnaire, dans la même
  transaction SQLAlchemy. Index, contraintes, snapshot final et manifestes restent
  atomiques. Aucun changement de schéma ni de forfait.
- Profil comparable sur PostgreSQL 18.7 local, sans réseau, 1 CPU/1 Gio pour
  PostgreSQL, 1 CPU/2 Gio pour Python : 100 gestionnaires × 4 000 positions.
  INSERT : publication 24,84 s / republication 33,56 s ; COPY : 11,30 s / 16,40 s.
  CPU Python : 19,92/20,37 s contre 5,38/5,59 s. RSS Python : 94,14 contre
  91,40 Mio au maximum. WAL : 270,49/417,95 Mo contre 260,71/317,78 Mo.
  Aucun verrou non accordé échantillonné pendant ces publications sans concurrent.
  Ce sont des mesures locales, pas des p95 ni des garanties Render.
- Le pic antérieur de 146 s n'est pas reproduit dans ce profil simple. La charge
  de l'hôte et le travail de préparation des détails dans la transaction comptent :
  un essai COPY concurrent aux E2E prenait 45/53 s. Ne pas présenter cette variation
  comme une mesure du CPU ou des verrous en production.
- Le validateur PostgreSQL ajoute un doublon de clé pendant COPY et un verrou
  concurrent avec `lock_timeout=100ms`. Il exige la conservation du dernier
  snapshot. Les tests d'amendements historiques, NEW HOLDINGS, 97→99→100,
  interruption du processus, reprise et exclusion des collecteurs sont conservés.
- E2E Taux & Obligations : la trace CI montre deux arbres, dont un sous le conteneur
  caché Next `#S:0`. Le test vérifie l'unicité de l'arbre visible au lieu d'évaluer
  aussi le fragment de streaming caché.
- E2E Canada 360 : la trace montre des interceptions par la navigation inférieure
  et des déplacements entre calcul des coordonnées et clic. Le défilement mobile
  global est instantané ; les actions explicites, dont « Dernier message », gardent
  leur animation locale. Le test vérifie aussi que le formulaire est initialisé.
- E2E Conseil : restauration du défilement avant peinture, sans animation ni callback
  tardif ; le test attend le cockpit différé avant d'ouvrir la section située dessous
  et vérifie réellement son état ouvert. Un échec local distinct de chargement CSS
  reste tracé, sans être dissimulé par des retries.
- Référence locale avant correction : 26/27 passages, zéro retry. Le passage en
  échec présente `ERR_TOO_MANY_RETRIES` / `ChunkLoadError` sur une feuille CSS.
  Les trois répétitions CI indépendantes utilisent chacune 3 répétitions des trois
  parcours sur desktop, Pixel et iPhone, avec `--retries=0` : 81/81 passages réussis
  sur `2aeb81f`. Les quatre gates sont également verts sur ce commit, mais la suite
  générale a révélé une quatrième intermittence, documentée ci-dessous.
- L'audit axe de `/qualite` commençait avant la redirection de cette route historique
  vers `/parametres?section=quality`, détruisant son contexte JavaScript. Il attend
  désormais explicitement la destination, comme le fait déjà le test `/compte`.
  Ce scénario rejoint les trois exécutions indépendantes, soit 108 passages attendus
  sur le commit suivant, sans retries. Les contrôles complets sont relancés.
- Validation PostgreSQL volumique réussie : trois périodes de 400 000 positions,
  publications entre 20,215 et 40,781 s, RSS Python maximal 339,33 Mio, aucun index
  invalide. Doublon COPY, lock timeout et processus tué préservent l'état publié.
  Après redémarrage : 1 200 000 positions conservées ; amendement additionnel
  vérifié en 5,135 s, RSS maximal 214,98 Mio.

Les résultats définitifs des quatre gates, répétitions et grands volumes sont
livrés dans l'artefact de clôture avec leurs SHA et liens. Un lancement ne vaut
pas validation. Aucun seuil JavaScript ni nombre de retries n'est augmenté.

Complément du 13 décembre : les 108 répétitions sur `fe64beb` réussissent sans
retry. Sa suite complète est verte mais compte deux autres intermittences
(1 070 réussites, 2 flaky, 89 ignorés). Les traces montrent les mêmes deux causes
sur d'autres parcours : fragment Next caché `#S:0` pour le comité, cockpit différé
apparaissant pendant le clic sur l'atelier Conseil V5. Les assertions de présence
unique visible et d'attente du cockpit sont appliquées à ces parcours, avec
vérification de l'ouverture effective. Les six scénarios sont désormais répétés
sur trois appareils et trois runners indépendants, soit 162 passages sans retries
attendus. Aucun test n'est retiré ; les preuves antérieures restent dans l'artefact.

Le test local a également reproduit deux clics initiaux perdus avant hydratation
de Conseil (desktop/Pixel, sans erreur de chargement du cockpit). Les boutons
de navigation et de mode sont maintenant désactivés uniquement tant que le profil
et les préférences ne sont pas restaurés ; un clic ne peut plus sembler accepté
alors que ses handlers ne sont pas prêts. Le test garde un seul clic, sans retry.

## Sauvegarde réelle : lecture seule

La page Recovery chargée de `anatole-postgres` confirme **3 jours** de PITR.
Le formulaire proposait le dernier point **2026-12-12 15:24:59 UTC−05:00**, soit
**20:24:59 UTC** ; il a été annulé, sans démarrer de restauration. Les exports
sont retenus au moins 7 jours ; aucun export daté n'était listé. L'état initial
« 7 jours / boutons désactivés » était transitoire pendant le chargement et ne
constitue pas la configuration réelle. La bannière de paiement n'est pas retenue
comme preuve d'indisponibilité, conformément à la précision de l'utilisateur.

RPO proposé : au plus 15 minutes, à revérifier sur le dernier point disponible
au moment de la fenêtre. Ce n'est pas un SLA mesuré. RTO cible proposé : 60 minutes
pour remise à disposition de l'application, à confirmer par la restauration
chronométrée ; aucune durée réelle de restauration actuelle n'est revendiquée.

### Test de restauration à autoriser

Destination recommandée : nouveau cluster PostgreSQL 18.7 **local**, sur une machine
distincte de Render, conteneur sans réseau ni port publié, stockage temporaire propre,
aucun montage du profil utilisateur, aucun rôle ou identifiant de production.
Coût cloud additionnel : **0 $ US**. Pas de nouvelle base Render ni de base logique
sur une instance partagée. Vérifier capacité locale et protection du stockage avant
de télécharger des données réelles. La restauration PITR Render par défaut recopie
la liste d'accès IP : elle n'est donc pas la procédure isolée retenue ici.

Après autorisation explicite de l'export et de la restauration :
1. Créer un export cohérent, relever horodatage et empreinte, télécharger vers un
   emplacement local protégé hors Git/artefacts publics. Ne jamais imprimer son URL
   signée, les secrets ou le contenu des lignes.
2. Restaurer dans le cluster vierge avec `pg_restore --no-owner --no-privileges
   --exit-on-error --single-transaction`. Aucun accès sortant possible ; aucune
   connexion à la production depuis le conteneur.
3. Vérifier agrégats par table et période, contraintes/index valides, intégrité
   référentielle, manifestes SEC, accès applicatif en lecture et persistance après
   redémarrage. Comparer à l'instantané de l'export, pas aux comptes vivants évoluant
   entre-temps. Mesurer toutes les étapes du RTO.
4. Après autorisation de suppression, retirer conteneur, volume et copie téléchargée.
   Conserver uniquement résultats agrégés et empreintes sans données personnelles.

## Notifications : configuration prouvée, livraison à tester

Le Cron hérite de « Only failure notifications ». La destination du workspace est
**Email**, vérifiée dans Notifications. Le passage du 12 décembre à 09:17 UTC est
affiché réussi ; aucun passage supplémentaire n'a été déclenché.
Les tests existants exigent un code non nul en cas de PartialSEC même si le ZIP
est publié. Ils ne prouvent pas la réception d'un courriel Render.

Test contrôlé à autoriser séparément, sans nouvelle infrastructure : pendant une
fenêtre sans collecte active, suspendre la planification et l'auto-déploiement,
remplacer temporairement la commande par `python -c "raise SystemExit(1)"`, lancer
une seule exécution sans import ni connexion DB, vérifier l'échec et la réception
chez le destinataire autorisé, rétablir exactement commande/planification/réglages.
Ne pas effectuer cette procédure tant qu'elle n'est pas approuvée. Un Cron qui ne
démarre jamais peut ne pas envoyer d'alerte d'échec : prévoir aussi un contrôle
quotidien de dernière exécution et de fraîcheur, avec responsable identifié.

## Coordination des déploiements à autoriser

Lecture Render du 12 décembre :

| Service | Dépôt / branche | Déclencheur | Action prévue |
|---|---|---|---|
| anatole-api | sodia48/anatole main | After CI Checks Pass | Suspendre l'auto-déploiement avant les merges |
| Cron 13F | sodia48/anatole main | After CI Checks Pass ; 17 9 * * * UTC | Suspendre séparément planification et auto-déploiement |
| anatole-public-beta | **sodia48/anatole-public-beta** main | On Commit, service **déjà suspendu** | Ne pas le réactiver ; aucun merge d'anatole ne vise directement son dépôt |
| Frontend Vercel | sodia48/anatole main | Production à chaque commit, domaines automatiques | Bloquer les déploiements Git de production avant le premier merge |

Le relevé détaillé corrige le précédent raccourci « tous suivent main » : public-beta
suit un autre dépôt. Aucun déclencheur n'a été modifié. La branche de sécurisation
est explicitement exclue des déploiements Vercel dans les deux configurations.

Ordre opératoire, seulement après accord :
1. Sauvegarde récupérable et restauration isolée validées ; versions actuelles,
   réglages, seuils de surveillance et opérateur de retour arrière consignés.
2. Bloquer les déclencheurs API/Cron/Vercel avant le premier merge. Attendre la fin
   d'un éventuel écrivain ; ne pas tuer une publication ni effacer un bail actif.
   Confirmer absence de job en attente susceptible de déployer un SHA intermédiaire.
3. Fusionner normalement #199 → #204 → #200 → #201 → #202 → #203, puis les correctifs
   de sécurisation validés. Retargeter les dépendances après chaque parent. Ni force,
   ni bypass. Les six branches existantes ne sont pas réécrites par cette répétition.
4. Comparer l'arbre applicatif final au candidat testé, puis relancer les quatre
   gates sur le SHA `main` exact. Aucun déploiement tant qu'un contrôle échoue.
5. Déployer ce seul SHA sur l'API ; contrôler `/health`, compatibilité de l'ancien
   frontend, sessions existantes et absence d'initialisation/collecte au démarrage.
   Aucune nouvelle migration n'est requise par ces correctifs.
6. Déployer le même SHA sur le Cron, garder sa planification suspendue. Autoriser
   séparément la première collecte : contrôler accession/CIK/période, publications
   atomiques, mémoire, durées, derniers trimestres et données précédemment validées.
7. Déployer le frontend final et vérifier les quatre espaces Conseil, consentements,
   persistance, les six catégories Smart Match (200 avec offers/sources ; pas de
   fausse fraîcheur), desktop/Pixel/iPhone, historique Institutions et droits 401/403.
8. Réactiver seulement les déclencheurs approuvés, observer le prochain passage
   quotidien et ses notifications. Garder public-beta et le service secondaire
   dans leur état antérieur sauf autorisation distincte.

## Retour arrière et décisions

Avant commit : rollback transactionnel. Après commit : geler les collectes suivantes,
conserver les preuves, revenir aux artefacts applicatifs compatibles. Un retour de
code n'annule pas des données. Ne jamais restaurer toute la base sur la production
pour annuler une publication ; restaurer d'abord hors réseau, puis proposer une
réparation **Institutions seulement**, cohérente et approuvée. Aucun `down`, aucune
modification des comptes utilisateurs.

GO intégration seulement après les gates et répétitions du correctif final, sans
déploiements automatiques intermédiaires. GO production seulement après restauration
réelle approuvée et réussie, test de réception d'alerte, surveillance et autorisation
de déploiement. Les amendements SEC et trois gestionnaires absents restent à vérifier
sur données réelles lors de la collecte autorisée ; les tests synthétiques ne
garantissent ni disponibilité SEC ni couverture 100/100.

Accords distincts nécessaires : export/restauration/suppression de la copie sensible ;
test de notification et changements temporaires Cron ; suspension/rétablissement des
déclencheurs ; fusions ; déploiement et première collecte. Aucune dépense supplémentaire
n'est demandée pour la procédure locale proposée.
