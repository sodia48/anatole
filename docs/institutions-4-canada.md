# Institutions • publication incrémentale et titres canadiens

## Fonctionnement

Le Cron existant conserve `python scripts/sync_institution_store.py --if-new`. L’exécution quotidienne contrôle les métadonnées EDGAR des CIK suivis. Elle traite en priorité les vérifications échouées et, pendant les 45 jours suivant la clôture, les dossiers manquants. Un délai réseau dépassé sur les soumissions autorise une tentative supplémentaire pendant cette fenêtre. Le rythme du Cron et la limitation SEC restent inchangés.

Le collecteur vérifie les accessions de toutes les périodes publiées et des nouveaux trimestres. Il conserve les tables XML déjà validées en préparation après interruption et exige une nouvelle confirmation des accessions avant publication. Une archive incomplète, un CIK discordant ou un type d’amendement inconnu provoque un signal d’échec. Le balayage reste limité à huit pages d’archives par gestionnaire. Les erreurs partielles restent visibles dans `institution_ingestion_runs`, les journaux par CIK et le code de sortie non nul du job. Aucun envoi de notification réelle pendant le développement.

Le premier chargement d’un trimestre reste complet et soumis au seuil de couverture de 95 %. Les révisions remplacent seulement les détails, les positions et les manifestes des gestionnaires modifiés. Le classement et les mouvements des 50 premiers sont recalculés avant la transaction à partir des résumés, des lignes nécessaires et des nouveaux portefeuilles. L’écriture vérifie le bail, la version du classement, la présence des détails conservés et les manifestes de préparation. Une transaction unique conserve l’ancien état jusqu’au commit. Une correction historique conserve les trimestres suivants tels que publiés, y compris leurs comparaisons d’origine.

Le ZIP de rattrapage est évité si EDGAR a déjà publié le dernier trimestre clos. L’import ZIP explicite et la première publication d’une période restent des opérations globales. La table additive `institution_reporting_checks` est créée par le mécanisme existant du Cron. L’API peut lire les anciennes données avant son apparition. Si un retour arrière est requis, revenir à la version applicative précédente et laisser la table en place. Ne pas exécuter de migration descendante.

## Cas vérifié sur EDGAR le 19 décembre 2026

Le CIK 0002146052 relie [Jupiter Topco LLC au T2](https://www.sec.gov/Archives/edgar/data/2146052/000108514626000611/0001085146-26-000611-index.htm) et [Janus Henderson Group Holdings, LLC au T3](https://www.sec.gov/Archives/edgar/data/2146052/000108514626000953/primary_doc.xml). L’avis du 16 novembre désigne Janus Henderson Group Ltd., CIK 0001274173. Les couvertures du [13F-HR](https://www.sec.gov/Archives/edgar/data/1274173/000108514626000952/primary_doc.xml) et de la [reformulation du 24 novembre](https://www.sec.gov/Archives/edgar/data/1274173/000108514626000955/primary_doc.xml) incluent ce CIK déclarant par tiers. Le système conserve le décompte des portefeuilles réellement vérifiés, présente le tiers nommé dans l’avis et ne duplique jamais ses positions. Ces lectures publiques ne prouvent pas l’incorporation de cet amendement dans la base de production.

## Couverture et limites

Dans **Titres**, `GET /api/v1/discovery/institutions/markets` filtre les positions publiées par trimestre, CIK, date du dépôt, identifiant ou émetteur, marché de cotation, pays de l’émetteur, bourse, secteur et mouvement. Un CUSIP sert de clé unique de rapprochement. Les classes et options restent des positions distinctes. La sélection de marché porte sur les cotations vérifiées. Une position intercotée est donc trouvable dans les deux marchés sans être dupliquée dans la vue globale. Les valeurs non identifiées restent accessibles sans filtre de marché.

- Neuf actions TSX intercotées, RY, TD, BMO, BNS, CM, ENB, CNQ, AEM et SHOP. Le fichier `apps/api/app/data/institution_canada.json` conserve les références par identifiant. Vérifier les changements de nom, de classe et de cotation avant tout ajout, avec le [répertoire TMX](https://www.tsx.com/en/listings/listing-with-us/listed-company-directory), les [intercotations](https://www.tsx.com/en/trading/market-data-and-statistics/market-statistics-and-reports/interlisted-companies) et les sources des émetteurs. Il n’y a pas de flux exhaustif de constituants.
- Un FNB TSX, XIC, et trois exemples de pondérations datées du [30 novembre 2026](https://www.blackrock.com/ca/investors/en/literature/fact-sheet/xic-ishares-core-s-p-tsx-capped-composite-index-etf-fund-fact-sheet-en-ca.pdf). Un titre TSXV, MGM.V, avec une [déclaration de participation d’Agnico Eagle](https://www.agnicoeagle.com/English/news-and-media/news-releases/news-details/2025/AGNICO-EAGLE-ANNOUNCES-ADDITIONAL-INVESTMENT-IN-MAPLE-GOLD-MINES-LTD-/default.aspx) du 9 septembre 2025. Les pourcentages de fonds et de participation ont des dénominateurs distincts. Ces observations éditoriales sont figées, affichées séparément et exclues de tous les totaux 13F. Archiver la référence et vérifier la date du document avant toute actualisation, car une fiche de fonds peut changer à la même URL.
- Cinq symboles américains du référentiel existant et les intercotations vérifiées. Le classement global reste celui des gestionnaires 13F. La disponibilité d’une référence ne garantit pas l’existence d’une position.
- Aucune aspiration ni mise en base de SEDAR+ selon les [conditions publiées par les ACVM](https://www.securities-administrators.ca/wp-content/uploads/2023/02/SEDAR_Terms_of_Use.pdf). Une intégration automatisée nécessite des droits adaptés. Les publications canadiennes sont des exemples sourcés, sans revendication d’exhaustivité ni équivalence avec un 13F.

## Validation locale du 19 décembre 2026

PostgreSQL 18.7 sous Docker, un processeur, 256 Mio, sans swap additionnel ni port publié. Processus Python séparé, un processeur, plafond de 2 Gio. Données synthétiques uniquement. Exécuter `python scripts/validate_institutions_postgres.py --synthetic-only` sur une base de test vide puis ajouter `--verify-only` après redémarrage. Le script bloque les connexions hors boucle locale. Mesures brutes dans [le relevé comparatif](institutions-4-postgres.json).

| Durée en secondes | main f15c73d | Branche |
|---|---:|---:|
| Rattrapage initial T2 et T3 partiels | 146.374 | 268.885 |
| Reprise de deux gestionnaires | 135.522 | 3.266 |
| Reprise du dernier gestionnaire | 65.222 | 2.178 |
| Rectification historique T2 | 80.62 | 6.12 |
| Publication seule de cette rectification | 37.729 | 0.4 |
| Aucun dépôt nouveau | 8.698 | 1.6 |
| Ajout de positions T2 | 133.275 | 7.893 |

Le temps de publication seule englobe l’appel `store.publish`, y compris la vérification du schéma. Le rattrapage de deux trimestres reste coûteux et a été plus lent sur le dernier essai, exécuté en parallèle de tests locaux. Les premières publications T2 et T3 ont pris respectivement 57,64 s et 44,20 s. Le premier essai du correctif avait mis 139,45 s pour le rattrapage. Chaque ligne est une mesure ponctuelle, sans appels SEC. Aucune extrapolation à la durée des 19 minutes en production.

Après trois trimestres de 400 000 positions, la taille mesurée de la base est passée de 702 617 279 à 505 517 759 octets entre essais. Le pic RSS du processus de validation Python a augmenté de 348,71 à 360,37 Mio. Il comprend les vérifications d’intégrité. La limite de 256 Mio concerne uniquement le serveur PostgreSQL. Tests réussis de reprise, lecteur concurrent, exclusion de cinq concurrents, expiration du bail, annulation après interruption, contrôle des index et conservation du compte synthétique. Le T3 reste identique après les amendements du T2.

Les scénarios navigateur emploient des données de démonstration interceptées. Les tests API exercent la route FastAPI sur les tables locales. Aucun test n’a déclenché le Cron Render ni modifié une base de production.

La vérification après redémarrage a confirmé les 1 200 000 lignes et le compte témoin. Le pic du groupe de contrôle PostgreSQL relevé avant redémarrage est de 269 721 600 octets, cache compris. Cette mesure dépasse brièvement le plafond configuré de 256 Mio. La marge mémoire de la base est donc à surveiller, en particulier au premier chargement.
