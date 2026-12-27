from __future__ import annotations

from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.schemas.stocks import Quote
from app.services.market_data import market_data_service
from app.services.session_quotes import session_quote_service


def make_quote(
    *,
    ticker: str,
    symbol: str,
    exchange: str,
    currency: str,
    native_currency: str,
    price: float,
) -> Quote:
    return Quote(
        ticker=ticker,
        symbol=symbol,
        name=symbol,
        exchange=exchange,
        currency=currency,
        native_currency=native_currency,
        fx_rate_to_cad=1.35 if native_currency == "USD" else 1.0,
        price=price,
        previous_close=price - 1,
        change=1,
        change_percent=0.5,
        day_high=price + 1,
        day_low=price - 1,
        volume=1_000_000,
        timestamp=datetime(2026, 9, 22, 16, 0, tzinfo=UTC),
        source="yahoo-public",
        delayed=True,
    )


@pytest.mark.asyncio
async def test_market_data_keeps_us_quote_after_internal_prefix_is_removed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    quote = make_quote(
        ticker="AAPL",
        symbol="AAPL",
        exchange="NMS",
        currency="CAD",
        native_currency="USD",
        price=310.5,
    )
    loader = AsyncMock(return_value=[quote])
    monkeypatch.setattr(session_quote_service, "get_quotes", loader)

    result = await market_data_service.get_quotes(["US:AAPL"])

    assert result == [quote]
    loader.assert_awaited_once()


@pytest.mark.asyncio
async def test_market_data_keeps_international_quote_after_internal_prefix_is_removed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    quote = make_quote(
        ticker="BMW.DE",
        symbol="BMW.DE",
        exchange="GER",
        currency="CAD",
        native_currency="EUR",
        price=145.0,
    )
    loader = AsyncMock(return_value=[quote])
    monkeypatch.setattr(session_quote_service, "get_quotes", loader)

    result = await market_data_service.get_quotes(["INTL:BMW.DE"])

    assert result == [quote]


@pytest.mark.asyncio
async def test_market_data_canadian_default_still_matches_tsx_quote(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    quote = make_quote(
        ticker="RY.TO",
        symbol="RY",
        exchange="TOR",
        currency="CAD",
        native_currency="CAD",
        price=205.0,
    )
    loader = AsyncMock(return_value=[quote])
    monkeypatch.setattr(session_quote_service, "get_quotes", loader)

    result = await market_data_service.get_quotes(["RY"])

    assert result == [quote]


@pytest.mark.asyncio
@pytest.mark.parametrize(("currency", "price"), [("USD", 100.0), ("CAD", 135.0)])
async def test_two_markets_same_symbol_and_exactly_one_conversion(monkeypatch, currency, price):
    from app.schemas.workspace import PortfolioAnalyzeRequest
    from app.services.portfolio import PortfolioService

    service = PortfolioService()
    monkeypatch.setattr(service, "_fx_rates", AsyncMock(return_value=({"USD": 1.35, "CAD": 1}, [])))
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=[
        make_quote(ticker="ABC.TO", symbol="ABC", exchange="TSX", price=30, currency="CAD", native_currency="CAD"),
        make_quote(ticker="ABC", symbol="ABC", exchange="NYSE", price=price, currency=currency, native_currency="USD")
    ]))
    result = await service.analyze(PortfolioAnalyzeRequest(positions=[
        dict(symbol="ABC", market=market, quantity=1, average_cost=10) for market in ("CA", "US")
    ]), fast=True)
    listings = {x.market: x for x in result.positions}
    assert listings["US"].native_price == 100
    assert listings["US"].market_value == 135
    assert listings["CA"].market_value == 30
    assert result.total_market_value == 165
    assert sum(x.value for x in result.currency_allocation) == 165


@pytest.mark.asyncio
async def test_canadian_homonym_is_not_a_us_quote(monkeypatch):
    from app.schemas.workspace import PortfolioAnalyzeRequest
    from app.services.portfolio import PortfolioService

    service = PortfolioService()
    monkeypatch.setattr(service, "_fx_rates", AsyncMock(return_value=({"CAD": 1}, [])))
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=[
        make_quote(ticker="NA.TO", symbol="NA", exchange="TSX", price=30, currency="CAD", native_currency="CAD"),
        make_quote(ticker="BBD-B.TO", symbol="BBD-B", exchange="TSX", price=70, currency="CAD", native_currency="CAD"),
    ]))
    snapshot = await service.analyze(PortfolioAnalyzeRequest(positions=[
        dict(symbol="NA", market="US", quantity=1, average_cost=1),
        dict(symbol="BBD.B", market="CA", quantity=1, average_cost=10),
        dict(symbol="BBD.A", market="CA", quantity=1, average_cost=12),
    ]), fast=True)
    assert [(p.symbol, p.ticker) for p in snapshot.positions] == [("BBD.B", "BBD-B.TO")]
    assert snapshot.total_market_value == 70
