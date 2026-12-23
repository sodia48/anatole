"""No downloads. The history samples here belong only to these tests."""
import json
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from funds_fixtures import approve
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
    points[date(2020, 12, 31)] = 1e-310
    assert not calendar_changes(points, date(2024, 12, 31))
    assert published_growth(10, "3y") == pytest.approx(33.1)
    assert published_growth(10, "1mo") is None
    assert published_growth(None, "1y") is None
    assert published_growth(True, "1y") is None
    assert published_growth(4.5, "ytd") == 4.5
    assert published_growth(float("inf"), "ytd") is None


@pytest.mark.parametrize("window,start", [
    ("ytd", "2023-12-29"), ("1y", "2023-03-31"), ("3y", "2021-03-31"),
    ("5y", "2019-03-29"), ("10y", "2014-03-31"), ("max", "2011-01-03"),
])
def test_partial_coverage_is_explicit_and_never_fills_a_missing_endpoint(window, start):
    points = {date.fromisoformat(start): 100, date(2024, 1, 22): 104, date(2024, 3, 31): 110}
    rows = [dict(code="A")]
    data = curve({"A": points}, "CAD", "nav", rows, window=window)
    assert not data["partial"]
    assert data["lines"] == {"A": [1, 1.04, 1.1]}
    subset = {d: v for d, v in points.items() if d != min(points)}
    different = [dict(code="A"), dict(code="B")]
    actual = curve({"A": points, "B": subset}, "CAD", "nav", different, window=window)
    assert actual["partial"]
    assert actual["dates"] == sorted(subset)
    assert all(row["nav_change"] == pytest.approx((110 / 104 - 1) * 100) for row in different)


@pytest.mark.parametrize("bad", [False, 0.0, -1, 1e-310, float("nan"), float("inf")])
def test_bad_level_does_not_partially_mutate_the_comparison(bad):
    levels = {date(2024, 2, 1): 100, date(2024, 2, 2): 105}
    rows = [dict(code="A"), dict(code="B")]
    assert curve({"A": levels, "B": {**levels, max(levels): bad}}, "CAD", "nav", rows) is None
    assert rows == [dict(code="A"), dict(code="B")]


def test_total_returns_are_never_labeled_as_nav_or_market_prices():
    series = {"A": {date(2024, 2, 1): 100, date(2024, 2, 2): 105}}
    row = {"code": "A"}
    assert curve(series, "CAD", "total_return", [row])["basis"] == "total_return"
    assert row["total_return_change"] == pytest.approx(5)
    assert not {"price_change", "nav_change"}.intersection(row)
    assert curve(series, "CAD", "nav", [dict(row, currency="USD")]) is None


def test_observed_calendar_years_use_published_comparable_etf_and_index_only():
    row = dict(
        kind="mutual", code="TST100", currency="CAD", mer_pct=3, source_url="https://funds.example/report",
        calendar_returns={"2022": 10, "2023": -10, "2024": 5},
        benchmark="Test index TR", benchmark_currency="CAD",
        benchmark_calendar_returns={"2022": 7, "2023": 8, "2024": -5},
        etf_code="TEST", etf_calendar_returns={"2022": 10, "2023": 2, "2024": -3},
    )
    annual = year_curve([row], "3y")
    assert annual["dates"] == ["2021", "2022", "2023", "2024"]
    assert annual["lines"]["TST100"] == pytest.approx([1, 1.1, .99, .99 * 1.05])
    assert annual["lines"]["Test index TR"][-1] == pytest.approx(1.07 * 1.08 * .95)
    assert annual["lines"]["TEST"][-1] == pytest.approx(1.1 * 1.02 * .97)
    assert annual["references"] == {
        "Test index TR": {"kind": "benchmark", "source_url": row["source_url"]},
        "TEST": {"kind": "etf", "source_url": row["source_url"]},
    }
    for modified in (
        dict(row, benchmark_currency="USD", etf_calendar_returns={"2024": -3}),
        dict(row, benchmark_calendar_returns={"2022": 1, "2023": -101, "2024": 2}, etf_code=row["code"]),
        dict(row, source_url=None),
    ):
        solo = year_curve([modified], "3y")
        assert "references" not in solo and solo["lines"] == {row["code"]: annual["lines"][row["code"]]}
    assert year_curve([dict(row, kind="etf", basis="price")], "3y") is None
    assert year_curve([dict(row, calendar_returns={"9999": 10})], "1y") is None
    assert year_curve([dict(row, calendar_returns={}, returns={"3y": 10})], "3y") is None
    comparison = year_curve([row, dict(row, code="TST200", calendar_returns={"2023": 1})], "max")
    assert comparison["partial"] and set(comparison["lines"]) == {"TST100", "TST200"}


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
        records.append(dict(ref, mer_date="2024-12-31", management_fee_date="2024-12-31",
                            risk_date="2024-12-31", nav=105+i, nav_date="2024-12-31", mer_pct=2-i, management_fee_pct=1-i*0.5, minimum=200, assets=42000,
                            assets_date="2024-12-31", risk="medium", distributions="monthly",
                            nav_history=[dict(date="2024-01-02", value=100), dict(date="2024-12-31", value=105+i)],
                            holdings_date="2024-12-31", holdings=[dict(name="Test", weight_pct=5)],
                            returns={"3y": 10}, returns_date="2024-12-31",
                            calendar_returns={"2022": 10, "2023": -10, "2024": 0}))
    feed = tmp_path / "authorized.json"
    feed.write_text(json.dumps(records))
    approve(feed)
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


def test_reference_comparison_reads_only_disclosed_years_and_keeps_reported_returns(tmp_path, monkeypatch):
    # Synthetic amounts only. Fundserv codes test identity routing, not published performance.
    def identity(code):
        return funds.store.base[code].model_dump(mode="json", exclude_none=True)

    records = [
        dict(identity("RBF270"), calendar_returns={"2022": 2, "2023": -3, "2024": 4},
             benchmark="Synthetic bond index", benchmark_currency="CAD",
             benchmark_calendar_returns={"2022": 6, "2023": 4, "2024": 2},
             etf_code="XBB", etf_calendar_returns={"2022": -2, "2023": 3, "2024": 2},
             nav_history=[dict(date="2024-03-01", value=105), dict(date="2024-04-01", value=110)]),
        dict(identity("TDB900"), returns={"3y": 4, "ytd": 2}, returns_date="2024-12-31",
             nav=44, nav_date="2024-12-31"),
    ]
    feed = tmp_path / "approved.json"
    feed.write_text(json.dumps(records))
    approve(feed)
    monkeypatch.setattr(funds, "store", funds.SeriesStore(funds.DATA / "funds_directory.json", feed))
    prices = AsyncMock(side_effect=AssertionError("No live ETF prices for an annual total-return comparison"))
    monkeypatch.setattr(funds.etf_history_service, "snapshot", prices)
    client = TestClient(app)
    for route in ("/RBF270/analysis?window=3y", "/compare?selected=RBF270&window=3y"):
        nav, annual = client.get(PATH + route).json()["curves"]
        assert nav["partial"] and nav["basis"] == "nav" and set(nav["lines"]) == {"RBF270"}
        assert annual["basis"] == "calendar_total" and annual["dates"] == ["2021", "2022", "2023", "2024"]
        assert annual["lines"]["RBF270"][-1] == pytest.approx(1.02 * .97 * 1.04)
        assert annual["lines"]["Synthetic bond index"][-1] == pytest.approx(1.06 * 1.04 * 1.02)
        assert annual["lines"]["XBB"][-1] == pytest.approx(.98 * 1.03 * 1.02)
        assert annual["references"]["XBB"]["source_url"] == records[0]["source_url"]
    prices.assert_not_called()
    standalone = client.get(PATH + "/TDB900/analysis?window=3y").json()
    assert standalone["fund"]["returns"] == records[1]["returns"]
    assert not standalone["curves"] and standalone["metrics"]["return_pct"] is None
    ytd = client.get(PATH + "/compare?selected=TDB900&window=ytd").json()
    assert not ytd["curves"] and ytd["items"][0]["published_cumulative"] == 2
    mixed = client.get(PATH + "/compare?selected=RBF270,TDB900&window=3y").json()
    assert not mixed["curves"] and mixed["items"][1]["returns"] == records[1]["returns"]
    assert mixed["items"][1]["published_return"] is None


def test_comparison_and_detail_read_each_request_from_one_snapshot(monkeypatch):
    rows = {}
    for i, code in enumerate(("RBF266", "RBF607")):
        ref = funds.store.base[code].model_dump(mode="json", exclude_none=True)
        rows[code] = funds.Series.model_validate(dict(
            ref, nav=100 + i, nav_date="2024-01-04",
            nav_history=[{"date": "2024-01-02", "value": 98}, {"date": "2024-01-03", "value": 99}],
        ))
    snapshot = Mock(return_value=(rows, False))
    monkeypatch.setattr(funds.store, "snapshot", snapshot)
    client = TestClient(app)
    result = client.get(PATH + "/compare?selected=RBF266,RBF607&window=max").json()
    snapshot.assert_called_once_with()
    assert result["curves"][0]["dates"] == ["2024-01-02", "2024-01-03", "2024-01-04"]
    assert result["curves"][0]["lines"]["RBF607"][-1] == pytest.approx(101 / 98)
    snapshot.reset_mock()
    detail = client.get(PATH + "/RBF266/analysis?other=RBF607&window=max").json()
    snapshot.assert_called_once_with()
    assert detail["points"][-1] == {"date": "2024-01-04", "value": 100}
    assert detail["metrics"]["return_pct"] == pytest.approx((100 / 98 - 1) * 100)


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
    snapshot = Mock(side_effect=AssertionError("ETF-only request must not read mutual fund snapshots"))
    monkeypatch.setattr(funds.store, "snapshot", snapshot)
    monkeypatch.setattr(funds.etf_history_service, "snapshot", prices)
    response = TestClient(app).get(PATH + "/compare?selected=WSRI,WSRD&window=max")
    snapshot.assert_not_called()
    assert response.status_code == 200 and not response.json()["curves"]
    assert all("price_change" not in row for row in response.json()["items"])
