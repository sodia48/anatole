"""Commercial reuse and data availability are independent checks."""

from app.services.pm_index import DATA
import json


def methodology(lang, sources):
    def t(fr, en):
        return en if lang == "en" else fr

    rows = [
        dict(
            key=k,
            name=s["source_name"],
            url=s["source_url"],
            license=s["source_license"],
            updated_at=s.get("retrieved_at"),
            status="available",
            coverage=str(s.get("rows", "")) + " " + t("lignes", "rows"),
            frequency=t("Édition validée du registre", "Reviewed registry edition"),
        )
        for k, s in sources.items()
    ]
    fx = json.loads((DATA / "pm_fx.json").read_text("utf8"))
    rows.extend(
        [
            dict(
                name="SEC EDGAR · Form D",
                url="https://www.sec.gov/data-research/sec-markets-data/form-d-data-sets",
                license="SEC EDGAR",
                updated_at="2026-12-20",
                status="partial",
                coverage=t(
                    "Placements américains déclarés par des émetteurs canadiens",
                    "US placements reported by Canadian issuers",
                ),
                frequency=t(
                    "Vérification quotidienne, archives trimestrielles", "Daily check, quarterly archives"
                ),
            ),
            dict(
                name=t("Annonces des émetteurs", "Issuer statements"),
                url="https://ised-isde.canada.ca/site/ised/en/about-copyright",
                license=t("Faits isolés, liens aux originaux", "Selected facts with original links"),
                updated_at="2026-12-20",
                status="partial",
                coverage=t(
                    "Rondes, participants et événements sélectionnés",
                    "Selected rounds, participants and events",
                ),
                frequency=t("Vérification éditoriale", "Editorial review"),
            ),
            dict(
                name="Banque du Canada / Bank of Canada",
                url=fx["source_url"],
                license="Bank of Canada",
                updated_at=fx["retrieved_at"],
                status="available",
                coverage="USD, EUR, AUD → CAD",
                frequency=t("Cours quotidien à la date de référence", "Daily rate on the reference date"),
            ),
            dict(
                name="Registraire des entreprises du Québec",
                url="https://www.donneesquebec.ca/recherche/dataset/registre-des-entreprises",
                license="CC BY-NC",
                updated_at=None,
                status="restricted",
                coverage=t("Exclu", "Excluded"),
                frequency="—",
            ),
        ]
    )
    terms = [
        (
            "https://open.canada.ca/en/open-government-licence-canada/",
            t(
                "Contient de l’information visée par la Licence du gouvernement ouvert – Canada.",
                "Contains information licensed under the Open Government Licence – Canada.",
            ),
        ),
        (
            "https://support.novascotia.ca/services/open-data-portal-licence",
            t(
                "Contient de l’information visée par la Licence du gouvernement ouvert – Nouvelle-Écosse.",
                "Contains information licensed under the Open Government Licence – Nova Scotia.",
            ),
        ),
        (
            "https://www.donneesquebec.ca/recherche/dataset/interventions-sodec",
            t(
                "Adapté des Interventions de la SODEC, Données Québec.",
                "Adapted from SODEC interventions, Données Québec.",
            ),
        ),
        ("https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0"),
        (
            "https://www.bankofcanada.ca/terms/",
            t(
                "Conversions indicatives effectuées par Anatole. Les taux de la Banque du Canada sont disponibles gratuitement sur son site.",
                "Indicative conversions by Anatole. Bank of Canada rates are available free of charge from its website.",
            ),
        ),
    ]
    notes = [
        t(
            "Historique partiel depuis le 20 décembre 2016. Les participations décrivent les annonces, sans présumer une détention actuelle. Les engagements de fonds et les montants sans devise certaine sont exclus des levées. Les mandats publics ne sont pas des apports propres du gestionnaire.",
            "Partial history since December 20, 2016. Participation records describe announcements, not current holdings. Fund commitments and currency-uncertain amounts are excluded from fundraising. Public mandates do not represent managers’ own capital.",
        ),
        t(
            "Une inscription au registre ne confirme pas le caractère privé d’une société. La date au registre peut correspondre à une fusion ou à une prorogation. Le répertoire distingue les fiches du registre seul des fiches enrichies d’opérations ou d’aides.",
            "Registration alone does not establish private ownership. Registry dates can reflect an amalgamation or a continuance. Enriched profiles have at least one recorded deal, event or government award.",
        ),
        t(
            "Les statistiques de financement couvrent les participations, la dette privée, le capital de croissance et le capital-investissement. Les opérations annulées ou non confirmées sont exclues. Les moyennes et médianes utilisent les seuls montants connus convertibles en CAD.",
            "Financing statistics cover equity, private debt, growth capital and private equity. Cancelled and unconfirmed deals are excluded. Averages and medians use only disclosed amounts available in CAD.",
        ),
        t(
            "Les placements privés peuvent provenir d’émetteurs cotés. Pour les formulaires D, le montant vendu peut différer de l’objectif de financement. Seules les sommes explicitement attribuées à chaque investisseur figurent dans son total.",
            "Private placements can include listed issuers. Form D amounts sold can differ from offering targets. Investor totals include only explicitly attributed amounts.",
        ),
        t(
            "Les conversions USD, EUR et AUD en CAD utilisent le dernier taux publié à la date de l’opération ou dans les cinq jours précédents. Les variations du taux de change influencent les comparaisons.",
            "USD, EUR and AUD amounts use the latest available CAD exchange rate on the deal date or within the preceding five days. Currency fluctuations affect comparisons.",
        ),
        t(
            "Les aides publiques sont comptées séparément. Une annonce ou un engagement ne prouve pas un versement. Les classements additionnent uniquement les aides recensées et ne couvrent pas l’ensemble des programmes.",
            "Government support is counted separately. Announcements and commitments do not prove payment. Rankings sum documented awards and do not cover every program.",
        ),
        t(
            "Les signaux pré-IPO décrivent des faits publics sans prévoir de date ni de probabilité. Une opération importante ne suffit pas si le statut privé de l’entreprise reste incertain.",
            "Pre-IPO signals reflect public events without predicting a date or probability. A large financing alone does not qualify a company whose private status is unconfirmed.",
        ),
    ]
    stages = [
        t("Société privée avec activité documentée", "Private company with documented activity"),
        t(
            "Société privée ayant levé au moins 10 M CAD en une opération sur les 730 derniers jours",
            "Private company raising at least CAD 10M in a single financing within the past 730 days",
        ),
        t("Déclaration publique de préparation", "Public statement of preparation"),
        t("Dépôt réglementaire publié", "Published regulatory filing"),
        t("Annonce officielle", "Official announcement"),
        t("Début de cotation", "Trading begins"),
    ]
    return dict(
        sources=rows,
        attributions=[{"url": url, "text": text} for url, text in terms],
        notes=notes,
        stages=stages,
    )
