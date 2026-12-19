# Conseil 13.0 — livraison de la phase B

**Base :** PR #201, commit `27273b6417e83d261f0c3ce0aca20fd4798c8f81`. Cette PR dépend de #201 et ne modifie ni les moteurs financiers, ni Institutions, ni l'infrastructure.

## Parcours avant / après

| Parcours | Avant (#201) | Après (Conseil 13) | Vérification |
| --- | --- | --- | --- |
| Nouvel accueil | Grand en-tête, carte de bienvenue, puis prochaine action. | En-tête compact, quatre espaces, une action principale visible sans défilement. | Captures navigateur et E2E desktop, iPhone 14, Pixel 7. |
| Projet immobilier → offres | Au moins 16 actions de réponse et de navigation dans le questionnaire hypothécaire, hors saisie au clavier. | 9 actions pour le même chemin : ouvrir le projet, comparer, choisir la province, saisir le montant, continuer, puis quatre choix qui avancent automatiquement. | E2E jusqu'aux produits sourcés, y compris après actualisation. |
| Reprise de Magasiner | Réponses perdues après actualisation ou changement de catégorie. | Brouillon local versionné par catégorie, avec reprise du choix et des réponses. « Recommencer » efface les réponses de la catégorie active. | 2 tests unitaires et E2E de reprise après actualisation. |
| Mode Simple | Le simulateur montre aussi l'en-tête, la liste d'objectifs, le bandeau et les onglets du moteur avancé. | Résultat de simulation directement visible ; les vues et commandes historiques restent en Explorer. | E2E Simple/Explorer et persistance du mode. |
| Magasiner dans Conseil | Second en-tête et rangées d'explication avant les catégories. | Catégories affichées directement ; explication du classement repliable. La route autonome `/assistant/magasiner` conserve son en-tête. | E2E de navigation et comparaison de trois offres. |
| Assistant sur mobile | Deux lanceurs d'assistant et un bouton de signalement couvrent parfois l'action principale. | Le lanceur global est masqué sur Conseil, où l'assistant contextuel avec consentement reste disponible. Le bouton de signalement est conservé et n'intersecte pas l'action principale. | Mesure de chevauchement et captures iPhone/Pixel. |

Les quatre espaces restent **Aujourd'hui, Mes projets, Magasiner, Mon dossier**. Les états de formulaire et de simulation restent montés lors des changements d'espace. Le profil V3–V12, les scénarios enregistrés et les préférences conservent leurs clés. Le contexte de l'assistant indique l'espace courant ; profil, projet détaillé et positions ne sont transmis qu'après consentement de session. Les offres restent datées et sourcées, sans taux personnalisé inventé.

## Mesures et captures

Mesures sur le build local optimisé, avec un profil de démonstration explicitement fictif pour desktop et un profil vide sur mobile :

| Appareil simulé par Playwright | Débordement horizontal | Haut / bas de la carte d'action (px CSS) | Résultat |
| --- | ---: | ---: | --- |
| Desktop Chrome, 1280 × 720 | 0 px | 268 / 429 | Action visible. |
| iPhone 14, WebKit | 0 px | 339 / 585 | Action visible, sans chevauchement des boutons flottants. |
| Pixel 7, Chromium | 0 px | 346 / 596 | Action visible, sans chevauchement des boutons flottants. |

Captures réelles après modification : [desktop](conseil-13-after-desktop.png), [iPhone](conseil-13-after-iphone.png), [Pixel](conseil-13-after-pixel.png). L'[audit et les maquettes avant modification](conseil-13-simplicity-audit.md) documentent la prévisualisation #201, les trois tailles inspectées et les écrans proposés. Ces captures sont des navigateurs émulés, pas des appareils physiques.

**Budget JavaScript :** #201 = 2 209 658 octets ; Conseil 13 = **2 209 365 octets**, soit 293 octets de moins et 412 octets sous le plafond de 2 209 777. Le catalogue conserve exactement ses 70 produits, sources et dates : une empreinte SHA-256 de sa représentation JSON avant/après mutualisation est identique (`a551152ab3879a4bd67d453e63a9f23fa9a733ac024a47bbdeaabc0ad84ad1c2`). Le code garde le chargement différé des modules Conseil. La marge visée de 5 % n'est pas atteinte : elle exigerait environ 110 Ko de réduction sur le budget global, au-delà du périmètre Conseil, et probablement un chargement réseau supplémentaire des données statiques. Aucun plafond n'a été relevé.

## Validation

- API complète : **997 tests réussis** ; aucune modification API.
- Web : typecheck et build réussis ; **31 tests unitaires réussis**, dont reprise et validation défensive du brouillon.
- E2E Conseil 13 : **9/9 réussis** sur desktop Chrome, Pixel 7 et iPhone 14 : intention → projet → hypothèque → offres, reprise après actualisation, persistance du mode et anglais/thème clair.
- E2E Conseil 11/12 : **31/31 cas applicables réussis** (28 à la première passe, puis les 3 assertions d'un ancien libellé mises à jour et repassées) ; 2 tests limités au mobile sont ignorés sur desktop comme prévu.
- Mobile : typecheck réussi ; lint sans erreur, avec un avertissement préexistant dans `PortfolioEditor.tsx`. La suite Jest complète a réussi (**300/300 tests, 59 suites**) après une expiration locale initiale ; le test ciblé actualités/calendrier a aussi réussi isolément (**24/24**).
- `git diff --check` et contrôle du budget : réussis.

## Limites

- Les données du brouillon Magasiner restent sur l'appareil via `anatole:shopping-draft:v1` ; un navigateur partagé conserve ces réponses jusqu'au nettoyage local. Aucune collecte serveur nouvelle n'est introduite.
- Les captures et E2E vérifient des navigateurs aux profils iPhone/Android, sans essai sur appareils physiques.
- La faible marge du budget JS doit être suivie dans les prochains changements. Le contrôle CI sur le commit final fait foi.
