# Acquisitions historiques attestées

Le lecteur d’archives propose une deuxième collection indépendante. La publication d’un document ne suffit jamais pour intégrer une transaction. La première admission porte sur une seule cession d’actions, sans montant. Les six faits OpenMB restent exclusivement documentaires.

## Lecture et retour arrière

En local uniquement, les deux processus Web et API doivent avoir PM_DOCUMENTED_ARCHIVES=1 et PM_HISTORICAL_TRANSFERS=1. Sans la seconde option, le lecteur documentaire reste disponible si la première est activée. Le lien d’acquisitions est masqué, la navigation directe est refusée et l’API rejette cette collection avant d'ouvrir ses fichiers. Retirer la seconde option suffit pour fermer cette projection sans modifier de base. Le proxy Web n’accorde aucun droit supplémentaire.

Ouvrir Marchés privés, Archives documentées, Acquisitions conclues. Le sélecteur filtre les dates effectives de 1996 au 19 décembre 2016 inclus. L’année du jugement ne produit aucun événement. Exemple d’appel du lecteur sur une instance locale autorisée avec un index valide

    GET /api/v1/private-markets/archives?collection=acquisitions&year=2011&q=Complete

Le paramètre version lie la pagination à la collection, aux filtres et au résultat validé. Les pages suivantes exigent cette version. Aucune liaison vers les bénéficiaires d’aide, les entreprises ou les investisseurs par ressemblance de nom.

## Référence et décision d’admission

[Cour suprême du Canada, 2015 SCC 3, [2015] 1 RCS 161, p. 176, § 7](https://decisions.scc-csc.ca/scc-csc/scc-csc/en/14603/1/document.do#page=16) · [Décret SI/97-5](https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/). Résumé factuel non officiel, sans texte du jugement, marque, identifiant personnel ou reprise de contenu tiers. Revue du 28 décembre 2026. La référence fournie et la lecture bilingue de la pièce par Sékou fondent la date précise. La deuxième revue a vérifié l’existence de l’acquisition et de l’actif, sans nouvelle confirmation indépendante du paragraphe 7.

| Champ | Décision |
|---|---|
| Identité | CCS Corp. achète les actions de Complete Environmental Inc. La filiale Babkirk est incluse dans cette opération. Aucun identifiant juridique de répertoire n’est inventé. |
| Clôture | 7 janvier 2011, § 7. Le résumé du § 1 évoque février 2010. La suite détaillée des § 5 à 7 distingue permis, lettre d’intention et transfert. Cette divergence reste visible dans la fiche. |
| Disponibilité documentaire | Décision du 22 janvier 2015. Ne pas utiliser cette preuve en 2011 dans un calcul rétrospectif de ce qui était alors connu. Le lecteur est rétrospectif et ne propose pas de simulation à date. |
| Effet judiciaire | Annulation de l’ordonnance de dessaisissement. L’acquisition demeure conclue. |
| Lieu | Actif dans le nord-est de la Colombie-Britannique. Siège de la cible inconnu. |
| Valeurs | Prix, devise, cotation de la cible et financement inconnus. Le booléen funding=false exclut cette ligne des financements. Aucun montant nul ne signifie zéro. |

## Limites du contrôle

L’identité de la cession est stable et indépendante de la reprise du jugement. L’admission est volontairement limitée aux faits et rôles revus. Un autre dossier exige une nouvelle revue, une autorisation adéquate, une nouvelle clé et des contrôles de conflit au même niveau. Les clés de la décision et les deux paragraphes ne créent aucune ligne supplémentaire. Le retrait, l’expiration, le contrôle du contenu et les limites de restauration sont les mêmes que pour les archives documentaires. Les autorisations sont séparées par collection.

Lors d’une lecture autorisée, un index V1 complet et daté du jour à Toronto est exigé. Une édition en attente, une génération différente, une date antérieure déjà couverte ou une mention possible de la même opération bloquent la collection. Le contrôle est conservateur. Une opération indépendante plus ancienne peut donc bloquer cette première partition et nécessiter une réconciliation. Une mention sans aucun des identifiants, noms ou références contrôlés peut échapper au rapprochement. Vérifier le contenu dynamique admissible avant ouverture sur chaque déploiement. Les droits de consultation du jugement ne valent pas autorisation d’accéder à une source propriétaire.

Le lecteur est en lecture seule, sans écriture dans events ou participants. Il n’incrémente ni le nombre d’opérations privées, ni les sorties, ni les financements actuels. Une éventuelle intégration statistique unifiée demandera un rapprochement des sources et identités, la justification du périmètre privé, une nouvelle validation des calculs et une décision de publication. Aucun changement à la borne transactionnelle du 20 décembre 2016.
