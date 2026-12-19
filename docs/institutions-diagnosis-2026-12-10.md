# Institutions — diagnostic en lecture seule du 10 décembre 2026

## Décision

**NO-GO pour annoncer une automatisation fiable sans surveillance.** La planification fonctionne et le T3 publié reste consultable, mais des amendements officiels ne sont pas incorporés, deux gestionnaires sont ignorés à tort après la publication partielle et le Cron signale un succès malgré des erreurs de collecte. Aucun besoin démontré de nouveau service ou de changement de forfait.

Audit : uniquement lectures GitHub/Render, SELECT via le connecteur PostgreSQL en transaction read-only, GET publics SEC et API sans `refresh`. Aucun lancement de Cron, migration, changement de configuration, écriture institutionnelle réelle, restauration ou déploiement. Aucune base distante utilisée pour les tests. Les PR existantes sont inchangées.

## Chaîne Conseil / Smart Match

| PR | Head vérifié | Base | api-tests / web-build / mobile-quality / e2e |
|---|---|---|---|
| [#200](https://github.com/sodia48/anatole/pull/200) | `824966a2f96357633f9e0bbf3700acd0a6fcbaa0` | main `6c3d799` | 4 verts, [run 45836788804](https://github.com/sodia48/anatole/actions/runs/45836788804) |
| [#201](https://github.com/sodia48/anatole/pull/201) | `27273b6417e83d261f0c3ce0aca20fd4798c8f81` | #200 | 4 verts, [run 46292075095](https://github.com/sodia48/anatole/actions/runs/46292075095) |
| [#202](https://github.com/sodia48/anatole/pull/202) | `8eb2b2d65b63f922328e05b60461318463f191ca` | #201 | 4 verts, [run 46647111652](https://github.com/sodia48/anatole/actions/runs/46647111652) |
| [#203](https://github.com/sodia48/anatole/pull/203) | `eab177c55ae7b1ce1b2b03860e6c739553f30d39` | #202 | 4 verts, [run 47565336402](https://github.com/sodia48/anatole/actions/runs/47565336402) |

Toutes sont ouvertes, en brouillon et fusionnables selon GitHub. Chaque head amont est ancêtre du head suivant (`git merge-base --is-ancestor`, quatre liens en incluant main). La simulation `git merge-tree --write-tree main #200` réussit sans conflit et sans modifier une branche. Les modifications de #199 ne recoupent pas les fichiers fonctionnels de Conseil/Smart Match ; #203 modifie toutefois un test E2E Institutions, à conserver lors de la validation intégrée. Absence de conflit textuel actuelle, pas garantie de compatibilité après de futurs commits.

Risques : #201 n'avait que 119 octets de marge JS locale et #202 412 ; #203 remonte la marge CI à 15 229 octets (0,69 %, cible 5 % non atteinte). Aucun plafond à augmenter. Les parcours persistés V4/V8/V9, FR/EN, Simple/Explorer et Magasiner doivent rester dans les E2E intégrés. Le run #203 contient un test iPhone `/qualite` réussi à la relance, sans échec définitif.

API et Cron Render suivent **main**, avec Auto-Deploy **After CI Checks Pass** confirmé par `get_service`. Une fusion Conseil déclencherait donc aussi leur redéploiement, même sans changement Institutions. Le déploiement Vercel de production et sa politique n'ont pas été revérifiés dans cet audit. Selon la [documentation Render](https://render.com/docs/deploys#automatic-deploys), les contrôles sur main peuvent déclencher le déploiement ; les verts d'une ancienne PR ne constituent pas une validation du nouvel assemblage.

Après autorisation seulement : suspendre de manière coordonnée les déploiements liés à main, intégrer #200, retargeter #201 vers main, puis #202, puis #203 dans cet ordre. À chaque changement de base/code, exiger les quatre jobs sur le nouvel assemblage, puis les quatre jobs push sur le main final. Ne pas supprimer les branches parentes avant retargetage. Déployer le backend compatible Smart Match avant le frontend afin d'éviter de réintroduire le 404 sur les nouvelles routes. Vérifier séparément la version du Cron Institutions ; ne pas y inclure un correctif Institutions non approuvé.

## État réellement observé

- API et Cron exécutent `6c3d7999faaf4b12685dd884378ccadc77465527`, fusion de #198. #199 n'est déployée ni sur l'API ni sur le Cron.
- Cron existant : `python scripts/sync_institution_store.py --if-new`, `17 9 * * *` (09:17 UTC). Plan observé 1 CPU / 2 Go, inchangé.
- PostgreSQL contient T2 `2026-06-30` (100 gestionnaires) et T3 `2026-09-30` (97/100), `period_status=published_edgar`, `stored_stale=false`.
- T3 : validation `2026-11-25T09:18:33.618680Z`, publication `2026-11-25T09:25:18.397913Z`. 97 manifestes d'accessions T3 ; aucune table temporaire de gestionnaire en attente au moment de l'audit.
- GET `/api/v1/discovery/institutions?limit=1` : HTTP 200, T3, `stale=true`, message d'amendement à revalider, `collection_error` présent. `last_sync_at=2026-11-25T09:26:22.281738Z` correspond au dernier run déclaré réussi (ZIP T2), pas à une validation récente du T3. `next_check_at` est calculé par l'API, pas une preuve qu'un prochain passage réussira.
- Les runs persistés du 26 novembre au 10 décembre sont en échec `PartialSEC`. Les journaux du 8, 9 et 10 décembre confirment `checked=100 staged=0 failed=3 published=None`.

## Causes démontrées

### 1. STALE et amendements non incorporés

Le test actuel `partial_coverage()` marque stale si `form=13F-HR/A` et `filed_at > date(validated_at)`. Le seul dépôt satisfaisant ce prédicat aujourd'hui est **Raymond James**, CIK `0000720005`, accession **`0000720005-26-000089`**, déposé le **1er décembre 2026**. Le manifeste publié conserve seulement `0000720005-26-000081`. L'amendement n'est ni publié ni en staging.

Deux autres amendements ne sont pas incorporés :

| Gestionnaire | Amendement | Date | Manifeste actuellement publié |
|---|---|---|---|
| Morgan Stanley | `0000895421-26-000360` | 25 novembre | `0000895421-26-000309` |
| Wellington Management | `0000902219-26-000399` | 25 novembre | `0000902219-26-000323` |

Ils sont manqués par le prédicat strict sur la date, car déposés le même jour que la validation. Une date ne prouve jamais l'incorporation : le manifeste d'accessions est la preuve pertinente. Le badge stale est donc justifié, mais son calcul sous-détecte les autres amendements.

### 2. L'échec SEC est un parsing HTML/XML, pas une panne réseau démontrée

`_amendment_type()` demande `filing.primary_url`, qui contient `xslForm13F_X02/primary_doc.xml`. La SEC répond HTTP 200 avec `Content-Type: text/html`. `ElementTree.fromstring()` lève **`ParseError: mismatched tag: line 33, column 2`**. Reproduit depuis cette session pour les trois gestionnaires qui échouent dans le Cron, ainsi que pour American Century.

Les fichiers XML bruts, au même endroit sans le répertoire XSL, répondent HTTP 200 et donnent :

- [Raymond James — RESTATEMENT](https://www.sec.gov/Archives/edgar/data/720005/000072000526000089/primary_doc.xml).
- [Morgan Stanley — RESTATEMENT](https://www.sec.gov/Archives/edgar/data/895421/000089542126000360/primary_doc.xml).
- [Wellington — RESTATEMENT](https://www.sec.gov/Archives/edgar/data/902219/000090221926000399/primary_doc.xml).
- [American Century — NEW HOLDINGS](https://www.sec.gov/Archives/edgar/data/748054/000074805426000009/primary_doc.xml).

Il faut remplacer la table pour RESTATEMENT, ajouter les positions pour NEW HOLDINGS et refuser tout type non reconnu. Aucune assimilation silencieuse entre ces deux types.

### 3. Pourquoi 97/100 : trois absences différentes des trois erreurs courantes

La différence entre les CIK du T2 et ceux du T3 donne exactement :

| Gestionnaire de référence | Preuve | Cause actuelle |
|---|---|---|
| ROYAL BANK OF CANADA, `0001000275` | [Soumissions SEC](https://data.sec.gov/submissions/CIK0001000275.json) : T3 `0001140361-26-044123`, 16 novembre ; découvert en base, sans manifeste T3 | Le collecteur saute un gestionnaire sans manifeste si tous ses dépôts précèdent la date globale de validation, même s'il est absent du classement. Reprise empêchée à tort. |
| AMERICAN CENTURY COMPANIES INC, `0000748054` | [Soumissions SEC](https://data.sec.gov/submissions/CIK0000748054.json) : T3 initial `0000748054-26-000008`, amendement NEW HOLDINGS `0000748054-26-000009` du 20 novembre ; aucun manifeste | Même condition de saut. Le parsing HTML échouerait aussi si le gestionnaire était réessayé sans correction XML. |
| Jupiter Topco LLC, `0002146052` | [Soumissions SEC](https://data.sec.gov/submissions/CIK0002146052.json) : nom actuel JANUS HENDERSON GROUP HOLDINGS, LLC ; seul 13F récent T2 `0001085146-26-000611`, aucune archive supplémentaire listée | Aucun T3 trouvé sous ce CIK. Ne pas inventer un dépôt ni associer automatiquement un autre CIK. Rechercher un éventuel déclarant successeur et prouver sa relation avant modification de l'univers. |

Le seuil prévu de publication est 95 %. Il permet donc un T3 valide mais incomplet à 97 %. Il n'explique pas à lui seul l'absence persistante de RBC et American Century. La cause de leur premier échec le 25 novembre n'est pas prouvée par les journaux disponibles : le code et les dépôts sont compatibles avec un blocage sur un amendement, mais les logs historiques demandés étaient vides. La cause de leur non-reprise actuelle est reproduite par test.

### 4. Succès du Cron trompeur

Le 10 décembre, Render journalise `Cron job run finished successfully` après les trois `ParseError`. Le script retourne normalement lorsque les validateurs ZIP sont inchangés, malgré `direct_failed=True`. Ainsi le processus sort avec 0 alors que la table de suivi porte `failed/PartialSEC`. Le ZIP inchangé ne répare pas le T3. Les alertes basées uniquement sur le statut Render ne peuvent donc pas détecter ce défaut.

Autres limites du suivi : une publication partielle peut masquer `failed>0` dans le statut du run ; la date `last_sync_at` peut désigner un contrôle ZIP ancien ; le statut calculé ne remplace pas une surveillance de la dernière vérification complète.

### 5. Mémoire et PR #199

[#199](https://github.com/sodia48/anatole/pull/199), head `cd854e0bcdbe084d6e531a36b27aba8c45a79566`, reste en brouillon, fusionnable et avec [quatre jobs verts](https://github.com/sodia48/anatole/actions/runs/45544007064). Elle remplace le chargement simultané des payloads/détails par plusieurs passes gestionnaire par gestionnaire et une publication par itérateur, avec retour arrière transactionnel testé.

**À intégrer comme fondation après validation, mais insuffisante seule** : elle ne corrige ni le parsing, ni la condition qui saute les absents, ni le calcul stale par date, ni le code de sortie du Cron. Elle ne borne pas encore strictement la taille du plus gros gestionnaire ou d'un ZIP complet. Le coût des passes SQL supplémentaires doit être mesuré. Un run du 25 novembre à 03:46 reste `running` sans fin ; cela ne prouve pas à lui seul un OOM. Aucun nouveau pic mémoire ou OOM de production n'est affirmé dans cet audit.

## Correction locale préparée, sans publication

Branche `codex/institutions-readonly-diagnosis`, issue du head #199. Aucun push, aucune PR existante modifiée, aucun déploiement déclenché.

- Lire le XML brut en retirant uniquement le segment de présentation SEC connu ; classifier strictement RESTATEMENT / NEW HOLDINGS.
- Réessayer les gestionnaires absents d'un classement EDGAR partiel, quelle que soit la date globale de validation.
- Comparer les amendements découverts avec les manifestes publiés ; ne plus manquer ceux du même jour et ne pas requalifier stale un amendement déjà incorporé.
- Préserver les métadonnées d'un amendement non vérifié quand un autre gestionnaire est republié. Ne jamais le faire entrer dans le manifeste validé à cette occasion.
- Retourner un code de sortie non nul lorsque la collecte SEC est en échec sans publication ZIP de remplacement ; conserver les données publiées.

Tests : **5 échecs reproduits avant correction**, puis **54 tests ciblés réussis**, dont **12 tests de récupération nouveaux**, après correction. Les autres tests existants couvrent idempotence, seuil, ajout/remplacement, conservation des périodes, reprise après coupure, absence de collecte lors des lectures, rollback d'une publication incomplète et sentinelle de compte synthétique.

Commande reproductible : `python scripts/test_institution_recovery_offline.py`. Le lanceur refuse un `.env`, purge les variables héritées sauf chemins système, impose un compte SQLite mémoire, utilise exclusivement des fixtures et des bases SQLite temporaires et bloque les sockets externes (loopback Windows asyncio autorisé). Aucun dump de production n'est copié. `git diff --check` passe. Un avertissement de dépréciation Starlette/httpx est présent, sans échec.

**Limite : pas de nouveau benchmark PostgreSQL ni test de charge à 395 419 positions.** Le daemon Docker local était indisponible ; aucune préproduction distante n'a été réutilisée. Ces tests prouvent les régressions fonctionnelles et transactionnelles SQLite, pas un plafond RAM ni un débit PostgreSQL. Les quatre gates historiques de #199 ne valident pas ce nouveau patch, qui reste local.

## Plan correctif priorisé

1. **P0 — corriger les causes démontrées.** Revoir le patch local avec #199, vérifier sa compatibilité PostgreSQL 18 dans une instance locale jetable sans réseau externe ni données de comptes réelles. Rejouer les dépôts synthétiques reproduisant le HTML SEC et les quatre amendements ; injecter une panne au milieu de la publication. Mesurer pic RSS, durée, connexions et transaction sur un volume synthétique comparable et sur le plus gros gestionnaire. Exiger la conservation des anciens snapshots et aucun changement de compte sentinelle.
2. **P0 — rendre les échecs observables.** Finaliser une distinction collecte complète / partielle / publication et une date de dernière vérification complète ; code de sortie non nul en échec non réparé. Surveiller les passages manqués, `PartialSEC`, durée/lease, taux de couverture et amendements découverts non incorporés. Ne pas annoncer succès sur le seul code HTTP ou la présence de 95 % des gestionnaires.
3. **P1 — fermer les angles morts.** Le collecteur actuel ne relit que les périodes `>= complete.report_period` et seulement `filings.recent`. Il ne garantit donc pas la reprise d'un amendement d'un ancien trimestre ni d'un dépôt déplacé en archive. Prévoir une fenêtre historique bornée et les archives SEC pertinentes, préserver le staging non publié au lieu de supprimer indistinctement toutes les périodes antérieures. Vérifier le successeur éventuel de Jupiter sans diminuer artificiellement le dénominateur. Ces extensions ne sont pas implémentées dans le patch minimal.
4. **P1 — validation intégrée.** Ouvrir/adapter une PR corrective après revue du rapport, obtenir `api-tests`, `web-build`, `mobile-quality`, `e2e` sur son commit final. Le workflow GitHub 13F reste manuel, sans connexion PostgreSQL ; son `--check-only` importe actuellement SQLAlchemy sans installer les dépendances dans ce job, point à corriger avant de compter dessus comme contrôle indépendant. Render reste l'unique écrivain planifié.
5. **Production, seulement après accord distinct.** Sauvegarde récupérable, choix d'une fenêtre hors Cron, déploiement coordonné API/Cron du même commit approuvé ; aucune nouvelle table requise par ce patch. Première collecte contrôlée, vérification des manifestes et des compteurs T3, inclusion RBC/American Century si tables vérifiées, T2 intact et amendements encore inconnus explicitement affichés. Conserver le dernier snapshot si une validation échoue ; ne pas désactiver les contrôles SEC, le seuil, le verrou ou les transactions pour publier.

Pour les prochains trimestres : découverte quotidienne, périmètre suivi stable, vérification des XML et accessions, staging durable, seuil explicite, publication atomique, conservation historique, reprise idempotente et alerte sur absence de progrès. On peut automatiser le traitement et le diagnostic ; on ne peut garantir la disponibilité d'un dépôt SEC ni résoudre un changement d'entité sans preuve.

## Risques et éléments encore incertains

- Cause initiale de l'absence de RBC/American Century : logs du premier passage non disponibles ; non-reprise actuelle démontrée.
- Jupiter/Janus Henderson : déclaration éventuelle sous un autre CIK non établie.
- Pic RAM actuel et performance PostgreSQL du correctif : non mesurés ; ne pas justifier un changement de forfait sans ces mesures.
- Base active : règle externe `0.0.0.0/0` toujours présente dans les métadonnées Render ; aucune règle changée. La suppression de cet accès exige l'inventaire des clients et une intervention distincte autorisée.
- Ancien run abandonné, expiration/renouvellement du verrou, conservation du staging historique et alertes opérateur : à valider avant de déclarer l'ensemble autonome.
- Aucun coût supplémentaire engagé, aucune fusion et aucune donnée institutionnelle réelle modifiée.
