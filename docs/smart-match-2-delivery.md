# Smart Match 2.0 — validation du premier lot hypothécaire

Branche `codex/smart-match-2`, basée sur Conseil 13 (`292bf426933390b310a3df52ab95e6e7368160b6`). Aucun déploiement ni fusion dans `main`.

## Avant et après

| Parcours | Conseil 13 | Smart Match 2.0 |
| --- | --- | --- |
| Hypothèques | Sept fiches de familles/institutions, avec le même score de correspondance de 73 % et sans taux comparable. | Fiches de produits nommés avec taux nominal publié, APR lorsque disponible, source et horodatage. Le score générique n'est plus affiché pour les hypothèques. |
| Choix | Le score pouvait suggérer un « meilleur » produit sans prix vérifié. | Un taux le plus bas n'est mis en avant que pour des offres de même terme, type, bande d'assurance et critères d'admissibilité renseignés, avec deux taux actuels distincts. |
| Données insuffisantes | L'utilisateur devait aller vérifier chaque source séparément. | « Comparaison insuffisante » explicite pour frais, flexibilité, correspondance, données périmées, offres non équivalentes ou source indisponible. |

Captures du même profil hypothécaire, sur navigateurs émulés :

- [Avant desktop](smart-match-before-desktop-chromium.png) et [après desktop](smart-match-winner-desktop-chromium.png).
- [Avant iPhone](smart-match-before-mobile-iphone-14.png), [après iPhone](smart-match-winner-mobile-iphone-14.png), [après Pixel](smart-match-winner-mobile-pixel-7.png).
- État « coût total insuffisant » : [ordinateur](smart-match-after-desktop-chromium.png), [iPhone](smart-match-after-mobile-iphone-14.png), [Pixel](smart-match-after-mobile-pixel-7.png).

Les captures « après » utilisent une réponse API simulée avec les taux distincts nécessaires à un test déterministe. Elles ne constituent pas une soumission bancaire ni une photographie des taux du jour. Les valeurs réelles sont récupérées par l'API au moment de l'utilisation.

## Sources et méthode

- [RBC, taux hypothécaires](https://www.rbcroyalbank.com/mortgages/mortgage-rates.html) : lignes nommées du tableau des offres spéciales, APR publié et distinctions fixe/variable et assuré/standard. Pour les taux variables, seul le taux effectif entre parenthèses est retenu, jamais l'écart avec le taux préférentiel.
- Le taux assuré RBC publié exige une propriété de moins de 1 M$. Sans prix d'achat exact, une offre assurée n'est admissible au classement que si le montant à financer reste sous 800 000 $, borne prudente pour une mise de fonds inférieure à 20 %.
- [Desjardins, taux hypothécaires](https://www.desjardins.com/fr/hypotheque/taux-hypothecaires.html) : taux promotionnel du prêt fermé fixe sur cinq ans, limité ici au Québec et à un amortissement d'au plus 25 ans, conformément à la réserve publiée pour les amortissements supérieurs.
- L'API conserve le dernier relevé valide pendant 24 h au maximum, tente un rafraîchissement après 6 h, réessaie après 15 minutes si la source échoue et marque immédiatement le dernier relevé `stale` après cet échec. Les réponses sans ligne de produit identifiable restent indisponibles ; aucun taux nul ou inventé n'est substitué.
- Les versements fixes utilisent un taux nominal composé semestriellement converti en taux mensuel ; les scénarios variables utilisent une composition mensuelle et des chocs de ±1 point. Les intérêts et soldes sont calculés sur le terme choisi. L'APR affiché est celui de la banque, avec ses hypothèses propres, et n'est pas utilisé comme coût personnalisé.
- Frais réels, prime d'assurance hypothécaire, pénalités, admissibilité finale et taux personnalisé restent à confirmer. Sans ces données, Smart Match ne classe ni le coût total ni la flexibilité. La couverture de ce lot est limitée à deux institutions et ne prétend pas représenter tout le marché.

## Vérifications locales

| Contrôle | Résultat |
| --- | --- |
| API complète | `python -m pytest apps/api/tests -q` : 1 000 réussis. |
| Web unitaire | `pnpm --dir apps/web test:unit` : 37 réussis ; intégrité des 70 anciennes fiches vérifiée par SHA-256. |
| Web lint/typecheck/build | Réussis ; une alerte lint préexistante dans `AdvisorV4Layer.tsx`, aucune erreur. |
| Mobile | Typecheck et lint sans erreur ; Jest : 59 suites, 300 tests réussis. |
| E2E | Six scénarios Smart Match réussis sur Chromium desktop, Pixel 7 et iPhone 14 : classement, absence de faux gagnant, persistance, FR/EN, indisponibilité et absence de débordement horizontal. |
| Budget JS | Conseil 13 : 2 209 365 octets ; Smart Match : 2 194 187 octets, soit 15 178 octets de moins et 15 590 octets sous le plafond 2 209 777. Le catalogue historique est chargé par catégorie à la demande. |

Les autres catégories de Magasiner conservent leurs fiches et règles antérieures. Leurs taux ou frais personnalisés ne sont pas présentés comme des données actuelles par ce lot. La création d'un comparateur équivalent pour cartes, comptes et prêts nécessite des sources et des critères propres à chaque catégorie.

## Correction de la prévisualisation API

La première prévisualisation Vercel relayait `/api/anatole/api/v1/shopping/mortgages` vers l'API Render existante. Son code ne contenait pas encore la route de cette PR : elle répondait HTTP 404. Le navigateur interprétait ce 404 comme une panne de taux bancaires.

La route Next.js exacte `/api/anatole/api/v1/shopping/mortgages` utilise désormais `ANATOLE_SMART_MATCH_API_URL` si cette variable est définie sur la seule branche de prévisualisation. Les autres requêtes Anatole gardent leur destination. En l'absence de cette variable, elle suit la configuration API existante. L'application FastAPI `app.preview_shopping:app` n'expose que `/health` et `/api/v1/shopping/mortgages` : aucune route de compte ou d'administration ni accès PostgreSQL n'est monté.

Le nouveau test E2E appelle le proxy Next sans mock et exige HTTP 200 avec `offers` et `sources`; il échoue explicitement si l'API correspondante manque. Les tests de l'interface conservent leurs réponses simulées et couvrent séparément le 404, les sources indisponibles, les données périmées, les informations utilisateur manquantes et les offres insuffisamment comparables.

Validation locale de cette correction : quatre tests API ciblés réussis ; 37 tests web unitaires, typecheck, lint et build réussis ; proxy Next → FastAPI réel en HTTP 200 avec le schéma attendu. Le navigateur local ne peut pas atteindre les sites bancaires depuis cette session, donc ce HTTP 200 contient des sources marquées indisponibles. Budget JS : 2 196 618 / 2 209 777 octets, soit 13 159 octets de marge. La validation des taux réels et du couplage Vercel/Render figure ci-dessous.

### Preuves sur le backend isolé — 1er décembre 2026

- Service Render `anatole-smart-match-pr203`, plan **Free**, branche `codex/smart-match-2`, commande `app.preview_shopping:app`, sans variable PostgreSQL ni base associée. Le plan Free ne crée pas de forfait payant, mais utilise les quotas communs de bande passante et d'heures gratuites du workspace.
- `GET /health` : HTTP 200. `GET /api/v1/account/me` et `GET /api/v1/admin/institutions` : HTTP 404. Aucune route de compte ou d'administration n'est montée.
- `GET /api/v1/shopping/mortgages` : HTTP 200 ; six offres ; `sources.rbc=current`, `sources.desjardins=current`, relevé du 2026-12-01 à 23:18:53 UTC. Le taux RBC standard fixe cinq ans est 5,14 %, son APR 5,17 % ; le taux Desjardins promotionnel fixe cinq ans est 5,09 %. Les deux valeurs concordent avec leurs pages officielles consultées le même jour. L'API n'a utilisé ni données de démonstration ni base de comptes.
- La prévisualisation Vercel de `ec578df` a été redéployée dans l'environnement **Preview** après ajout de la variable limitée à `codex/smart-match-2`. URL : `https://anatole-huk09c4wu-cafe-smith.vercel.app`. `GET /api/anatole/api/v1/shopping/mortgages` retourne HTTP 200 avec six offres et `sources.rbc=current`, `sources.desjardins=current` (relevé du 2026-12-02 à 00:21:09 UTC). L'ancien HTTP 404 est corrigé ; aucun déploiement Production n'a été déclenché.
- Le test Playwright non simulé du proxy public passe. Sur la prévisualisation, 13 tests passent et deux tests du proxy sont ignorés intentionnellement sur Pixel 7 et iPhone 14, car cette requête est déjà contrôlée sur desktop ; les parcours d'interface simulés passent sur les trois appareils. Les captures après correction ont été renouvelées et inspectées. Le Quality Gate GitHub du commit `ec578df` a `api-tests`, `web-build`, `mobile-quality` et `e2e` verts.
