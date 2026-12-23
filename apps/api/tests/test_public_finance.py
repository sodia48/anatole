"""Annual series are exercised offline, down to their public WDS vector IDs."""
import asyncio
from copy import deepcopy
from datetime import UTC, date, datetime, timedelta
from math import isfinite

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import public_finance as finance
from app.services import bond_registry


@pytest.fixture
def service(monkeypatch):
    current = finance.FinanceService()
    current.next_attempt = float("inf")  # no upstream calls in HTTP tests
    monkeypatch.setattr("app.api.routes.public_finance.finance_service", lambda: current)
    return current


def test_route_official_snapshot_coverage_and_signs(service):
    result = TestClient(app).get("/api/v1/canada/public-finance")
    assert result.status_code == 200
    payload = result.json()
    assert set(payload["budget_urls"]) == set(finance.REGIONS)
    assert all(url.startswith("https://") for url in payload["budget_urls"].values())
    series = {(s["region"], s["key"]): s for s in payload["series"]}
    assert len(series) == len(payload["series"])
    required = {"gross_debt", "net_debt", "net_debt_per_capita", "net_debt_gdp", "balance",
                "balance_gdp", "revenue", "expenses", "interest", "interest_revenue", "financing_needs",
                "real_gdp_growth", "real_gdp_per_capita", "tax_gdp", "transfers", "transfers_per_capita", "infrastructure",
                "population", "population_growth", "unemployment", "investment", "migration"}
    for region in finance.REGIONS:
        for key in required:
            assert 2025 in dict(series[region, key]["observations"])
        assert ((region, "inflation") in series) == (region not in {"NU", "YT", "NT"})
    for s in series.values():
        if s["key"] == "maturity_plan":
            assert s["phase"] == "schedule" and s["as_of"] and s["source_url"].startswith("https://")
            assert not s["vectors"]
            continue
        assert s["vectors"] and s["phase"] == "estimate"
        assert s["source_url"].startswith("https://www150.statcan.gc.ca/")
        assert date.fromisoformat(s["published_at"]) <= service.current.checked_at.date()
        years = [year for year, _ in s["observations"]]
        assert years == sorted(set(years))
        assert all(isfinite(value) for _, value in s["observations"])

    def value(region, key):
        return dict(series[region, key]["observations"])[2025]

    # Cross-checked in the 2026 releases of 10-10-0017, 36-10-0450, 14-10-0464.
    assert value("QC", "gross_debt") == 504_776_000_000
    assert value("QC", "net_debt") == 103_169_000_000
    assert value("QC", "balance") == -9_454_000_000
    assert value("QC", "financing_needs") == 4_714_000_000
    assert value("QC", "employment") == 4_644_800
    assert value("QC", "unemployment") == 5.6
    assert value("CA", "transfers") == sum(value(r, "transfers") for r in finance.REGIONS if r != "CA")
    assert value("QC", "transfers") == 31_631_000_000
    assert value("QC", "net_debt_gdp") == pytest.approx(100 * 103169 / 646481, abs=0.0001)
    assert value("QC", "net_debt_per_capita") == pytest.approx(103169e6 / 9051022, abs=0.0001)
    assert series["QC", "balance"]["basis"] == "fiscal"
    assert series["QC", "transfers"]["basis"] == "calendar"
    assert series["QC", "migration"]["basis"] == "demographic"
    assert series["QC", "real_gdp"]["unit"] == "CAD2017"
    assert series["CA", "gross_debt"]["scope"] == "federal"
    assert series["QC", "gross_debt"]["scope"] == "provincial"
    assert len(series["QC", "net_debt_gdp"]["source_urls"]) == 2
    assert ("QC", "maturities") not in series


def test_territorial_indicators_and_index_use_three_complete_peers_only(service):
    series = service.current.series
    expected = {"YT": (163.6, 158.6, 67_951), "NT": (163.5, 159.9, 76_287), "NU": (145.3, 144.1, 117_179)}
    for code, (current, previous, basket) in expected.items():
        values = {s.key: dict(s.observations)[2025] for s in series if s.region == code and s.scope == "capital"}
        assert values["capital_basket"] == basket
        assert values["capital_inflation"] == pytest.approx((current / previous - 1) * 100, abs=0.0001)
    scores = [row for row in service.current.territorial_index if row.year == 2025]
    assert {s.region for s in scores} == set(expected)
    assert abs(sum(s.score for s in scores)) < 0.000002
    assert all(len(s.components) == 6 and -1 <= s.score <= 1 for s in scores)
    assert finance._territorial_index([s for s in series if s.scope != "capital"]) == service.current.territorial_index
    assert not finance._territorial_index([s for s in series if (s.region, s.key) != ("NT", "investment")])
    copy = deepcopy(series)
    for s in copy:
        if s.key == "investment" and s.region == "NU":
            s.observations = [(y, x) for y, x in s.observations if y != 2024]
    assert all(x.year not in {2024, 2025} for x in finance._territorial_index(copy))


def test_fiscal_schedules_reconcile_to_published_principal_without_lump_sums():
    plans = {s.region: s for s in finance._fiscal_schedules(date(2026, 12, 31))}
    assert set(plans) == {"BC", "MB", "NS", "SK", "NT", "YT", "NU", "PE"}
    assert {s.region for s in plans.values() if s.stale} == {"BC", "NU", "PE"}
    for series in plans.values():
        assert series.unit == "CAD" and series.phase == "schedule"
        years = [y for y, _ in series.observations]
        assert sorted(set(years)) == years
    totals = {key: sum(v for _, v in s.observations) for key, s in plans.items()}
    assert totals["MB"] == 17_062_000_000
    assert totals["NS"] == (21_079_346 - 16_477_533) * 1000
    assert totals["NT"] == (601_512 - 532_248) * 1000
    assert totals["NU"] == (136_236 - 18_617 - 38_501) * 1000
    assert totals["SK"] == (40_470_757 - 1_894_218 - 10_865_610 - 18_887_774) * 1000
    assert totals["PE"] == (2_565_000 - 60_000 - 125_000) * 1000
    assert dict(plans["BC"].observations)[2030] == 7_385_100_000
    assert plans["YT"].observations == [(2031, 200_000_000), (2036, 200_000_000)]


def test_calculations_skip_unmatched_years_and_zero_denominators(service):
    raw = deepcopy(service.raw)
    for key in ("real_gdp", "nominal_gdp", "capital_transfers"):
        vector = str(finance.VECTORS[key]["QC"])
        raw["vectors"][vector][1] = [[2021, 6], [2023, 12], [2024, 0]]
    samples = {s.key: dict(s.observations) for s in finance._profiles(raw).series if s.region == "QC"}
    assert 2023 not in samples["real_gdp_growth"]
    assert 2024 not in samples["net_debt_gdp"]
    assert 2022 not in samples["net_debt_gdp"]
    assert 2022 not in samples["transfers"]
    assert 2022 not in samples["transfers_per_capita"]


def test_profile_schedule_only_sums_verified_outstanding_cad(monkeypatch, service):
    issue = dict(jurisdiction="QC", issuer_level="provincial", maturity_year=2030, currency="CAD",
                 observed_at="2025-02-01", outstanding_amount=125, issue_amount=500,
                 official_url="https://www.finances.gouv.qc.ca/")

    async def registry():
        return {"as_of": "2025-03-01", "issues": [
            issue, dict(issue, outstanding_amount=50, stale=True),
            dict(issue, currency="USD"), dict(issue, outstanding_amount=None),
            dict(issue, issuer_level="municipal"), dict(issue, maturity_year=2025),
            dict(issue, maturity_year=2025, maturity_date="2025-01-20"),
        ]}

    monkeypatch.setattr(bond_registry, "get_registry", registry)
    response = TestClient(app).get("/api/v1/canada/public-finance?include_maturities=true")
    assert response.status_code == 200
    schedule, = [s for s in response.json()["series"] if s["key"] == "maturities"]
    assert schedule["observations"] == [[2030, 175]]
    assert schedule["phase"] == "schedule" and schedule["stale"]
    assert not any(s.key == "maturities" for s in service.current.series)


def _point(year, **changes):
    return {"refPer": f"{year}-01-01", "releaseTime": "2025-11-01T08:30",
            "statusCode": 0, "securityLevelCode": 0, "scalarFactorCode": 6,
            "frequencyCode": 12, "value": -130, **changes}


def _vector(*points):
    return {"responseStatusCode": 0, "productId": 10100017, "vectorId": 123, "vectorDataPoint": points}


@pytest.mark.parametrize("bad", [{"value": float("nan")}, {"value": True}, {"value": None},
                                  {"frequencyCode": 10}, {"scalarFactorCode": 3},
                                  {"releaseTime": "2030-01-01"}, {"securityLevelCode": 1}, {"statusCode": 1}])
def test_wds_rejects_unsafe_or_missing_data(bad):
    with pytest.raises(ValueError):
        finance._read_vector(_vector(_point(2024, **bad)), "net_debt", "QC", date(2026, 1, 1))


async def test_wds_load_is_atomic_even_when_new_response_is_partial(monkeypatch):
    monkeypatch.setattr(finance, "VECTORS", {"net_debt": {"QC": 123}})
    entries = [_point(2023), _point(2024)]
    previous = {"vectors": {"123": ["2025-10-01", [[2023, 1], [2024, 2]]]}}

    class Reply:
        def raise_for_status(self):
            pass

        def json(self):
            return [{"status": "SUCCESS", "object": _vector(*entries)}]

    async def fetch(method, url, **kwargs):
        assert (method, url) == ("POST", finance.WDS)
        assert kwargs["json"] == [{"vectorId": 123, "latestN": 22}]
        return Reply()

    monkeypatch.setattr(finance.shared_http_client, "request", fetch)
    fresh = await finance._load(previous)
    assert fresh["vectors"]["123"][1] == [(2023, 130_000_000), (2024, 130_000_000)]
    entries.pop()
    with pytest.raises(ValueError, match="regressed"):
        await finance._load(previous)
    assert previous["vectors"]["123"][1] == [[2023, 1], [2024, 2]]


async def test_stale_cache_single_flight_and_outage(monkeypatch, service):
    service.current.checked_at = datetime.now(UTC) - timedelta(days=2)
    service.next_attempt = 0
    calls = []

    async def outage(*args, **kwargs):
        calls.append(1)
        raise TimeoutError

    monkeypatch.setattr(finance.CACHE, "get_or_load", outage)
    monkeypatch.setattr(bond_registry, "get_registry", outage)
    results = await asyncio.gather(*(service.get() for _ in range(4)))
    await service.task
    assert len(calls) == 1
    assert all(r.stale and r.series == service.current.series for r in results)
    assert (await service.get(include_maturities=True)).series == service.current.series
    assert len(calls) == 2


def test_maturities_isolated_from_public_accounts(monkeypatch, service):
    async def outage():
        raise TimeoutError

    monkeypatch.setattr(bond_registry, "get_registry", outage)
    client = TestClient(app)
    assert client.get("/api/v1/canada/public-finance/maturities").json() == []
    assert len(client.get("/api/v1/canada/public-finance").json()["series"]) > 400
