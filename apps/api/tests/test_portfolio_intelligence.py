from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.schemas.stocks import Candle
from app.schemas.workspace import PortfolioPositionSnapshot
from app.services.portfolio_intelligence import (
    build_correlation_matrix,
    build_horizon_results,
    build_portfolio_risk_reading,
    build_stress_tests,
    period_return,
)


def candles(seed: float = 100.0, count: int = 130, step: float = 0.002) -> list[Candle]:
    output: list[Candle] = []
    value = seed
    for index in range(count):
        value *= 1 + step + ((index % 5) - 2) * 0.0003
        output.append(Candle(time=(20_000 + index) * 86_400, open=value, high=value, low=value, close=value, volume=100_000 + index))
    return output


def position(symbol: str, weight: float) -> PortfolioPositionSnapshot:
    return PortfolioPositionSnapshot(
        symbol=symbol, ticker=f"{symbol}.TO", name=symbol, sector="Financials", currency="CAD",
        quantity=1, average_cost=90, price=100, fx_rate=1, cost_basis=90, market_value=100,
        unrealized_pnl=10, unrealized_pnl_percent=11.11, day_pnl=1, day_change_percent=1,
        weight_percent=weight, momentum_20d=4, rsi_14=55, relative_volume=1.2, trend="Haussière",
        score=65, source="Yahoo Finance", delayed=True,
    )


def test_horizon_reconstruction_preserves_nd_below_70_percent_coverage() -> None:
    positions = [position("RY", 60), position("TD", 40)]
    performance, contributions = build_horizon_results(
        positions,
        {"RY": candles()},
        datetime(2026, 9, 3, tzinfo=UTC),
    )
    one_month = next(item for item in performance if item.horizon == "1m")
    assert one_month.coverage.coverage_percent == 60
    assert one_month.return_percent is None
    assert next(item for item in contributions if item.horizon == "1m").items == []
    assert next(item for item in performance if item.horizon == "1d").return_percent == 1


def test_horizon_reports_observed_benchmark_and_excess_only_with_coverage() -> None:
    performance, _ = build_horizon_results(
        [position("RY", 100)], {"RY": candles(step=0.003)},
        datetime(2026, 9, 3, tzinfo=UTC), benchmark_history=candles(step=0.001),
    )
    one_month = next(item for item in performance if item.horizon == "1m")
    assert one_month.return_percent is not None
    assert one_month.benchmark_return_percent is not None
    # Use the two unrounded 21-session changes, before formatting their levels.
    assert (one_month.return_percent, one_month.benchmark_return_percent) == (6.56, 2.18)
    assert one_month.excess_return_percent == 4.37
    uncovered, _ = build_horizon_results(
        [position("RY", 60), position("TD", 40)], {"RY": candles(step=0.003)},
        datetime(2026, 9, 3, tzinfo=UTC), benchmark_history=candles(step=0.001),
    )
    assert next(item for item in uncovered if item.horizon == "1m").excess_return_percent is None


def test_period_return_requires_real_strict_history() -> None:
    assert period_return(candles(count=10), "1m", datetime(2026, 9, 3, tzinfo=UTC)) is None
    assert period_return(candles(count=30), "1m", datetime(2026, 9, 3, tzinfo=UTC)) is not None


def test_correlations_require_40_shared_observations() -> None:
    positions = [position("RY", 50), position("TD", 50)]
    insufficient = build_correlation_matrix(positions, {"RY": candles(count=30), "TD": candles(count=30)})
    assert insufficient.values[0][1] is None
    complete = build_correlation_matrix(positions, {"RY": candles(), "TD": candles(step=0.0015)})
    assert complete.values[0][1] is not None
    assert complete.observations[0][1] >= 40


def test_stress_scenarios_use_sensitivities_and_yield_level_changes() -> None:
    positions = [position("RY", 100)]
    history = candles()
    yields = [((20_000 + index) * 86_400, 3.0 + index * 0.002 + (index % 3) * 0.001) for index in range(130)]
    results = build_stress_tests(
        positions,
        {"RY": history, "^GSPTSE": candles(step=0.0018), "CL=F": candles(step=0.003), "CAD=X": candles(step=0.001)},
        yields,
    )
    assert {item.key for item in results} == {"tsx", "wti", "cad_usd", "canada_10y"}
    assert all(item.estimated_portfolio_change_percent is not None for item in results)
    canada = next(item for item in results if item.key == "canada_10y")
    assert canada.shock == 50
    assert canada.shock_unit == "basis_points"
    assert "n’est pas une prévision" in canada.methodology


def test_risk_reading_is_deterministic_and_never_recommends() -> None:
    positions = [position("RY", 55), position("TD", 45)]
    correlation = build_correlation_matrix(positions, {"RY": candles(), "TD": candles(step=0.0015)})
    reading = build_portfolio_risk_reading(positions, [("Financials", 100)], correlation)
    assert reading[0] == "100.0 % du portefeuille est concentré dans le secteur Financials."
    serialized = " ".join(reading).casefold()
    assert "acheter" not in serialized
    assert "vendre" not in serialized


def year_end_bars():
    return [
        Candle(time=int(datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp()),
               open=value, high=value, low=value, close=value, volume=10)
        for day, value in [("2026-12-31", 100), ("2027-01-04", 110), ("2027-01-05", 121)]
    ]


def test_ytd_captures_first_session_and_current_position_method():
    bars = year_end_bars()
    at = datetime(2027, 1, 4, 23, tzinfo=UTC)
    assert period_return(bars[:2], "ytd", at) == pytest.approx(.10)
    assert period_return(list(reversed(bars)), "ytd", at) == pytest.approx(.10)
    performance, contributions = build_horizon_results(
        [position("RY", 100)], {"RY": bars}, datetime(2027, 1, 5, 23, tzinfo=UTC), bars,
    )
    result = next(item for item in performance if item.horizon == "ytd")
    assert result.methodology == "current_positions_reconstructed"
    assert result.return_percent == result.benchmark_return_percent == 21
    assert result.excess_return_percent == 0
    assert next(c for c in contributions if c.horizon == "ytd").items[0].security_return_percent == 21


def test_ytd_requires_year_end_anchor_and_current_observation():
    bars = year_end_bars()
    at = datetime(2027, 1, 5, 23, tzinfo=UTC)
    assert period_return(bars[1:], "ytd", at) is None
    assert period_return(bars[:1], "ytd", at) is None
    assert period_return([bars[0], *bars], "ytd", at) is None
    assert period_return([*bars, bars[-1]], "ytd", at) is None
    for change in [{"time": bars[0].time - 86400}, {"close": 0}, {"close": float("nan")}]:
        assert period_return([bars[0].model_copy(update=change), *bars[1:]], "ytd", at) is None


@pytest.mark.parametrize("weight,valid",[(69.996,False),(70.,True)])
def test_fractional_coverage_is_gated_before_display_for_returns_and_stress(weight, valid):
    positions = [position("RY",weight),position("TD",100-weight)]
    histories = {"RY":candles(), "^GSPTSE":candles()}
    performance, contributions = build_horizon_results(
        positions, histories, datetime(2026,9,3,tzinfo=UTC), histories["^GSPTSE"])
    result = next(item for item in performance if item.horizon == "1m")
    stress = next(item for item in build_stress_tests(positions,histories,[]) if item.key=="tsx")
    assert result.coverage.coverage_percent == stress.coverage.coverage_percent == 70.
    assert (result.return_percent is not None) is valid
    assert (result.excess_return_percent is not None) is valid
    assert bool(next(c for c in contributions if c.horizon == "1m").items) is valid
    assert (stress.estimated_portfolio_change_percent is not None) is valid


def test_excess_uses_raw_values_not_display_difference():
    benchmark = year_end_bars()[:2]
    benchmark[1] = benchmark[1].model_copy(update={"close":101.006})
    stock = position("RY",100).model_copy(update={"day_change_percent":1.004})
    performance, _ = build_horizon_results(
        [stock], {}, datetime(2027,1,4,23,tzinfo=UTC), benchmark)
    day = next(r for r in performance if r.horizon=="1d")
    assert (day.return_percent,day.benchmark_return_percent)==(1.,1.01)
    assert day.excess_return_percent == 0.


def test_portfolio_http_does_not_qualify_rounded_weights(monkeypatch):
    from unittest.mock import AsyncMock

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api.routes import workspace
    from app.schemas.stocks import Quote
    from app.services import portfolio

    class ObservedAt(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2027, 1, 5, 23, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(portfolio, "datetime", ObservedAt)
    service = portfolio.PortfolioService()
    history = candles() + year_end_bars()
    quotes = [
        Quote(ticker=k+".TO",symbol=k,name=k,exchange="TSX",currency="CAD",price=100,
              previous_close=99,change=1,change_percent=1.004,day_high=101,day_low=98,
              volume=100,timestamp=ObservedAt.now(UTC),source="synthetic",delayed=True)
        for k in ("RY","TD")
    ]
    monkeypatch.setattr(workspace,"portfolio_service",service)
    monkeypatch.setattr(portfolio.market_data_service,"get_quotes",AsyncMock(return_value=quotes))
    monkeypatch.setattr(service,"_cached_history_batch",AsyncMock(return_value={
        "RY.TO":history, "^GSPTSE":history,
    }))
    monkeypatch.setattr(service,"_canada_10y_driver",AsyncMock(return_value=([],True)))
    monkeypatch.setattr(portfolio.currency_conversion_service,"rate_to_cad",AsyncMock(return_value=1))
    monkeypatch.setattr(portfolio.currency_conversion_service,"candles_to_cad",AsyncMock(return_value=history))
    app = FastAPI()
    app.include_router(workspace.router)
    with TestClient(app) as client:
        for count, valid in [(70000,True),(69996,False)]:
            payload = {"positions":[{"symbol":"RY","quantity":count,"average_cost":90},
                                    {"symbol":"TD","quantity":100000-count,"average_cost":90}]}
            response = client.post("/portfolio",json=payload)
            assert response.status_code == 200
            data = response.json()
            assert data["positions"][0]["weight_percent"] == 70
            month = next(r for r in data["performance_horizons"] if r["horizon"]=="1m")
            ytd = next(r for r in data["performance_horizons"] if r["horizon"]=="ytd")
            assert ytd["methodology"] == "current_positions_reconstructed"
            assert ytd["return_percent"] == (14.7 if valid else None)
            assert month["coverage"]["coverage_percent"] == 70
            assert (month["return_percent"] is not None) is valid
            assert (next(r for r in data["stress_tests"] if r["key"]=="tsx")["estimated_portfolio_change_percent"] is not None) is valid

        # Amounts 10 + 6990 are exactly 70% of 10000. Adding individual
        # binary percentages yields 69.99999999999999, which must not veto it.
        monkeypatch.setattr(service, "_cached_history_batch", AsyncMock(return_value={
            "RY.TO": history, "TD.TO": history, "^GSPTSE": history,
        }))
        symbols = ("RY", "TD", "BMO")
        for second, valid in [(6990, True), (6989.99999, False), (6989.6, False)]:
            prices = (10, second, 9990 - second)
            series = [
                quotes[0].model_copy(update={"ticker": sym + ".TO", "symbol": sym, "price": price})
                for sym, price in zip(symbols, prices, strict=True)
            ]
            monkeypatch.setattr(portfolio.market_data_service, "get_quotes", AsyncMock(return_value=series))
            response = client.post("/portfolio", json={"positions": [
                {"symbol": sym, "quantity": 1, "average_cost": 90} for sym in symbols
            ]})
            assert response.status_code == 200
            data = response.json()
            ytd = next(r for r in data["performance_horizons"] if r["horizon"] == "ytd")
            stress = next(r for r in data["stress_tests"] if r["key"] == "tsx")
            assert ytd["coverage"]["coverage_percent"] == stress["coverage"]["coverage_percent"] == 70
            assert ytd["return_percent"] == (14.7 if valid else None)
            assert (stress["estimated_portfolio_change_percent"] is not None) is valid
        monkeypatch.setattr(portfolio.market_data_service, "get_quotes", AsyncMock(return_value=quotes))

        # A later index observation cannot be paired with the previous portfolio day.
        monkeypatch.setattr(portfolio.currency_conversion_service, "candles_to_cad", AsyncMock(return_value=history[:-1]))
        response = client.post("/portfolio", json={"positions": [
            {"symbol": "RY", "quantity": 1, "average_cost": 90},
        ]})
        assert response.status_code == 200
        ytd = next(r for r in response.json()["performance_horizons"] if r["horizon"] == "ytd")
        assert ytd["return_percent"] == 10
        assert ytd["benchmark_return_percent"] is None and ytd["excess_return_percent"] is None


@pytest.mark.parametrize("stock_count,index_count", [(2, 3), (3, 2)])
def test_ytd_excess_requires_the_same_closing_day(stock_count, index_count):
    bars = year_end_bars()
    rows, _ = build_horizon_results(
        [position("RY", 100)], {"RY": bars[:stock_count]},
        datetime(2027, 1, 5, 23, tzinfo=UTC), bars[:index_count],
    )
    ytd = next(r for r in rows if r.horizon == "ytd")
    assert ytd.return_percent == (10 if stock_count == 2 else 21)
    assert ytd.benchmark_return_percent is None
    assert ytd.excess_return_percent is None


@pytest.mark.parametrize("weight,valid", [(69.996, False), (70.0, True)])
def test_ytd_coverage_only_counts_the_last_observed_portfolio_day(weight, valid):
    bars = year_end_bars()
    # The benchmark close can have a different timestamp on the same UTC bar date.
    index = [*bars[:-1], bars[-1].model_copy(update={"time": bars[-1].time + 3600})]
    rows, contributions = build_horizon_results(
        [position("RY", weight), position("TD", 100 - weight)],
        {"RY": bars, "TD": bars[:-1]}, datetime(2027, 1, 5, 23, tzinfo=UTC), index,
    )
    ytd = next(r for r in rows if r.horizon == "ytd")
    assert ytd.coverage.symbols_available == 1 and ytd.coverage.coverage_percent == 70
    assert ytd.return_percent == (14.7 if valid else None)
    assert ytd.excess_return_percent == (-6.3 if valid else None)
    items = next(c for c in contributions if c.horizon == "ytd").items
    assert [item.symbol for item in items] == (["RY"] if valid else [])
