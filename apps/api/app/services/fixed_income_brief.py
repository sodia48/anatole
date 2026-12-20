"""Shared, dated calculations for the two assistants. All private scenarios stay local."""
from __future__ import annotations

import asyncio
import math
import re
import statistics
import unicodedata
from datetime import UTC, datetime

import httpx

from app.schemas.assistant_context import AnatoleEvidenceBundle, EvidenceFact, EvidenceSource, NavigationAction
from app.services import bond_registry, economic_lab, rates_intelligence, rates_series
from app.services.bank_of_canada import CURVE_SOURCE_URL, bank_of_canada_valet_service
from app.services.public_finance import CAPITALS, REGIONS, finance_service

CANADA = "/canada/observatoire?view="
RATES = "/taux-obligations/marches?view="
FCAC = "https://www.canada.ca/en/financial-consumer-agency/services/mortgages/interest-on-mortgages.html"
BOC = "Bank of Canada"
STAT = "Statistics Canada"
VIEWS = {
    "finance": (CANADA + "finance", "Finances publiques", "Public finances"),
    "growth": (CANADA + "compare", "Comparer les régions", "Compare regions"),
    "wall": (RATES + "wall", "Mur des échéances", "Maturity wall"),
    "housing": (CANADA + "transmission", "Taux et économie", "Rates and economy"),
    "insolvency": (CANADA + "transmission", "Taux et insolvabilités", "Rates and insolvencies"),
    "territories": (CANADA + "index&region=YT", "Indice territorial", "Territorial index"),
    "registry": (RATES + "registry", "Registre obligataire", "Bond register"),
    "funds": (RATES + "funds", "FNB obligataires", "Bond ETFs"),
    "risk": (RATES + "risk", "Risque et DV01", "Risk and DV01"),
    "mortgage": (CANADA + "renewal", "Renouvellement hypothécaire", "Mortgage renewal"),
    "curve": (RATES + "curve", "Courbe historique", "Historical curve"),
    "decisions": (RATES + "decisions", "Décisions", "Decisions"),
    "auctions": (RATES + "auctions", "Adjudications", "Auctions"),
    "international": (RATES + "international", "Taux internationaux", "International rates"),
    "real": (RATES + "real", "Inflation et taux réels", "Inflation and real yields"),
    "monitor": (CANADA + "monitor", "Indicateurs économiques", "Economic indicators"),
}


def _plain(question: str) -> str:
    return " ".join(unicodedata.normalize("NFKD", question.casefold()).encode("ascii", "ignore").decode().split())


def finance_topic(question: str) -> str | None:
    text = _plain(question)
    if re.search(r"business insolvenc|insolvabilites? (?:des )?(?:entreprises|commerciales?)", text) and re.search(
            r"\b(taux|rates?|correlation)\b", text):
        return "insolvency"
    if re.search(r"indice territorial|territorial (?:health )?index|(?:indice|index).*territor", text):
        return "territories"
    if re.search(r"yukon|nunavut|territor|whitehorse|yellowknife|iqaluit", text) and re.search(
            r"panier|market basket|cout de la vie|cost of living|inflation|pib (?:reel )?par habitant|gdp per capita", text):
        return "finance"
    if re.search(r"\b(?:isin|cusip)\b", text) and re.search(r"\b(?:obligation|bond|coupon|echeance|maturity)\b", text):
        return "registry"
    if re.search(r"\b(?:xbb|zag|vab|xsb|xlb|zfl|zcs|xcb|xgb|vsb)(?:\.to)?\b", text) and re.search(
            r"rendement a (?:l.)?echeance|yield to maturity|\bytm\b|duration|duree (?:modifiee|effective)", text):
        return "funds"
    if re.search(r"housing starts|mises? en chantier", text) and re.search(r"\b(taux|rates?|correlation)\b", text):
        return "housing"
    if re.search(r"\b(mortgage|hypothe[cq])\w*", text) and re.search(
            r"variation|renewal|renouvel|hausse|baisse|calcul|[0-9]\s*%|payment change|change.*payment|rate rise", text):
        return "mortgage"
    if re.search(r"\b(obligations?|bonds?)\b", text) and re.search(
            r"duration|duree modifiee|dv01|\d\s*(?:points? de base|basis points?|bp|pb)|choc de taux|rate shock", text):
        return "risk"
    if re.search(r"refinanc|echeances? (?:de la dette|obligataires)|maturity wall|debt maturities", text) and re.search(
            r"province|quebec|ontario|alberta|canada|government|gouvernement|provincial|territor|federal|manitoba|yukon|nunavut|colomb|columb|saskatchewan|brunswick|labrador|scotia|ecosse|edward|edouard", text):
        return "wall"
    if re.search(r"\b(?:finances (?:du quebec|de l|publiques|provinciales|du canada)|public finances?|"
                 r"provincial finances|net debt|gross debt|dette nette|dette brute|budgetary balance|"
                 r"solde (?:budgetaire|net de gestion)|dette par habitant|transferts federaux|federal transfers|"
                 r"deficit (?:public|provincial|federal)|pression fiscale|compare.*finances|finances compare)\b", text):
        # A company's net debt belongs to the stock-research skill.
        if re.search(r"net debt|gross debt|dette nette|dette brute", text) and not re.search(
                r"province|territor|public|government|gouvernement|canada|federal|per capita|par habitant", text):
            from app.services.canada_360_assistant import _named_provinces
            if not _named_provinces(question.replace("’", " ")) and not any(
                    code in REGIONS for code in re.findall(r"\b[A-Z]{2}\b", question)):
                return None
        return "finance"
    if "provinc" in text and re.search(r"croissance economique|croissance du pib|gdp growth|economic growth|fastest growing", text):
        return "growth"
    if "adjudication" in text or re.search(r"(?:treasury|bond|bill) auctions?", text):
        return "auctions"
    if re.search(r"(?:decision|annonce).*(?:taux directeur|banque du canada|bank of canada)|(?:policy rate|bank of canada) decision", text):
        return "decisions"
    if re.search(r"rendement reel.*obligat|real bond yields?|inflation breakeven|point mort d.inflation", text):
        return "real"
    if re.search(r"courbe des taux|yield curve|courbe.*invers|bond yield|taux obligataire|rendements? souverains?", text):
        if re.search(r"international|etats.unis|france|japon|suisse|royaume.uni|allemagne|australi|united states|japan|swiss|germany|\bus\b", text):
            return "international"
        if "invers" in text or "inver" in text or "why" in text or "pourquoi" in text:
            return "curve"
    if re.search(r"ralentissement economique|economic slowdown", text):
        return "monitor"
    return None


class Brief:
    def __init__(self, topic: str, lang: str):
        self.topic = topic
        self.en = lang == "en"
        self.lines = []
        href, fr, en = VIEWS[topic]
        self.bundle = AnatoleEvidenceBundle(skill="fixed_income", freshness="delayed",
            navigation_actions=[NavigationAction(href=href, label=self.bi(fr, en))])

    def bi(self, fr, en):
        return en if self.en else fr

    def fmt(self, value, digits=2):
        number = f"{value:,.{digits}f}"
        return number if self.en else number.replace(",", "\u202f").replace(".", ",")

    def source(self, name, url, stamp=None, stale=False):
        if stale:
            self.bundle.freshness = "stale"
        if url and not any(s.url == url for s in self.bundle.sources):
            self.bundle.sources.append(EvidenceSource(
                label=name, type="government", freshness="stale" if stale else "delayed",
                url=url, timestamp=stamp,
            ))

    def fact(self, label, value, source, stamp=None, *, inline=True):
        self.bundle.facts.append(EvidenceFact(label=label, value=value, source=source,
            timestamp=stamp, freshness="internal" if source == "Anatole" else self.bundle.freshness))
        if inline:
            self.lines.append(f"- {label} · {value}")

    def table(self, headings, rows):
        # Both clients render escaped Markdown tables. No links or markup from a provider.
        def line(cells):
            return "| " + " | ".join(str(c).replace("|", "·").replace("\n", " ") for c in cells) + " |"
        self.lines.extend(["", line(headings), line(["---"] * len(headings)), *map(line, rows), ""])

    def limit(self, fr, en):
        self.bundle.limitations.append(self.bi(fr, en))

    def render(self):
        if not self.lines:
            message = self.bi("Données vérifiées insuffisantes pour cette comparaison.",
                              "There are not enough verified observations for this comparison.")
            self.bundle.missing_data.append(message)
            self.lines.append(message)
        if self.bundle.freshness == "stale":
            self.limit("La dernière vérification est ancienne. Les dates indiquées restent celles des observations.",
                       "The latest check is stale. Dates refer to the observations.")
        if self.bundle.limitations:
            self.lines.extend(["", self.bi("## Limites", "## Limits"), *self.bundle.limitations])
        return "\n".join(self.lines)


def _targets(question, region):
    # Reuse the bilingual Canada 360 jurisdiction aliases without importing its service at startup.
    from app.services.canada_360_assistant import _named_provinces
    codes = _named_provinces(question.replace("’", " "))
    for code, city in CAPITALS.items():
        if city.casefold() in question.casefold() and code not in codes:
            codes.append(code)
    for code in re.findall(r"\b[A-Z]{2}\b", question):
        if code in REGIONS and code not in codes:
            codes.append(code)
    if not codes and re.search(r"canada|federal", _plain(question)):
        return ["CA"]
    return codes or [region if region in REGIONS else "CA"]


async def _regional(b, question, region):
    from app.services.canada_360_assistant import _province_label
    text = _plain(question)
    data = await finance_service().get(include_maturities=b.topic == "wall")
    index = {(s.region, s.key): s for s in data.series}
    targets = _targets(question, region)
    name = lambda c: _province_label(c, "en" if b.en else "fr") if c != "CA" else "Canada"
    requested = re.search(r"\b(20\d{2})\b", text)

    def cite(s):
        for url in s.source_urls:
            b.source(name(s.region) if s.phase == "schedule" else STAT, url, s.published_at or s.as_of,
                     s.stale or (data.stale and s.phase != "schedule"))

    if b.topic == "territories":
        year = int(requested[1]) if requested else max((r.year for r in data.territorial_index), default=None)
        rows = sorted((r for r in data.territorial_index if r.year == year), key=lambda r: -r.score)
        if len(rows) != 3:
            return
        b.lines.append(b.bi("Indice territorial relatif", "Relative territorial index") + f" · {year} · −1 … +1")
        for row in rows:
            sources = [index[row.region, k] for k in ("real_gdp_growth", "unemployment", "net_debt_gdp",
                                                       "balance_gdp", "population_growth", "investment")]
            for s in sources:
                cite(s)
            b.fact(name(row.region), b.fmt(row.score, 3), "Anatole", max(s.published_at for s in sources), inline=False)
        b.table([b.bi("Territoire", "Territory"), b.bi("Indice", "Index")],
                [[name(r.region), b.fmt(r.score, 3)] for r in rows])
        b.limit("Six indicateurs comparés entre trois territoires. L’IPC des capitales est exclu. Aucune comparaison avec le score provincial sur 100.",
                "Six indicators across three territories. Capital city CPI is excluded. The provincial 100-point scale is not comparable.")
        return

    if b.topic == "wall":
        current = datetime.now(UTC).year
        horizon = re.search(r"\b([1-9]|[12]\d|30)\s*(?:prochaines? )?(?:ans?|annees?|years?)\b", text)
        for code in targets:
            start = int(requested[1]) if requested else current + 1
            s = index.get((code, "maturities"))
            if not s:
                s = index.get((code, "maturity_plan"))
                if s and not requested:
                    # An exercise in progress cannot describe the amount still outstanding.
                    start = current + (2 if datetime.now(UTC).month >= 4 else 1)
            end = start + (int(horizon[1]) if horizon else 1 if requested else 5) - 1
            rows = [(year, value) for year, value in s.observations if start <= year <= end] if s else []
            if not rows:
                b.lines.append(name(code) + b.bi(" · pas d’encours CAD vérifié sur cette période.",
                                                " · no verified CAD principal for this period."))
                continue
            cite(s)
            if s.key == "maturity_plan":
                b.lines.append(b.bi(s.label_fr, s.label_en) + " · " + str(s.as_of))
                b.limit("Tableau officiel distinct du registre, années de clôture en mars. Les années regroupées sont exclues.",
                        "Official schedule separate from the register, fiscal years ending March. Multi-year buckets are excluded.")
            total = sum(v for _, v in rows)
            b.lines.append(f"{name(code)} · {start}–{end} · {b.fmt(total, 0)} CAD " +
                           b.bi("de capital recensé à échéance.", "in tracked maturing principal."))
            for year, value in rows:
                b.fact(str(year), b.fmt(value, 0) + " CAD", name(code), s.published_at or s.as_of, inline=False)
            b.table([b.bi("Année", "Year"), "CAD", b.bi("Part", "Share")],
                    [[y, b.fmt(v, 0), _bar(v, total)] for y, v in rows])
            if s.published_at:
                b.lines.append(b.bi("Encours observé le ", "Principal observed on ") + str(s.published_at))
        b.limit("Couverture partielle en CAD. Les emprunts futurs dépendront aussi du solde, de la trésorerie et des rachats.",
                "Partial CAD coverage. Future borrowing also depends on fiscal balances, cash and buybacks.")
        return

    ranking = ("provinc" in text or ("territor" in text and not any(r in CAPITALS for r in targets))) and any(k in text for k in (
        "quelle", "plus ", "moins ", "rank", "classe", "which", "highest", "lowest", "fastest", "largest"))
    if ranking:
        targets = list(REGIONS[1:14 if "territor" in text else 11]) if "provinc" in text else list(CAPITALS)
    if b.topic == "growth":
        keys = ["real_gdp_growth"]
    elif re.search(r"panier|basket|cout de la vie|cost of living|inflation|pib (?:reel )?par habitant|gdp per capita", text):
        keys = ["capital_inflation" if "inflation" in text else "real_gdp_per_capita"
                if "habitant" in text or "per capita" in text else "capital_basket"]
        if targets == ["CA"] and "territor" in text:
            targets = list(CAPITALS)
        if any(r not in CAPITALS for r in targets) and keys[0].startswith("capital"):
            b.limit("Seules les trois capitales territoriales ont des observations compatibles ici.",
                    "Only the three territorial capitals have compatible observations here.")
            return
    elif "transfert" in text or "transfer" in text:
        keys = ["transfers_per_capita" if "habitant" in text or "per capita" in text else "transfers"]
    elif "dette" in text or "debt" in text:
        keys = ["net_debt_per_capita" if "habitant" in text or "per capita" in text else
                "gross_debt" if "brute" in text or "gross" in text else
                "net_debt_gdp" if "pib" in text or "gdp" in text else "net_debt"]
    elif "pression fiscale" in text:
        keys = ["tax_gdp"]
    elif "deficit" in text or "solde" in text:
        keys = ["balance_gdp" if "pib" in text or "gdp" in text else "balance"]
    else:
        keys = ["net_debt_gdp", "balance_gdp", "interest_revenue"]
    series = {(c, k): index[c, k] for c in targets for k in keys if (c, k) in index}
    if len(series) != len(targets) * len(keys):
        return
    years = set.intersection(*({y for y, _ in s.observations} for s in series.values()))
    year = int(requested[1]) if requested else max(years, default=None)
    if year not in years:
        return
    first = series[targets[0], keys[0]]
    period = f"{year}–{str(year + 1)[-2:]}" if first.basis == "fiscal" else str(year)
    values = {(c, k): dict(s.observations)[year] for (c, k), s in series.items()}
    if ranking:
        highest = not re.search("lowest|moins |faible|slowest", text)
        targets.sort(key=lambda c: values[c, keys[0]], reverse=highest)
        leaders = [CAPITALS[c] if first.scope == "capital" else name(c) for c in targets
                   if values[c, keys[0]] == values[targets[0], keys[0]]]
        b.lines.append(", ".join(leaders) + b.bi(" en tête du classement", " leads the ranking")
                       + f" · {len(targets)} " + b.bi("régions comparées.", "regions compared."))
    labels = [b.bi(series[targets[0], k].label_fr, series[targets[0], k].label_en) for k in keys]
    unit = {"CAD/person": b.bi("CAD/hab.", "CAD/person"), "CAD": "CAD", "%": "%",
            "CAD/family": b.bi("CAD/famille", "CAD/family"), "CAD2017/person": b.bi("CAD 2017/hab.", "2017 CAD/person")}
    b.lines.append(" · ".join([period, *labels]))
    comparison = []
    for c in targets:
        row = []
        for k in keys:
            s = series[c, k]
            cite(s)
            row.append(b.fmt(values[c, k], 0 if s.unit in {"CAD", "CAD/family"} else 2) + " " + unit[s.unit])
        place = CAPITALS[c] if first.scope == "capital" else name(c)
        b.fact(place, " · ".join(row), STAT, max(series[c, k].published_at for k in keys), inline=len(targets) == 1)
        comparison.append([place, *row])
    if len(targets) > 1:
        b.table([b.bi("Région", "Region"), *labels], comparison)
    if len(targets) == 2 and len(keys) > 1:
        diff = values[targets[0], keys[0]] - values[targets[1], keys[0]]
        b.lines.append(f"{labels[0]} · {name(targets[0])} − {name(targets[1])} = {b.fmt(diff)} " +
                       b.bi("points de pourcentage.", "percentage points."))
    if first.scope == "capital":
        b.limit("Capitale seulement. Le seuil de la MPC concerne une famille de référence. Il ne mesure pas un budget moyen.",
                "Capital city only. The MBM threshold is for a reference family. It does not measure an average budget.")
    elif first.basis == "fiscal":
        b.limit("Estimations non consolidées. L’exercice commence en avril. Les ratios utilisent le PIB civil ou la population de juillet du même millésime.",
                "Unconsolidated estimates. Fiscal years begin in April. Ratios use calendar GDP or July population of the same vintage.")
    else:
        b.limit("Estimations annuelles en année civile, révisables.", "Calendar-year estimates are subject to revision.")


def _bar(value, total):
    return f"{value / total:.0%} " + "▰" * round(8 * value / total) if total > 0 else "—"


def _shock(text):
    match = re.search(r"([+-]?\d+(?:[.,]\d+)?)\s*(?:pb|bps?|points? de base|basis points?)\b", text)
    if not match:
        return None
    n = float(match[1].replace(",", "."))
    if abs(n) > 1000:
        return None
    return -abs(n) if re.search(r"baisse|decrease|cut|drop|fall", text) else n


def _payment(principal, rate, years):
    monthly = math.expm1(math.log1p(rate / 200) / 6)
    return principal * monthly / -math.expm1(-12 * years * math.log1p(monthly)) if monthly else principal / (years * 12)


def _simulation(b, text):
    shock = _shock(text)
    today = datetime.now(UTC).date()
    if b.topic == "risk":
        b.source(BOC, CURVE_SOURCE_URL)
        if shock is None:
            b.lines.append(b.bi("Indiquez le choc de taux en pb et la durée modifiée pour estimer la variation de prix.",
                                "Enter the yield shock in bp and modified duration to estimate the price change."))
            return
        match = re.search(r"(?:modified duration|duree modifiee|duration modifiee)\s*(?:de|of|:|=)?\s*(\d+(?:[.,]\d+)?)", text)
        duration = float(match[1].replace(",", ".")) if match else None
        b.lines.append(b.bi("Estimation de sensibilité", "Sensitivity estimate") + f" · {today} · {shock:+g} " + b.bi("pb", "bp"))
        if duration and duration <= 100:
            b.fact(b.bi("Variation de prix estimée", "Estimated price change"),
                   b.fmt(-duration * shock / 100) + " %", "Anatole", today)
        else:
            b.fact(b.bi("Par année de durée modifiée", "Per year of modified duration"),
                   b.fmt(-shock / 100) + " %", "Anatole", today)
            b.lines.append(b.bi("Indiquez la durée modifiée de vos obligations pour appliquer ce calcul.",
                                "Provide the modified duration of your bonds to apply this calculation."))
        b.limit("Approximation au premier ordre pour un déplacement parallèle. Hors convexité, crédit et change.",
                "First-order estimate for a parallel shift. Convexity, credit and currency changes are excluded.")
        return

    b.source("FCAC / ACFC", FCAC)
    amount = re.search(r"(?:\$\s*|(?:hypotheque|solde|capital|mortgage|balance|principal)\s*(?:de|of|:|=)?\s*)"
                       r"(\d{1,3}(?:[ ,]\d{3})+|\d{4,9})(?![\d.,])", text)
    years = re.search(r"\b(\d{1,2})\s*(?:ans|years?)\b", text)
    rates = [float(v.replace(",", ".")) for v in re.findall(r"(\d{1,2}(?:[.,]\d+)?)\s*%", text)]
    if len(rates) == 1 and shock is not None:
        rates.append(rates[0] + shock / 100)
    if (not amount or not years or not 0 < int(years[1]) <= 50 or len(rates) != 2
            or not all(0 <= r <= 50 for r in rates) or "variable" in text):
        b.lines.append(b.bi("Pour comparer deux mensualités fixes, indiquez le solde (CAD), les années d’amortissement restantes et les deux taux annuels, ou le taux actuel et un choc en pb.",
                            "To compare fixed monthly payments, provide the CAD balance, remaining amortization in years and both annual rates, or the current rate and a shock in bp."))
        return
    principal = int(re.sub(r"[ ,]", "", amount[1]))
    before, after = (_payment(principal, x, int(years[1])) for x in rates)
    b.lines.append(b.bi("Variation par mois", "Monthly change") + f" · {b.fmt(after - before)} CAD · {today}")
    for rate, payment in zip(rates, [before, after]):
        b.fact(b.fmt(rate, 3) + " %", b.fmt(payment) + " CAD", "Anatole", today)
    b.limit("Simulation à taux fixes nominaux, capitalisation semestrielle, paiements mensuels en fin de mois. Hors assurance, taxes et frais.",
            "Nominal fixed rates compounded semi-annually, monthly payments in arrears. Insurance, taxes and fees excluded.")


async def _curve(b):
    curve = await bank_of_canada_valet_service.curve()
    pair = {p.tenor: p for p in curve.points if p.tenor in {"2Y", "10Y"} and p.latest is not None}
    b.source(BOC, CURVE_SOURCE_URL, curve.quality.observed_at, curve.quality.freshness == "stale")
    if len(pair) < 2 or not pair["2Y"].observed_at or pair["2Y"].observed_at != pair["10Y"].observed_at:
        b.limit("Deux rendements observés le même jour sont nécessaires.",
                "Both yields must be observed on the same day.")
        return
    day = pair["10Y"].observed_at
    spread = round((pair["10Y"].latest - pair["2Y"].latest) * 100, 4)
    shape = b.bi("inversée", "inverted") if spread < -5 else b.bi("normale", "normal") if spread > 5 else b.bi("plate", "flat")
    b.lines.append(b.bi("Courbe canadienne", "Canadian curve") + f" · {shape} · {day.date()}")
    b.fact("10Y − 2Y", b.fmt(spread) + b.bi(" pb", " bp"), BOC, day)
    for term in ("2Y", "10Y"):
        b.fact(term, b.fmt(pair[term].latest) + " %", BOC, day)
    b.lines.append(b.bi("Une inversion apparaît quand le taux long passe sous le taux court, au-delà du seuil de 5 pb. Des attentes de baisse des taux courts ou une prime de terme faible peuvent y contribuer.",
                        "An inversion occurs when the long yield falls more than 5 bp below the short yield. Expectations of lower short rates or a low term premium can contribute."))
    b.limit("Ces deux taux ne permettent ni d’isoler la cause ni de prédire une récession.",
            "These two yields cannot identify the cause or predict a recession.")


async def _relation(b, text):
    loan = "hypothe" in text or "mortgage" in text
    insolvency = b.topic == "insolvency"
    macro, rates = await asyncio.gather(economic_lab.business_cycle(), rates_series.canadian(lending=loan))
    indicator = macro["series"].get("Insolvencies" if insolvency else "Housing")
    rate = rates.get("Mortgage5Y" if loan else "Policy")
    if not indicator or not rate:
        return
    lag_match = re.search(r"\b(\d+)\s*(?:mois|months?)", text)
    lag = int(lag_match[1]) if lag_match and re.search("decalage|avance|lead|lag", text) else 0
    if lag not in (0, 3, 6, 12, 24):
        b.limit("Décalages pris en charge de 0, 3, 6, 12 ou 24 mois.", "Supported leads are 0, 3, 6, 12 or 24 months.")
        return
    def period(day):
        return int(day[:4]) * 12 + int(day[5:7]) - 1

    monthly = {}
    for day, v in dict(rate["history"]).items():
        monthly.setdefault(period(day), []).append(v)
    now = period(datetime.now(UTC).date().isoformat())
    pairs = [(day[:7], statistics.fmean(monthly[period(day) - lag]), v)
             for day, v in sorted(indicator["history"]) if period(day) - lag in monthly and period(day) < now]
    if pairs:
        pairs = [row for row in pairs if period(row[0]) > period(pairs[-1][0]) - 120]
    for row in (indicator, rate):
        b.source(row["source"], row["url"], row["date"], row["freshness"] == "stale")
    if len(pairs) < 24:
        return
    _, rates, units = zip(*pairs)
    if len(set(rates)) < 2 or len(set(units)) < 2:
        return
    coefficient = statistics.correlation(rates, units)
    title = b.bi("Taux hypothécaire affiché à cinq ans", "Posted five-year mortgage rate") if loan else b.bi("Taux directeur", "Policy rate")
    b.lines.append(title + (b.bi(" et insolvabilités commerciales au Canada", " and Canadian business insolvencies")
                            if insolvency else b.bi(" et mises en chantier au Canada", " and Canadian housing starts")))
    b.fact("Pearson", f"{b.fmt(coefficient, 3)} · {pairs[0][0]} – {pairs[-1][0]} · n={len(pairs)}",
           "Anatole", pairs[-1][0] + "-01")
    b.table([b.bi("Mois", "Month"), b.bi("Taux %", "Rate %"), b.bi("Dossiers" if insolvency else "Logements",
                                                                    "Cases" if insolvency else "Units")],
            [[d, b.fmt(r), b.fmt(n, 0)] for d, r, n in pairs[-4:]])
    b.limit(f"Niveaux mensuels, avance du taux moyen de {lag} mois. Les mois sans paire sont exclus. Tendances communes possibles. Aucun lien causal établi.",
            f"Monthly levels, average rate leads by {lag} months. Unpaired months excluded. Common trends are possible. Causality is not established.")


async def _instrument(b, text):
    if b.topic == "funds":
        from app.services.bond_fund_data import verified_data
        funds = (await verified_data())["funds"]
        for symbol, fund in funds.items():
            if not re.search(rf"\b{re.escape(symbol.lower())}\b", text):
                continue
            b.source(fund["manager"], fund["source_url"])
            b.lines.append(symbol + " · " + fund["manager"])
            for key, label in (
                ("ytm", b.bi("Rendement à échéance", "Yield to maturity")),
                ("duration", b.bi("Durée modifiée", "Modified duration")),
                ("effective_duration", b.bi("Durée effective", "Effective duration")),
            ):
                metric = fund["metrics"].get(key)
                if not metric or metric["status"] != "available" or not metric["as_of"] or metric["value"] is None:
                    b.lines.append("- " + label + b.bi(" · diffusion non confirmée ou donnée indisponible",
                                                      " · redistribution unconfirmed or data unavailable"))
                    continue
                b.source(fund["manager"], metric["source_url"], metric["as_of"])
                b.fact(label, f"{metric['as_of']} · {b.fmt(metric['value'])} {metric['unit']}",
                       fund["manager"], metric["as_of"])
        b.limit("Le rendement à échéance ne garantit pas le rendement du FNB.",
                "Yield to maturity does not guarantee the return of an ETF.")
        return
    identifiers = {x.upper() for x in re.findall(r"\b[a-z0-9]{9}(?:[a-z0-9]{3})?\b", text)}
    registry = await bond_registry.get_registry()
    issues = [row for row in registry["issues"] if identifiers.intersection((row.get("isin"), row.get("cusip")))]
    if not issues:
        b.limit("Identifiant absent du registre actif couvert.", "Identifier absent from the covered active register.")
        return
    for row in issues[:3]:
        stamp = row.get("observed_at") or row.get("checked_at") or registry["as_of"]
        issuer = row["issuer"]
        b.source(issuer, row["official_url"], stamp, row.get("stale"))
        b.lines.append(f"{issuer} · {row.get('isin') or row['cusip']} · {stamp}")
        if row.get("coupon_percent") is not None:
            b.fact("Coupon", b.fmt(row["coupon_percent"], 3) + " %", issuer, stamp)
        if row.get("maturity_year"):
            b.fact(b.bi("Échéance", "Maturity"), str(row.get("maturity_date") or row["maturity_year"]), issuer, stamp)
        if row.get("outstanding_amount") is not None and row.get("currency"):
            b.fact(b.bi("Encours", "Outstanding"), b.fmt(row["outstanding_amount"], 0) + " " + row["currency"], issuer, stamp)
    b.limit("Registre partiel. Le coupon ne mesure pas le rendement de marché.",
            "Partial register. The coupon does not measure the market yield.")


async def _market(b, text):
    if b.topic == "decisions":
        response = await rates_intelligence.decisions()
        for item in response["decisions"][:3]:
            b.source(BOC, item["url"], item["date"], response["freshness"] == "stale")
            b.fact(item["date"], f"{b.fmt(item['rate'])} % · {item['change_bps']:+g} " + b.bi("pb", "bp"),
                   BOC, item["date"])
        b.limit("Décisions publiées, sans hypothèse sur la prochaine annonce.",
                "Released decisions only. No assumption about the next announcement.")
        return
    if b.topic == "auctions":
        result = await bond_registry.get_auctions()
        future = any(k in text for k in ("prochain", "upcoming", "next"))
        rows = [r for r in result["auctions"] if (r["status"] in {"upcoming", "tentative"} if future else r["status"] == "result")]
        for row in (rows[:5] if future else rows[-5:][::-1]):
            day = row["auction_date"]
            b.source(BOC, row["official_url"], stale=row["stale"])
            amount = row.get("offered_amount" if future else "awarded_amount")
            value = b.fmt(amount, 0) + " CAD" if amount is not None else b.bi("Montant non publié", "Amount not published")
            if row["average_yield"] is not None:
                value += " · " + b.fmt(row["average_yield"], 3) + " %"
            b.fact(day + " · " + (row.get("term") or row["security_type"]), value, BOC)
        b.limit("Calendrier indicatif et montants proposés." if future else "Montants adjugés et rendements moyens publiés.",
                "Tentative calendar and offered amounts." if future else "Awarded amounts and published average yields.")
        return
    if b.topic == "international":
        rows = (await rates_intelligence.international())["monthly"]
        active = {c: r for c, r in rows.items() if r["history"]}
        if len(active) < 2:
            return
        common = set.intersection(*({d for d, _ in r["history"]} for r in active.values()))
        if not common:
            return
        stamp = max(common)
        b.lines.append(b.bi("Taux souverains à long terme", "Long-term sovereign rates") + " · " + stamp[:7])
        for code, row in active.items():
            b.source(row["source"], row["url"], stamp, row["freshness"] == "stale")
            b.fact(code + " · " + row["currency"], b.fmt(dict(row["history"])[stamp]) + " %", row["source"], stamp)
        b.limit("Dernier mois commun. Les monnaies et les titres de référence diffèrent.",
                "Latest common month. Currencies and benchmark securities vary.")
        return
    if b.topic == "real":
        series = await rates_series.canadian()
        keys = {"Long": ("Nominal long", "Long nominal"), "Real Long": ("Réel long", "Long real"),
                "CPI": ("Inflation observée", "Observed inflation"),
                "InflationSpread": ("Écart nominal-réel", "Nominal-real spread")}
        b.limit("Les échéances peuvent différer. L’écart n’est pas une prévision d’inflation.",
                "Maturities can differ. The spread is not an inflation forecast.")
    else:
        series = (await economic_lab.business_cycle())["series"]
        keys = {"Employment": ("Emploi", "Employment"), "Unemployment": ("Chômage", "Unemployment"),
                "RealGDP": ("PIB réel", "Real GDP"), "Housing": ("Mises en chantier", "Housing starts"),
                "Retail": ("Ventes au détail", "Retail sales"), "Investment": ("Investissement", "Investment")}
        b.limit("Les séries ont des fréquences distinctes et ne suffisent pas à conclure à une récession.",
                "Series have different frequencies and cannot establish a recession.")
    for key, labels in keys.items():
        row = series.get(key)
        if row and row["latest"] is not None:
            b.source(row["source"], row["url"], row["date"], row["freshness"] == "stale")
            b.fact(b.bi(*labels), f"{row['date']} · {b.fmt(row['latest'])} {row['unit']}", row["source"], row["date"])


async def structured_brief(question, lang, jurisdiction):
    topic = finance_topic(question)
    if not topic:
        return None
    b = Brief(topic, lang)
    text = _plain(question)
    try:
        async with asyncio.timeout(9):
            if topic in {"mortgage", "risk"}:
                _simulation(b, text)
            elif topic in {"finance", "growth", "wall", "territories"}:
                await _regional(b, question, jurisdiction)
            elif topic == "curve":
                await _curve(b)
            elif topic in {"housing", "insolvency"}:
                await _relation(b, text)
            elif topic in {"registry", "funds"}:
                await _instrument(b, text)
            else:
                await _market(b, text)
    except (httpx.HTTPError, TimeoutError, OSError, ValueError, TypeError, KeyError, RuntimeError):
        b.limit("Une source est temporairement indisponible.", "A source is temporarily unavailable.")
    return b
