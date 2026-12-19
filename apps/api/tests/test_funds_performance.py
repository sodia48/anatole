"""No downloads. The history samples here belong only to these tests."""
import json
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import funds
from app.services.fund_performance import calendar_changes, clip, curve, published_growth, year_curve

PATH = "/api/v1/discovery/funds"


@pytest.mark.parametrize("window,first", [
    ("ytd", "2023-12-29"), ("1mo", "2024-02-29"), ("3mo", "2023-12-29"),
    ("6mo", "2023-09-29"), ("1y", "2023-03-31"), ("3y", "2021-03-31"),
    ("5y", "2019-03-29"), ("10y", "2014-03-31"), ("max", "2011-01-03"),
])
def test_history_uses_actual_days_including_leap_years(window, first):
    days = ("2011-01-03", "2014-03-31", "2019-03-29", "2021-03-31", "2023-03-31", "2023-09-29",
            "2023-12-29", "2024-02-29", "2024-03-31")
    prices = {date.fromisoformat(day): 10.0 for day in days}
    values = clip(prices, window)
    assert min(values).isoformat() == first
    assert values.keys() <= prices.keys()


def test_calendar_requires_year_ends_and_never_annualizes_incomplete_years():
    days = ("2020-12-31", "2021-12-30", "2022-04-01", "2023-12-29", "2024-12-30")
    points = {date.fromisoformat(day): 10.0 + i for i, day in enumerate(days)}
    assert calendar_changes(points, date(2024, 12, 31)) == {"2021": pytest.approx(10)}
    assert published_growth(10, "3y") == pytest.approx(33.1)
    assert published_growth(10, "1mo") is None
    assert published_growth(None, "1y") is None


def test_no_common_currency_or_consecutive_years_means_no_capital_line():
    fund = dict(code="TEST1", currency="CAD", calendar_returns={"2022": 10, "2024": 10})
    assert year_curve([fund], "max") is None
    assert year_curve([fund, dict(fund, currency="USD")], "1y") is None
    assert year_curve([fund], "5y") is None
    assert year_curve([fund], "ytd") is None


def test_large_chart_samples_real_observations_without_changing_return():
    values = {date(2010, 1, 1) + timedelta(days=i): 10 + i for i in range(1100)}
    rows = [{"code": "TEST"}]
    chart = curve({"TEST": values}, "CAD", "price", rows)
    assert chart["observations"] == 1100
    assert len(chart["dates"]) == 360 and chart["dates"][-1] == max(values)
    assert chart["lines"]["TEST"] == [values[d] / 10 for d in chart["dates"]]
    assert rows[0]["price_change"] == pytest.approx((1109 / 10 - 1) * 100)


def test_annualization_waits_for_first_anniversary_even_in_a_leap_year():
    values = {date(2023, 3, 1): 100, date(2024, 2, 29): 110}
    row = {"code": "TEST"}
    curve({"TEST": values}, "CAD", "price", [row])
    assert row["price_change"] == pytest.approx(10)
    assert "annualized_change" not in row
    values[date(2024, 3, 1)] = 111
    curve({"TEST": values}, "CAD", "price", [row])
    assert row["annualized_change"] == pytest.approx((1.11 ** (365 / 366) - 1) * 100)


def test_approved_file_reaches_comparator_and_series_without_double_fees(tmp_path, monkeypatch):
    records = []
    for i, code in enumerate(("RBF266", "RBF607")):
        ref = funds.store.base[code].model_dump(mode="json", exclude_none=True)
        records.append(dict(ref, mer_pct=2-i, management_fee_pct=1-i*0.5, minimum=200, assets=42000,
                            assets_date="2024-12-31", risk="medium", distributions="monthly",
                            nav_history=[dict(date="2024-01-02", value=100), dict(date="2024-12-31", value=105+i)],
                            holdings_date="2024-12-31", holdings=[dict(name="Test", weight_pct=5)],
                            returns={"3y": 10}, returns_date="2024-12-31",
                            calendar_returns={"2022": 10, "2023": -10, "2024": 0}))
    feed = tmp_path / "authorized.json"
    feed.write_text(json.dumps(records))
    monkeypatch.setattr(funds, "store", funds.SeriesStore(funds.DATA / "funds_directory.json", feed))
    client = TestClient(app)
    response = client.get(PATH + "/compare?selected=RBF266,RBF607&window=3y")
    assert response.status_code == 200
    data = response.json()
    assert not data["stale"]
    for row, source in zip(data["items"], records, strict=True):
        assert row["document_only"] is False
        assert row["nav"] == source["nav_history"][-1]["value"]
        assert row["nav_date"] == "2024-12-31"
        for field in ("mer_pct", "management_fee_pct", "risk", "minimum", "assets", "assets_date",
                      "returns_date", "source_url", "distributions", "holdings_date"):
            assert row[field] == source[field]
        assert row["holdings"][0]["name"] == "Test"
        assert row["published_return"] == 10
        assert row["published_cumulative"] == pytest.approx(33.1)
    nav, years = data["curves"]
    assert nav["basis"] == "nav" and len(nav["dates"]) == 2
    assert years["basis"] == "calendar_total" and years["dates"] == ["2021", "2022", "2023", "2024"]
    assert years["lines"]["RBF266"] == pytest.approx([1, 1.1, 0.99, 0.99])
    detail = client.get(PATH + "/RBF266/analysis?window=max").json()
    assert len(detail["points"]) == 2
    assert detail["metrics"]["volatility_pct"] is None


def test_wealthsimple_portfolios_do_not_acquire_codes_or_tickers():
    response = TestClient(app).get(PATH + "/managed")
    assert response.status_code == 200
    rows = response.json()["items"]
    assert {item["name_fr"] for item in rows} == {"Classique", "Halal", "Investissement socialement responsable (ISR)"}
    for item in rows:
        assert item["kind"] == "managed" and not {"code", "ticker"}.intersection(item)
        assert item["service_fee_fr"] != item["underlying_mer_fr"]
        assert item["fees_url"].startswith("https://help.wealthsimple.com/")


def test_missing_etf_series_never_silently_changes_the_comparison(monkeypatch):
    prices = AsyncMock(side_effect=[SimpleNamespace(status="unavailable"), TimeoutError()])
    monkeypatch.setattr(funds.etf_history_service, "snapshot", prices)
    response = TestClient(app).get(PATH + "/compare?selected=WSRI,WSRD&window=max")
    assert response.status_code == 200 and not response.json()["curves"]
    assert all("price_change" not in row for row in response.json()["items"])
