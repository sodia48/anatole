"""Clock-controlled quotes, no live provider or notification transport."""
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest

from app.main import app
from app.schemas.stocks import Candle, Quote
from app.services import alerts
from app.services.market_data import market_data_service
from app.services.observations import annotate, quote_quality
from app.services.session_quotes import session_quote_service


def at(day, hour, minute=0):
    return datetime(2026, 12, day, hour, minute, tzinfo=UTC)


def price(when, venue="TOR", symbol="RY.TO", **extra):
    return Quote(
        ticker=symbol, symbol=symbol, exchange=venue, name="Fixture", currency="CAD",
        price=100, previous_close=90, change=10, change_percent=11.11, day_high=101,
        day_low=88, volume=12, timestamp=when, delayed=False, source="fixture", **extra,
    )


@pytest.mark.parametrize("venue,symbol", [
    ("TOR", "RY.TO"), ("TSX", "RY.TO"), ("VAN", "TOI.V"), ("TSXV", "TOI.V"),
    ("NYQ", "IBM"), ("NYSE", "IBM"), ("NMS", "MSFT"),
])
def test_last_regular_print_keeps_its_own_time(venue, symbol):
    close = at(24, 18)
    q = price(close, venue, symbol)
    assert quote_quality(q, close - timedelta(seconds=1)).session == "open"
    assert quote_quality(q, close).session == "closed"
    checked = at(24, 18, 31)
    quality = quote_quality(q, checked)
    assert quality.session == "closed" and quality.freshness == "fresh"
    assert quality.as_of == close and quality.checked_at == checked
    assert quality.availability == "available"
    assert quote_quality(q, at(28, 14, 29)).freshness == "fresh"
    q.delayed = True
    assert quote_quality(q, checked).freshness == "delayed"
    q.timestamp = close - timedelta(minutes=31)
    assert quote_quality(q, checked).freshness == "stale"
    q.timestamp = close + timedelta(minutes=1)
    assert quote_quality(q, checked).freshness == "unknown"


@pytest.mark.parametrize("stamp,canada,us", [
    ("2026-07-01T14:00", "closed", "open"),
    ("2026-07-03T15:00", "open", "closed"),
    ("2026-08-04T13:30", "open", "open"),  # daylight time
    ("2026-11-27T18:00", "open", "closed"),
    ("2026-12-28T15:00", "closed", "open"),
    ("2026-12-29T14:29", "closed", "closed"),
    ("2026-12-29T14:30", "open", "open"),
    ("2027-01-01T16:00", "closed", "closed"),
    ("2027-12-24T16:00", "open", "closed"),
    ("2027-12-24T18:00", "closed", "closed"),
    ("2027-12-28T16:00", "closed", "open"),
    ("2028-01-03T15:00", "unknown", "unknown"),
    ("2025-12-24T15:00", "unknown", "unknown"),
])
def test_sessions_are_local_and_bounded(stamp, canada, us):
    now = datetime.fromisoformat(stamp).replace(tzinfo=UTC)
    assert quote_quality(price(now), now).session == canada
    assert quote_quality(price(now, "NYSE", "IBM"), now).session == us


def test_new_year_does_not_redate_or_guess_the_last_close():
    stamp = datetime(2026, 12, 31, 21, tzinfo=UTC)
    q = price(stamp)
    quality = quote_quality(q, datetime(2027, 1, 4, 14, 29, tzinfo=UTC))
    assert quality.session == "closed" and quality.freshness == "fresh"
    assert quality.as_of == stamp
    quality = quote_quality(q, datetime(2027, 1, 4, 14, 30, tzinfo=UTC))
    assert quality.session == "open" and quality.freshness == "stale"
    now = datetime(2026, 1, 1, 15, tzinfo=UTC)
    assert quote_quality(price(now), now).freshness == "unknown"


def test_do_not_assign_a_stock_window_to_unsupported_products():
    now = at(29, 16)
    for q in (price(now, "LSE", "BARC.L"), price(now, "NEO", "ABC.NE"),
              price(now, "NYQ", "^INDEX"), price(now, "NYQ", "ES=F"),
              price(now, "NYQ", "IBM261231C00100000"), price(now, "NYSE", "RY.TO")):
        assert quote_quality(q, now).session == "unknown"
    stamp = int(now.timestamp())
    q = session_quote_service._quote_from_result("RY", {
        "meta": {"exchangeName": "TOR", "currency": "CAD", "instrumentType": "OPTION",
                 "regularMarketTime": stamp, "regularMarketPrice": 10, "regularMarketPreviousClose": 9},
        "timestamp": [stamp], "indicators": {"quote": [{"close": [10], "high": [11], "low": [9], "volume": [42]}]},
    })
    assert quote_quality(q, now).session == "unknown"
    assert "instrument_type" not in q.model_dump()


@pytest.mark.parametrize("symbol,venue,observed,checked,session,freshness,eligible", [
    ("RY", "TOR", at(24, 18), at(24, 18, 2), "closed", "fresh", False),
    ("US:IBM", "NYQ", at(24, 18), at(24, 18, 31), "closed", "fresh", False),
    ("RY", "TOR", at(24, 18), at(28, 15), "closed", "fresh", False),
    ("RY", "TOR", at(28, 14, 58), at(28, 15), "closed", "unknown", False),
    ("US:IBM", "NYQ", at(24, 18), at(28, 15), "open", "stale", False),
    ("US:IBM", "NYQ", at(28, 14, 58), at(28, 15), "open", "fresh", True),
    ("RY", "TOR", at(29, 14, 29), at(29, 14, 31), "open", "unknown", False),
    ("RY", "TOR", at(29, 14, 45), at(29, 15), "open", "delayed", True),
    ("RY", "TOR", at(29, 15), datetime(2028, 1, 3, 15, tzinfo=UTC), "unknown", "unknown", False),
])
async def test_no_crossing_while_closed_or_on_fallback(
    monkeypatch, symbol, venue, observed, checked, session, freshness, eligible,
):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return checked

    monkeypatch.setattr(alerts, "datetime", Clock)
    q = price(observed, venue, market_data_service.normalize_ticker(symbol))
    bar = Candle(time=int(observed.timestamp()), open=90, high=101, low=88, close=100, volume=12)
    quotes = AsyncMock(return_value=[q])
    monkeypatch.setattr(market_data_service, "get_quotes", quotes)
    monkeypatch.setattr(market_data_service, "get_history_many", AsyncMock(return_value={symbol: [bar]}))
    rule = dict(id="A", symbol=symbol, metric="price", operator="above", threshold=1)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        for fallback in (False, False, True):
            quotes.return_value = [annotate(q, fallback=fallback)]
            response = await client.post("/api/v1/workspace/alerts/evaluate", json={"rules": [rule]})
            assert response.status_code == 200
            item = response.json()["items"][0]
            quality = item["quality"]
            assert quality["session"] == session and quality["freshness"] == freshness
            assert quality["fallback"] == fallback
            assert datetime.fromisoformat(quality["as_of"]) == observed
            assert datetime.fromisoformat(quality["checked_at"]) == checked
            assert item["triggered"] == (eligible and not fallback)
            if not item["triggered"]:
                assert item["status"] == "unavailable"
                assert item["current_value"] is None and item["event_fingerprint"] is None
