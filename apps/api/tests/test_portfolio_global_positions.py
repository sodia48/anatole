from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from app.schemas.workspace import PortfolioPositionInput
from app.services.currency_conversion import currency_conversion_service
from app.services.portfolio import PortfolioService
from app.services.portfolio_symbols import portfolio_provider_ticker
from app.services.session_quotes import session_quote_service


def test_portfolio_market_routing_keeps_canada_and_supports_foreign() -> None:
    ca = PortfolioPositionInput(symbol="RY", quantity=1, average_cost=100)
    us = PortfolioPositionInput(symbol="AAPL", quantity=1, average_cost=200, market="US")
    intl = PortfolioPositionInput(symbol="BMW.DE", quantity=1, average_cost=80, market="INTL")
    assert portfolio_provider_ticker(ca.symbol, ca.market) == "RY"
    assert portfolio_provider_ticker(us.symbol, us.market) == "US:AAPL"
    assert portfolio_provider_ticker(intl.symbol, intl.market) == "INTL:BMW.DE"
    assert session_quote_service.normalize_ticker("RY") == "RY.TO"
    assert session_quote_service.normalize_ticker("US:AAPL") == "AAPL"
    assert session_quote_service.normalize_ticker("INTL:BMW.DE") == "BMW.DE"


@pytest.mark.asyncio
async def test_portfolio_fx_rates_support_multiple_foreign_currencies(monkeypatch: pytest.MonkeyPatch) -> None:
    rates = {"CAD": 1.0, "USD": 1.35, "EUR": 1.58, "JPY": 0.0092}
    async def rate_to_cad(currency: str) -> float | None:
        return rates.get(currency)
    monkeypatch.setattr(currency_conversion_service, "rate_to_cad", AsyncMock(side_effect=rate_to_cad))
    converted, notes = await PortfolioService()._fx_rates({"CAD", "USD", "EUR", "JPY"}, "CAD")
    assert converted["CAD"] == pytest.approx(1.0)
    assert converted["USD"] == pytest.approx(1.35)
    assert converted["EUR"] == pytest.approx(1.58)
    assert converted["JPY"] == pytest.approx(0.0092)
    assert notes == []


@pytest.mark.parametrize("suffix", [".TO", ".V", ".NE", ".CN"])
@pytest.mark.parametrize("market", ["US", "INTL"])
def test_foreign_listing_cannot_lose_canadian_suffix(suffix, market):
    from app.schemas.workspace import PortfolioPerformanceWeight

    with pytest.raises(ValueError):
        PortfolioPositionInput(symbol="NA" + suffix, quantity=1, market=market, average_cost=0)
    with pytest.raises(ValueError):
        PortfolioPerformanceWeight(symbol="NA" + suffix.lower(), market=market, weight_percent=100)


def test_venture_and_zero_are_retained_and_unknown_cost_stays_unknown():
    row = PortfolioPositionInput(symbol="X.V", quantity=1, average_cost=0,
                                 statement=dict(currency="CAD", price=0))
    assert row.symbol == "X.V" and row.statement.price == 0
    assert not row.statement.cost_known


@pytest.mark.parametrize("market,raw,expected", [
    ("CA", "CA:NA.TO", "NA"), ("US", "US:NA", "NA"),
    ("CA", "BBD.B", "BBD.B"), ("CA", "BBD.A", "BBD.A"),
])
def test_explicit_route_must_match_its_listing(market, raw, expected):
    row = PortfolioPositionInput(symbol=raw, market=market, quantity=1, average_cost=0)
    assert row.symbol == expected


@pytest.mark.parametrize("market,raw", [
    ("CA", "US:NA"), ("US", "CA:NA"), ("CA", "US:NA.TO"), ("CA", "NA.V.TO"),
    ("CA", "INTL:ABC.DE"), ("CA", "ABC.DE"), ("US", "NA.TO"),
])
def test_cancel_conflicting_prefix_without_inference(market, raw):
    with pytest.raises(ValueError):
        PortfolioPositionInput(symbol=raw, market=market, quantity=1, average_cost=0)
