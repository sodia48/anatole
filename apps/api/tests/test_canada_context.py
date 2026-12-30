from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas.canada_360 import Canada360Snapshot
from app.schemas.provincial_statistics import ProvincialMetric
from app.services import canada_360 as module
from app.services.canada_360 import Canada360Service, _from_statcan, canada_360_service
from app.services.canada_context import project_context
from app.services.provincial_statistics import METRICS

NOW = datetime(2026, 12, 30, 17, tzinfo=UTC)
PATH = "/api/v1/canada/market-context"


def macro(key, value, period, lang="fr", **extra):
    spec = next(m for m in METRICS if m.key == key)
    return _from_statcan(ProvincialMetric(
        key=key, label="fixture", category="fixture", value=value,
        reference_period=period, change_kind=spec.change_kind, unit_kind=spec.unit_kind,
        table_id=spec.table_id, status="available",
        table_url=f"https://www150.statcan.gc.ca/t1/tbl1/{lang}/tv.action?pid={spec.simple_view_pid}",
        **extra,
    ), source_name="Statistique Canada" if lang == "fr" else "Statistics Canada")


def snap(lang="fr", **data):
    return Canada360Snapshot(language=lang, generated_at=NOW, status="partial", **data)


@pytest.fixture
def http(monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW

    async def forbidden(*args, **kwargs):
        pytest.fail("Context must never load data")

    monkeypatch.setattr(module, "datetime", Clock)
    monkeypatch.setattr(canada_360_service, "_cache", {})
    monkeypatch.setattr(canada_360_service, "_last_good", {})
    for name in ("get_snapshot", "_build", "_load_macro", "_load_rates", "_load_markets"):
        monkeypatch.setattr(canada_360_service, name, forbidden)
    return TestClient(app)


@pytest.mark.parametrize("lang", ["fr", "en"])
def test_independent_http_projection(http, lang):
    release = datetime(2026, 12, 20, 2, tzinfo=UTC)
    snapshot = snap(lang, macro=[
        macro("inflation_yoy", -0.004, "2026-11-01", lang, released_at=release),
        macro("unemployment_rate", 0, "2026-10", lang, note="last_good"),
    ], issues=["never expose diagnostics"])
    canada_360_service._cache[lang] = (0, snapshot)
    response = http.get(PATH, params={"lang": lang})
    assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
    assert "score" not in response.text and "never expose" not in response.text
    items = response.json()["rows"]
    assert len(items) == 6
    assert [r["value"] for r in items] == [None, None, None, -0.004, 0, None]
    assert items[3]["period"] == "2026-11" and items[3]["published"] == "2026-12-19"
    assert items[4]["published"] is None and items[4]["stale"]
    assert items[3]["label"] == ("Inflation sur 12 mois" if lang == "fr" else "12-month inflation")
    assert "18-10-0004-01" in items[3]["source"]
    assert snapshot.model_dump()["issues"] == ["never expose diagnostics"]


@pytest.mark.parametrize("age,status", [(None, 503), (-1, 503), (1799, 200), (1800, 503)])
def test_no_renewal_no_refresh(http, age, status):
    if age is not None:
        cached = snap()
        cached.generated_at -= timedelta(seconds=age)
        canada_360_service._last_good["fr"] = cached
    response = http.get(PATH)
    assert response.status_code == status and response.headers["cache-control"] == "no-store"
    if status == 200:
        assert datetime.fromisoformat(response.json()["generated_at"]) == cached.generated_at
    assert http.get(PATH + "?lang=en").status_code == 503


@pytest.mark.parametrize("mismatch", ["day", "unit", "source", "official", "spread", "duplicate", None])
async def test_spread_requires_both_observations(monkeypatch, mismatch):
    async def yields():
        return {"V39051": [(1798502400, 3.25)], "V39055": [(1798502400, 3.125)]}

    monkeypatch.setattr(module.bank_of_canada_valet_service, "yields", yields)
    rows = await Canada360Service()._load_rates("en")
    if mismatch == "day":
        rows[1].observed_at -= timedelta(days=1)
    if mismatch == "unit":
        rows[0].unit = "bp"
    if mismatch == "source":
        rows[0].source_url = "https://invalid.example/"
    if mismatch == "official":
        rows[0].official = False
    if mismatch == "spread":
        rows[2].value = 0
    if mismatch == "duplicate":
        rows.append(rows[0])
    two, ten, spread = project_context(snap("en", rates=rows)).rows[:3]
    assert spread.unit == "pp"
    assert spread.value == (None if mismatch else -0.125)
    if not mismatch:
        assert two.period == ten.period == spread.period == "2026-12-29"
        assert two.published is None and spread.published is None


@pytest.mark.parametrize("previous,change,expected", [("2024", 2.0, 2.0), ("2023", 2.0, None),
                                                       ("2024", 3.0, None), ("2024", None, None)])
def test_annual_growth_not_level(previous, change, expected):
    row = macro("real_gdp", 102, "2025", change=change,
                history=[{"period": previous, "value": 100}, {"period": "2025", "value": 102}])
    assert project_context(snap(macro=[row])).rows[-1].value == expected


@pytest.mark.parametrize("period,release", [("2026-13", None), ("2026", None), ("2027-01", None),
                                              ("2026-11", NOW + timedelta(days=1)), ("2026-11", NOW - timedelta(days=45))])
def test_missing_or_non_comparable(period, release):
    row = macro("unemployment_rate", 5.7, period, released_at=release)
    assert project_context(snap(macro=[row])).rows[4].value is None
