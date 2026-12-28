# Marchés privés · archives documentées

## Activation et retour arrière

Le lien Marchés privés → Archives documentées ouvre /marches-prives/archives. La vue et l’API sont activées par défaut pour les seules éditions revues. Pour fermer les deux collections, fixer PM_DOCUMENTED_ARCHIVES=0 sur le Web et l’API. Si le paramètre est présent, seule la valeur 1 ouvre la lecture. Un paramètre vide ou inconnu la ferme. Côté API, le refus intervient avant ouverture des fichiers. Retirer le paramètre rétablit le comportement par défaut.

La route GET /api/v1/private-markets/archives lit uniquement les deux fichiers pm_archive_notices.json et pm_archive_rights.json. Réponses et rendu dynamique sans cache. Les paramètres q, year, kind portent sur le nom ou la ville, l’année de publication à Toronto de 1996 à l’année courante et la nature du document. La date du communiqué est une date civile. Deux documents par page, tri décroissant par date puis identifiant. À partir de la deuxième page, fournir page et version du résultat précédent. Une édition retirée ou une recherche modifiée rend la pagination caduque (409). Les filtres incorrects ou redondants sont rejetés (422).

Le lecteur ne modifie ni la table events, ni les compteurs, ni les classements, ni les exports ou les identités d’entreprises. La couverture est limitée au lot décrit ci-dessous. Une recherche vide n’établit aucune absence d’activité économique. Le retour arrière ne demande aucune migration de base.

## Périmètre documentaire retenu

Faits organisationnels isolés, rédigés par Anatole. Aucun texte tiers, propos rapporté, nom de particulier, logo, image, annexe ou présomption d’appui gouvernemental. Vérification du 28 décembre 2026.

[Conditions du Manitoba](https://gov.mb.ca/legal/copyright.html) · [Licence OpenMB v1.0](https://www.gov.mb.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf)

Contains information from the Government of Manitoba, licensed under the OpenMB Information and Data Use License (Manitoba.ca/OpenMB)

| Publication et pièce | Périmètre | Limite |
|---|---|---|
| [21 avril 2005 · 27654](https://news.gov.mb.ca/news/index.html?item=27654&posted=2005-04-21) | Accord annoncé, St. Amant Centre et 14 des 15 installations de Hydra House | Prix et clôture inconnus. Les coûts et évaluations immobilières ne sont pas un prix de vente. Aucun transfert de société déduit. |
| [22 octobre 2002 · 26164](https://news.gov.mb.ca/news/print,index.html?item=26164&posted=2002-10-22) | Quatre entreprises citées comme bénéficiaires d’investissements du fonds dans un même communiqué | Dates, montants, instruments et statut boursier inconnus. |
| [25 juillet 2000 · 24642](https://news.gov.mb.ca/news/index.html?item=24642&posted=2000-07-25) | Offre Grow Bond de Phiber à Crystal City, nominal 400 000 $ | Devise ISO, ventes et fonds versés inconnus. Aucune liaison automatique aux aides portant ce nom. |

## Admission et retrait

Un document par identifiant de communiqué OpenMB. Les clés des faits suivent le même ordre que les noms organisationnels publiés, sans créer d’identifiant juridique. Toute traduction ou reprise doit être rattachée à sa pièce d’origine avant admission. Le même document et la même révision rejoués à contenu identique donnent une seule occurrence. Deux contenus pour une même révision ferment la lecture. Toute nouvelle révision requiert une revue explicite et un nouveau SHA-256 du JSON UTF-8 canonique de la ligne, clés triées et sans espaces séparateurs. Une empreinte distincte dans APPROVED borne les éditions admises, y compris après un changement du fichier des droits. Ce hash contrôle la projection et ne prétend pas authentifier la page distante.

La révision la plus haute doit avoir une autorisation de même numéro, correspondant à l’usage, à l’URL et à l’empreinte. Retirer un document en augmentant withdrawn_through jusqu’à sa dernière révision. Une réadmission exige une révision ultérieure, la conservation de la borne de retrait et une nouvelle validation. expires_on exclut le jour indiqué et les suivants. Une pièce absente de la politique disparaît du résultat. Une politique indisponible ou corrompue donne 503.

Les fichiers sont relus à chaque requête. Les réponses de l’API et du proxy, le HTML et le flux RSC sont privés et non stockables. Le retour dans l’historique redemande une page au serveur. Un retrait prend effet dès que le fichier modifié est disponible sur la réplique interrogée. Aucun registre partagé anti-retour ni invalidation d’une page déjà ouverte. Une restauration de toute la configuration peut restaurer une ancienne décision. Avant exposition, vérifier les droits et la diffusion du retrait sur toutes les instances et maintenir le lecteur fermé si cette diffusion est incertaine.

## Opérations historiques conclues

Une date de publication ne peut jamais renseigner la date d’effet. Les offres, les projets, les décisions et les dossiers dont la date reste inconnue ne basculent pas automatiquement dans une série d’opérations. La [collection des acquisitions](private-markets-historical-transfers.md) exige la preuve datée du transfert de propriété, l’identité des parties et leur rôle, les droits par source, la résolution des divergences et le contrôle de doublons contre l’index autorisé. Séparer date de clôture et date de disponibilité pour toute consultation historique. Ne pas assouplir la borne ni la garde du registre existant.
