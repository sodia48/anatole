"""Offline stock routes and price alerts must agree about TSX and TSXV."""
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest

from app.core.resilience import AsyncStaleCache
from app.main import app
from app.schemas.stocks import Candle
from app.services import alerts, observations, session_quotes
from app.services.market_data import MarketDataService, market_data_service
from app.services.session_quotes import session_quote_service


NOW = datetime(2026, 12, 29, 15, tzinfo=UTC)
TRADE = NOW - timedelta(minutes=1)


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)


@pytest.mark.asyncio
@pytest.mark.parametrize("echo", [False, True], ids=["absent", "echo"])
@pytest.mark.parametrize("suffix,exchange,expected", [
    (".TO", "VAN", "conflict"), (".V", "TOR", "conflict"),
    (".TO", "TSXV", "conflict"), (".V", "TSX", "conflict"),
    (".V", "Toronto Stock Exchange", "conflict"),
    (".TO", "TOR", "verified"), (".V", "VAN", "verified"),
    (".TO", "TSX", "verified"), (".V", "TSXV", "verified"),
    (".TO", "Toronto Stock Exchange", "verified"),
    (".TO", None, "unknown"), (".V", None, "unknown"),
])
async def test_venue_through_quote_and_alert(monkeypatch, suffix, exchange, expected, echo):
    for module in (alerts, observations, session_quotes):
        monkeypatch.setattr(module, "datetime", Clock)
    monkeypatch.setattr(MarketDataService, "demo_mode", False)
    monkeypatch.setattr(session_quote_service, "_cache", AsyncStaleCache(max_entries=4))
    ticker = "TST" + suffix
    stamp = int(TRADE.timestamp())
    meta = dict(currency="CAD", instrumentType="EQUITY", regularMarketPrice=100,
                regularMarketTime=stamp, regularMarketPreviousClose=90, regularMarketVolume=300)
    if exchange:
        meta["exchangeName"] = exchange
    if echo:
        meta["symbol"] = ticker
    data = {"meta": meta, "timestamp": [stamp - 86400, stamp], "indicators": {"quote": [{
        "open": [89, 91], "low": [88, 90], "high": [91, 101], "close": [90, 100], "volume": [200, 300],
    }]}}
    fetch = AsyncMock(return_value={"chart": {"result": [data]}})
    monkeypatch.setattr(session_quotes.shared_http_client, "get_json", fetch)
    bar = Candle(time=stamp, open=91, low=90, high=101, close=100, volume=300)
    symbol = ticker.removesuffix(".TO")
    monkeypatch.setattr(market_data_service, "get_history_many", AsyncMock(return_value={symbol: [bar]}))
    rule = dict(id="A", symbol=symbol, metric="price", operator="above", threshold=95)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        response = await client.get(f"/api/v1/stocks/{ticker}/quote")
        monkeypatch.setattr(market_data_service.yahoo, "chart", AsyncMock(return_value=data))
        if exchange:
            history = await client.get(f"/api/v1/stocks/{ticker}/history")
            assert history.status_code == (503 if expected == "conflict" else 200)
        evaluation = await client.post("/api/v1/workspace/alerts/evaluate", json={"rules": [rule]})
    assert evaluation.status_code == 200, evaluation.text
    item = evaluation.json()["items"][0]
    assert datetime.fromisoformat(item["evaluated_at"]) == NOW
    body = response.json()
    if expected == "conflict":
        assert item["triggered"] is False
        assert item["status"] == "unavailable" and item["current_value"] is None
        assert response.status_code == 503 and "price" not in body
        assert response.headers["cache-control"] == "no-store"
        assert session_quote_service._cache.peek(ticker, max_age_seconds=25) is None

        # A previously accepted cache entry must be rejected without another fetch.
        original = session_quote_service._quote_from_result(ticker, {
            **data, "meta": {**meta, "exchangeName": "TOR" if suffix == ".TO" else "VAN"},
        })
        cached = original.model_copy(update={"exchange": exchange})
        assert observations.alert_quality(cached, [bar], NOW).reason == "market_conflict"
        assert not observations.usable_cad(cached)
        session_quote_service._cache.store(ticker, cached)
        fetch.reset_mock()
        with pytest.raises(observations.ListingConflict):
            await session_quote_service.get_quote(ticker)
        fetch.assert_not_awaited()
    else:
        fetch.assert_awaited_once()
        assert response.status_code == 200 and body["price"] == body["native_price"] == 100
        assert body["previous_close"] == 90 and body["volume"] == 300
        assert datetime.fromisoformat(body["quality"]["as_of"]) == TRADE
        if expected == "verified":
            assert body["exchange"] == exchange and body["quality"]["session"] == "open"
            assert item["triggered"] and item["current_value"] == 100
        else:
            assert not body["exchange"] and body["quality"]["reason"] == "missing_exchange"
            assert body["quality"]["session"] == "unknown"
            assert item["status"] == "unavailable" and not item["triggered"] and item["current_value"] is None
