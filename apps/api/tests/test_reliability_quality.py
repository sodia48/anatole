"""No network, account, notification or persistent data in these scenarios."""
from datetime import UTC, datetime, timedelta
from time import monotonic
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.resilience import AsyncStaleCache
from app.schemas.stocks import Candle
from app.schemas.workspace import AlertEvaluateRequest
from app.services.alerts import AlertService
from app.services.currency_conversion import CurrencyConversionService, _verified_spot
from app.services.data_quality import DataQualityService, _cached_source, _coverage
from app.services.market_data import MarketDataService, market_data_service
from app.services.observations import annotate, quote_quality, usable_cad
from app.services.session_quotes import SessionQuoteService, session_quote_service


def result(**meta):
    stamp = int(datetime.now(UTC).timestamp())
    return {
        "meta": {"regularMarketPrice": 100, "regularMarketTime": stamp,
                 "regularMarketPreviousClose": 90, **meta},
        "timestamp": [stamp - 86400, stamp],
        "indicators": {"quote": [{"open": [89, 91], "close": [90, 99],
                                   "low": [88, 90], "high": [90, 101], "volume": [1, 0]}]},
    }


def cad(**meta):
    return session_quote_service._quote_from_result(
        "NA", result(currency="CAD", exchangeName="TOR", **meta),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("symbol", ["US:NA", "INTL:BMW.DE", "NA"])
async def test_no_implicit_listing_currency_or_fx(monkeypatch, symbol):
    fx = CurrencyConversionService()
    rate = AsyncMock(side_effect=AssertionError("No implicit CAD"))
    monkeypatch.setattr(fx, "_cad_rate", rate)
    raw = session_quote_service._quote_from_result(symbol, result())
    value = annotate(await fx.quote_to_cad(raw))
    assert value.exchange == value.currency == ""
    assert value.quality.currency is None and value.quality.reason == "missing_currency"
    assert value.native_price == value.price == 100 and value.native_currency is None
    assert not usable_cad(value)
    rate.assert_not_called()


def test_conflict_zero_and_missing_observation():
    for symbol, venue in [("NA", "NMS"), ("US:NA", "TOR")]:
        with pytest.raises(RuntimeError, match="conflicts"):
            session_quote_service._quote_from_result(symbol, result(exchangeName=venue))
    assert cad(regularMarketPrice=0).price == 0 and cad().volume == 0
    last = cad(regularMarketPrice=None, regularMarketTime=1)
    assert last.price == 99 and last.timestamp.year > 2020
    data = result()
    data["indicators"]["quote"][0]["volume"] = [None, None]
    assert session_quote_service._quote_from_result("NA", data).volume is None
    data["indicators"]["quote"][0]["close"] = [None, None]
    with pytest.raises(RuntimeError):
        session_quote_service._quote_from_result("NA", data)


@pytest.mark.asyncio
async def test_verified_rate_and_listing_identity(monkeypatch):
    raw = session_quote_service._quote_from_result("US:NA", result(currency="USD", exchangeName="NYQ"))
    fx = CurrencyConversionService()
    for rate in [None, 0, float("nan"), -1]:
        monkeypatch.setattr(fx, "_cad_rate", AsyncMock(return_value=(rate, None)))
        value = annotate(await fx.quote_to_cad(raw))
        assert value.currency == "USD" and value.price == 100
        assert value.quality.reason == "fx_unavailable" and not usable_cad(value)
    leg = _verified_spot(dict(symbol="USDCAD=X", regularMarketTime=datetime.now(UTC).timestamp(),
                              regularMarketPrice=1.35), "USDCAD=X", [])
    monkeypatch.setattr(fx, "_cad_rate", AsyncMock(return_value=(1.35, leg)))
    value = annotate(await fx.quote_to_cad(raw))
    assert value.price == 135 and value.native_price == 100 and value.native_currency == "USD"
    assert usable_cad(value)
    monkeypatch.setattr(MarketDataService, "demo_mode", False)
    monkeypatch.setattr(session_quote_service, "get_quotes", AsyncMock(return_value=[value, cad()]))
    assert [x.price for x in await market_data_service.get_quotes(["NA", "US:NA"])] == [100, 135]
    monkeypatch.setattr(session_quote_service, "get_quotes", AsyncMock(return_value=[raw]))
    assert not await market_data_service.get_quotes(["NA", "US:NA"])
    with pytest.raises(RuntimeError):
        await fx.candles_to_cad("NA", None, [bar()])


@pytest.mark.asyncio
async def test_stale_fx_denied_then_recovers(monkeypatch):
    fx = CurrencyConversionService()
    fx._spot_cache = AsyncStaleCache()
    fx._spot_cache.store("USD", 1.3, age_seconds=1000)
    monkeypatch.setattr(fx, "_load_spot", AsyncMock(side_effect=RuntimeError()))
    assert await fx.rate_to_cad("USD") is None
    meta = {"symbol": "USDCAD=X", "regularMarketTime": 123, "regularMarketPrice": 1.4}
    assert _verified_spot(meta, "USDCAD=X", []) is None
    meta["regularMarketTime"] = int(datetime.now(UTC).timestamp())
    assert _verified_spot(meta, "EURCAD=X", []) is None
    recovered = _verified_spot(meta, "USDCAD=X", [])
    assert recovered.rate_to_cad == 1.4
    monkeypatch.setattr(fx, "_load_spot", AsyncMock(return_value=recovered))
    assert await fx.rate_to_cad("USD") == 1.4


@pytest.mark.asyncio
async def test_fallback_keeps_original_timestamp_and_does_not_poison_cache(monkeypatch):
    service = SessionQuoteService()
    service._cache = AsyncStaleCache()
    original = cad()
    service._cache.store("NA.TO", original, age_seconds=60)
    monkeypatch.setattr(service, "_load_quote", AsyncMock(side_effect=RuntimeError()))
    cached = await service.get_quote("NA")
    assert cached.quality.fallback and cached.quality.as_of == original.timestamp
    assert service._cache.peek("NA.TO").quality is None
    monkeypatch.setattr(service, "_load_quote", AsyncMock(return_value=cad(regularMarketPrice=102)))
    recovered = await service.get_quote("NA")
    assert not recovered.quality.fallback and recovered.price == 102


def test_delay_weekend_reopening_and_future():
    friday = datetime(2026, 12, 4, 21, tzinfo=UTC)
    q = cad().model_copy(update={"timestamp": friday - timedelta(minutes=15)})
    assert quote_quality(q, friday - timedelta(minutes=1)).session == "open"
    weekend = quote_quality(q, friday + timedelta(days=1))
    assert weekend.session == "closed" and weekend.freshness == "delayed"
    assert quote_quality(q, friday + timedelta(days=3, hours=-4)).freshness == "stale"
    assert quote_quality(q, friday - timedelta(hours=1)).freshness == "unknown"


def bar():
    return Candle(time=int(datetime.now(UTC).timestamp()), open=90, low=90, high=101, close=100, volume=0)


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["normal", "stale", "future", "demo", "fallback", "old_bar",
                                  "cached_bar", "failed", "missing", "unknown_currency", "fx"])
async def test_alert_guard(monkeypatch, case, regular_session):
    quote = cad()
    candle = bar()
    if case == "stale":
        quote.timestamp -= timedelta(days=7)
    if case == "future":
        quote.timestamp += timedelta(days=1)
    if case == "demo":
        quote.source = "demo-explicit"
    if case == "fallback":
        quote = annotate(quote, fallback=True)
    if case == "old_bar":
        candle.time = 1
    if case == "cached_bar":
        candle.fallback = True
    if case == "unknown_currency":
        quote.currency = ""
    if case == "fx":
        quote.native_currency = "USD"
    if case == "missing":
        candle = None
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(
        return_value=[quote], side_effect=RuntimeError() if case == "failed" else None))
    monkeypatch.setattr(market_data_service, "get_history_many", AsyncMock(
        return_value={"NA": [candle] if candle else []}))
    request = AlertEvaluateRequest.model_validate({"rules": [{
        "id": "A", "symbol": "NA", "metric": "price", "operator": "above", "threshold": 1,
    }]})
    item = (await AlertService().evaluate(request)).items[0]
    assert item.quality.checked_at == item.evaluated_at
    assert item.quality.as_of == (None if case == "failed" else quote.timestamp)
    assert item.triggered == (case == "normal")
    if not item.triggered:
        assert item.status == "unavailable" and item.current_value is None


def test_feed_empty_failure_unknown_recovery():
    def read(status, count=0):
        return _cached_source(key="news", label="News", category="Feed", source="RSS",
                              cached=object(), cached_at=monotonic(), ttl=600, detail="",
                              count=count, feeds=[SimpleNamespace(status=status)], official=True)
    empty = read("ok")
    assert empty.technical_status == "ok" and empty.item_count == 0
    assert empty.quality.availability == "available" and empty.quality.freshness == "unknown"
    assert empty.coverage_percent is None and empty.quality.as_of is None
    failed = read("unavailable")
    assert failed.item_count is None and failed.quality.availability == "unavailable"
    assert read("unavailable", 1).quality.fallback
    assert read("ok", 2).technical_status == "ok"


def test_cache_health_independent_from_age_and_coverage():
    old = cad()
    old.timestamp -= timedelta(days=9)
    src = _cached_source(key="quotes", label="Quotes", category="Market", source="Yahoo",
                         cached=object(), cached_at=monotonic(), ttl=600, detail="", count=1,
                         quotes=[old], coverage=_coverage([old, old], {"NA", "RY"}))
    assert src.status == "stale" and src.technical_status == "ok"
    assert src.cache_age_seconds < 5 and src.freshness_seconds > 8 * 86400
    assert src.coverage_percent == 50 and src.coverage_total == 2
    assert src.quality.as_of == old.timestamp
    samples = {s.key: s for s in DataQualityService().snapshot().sources}
    assert all(samples[k].coverage_percent is None for k in ["ipo", "news", "etf-holdings", "insiders"])


@pytest.mark.asyncio
async def test_no_current_fx_for_undated_or_missing_history(monkeypatch):
    service = CurrencyConversionService()
    service._history_cache = AsyncStaleCache()
    monkeypatch.setattr(service, "rate_to_cad", AsyncMock(side_effect=AssertionError("spot")))
    monkeypatch.setattr(service, "_load_history", AsyncMock(side_effect=RuntimeError()))
    assert await service.rates_to_cad("USD", [123]) is None
    monkeypatch.setattr(service, "_load_history", AsyncMock(return_value=[(500, 1.3)]))
    assert await service.rates_to_cad("USD", [123]) is None
    assert await service.rates_to_cad("USD", [501]) == {501: 1.3}


@pytest.mark.asyncio
async def test_history_fallback_zero_and_missing_volume(monkeypatch):
    data = result(currency="CAD", exchangeName="TOR")
    provider = market_data_service.yahoo
    monkeypatch.setattr(provider, "_chart_cache", AsyncStaleCache())
    provider._chart_cache.store(("NA.TO", "3mo", "1d"), data, age_seconds=900)
    monkeypatch.setattr(provider, "_load_chart", AsyncMock(side_effect=RuntimeError()))
    monkeypatch.setattr(provider, "_cache_policy", lambda *_: (10, 1800))
    candles = await provider.history("NA", "3mo", "1d")
    assert candles[-1].fallback and candles[-1].volume == 0
    assert "_fallback" not in data
    data["indicators"]["quote"][0]["volume"][-1] = None
    with pytest.raises(RuntimeError, match="insufficient"):
        await provider.history("NA", "3mo", "1d")


@pytest.mark.asyncio
async def test_public_routes_keep_fallback_dates_and_preserve_native_price(monkeypatch):
    import httpx
    from app.main import app
    from app.services.cockpit import CockpitService, cockpit_service

    quote = annotate(cad(), fallback=True)
    monkeypatch.setattr(MarketDataService, "demo_mode", True)
    snapshot = await CockpitService().get_tsx60()
    snapshot = snapshot.model_copy(update={"quality": quote.quality})
    monkeypatch.setattr(cockpit_service, "get_tsx60", AsyncMock(return_value=snapshot))
    monkeypatch.setattr(market_data_service, "get_quote", AsyncMock(return_value=quote))
    monkeypatch.setattr(market_data_service, "get_history", AsyncMock(return_value=[bar()]))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        for endpoint in ["market/cockpit", "stocks/NA/quote", "stocks/NA/focus"]:
            response = await client.get("/api/v1/" + endpoint)
            assert response.status_code == 200
            assert response.headers["X-Anatole-Stale"] == "true"
            body = response.json()
            item = body.get("quote", body)
            assert item["quality"]["fallback"]
            assert datetime.fromisoformat(item["quality"]["as_of"]) == quote.timestamp
        raw = session_quote_service._quote_from_result("US:NA", result(exchangeName="NYQ"))
        monkeypatch.setattr(market_data_service, "get_quote", AsyncMock(return_value=annotate(raw)))
        response = await client.get("/api/v1/stocks/US:NA/focus")
        body = response.json()
        assert body["quote"]["price"] == 100 and body["quote"]["quality"]["currency"] is None
        assert body["history"] == [] and "X-Anatole-Stale" not in response.headers


@pytest.mark.asyncio
@pytest.mark.parametrize("meta,venue,unit", [
    ({"exchangeName": "NYQ"}, "NYQ", ""),
    ({"currency": "USD"}, "", "USD"),
    ({"currency": "CAD"}, "", "CAD"),
    ({"currency": "CAD", "exchangeName": "N/D"}, "", "CAD"),
    ({"currency": "USD", "exchangeName": ["NMS"]}, "", "USD"),
    ({"currency": "N/A", "exchangeName": "NYQ"}, "NYQ", ""),
    ({"currency": "XXX", "exchangeName": "NYQ"}, "NYQ", ""),
    ({"currency": 123, "exchangeName": "NYQ"}, "NYQ", ""),
])
async def test_incomplete_listing_is_native_only_even_when_carried(monkeypatch, meta, venue, unit):
    from app.services.observations import alert_quality

    service = CurrencyConversionService()
    rate = AsyncMock(return_value=(None, None))
    monkeypatch.setattr(service, "_cad_rate", rate)
    raw = session_quote_service._quote_from_result("US:NA", result(**meta))
    for carried in (False, True):
        quote = annotate(await service.quote_to_cad(raw), fallback=carried)
        assert (quote.exchange, quote.currency) == (venue, unit)
        assert quote.native_price == quote.price == 100
        assert quote.native_currency == (unit or None)
        assert not usable_cad(quote)
        status = alert_quality(quote, [], datetime.now(UTC))
        assert status.reason == ("missing_exchange" if not venue else "missing_currency")
        assert status.as_of == raw.timestamp and status.fallback is carried
    rate.assert_not_called()


def test_remote_quote_keeps_product_guard_without_changing_public_payload():
    from app.core.distributed_cache import decode_snapshot, encode_snapshot

    now = datetime(2026, 12, 22, 16, tzinfo=UTC)
    raw = cad(instrumentType="MUTUALFUND").model_copy(update={"timestamp": now})
    cached = decode_snapshot(encode_snapshot(raw)).value
    assert "instrument_type" not in cached.model_dump()
    assert quote_quality(raw, now).session == quote_quality(cached, now).session == "unknown"
    assert cached.instrument_type == "MUTUALFUND"


@pytest.mark.asyncio
async def test_rate_without_fx_leg_never_relabels_dollars(monkeypatch):
    fx = CurrencyConversionService()
    monkeypatch.setattr(fx, "_cad_rate", AsyncMock(return_value=(1.35, None)))
    usd = session_quote_service._quote_from_result("US:NA", result(currency="USD", exchangeName="NYQ"))
    value = annotate(await fx.quote_to_cad(usd))
    assert value.price == 100 and value.currency == "USD" and not usable_cad(value)


def test_ipo_retained_list_is_not_an_unverified_failure_or_new_observation():
    from time import monotonic
    from app.schemas.ipo_insiders import IpoSourceStatus

    good = IpoSourceStatus(source="TMX", url="fixture", count=3, status="available")
    outage = IpoSourceStatus(source="S-1", url="fixture", count=0, status="unavailable")
    def summarize(feed):
        return _cached_source(key="ipo", label="IPO", category="Feed", source="fixture",
                              cached=object(), cached_at=monotonic(), ttl=600, detail="",
                              count=3 + feed.count, feeds=[good, feed], official=True)
    assert not summarize(outage).quality.fallback
    old = summarize(outage.model_copy(update={"count": 12, "stale": True}))
    assert old.status == "degraded" and old.quality.fallback and old.item_count == 15
    assert old.quality.as_of is None and old.quality.freshness == "unknown"
    assert not summarize(good).quality.fallback
