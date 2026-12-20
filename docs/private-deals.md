# Placements privés déclarés à la SEC

## Périmètre et droits

| Source | Utilisation | Fréquence de publication |
|---|---|---|
| [SEC Form D](https://www.sec.gov/data-research/sec-markets-data/form-d-data-sets) | Déclarations D et avenants D/A depuis 2019, émetteurs constitués et domiciliés au Canada | Trimestrielle |
| [Index EDGAR et dépôts publics](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) | Complément provisoire pour les CIK déjà recensés. Lecture des champs utiles des XML et des couvertures des prospectus S-1/F-1 | Index nocturne en jours de dépôt |
| [Associations CIK et symboles](https://www.sec.gov/files/company_tickers_exchange.json) | Cotation américaine et symbole à la date du relevé, uniquement par identifiant exact | Vérification à chaque import |
| [Codes géographiques](https://www.sec.gov/submit-filings/filer-support-resources/edgar-state-country-codes) et [classification SIC](https://www.sec.gov/search-filings/standard-industrial-classification-sic-code-list) | Traduction et validation des provinces et du secteur | Référentiel |

Le code de licence interne `sec-edgar` renvoie à la [politique de réutilisation de la SEC](https://www.sec.gov/about/webmaster-frequently-asked-questions). Le contenu public des dépôts et les données gouvernementales de la SEC peuvent être réutilisés. L’export CSV est limité aux faits structurés. L’application ne distribue ni photos, ni logos, ni textes des prospectus. Elle conserve le lien du dépôt, son identifiant, la date de dépôt et celle de collecte. Elle n’importe aucun nom de personne, adresse postale, numéro de téléphone, signature ou liste d’investisseurs individuels.

Le [régulateur britanno-colombien](https://www.bcsc.bc.ca/industry/issuer-regulation/raising-capital/exempt-distributions-faq) oriente les recherches de placements canadiens récents vers SEDAR+. Les [conditions de SEDAR+](https://www.securities-administrators.ca/wp-content/uploads/2023/02/SEDAR_Terms_of_Use.pdf) excluent la construction automatisée d’une base commerciale. Aucune extraction de ce portail.

## Lecture des montants

- La [première vente](https://www.sec.gov/about/divisions-offices/division-corporation-finance/frequently-asked-questions-answers-form-d) correspond au premier engagement irrévocable. Les agrégats affectent le cumul déclaré à cette date. Une vente déclarée ne confirme ni clôture ni encaissement. Un avenant peut donc réviser une période révolue.
- `amount` reprend exclusivement `TOTALAMOUNTSOLD` en dollars américains selon la rubrique 13 du [Form D](https://www.sec.gov/about/forms/formd.pdf). `offering_amount` rapporte le plafond déclaré, vide si indéterminé. La devise d’origine reste USD. Une conversion en CAD relève de l’index commun. La déclaration peut porter sur une fraction américaine ou sur un placement mondial.
- Un seul placement par dossier, avec remplacement par le dernier avenant. Une correction exclue invalide le montant antérieur. Les doublons de même émetteur, même jour, même instrument et même montant comptent une fois. Les montants contradictoires entre dossiers du même jour et instrument sont écartés. Les associations avec les annonces d’entreprises relèvent de l’index commun.
- Seules les sociétés par actions au code de province et au libellé concordants sont retenues. Sont exclus les fonds identifiés, les offres conjointes ou mixtes dette et actions, les regroupements, les options seules, les anomalies de montant ou de date et les précisions détectées de contreparties non monétaires ou de devises ambiguës. Ces contrôles ne certifient pas le contenu déclaré.
- Le CIK fournit un identifiant durable. L’absence de symbole laisse le statut boursier inconnu. Les cotations OTC sont signalées séparément. La liste SEC ne couvre pas toutes les bourses canadiennes. Le classement sectoriel suit le déclarant. Quand celui-ci indique seulement « Autre », les codes SIC 1000, 1040 et 1090 permettent de préciser l’activité minière.
- Un dépôt S-1 ou F-1 nécessite une mention explicite d’offre publique initiale en couverture et d’absence de marché public. Les reventes et les cotations directes sont écartées. Le dépôt reste un projet daté sans montant ni probabilité de réalisation. La détection commence avec le complément provisoire des dossiers connus et peut manquer des formulations différentes.

## Exploitation

Depuis la racine du dépôt, avec Python 3.11 ou plus récent et le même `SEC_USER_AGENT` que les autres collecteurs.

```sh
python scripts/update_private_deals.py
python scripts/update_private_deals.py --refresh
python -m pytest apps/api/tests/test_private_deals.py
```

La première commande effectue un rattrapage incrémental. La deuxième reconstruit l’historique trimestriel. `--output` désigne une autre destination et `--no-live` désactive la consultation des dossiers provisoires. Le fichier compressé comporte un en-tête de provenance avec empreintes SHA-256 des archives et une ligne par émetteur contenant l’historique des déclarations. Les itérateurs lisent ces lignes sans accès au réseau.

Le service de fond peut appeler `update_bundle(path)` quotidiennement. Il commence avec la copie livrée, vérifie le catalogue, lit au plus un nouveau trimestre et complète les émetteurs connus via au plus deux index ouverts et 16 documents candidats. Le script hors ligne autorise jusqu’à 200 candidats. Les ZIP et index sont bornés à 8 Mio chacun, les XML à 1 Mio, les couvertures de prospectus à 160 Kio. Les requêtes sont séquentielles à deux par seconde au maximum, sans redirection ni contournement des refus. Aucun accès réseau dans les pages utilisateurs.

Le résultat distingue les placements, les dépôts pré-IPO, les avertissements et les changements. L’import dispose d’un verrou, d’une publication atomique et d’une reprise trimestrielle par fichier intermédiaire pour une reconstruction complète. Si une archive est illisible, l’ancien fichier reste en place. Les nouveaux avis provisoires sont mémorisés par identifiant et remplacés par les archives officielles. Les statuts de cotation restent inchangés quand le relevé manque. Une mise à jour complète permet de reprendre les éventuelles corrections d’archives publiées antérieurement.
