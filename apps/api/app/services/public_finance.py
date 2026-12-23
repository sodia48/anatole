"""Annual fiscal and economic profiles. No synchronous StatCan calls on the read path."""
from __future__ import annotations

import asyncio
import json
import logging
import math
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from time import monotonic

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.schemas.public_finance import FinanceSeries, PublicFinance, TerritorialIndex

DATA = Path(__file__).resolve().parents[1] / "data"
VECTORS = json.loads((DATA / "public_finance_vectors.json").read_text(encoding="utf-8"))
SNAPSHOT = DATA / "public_finance.json"
WDS = "https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorsAndLatestNPeriods"
REGIONS = ("CA", "NL", "PE", "NS", "NB", "QC", "ON", "MB", "SK", "AB", "BC", "YT", "NT", "NU")
CAPITALS = {"YT": "Whitehorse", "NT": "Yellowknife", "NU": "Iqaluit"}
DAY = 86_400
CACHE = shared_data_hub.cache("public-finance-annual-v2", max_entries=1)
log = logging.getLogger(__name__)

# Source dimensions are fixed by the WDS vector IDs. Never conflate current and
# constant dollars or general government with its unconsolidated components.
FISCAL = {
    "gross_debt": ("Dette brute à la valeur de marché", "Gross debt at market value"),
    "net_debt": ("Dette nette", "Net debt"),
    "balance": ("Solde net de gestion", "Net operating balance"),
    "revenue": ("Revenus", "Revenue"),
    "expenses": ("Charges", "Expenses"),
    "interest": ("Charges d’intérêts", "Interest expense"),
    "taxes": ("Recettes fiscales", "Tax revenue"),
    "contributions": ("Cotisations sociales", "Social contributions"),
    "grants_received": ("Dons et transferts reçus", "Grants received"),
    "other_revenue": ("Autres revenus", "Other revenue"),
    "compensation": ("Rémunération des salariés", "Compensation of employees"),
    "goods_services": ("Utilisation de biens et services", "Use of goods and services"),
    "capital_consumption": ("Consommation de capital fixe", "Consumption of fixed capital"),
    "subsidies": ("Subventions", "Subsidies"),
    "grants_paid": ("Dons et transferts versés", "Grants paid"),
    "social_benefits": ("Prestations sociales", "Social benefits"),
    "other_expenses": ("Autres charges", "Other expenses"),
}
# product ID, output unit, French and English labels
ANNUAL = {
    "nominal_gdp": (36100222, "CAD", "PIB nominal", "Nominal GDP"),
    "real_gdp": (36100222, "CAD2017", "PIB réel en dollars enchaînés de 2017", "Real GDP in chained 2017 dollars"),
    "investment": (36100222, "CAD", "Formation brute de capital fixe", "Gross fixed capital formation"),
    "housing_investment": (36100222, "CAD", "Investissement résidentiel des entreprises", "Business residential investment"),
    "financing_needs": (36100450, "CAD", "Besoin (+) ou capacité (−) de financement net", "Net borrowing (+) or lending (−)"),
    "current_transfers": (36100450, "CAD", "Transferts fédéraux courants", "Current federal transfers"),
    "capital_transfers": (36100450, "CAD", "Transferts fédéraux en capital", "Federal capital transfers"),
    "infrastructure": (36100608, "CAD", "Investissement en infrastructures de l’administration", "Government infrastructure investment"),
    "population": (17100009, "persons", "Population au 1ᵉʳ juillet", "Population on July 1"),
    "employment": (14100464, "persons", "Emploi", "Employment"),
    "employment_rate": (14100464, "%", "Taux d’emploi", "Employment rate"),
    "unemployment": (14100464, "%", "Taux de chômage", "Unemployment rate"),
    "participation": (14100464, "%", "Taux d’activité", "Participation rate"),
    "immigration": (17100008, "persons", "Immigrants", "Immigrants"),
    "interprovincial": (17100008, "persons", "Solde migratoire interprovincial", "Net interprovincial migration"),
    "net_emigration": (17100008, "persons", "Émigration nette", "Net emigration"),
    "net_temporary": (17100008, "persons", "Solde des résidents non permanents", "Net non-permanent residents"),
    "cpi": (18100005, "index", "IPC moyen, 2002 = 100", "Annual average CPI, 2002 = 100"),
    "capital_cpi": (18100005, "index", "IPC de la capitale", "Capital city CPI"),
    "capital_basket": (11100066, "CAD/family", "Capitale · seuil de la MPC, base 2023",
                       "Capital city · MBM threshold, 2023 base"),
}
GOVERNMENT = set(FISCAL) | {"current_transfers", "capital_transfers", "financing_needs", "infrastructure"}
BUDGETS = {
    "CA": "https://www.budget.canada.ca/home-accueil-en.html",
    "NL": "https://www.gov.nl.ca/budget/2026/",
    "PE": "https://www.princeedwardisland.ca/en/information/finance-and-affordability/provincial-budget-operating-budget",
    "NS": "https://www.novascotia.ca/documents/budget-documents-2026-2027",
    "NB": "https://www.gnb.ca/en/gov/budget.html",
    "QC": "https://www.finances.gouv.qc.ca/Budget_et_mise_a_jour/maj/documents/AUTFR_lepointDec2026.pdf",
    "ON": "https://www.budget.ontario.ca/2026/index.html",
    "MB": "https://www.gov.mb.ca/asset_library/en/proactive/20262027/second-quarter-report-december2026.pdf",
    "SK": "https://budget.saskatchewan.ca/",
    "AB": "https://www.alberta.ca/budget",
    "BC": "https://www.bcbudget.gov.bc.ca/default.htm",
    "YT": "https://yukon.ca/en/news/budget-2026-begins-road-fiscal-recovery",
    "NT": "https://www.fin.gov.nt.ca/en/resources/2026-27-consolidated-budget",
    "NU": "https://www.gov.nu.ca/en/department-finance/budget-2026-27",
}


def _product(key: str, region: str) -> int:
    if key in FISCAL:
        return 10100016 if region == "CA" else 10100017
    return ANNUAL[key][0]


def _url(key: str, region: str) -> str:
    return f"https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid={_product(key, region)}01"


def _read_vector(row: dict, key: str, region: str, today: date) -> list:
    table = _product(key, region)
    if row["productId"] != table or row["responseStatusCode"] != 0:
        raise ValueError("Unexpected StatCan series")
    expected_scale = 6 if table in (10100016, 10100017, 36100222, 36100450, 36100608) else 0
    points = {}
    releases = []
    for point in row["vectorDataPoint"]:
        if point["statusCode"] != 0 or point["securityLevelCode"] != 0 or point["value"] is None:
            continue
        day = date.fromisoformat(point["refPer"])
        if key == "population" and (day.month, day.day) != (7, 1):
            continue
        published = date.fromisoformat(point["releaseTime"][:10])
        value = point["value"]
        if (point["scalarFactorCode"] != expected_scale or point["frequencyCode"] != (21 if key == "population" else 12)
                or type(value) not in (float, int) or not math.isfinite(value)
                or published > today or day > today or day.year in points):
            raise ValueError("Invalid StatCan unit, value or period")
        # LFS employment is in thousands of persons even though its WDS scale is 0.
        value *= 1000 if key == "employment" else 10 ** expected_scale
        # CGFS publishes net financial worth. Provincial economic accounts
        # publish net lending (+). Both signs are reversed in the named series.
        if key in ("net_debt", "financing_needs"):
            value = -value
        points[day.year] = int(value) if value == int(value) else value
        releases.append(published)
    if not points:
        raise ValueError("StatCan returned no public observations")
    return [max(releases).isoformat(), sorted(points.items())]


def _vectors() -> dict[int, tuple[str, str]]:
    return {vector: (key, region) for key, group in VECTORS.items() for region, vector in group.items()}


async def _load(previous: dict) -> dict:
    vectors = _vectors()
    ids = sorted(vectors)
    now = datetime.now(UTC)
    fresh = {}
    for start in range(0, len(ids), 60):
        batch = ids[start:start + 60]
        response = await shared_http_client.request(
            "POST", WDS, attempts=1, timeout=15,
            json=[{"vectorId": v, "latestN": 90 if vectors[v][0] == "population" else 22} for v in batch],
        )
        response.raise_for_status()
        for item in response.json():
            row = item["object"]
            vector = row["vectorId"]
            if item["status"] != "SUCCESS" or vector not in batch or str(vector) in fresh:
                raise ValueError("Inconsistent StatCan batch")
            entry = _read_vector(row, *vectors[vector], now.date())
            old = previous.get("vectors", {}).get(str(vector))
            if old:
                years = {year for year, _ in entry[1]}
                # The oldest year can roll out of a complete window. A truncated
                # response must not silently erase a year or an entire jurisdiction.
                full = len(years) >= 22
                if entry[0] < old[0] or any(year not in years and not (full and year < min(years)) for year, _ in old[1]):
                    raise ValueError("StatCan coverage regressed")
            fresh[str(vector)] = entry
    if len(fresh) != len(vectors):
        raise ValueError("Incomplete StatCan data")
    return {"checked_at": now.isoformat(timespec="seconds"), "vectors": fresh}


def _territorial_index(series: list[FinanceSeries]) -> list[TerritorialIndex]:
    # Three peers, never mixed with the provincial percentile scale. Each input
    # contributes the mean of its pairwise signs (+1, 0 tie, -1) against peers.
    keys = ("real_gdp_growth", "unemployment", "net_debt_gdp", "balance_gdp", "population_growth", "investment")
    weights = (20, 20, 20, 15, 10, 10)
    values = {(s.region, s.key): dict(s.observations)
              for s in series if s.region in CAPITALS and s.key in keys and s.phase == "estimate"}
    if len(values) != len(CAPITALS) * len(keys):
        return []
    rows = []
    for year in sorted(set.intersection(*(set(samples) for samples in values.values()))):
        raw = {}
        for region in CAPITALS:
            prev = values[region, "investment"].get(year - 1)
            if not prev or prev <= 0:
                break
            gdp, jobless, debt, balance, growth, investment = (values[region, k][year] for k in keys)
            raw[region] = (gdp, -jobless, -debt, balance, growth, round(100 * (investment / prev - 1), 4))
        if len(raw) != len(CAPITALS):
            continue
        for region, metrics in raw.items():
            components = [sum((x > v[i]) - (x < v[i]) for v in raw.values()) / 2
                          for i, x in enumerate(metrics)]
            score = sum(w * c for w, c in zip(weights, components)) / sum(weights)
            rows.append(TerritorialIndex(region=region, year=year, components=components, score=round(score, 6)))
    return rows


def _fiscal_schedules(today: date) -> list[FinanceSeries]:
    plans = json.loads((DATA / "public_finance_maturities.json").read_text(encoding="utf-8"))
    result = []
    for region, plan in plans.items():
        # A fiscal expiry year is the closing March. Never pro-rate a year
        # already in progress or allocate a lump-sum "thereafter" across years.
        as_of = date.fromisoformat(plan["as_of"])
        if as_of > today:
            continue
        result.append(FinanceSeries(
            region=region, key="maturity_plan", basis="maturity", scope="provincial", phase="schedule",
            unit="CAD", published_at=None, stale=(today - as_of).days > 366,
            source_urls=[plan["source_url"]], **plan,
        ))
    return result


def _profiles(snapshot: dict) -> PublicFinance:
    profiles = []
    for region in REGIONS:
        government = "federal" if region == "CA" else "provincial"
        values = {}
        published = {}
        for key, ids in VECTORS.items():
            if region not in ids:
                continue
            release, samples = snapshot["vectors"][str(ids[region])]
            values[key] = dict(samples)
            published[key] = release

        def add(key, fr, en, unit, keys, points):
            if not points:
                return
            main = keys[0]
            urls = list(dict.fromkeys(_url(k, region) for k in keys))
            basis = ("fiscal" if main in FISCAL else
                     "demographic" if _product(main, region) == 17100008 else "calendar")
            profiles.append(FinanceSeries(
                key=key, region=region, label_fr=fr, label_en=en, unit=unit, basis=basis,
                scope=government if main in GOVERNMENT else "capital" if main in ("capital_cpi", "capital_basket")
                else "economy", source_url=urls[0], source_urls=urls,
                vectors=[VECTORS[k][region] for k in keys], published_at=max(published[k] for k in keys),
                observations=sorted(points.items()),
            ))

        for key, points in values.items():
            if key in FISCAL:
                add(key, *FISCAL[key], "CAD", [key], points)
            elif key not in ("cpi", "capital_cpi"):
                _, unit, fr, en = ANNUAL[key]
                add(key, fr, en, unit, [key], points)

        def combine(key, fr, en, unit, keys, function):
            # Intersect years. Neither interpolation nor an implicit zero is valid.
            years = set.intersection(*(set(values[k]) for k in keys))
            points = {}
            for year in years:
                result = function(*(values[k][year] for k in keys))
                if result is not None:
                    points[year] = round(result, 4)
            add(key, fr, en, unit, keys, points)

        def percent(n, d):
            return 100 * n / d if d > 0 else None

        combine("net_debt_per_capita", "Dette nette par habitant", "Net debt per capita",
                "CAD/person", ["net_debt", "population"], lambda n, d: n / d if d > 0 else None)
        combine("real_gdp_per_capita", "PIB réel par habitant, dollars enchaînés de 2017",
                "Real GDP per capita in chained 2017 dollars", "CAD2017/person",
                ["real_gdp", "population"], lambda n, d: n / d if d > 0 else None)
        combine("net_debt_gdp", "Dette nette / PIB", "Net debt / GDP",
                "%", ["net_debt", "nominal_gdp"], percent)
        combine("balance_gdp", "Solde net de gestion / PIB", "Net operating balance / GDP",
                "%", ["balance", "nominal_gdp"], percent)
        combine("interest_revenue", "Intérêts / revenus", "Interest / revenue",
                "%", ["interest", "revenue"], percent)
        combine("tax_gdp", "Recettes fiscales / PIB", "Tax revenue / GDP",
                "%", ["taxes", "nominal_gdp"], percent)
        transfers = ["current_transfers", "capital_transfers"]
        combine("transfers", "Transferts fédéraux aux provinces et territoires",
                "Federal transfers to provinces and territories", "CAD", transfers, lambda a, b: a + b)
        combine("transfers_per_capita", "Transferts fédéraux par habitant", "Federal transfers per capita",
                "CAD/person", [*transfers, "population"], lambda a, b, d: (a + b) / d if d > 0 else None)
        combine("migration", "Solde migratoire international", "Net international migration",
                "persons", ["immigration", "net_emigration", "net_temporary"], lambda a, b, c: a - b + c)

        for key, source, fr, en in (
            ("real_gdp_growth", "real_gdp", "Croissance du PIB réel", "Real GDP growth"),
            ("population_growth", "population", "Croissance de la population", "Population growth"),
            ("inflation", "cpi", "Inflation moyenne annuelle", "Annual average inflation"),
            ("capital_inflation", "capital_cpi", "Capitale · inflation moyenne annuelle",
             "Capital city · annual average inflation"),
        ):
            data = values.get(source, {})
            add(key, fr, en, "%", [source], {
                year: round(100 * (value / data[year - 1] - 1), 4)
                for year, value in data.items() if data.get(year - 1, 0) > 0
            })
    return PublicFinance(checked_at=snapshot["checked_at"], stale=False, budget_urls=BUDGETS,
                         territorial_index=_territorial_index(profiles),
                         series=profiles + _fiscal_schedules(datetime.now(UTC).date()))


def _maturities(registry: dict) -> list[FinanceSeries]:
    # Sum outstanding principal, never issuance size or quoted market price.
    cutoff = date.fromisoformat(registry["as_of"])
    schedules = []
    for region in REGIONS:
        rows = [r for r in registry["issues"]
                if r.get("jurisdiction") == region
                and r.get("issuer_level") == ("federal" if region == "CA" else "provincial")
                and r.get("currency") == "CAD" and (r.get("outstanding_amount") or 0) > 0
                and (date.fromisoformat(r["maturity_date"]) >= cutoff if r.get("maturity_date")
                     else r["maturity_year"] > cutoff.year)]
        if not rows:
            continue
        totals = {}
        for row in rows:
            year = row["maturity_year"]
            totals[year] = totals.get(year, 0) + row["outstanding_amount"]
        urls = sorted({r["official_url"] for r in rows})
        schedules.append(FinanceSeries(
            key="maturities", region=region, label_fr="Capital à échéance · encours CAD recensés",
            label_en="Maturing principal · tracked CAD issues", unit="CAD",
            basis="maturity", scope="federal" if region == "CA" else "provincial", phase="schedule",
            source_url=urls[0], source_urls=urls,
            published_at=max((r["observed_at"] for r in rows if r.get("observed_at")), default=None),
            stale=any(r.get("stale") for r in rows), observations=sorted(totals.items()),
        ))
    return schedules


class FinanceService:
    def __init__(self):
        self.raw = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        self.current = _profiles(self.raw)
        self.task = None
        self.next_attempt = 0

    async def _refresh(self):
        try:
            raw = await CACHE.get_or_load("observations", lambda: _load(self.raw),
                                          fresh_seconds=DAY, stale_seconds=7 * DAY)
            if raw["checked_at"] > self.raw["checked_at"]:
                self.current = _profiles(raw)
                self.raw = raw
        except Exception:
            log.warning("StatCan public finance refresh failed, keeping the previous release")

    async def get(self, include_maturities=False) -> PublicFinance:
        current = self.current
        if datetime.now(UTC) - current.checked_at >= timedelta(days=1):
            if monotonic() >= self.next_attempt and (self.task is None or self.task.done()):
                self.next_attempt = monotonic() + 3600
                self.task = asyncio.create_task(self._refresh())
            current = current.model_copy(update={"stale": True})
        if include_maturities:
            from app.services.bond_registry import get_registry
            try:
                schedules = _maturities(await get_registry())
            except Exception:
                log.warning("Bond registry unavailable, keeping the annual public finance series")
                schedules = []
            return current.model_copy(update={"series": current.series + schedules})
        return current


@lru_cache(maxsize=1)
def finance_service() -> FinanceService:
    return FinanceService()
