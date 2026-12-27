"""A known CAD price can have an unknown current volume."""
from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api.routes import analysis, discovery
from app.main import app
from app.schemas.stocks import Candle, Quote
from app.services.analysis import AnalysisService
from app.services.bank_of_canada import bank_of_canada_valet_service
from app.services.market_data import market_data_service
from app.services.paper_trading import PaperTradingService
from app.services.screener import ScreenerService

client = TestClient(app)


@pytest.fixture
def quotes(monkeypatch):
    observed = datetime(2026, 12, 29, 15, tzinfo=UTC)
    quotes = [
        Quote(
            ticker=f"{symbol}.TO", symbol=symbol, name=symbol, exchange="TOR",
            currency="CAD", price=100, previous_close=99, change=1, change_percent=1,
            day_high=101, day_low=98, volume=volume, timestamp=observed, source="fixture",
        )
        for symbol, volume in (("RY", None), ("TD", 0), ("BMO", 500))
    ]
    candles = [
        Candle(time=int(observed.timestamp()) - days * 86400, open=98, high=101,
               low=97, close=100 - days, volume=volume)
        for days, volume in ((1, 200), (0, 300))
    ]
    histories = {q.symbol: candles for q in quotes}
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=quotes))
    monkeypatch.setattr(market_data_service, "get_history_many_strict", AsyncMock(return_value=histories))
    monkeypatch.setattr(market_data_service, "get_history_many", AsyncMock(return_value=histories))
    return quotes


def test_compare_keeps_instrument_when_volume_unknown(monkeypatch, quotes):
    service = AnalysisService()
    monkeypatch.setattr(analysis, "analysis_service", service)
    monkeypatch.setattr(service, "_fundamental_snapshots", AsyncMock(return_value={}))
    response = client.post("/api/v1/analysis/compare", json={"symbols": [q.symbol for q in quotes]})
    assert response.status_code == 200
    assert {p["symbol"]: p["relative_volume"] for p in response.json()["instruments"]} == {
        "RY": None, "TD": 0, "BMO": 2,
    }


def test_screener_excludes_only_missing_volume(monkeypatch, quotes):
    monkeypatch.setattr(discovery, "screener_service", ScreenerService())
    response = client.get("/api/v1/discovery/screener?universe=tsx60")
    assert response.status_code == 200
    data = response.json()
    assert data["excluded_missing_volume"] == 1
    assert data["live_items"] == 2 and data["fallback_items"] == 0
    assert {p["symbol"]: (p["volume"], p["relative_volume"]) for p in data["items"]} == {
        "TD": (0, 0), "BMO": (500, 2),
    }


def test_terminal_reports_missing_volume_as_unavailable(monkeypatch, quotes):
    monkeypatch.setattr(analysis, "analysis_service", AnalysisService())
    monkeypatch.setattr(bank_of_canada_valet_service, "yields", AsyncMock(return_value={}))
    response = client.get("/api/v1/analysis/terminal")
    assert response.status_code == 200
    quality = response.json()["data_quality"]
    assert quality["real_symbols"] == 2
    assert "RY" in quality["unavailable_symbols"]
    assert {"TD", "BMO"}.isdisjoint(quality["unavailable_symbols"])


@pytest.mark.asyncio
async def test_paper_refresh_skips_unusable_quotes_before_observation(monkeypatch, quotes):
    quotes.append(quotes[2].model_copy(update={"currency": "USD", "symbol": "TEST", "ticker": "TEST.TO"}))
    service = PaperTradingService()
    monkeypatch.setattr(service, "start", AsyncMock())
    monkeypatch.setattr(service, "_pending_tickers_sync", lambda _: [q.symbol for q in quotes])
    monkeypatch.setattr(service, "get_account", AsyncMock())
    observe = AsyncMock()
    monkeypatch.setattr(service, "process_observation", observe)
    await service.refresh("synthetic")
    assert [(c.args[1], c.args[2].volume) for c in observe.await_args_list] == [("TD", 0), ("BMO", 500)]
