"""Isolated CAD valuation and threshold tests. All upstream data are fixtures."""

from datetime import UTC, date, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
import pytest

from app.core.distributed_cache import decode_snapshot, encode_snapshot
from app.core.resilience import AsyncStaleCache
from app.main import app
from app.schemas.stocks import Candle
from app.services import alerts, currency_conversion as conversion, observations, session_quotes
from app.services.market_data import MarketDataService, market_data_service
from app.services.session_quotes import session_quote_service as quotes

CHECK = datetime(2026, 12, 23, 15, tzinfo=UTC)
TRADE = CHECK - timedelta(minutes=2)


@pytest.fixture
def fx(monkeypatch):
    class Clock(datetime):
        instant = CHECK

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    service = conversion.CurrencyConversionService()
    service._spot_cache = AsyncStaleCache()
    for module in (conversion, observations, alerts):
        monkeypatch.setattr(module, "datetime", Clock)
    monkeypatch.setattr(session_quotes, "currency_conversion_service", service)
    monkeypatch.setattr(quotes, "_cache", AsyncStaleCache())
    monkeypatch.setattr(MarketDataService, "demo_mode", False)
    bar = Candle(time=int(TRADE.timestamp()), open=90, high=140, low=89, close=100, volume=12)
    monkeypatch.setattr(market_data_service, "get_history_many",
                        AsyncMock(return_value={"US:IBM": [bar], "RY": [bar]}))
    return service, Clock


def chart(symbol, price, time, *, close=None, **extra):
    row = {"meta": dict(symbol=symbol, regularMarketTime=time, regularMarketPrice=price,
                        regularMarketPreviousClose=90, **extra)}
    if close is not None:
        row["timestamp"] = [int(TRADE.timestamp())]
        row["indicators"] = {"quote": [dict(close=[close], volume=[12], high=[101], low=[89])]}
    return {"chart": {"result": [row]}}


def feed(monkeypatch, responses):
    requests = []

    async def reply(url, **_):
        symbol = url.removesuffix("/json").rsplit("/", 1)[-1]
        requests.append(symbol)
        if symbol in ("IBM", "RY.TO"):
            return chart(symbol, 100, int(TRADE.timestamp()), close=100, instrumentType="EQUITY",
                         currency="USD" if symbol == "IBM" else "CAD",
                         exchangeName="NYQ" if symbol == "IBM" else "TOR")
        if symbol not in responses:
            raise RuntimeError("Fixture unavailable")
        return responses[symbol]

    monkeypatch.setattr(conversion.shared_http_client, "get_json", reply)
    return requests


async def evaluate(symbol="US:IBM"):
    rule = dict(id="A", symbol=symbol, metric="price", operator="above",
                threshold=90 if symbol == "RY" else 130)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture") as client:
        response = await client.post("/api/v1/workspace/alerts/evaluate", json={"rules": [rule]})
        assert response.status_code == 200
        return response.json()["items"][0]


def reference(day="2026-12-22", value="1.35"):
    return {"observations": [{"d": day, "FXUSDCAD": {"v": value}}]}


async def test_native_cad_has_no_fx_dependency(fx, monkeypatch):
    calls = feed(monkeypatch, {})
    item = await evaluate("RY")
    assert item["triggered"] and item["current_value"] == 100
    assert item["quality"]["fx"] is None and calls == ["RY.TO"]


@pytest.mark.parametrize("scenario", ["reference", "close", "inverse_close", "old", "direct", "inverse"])
async def test_valuation_is_not_authority_to_trigger(fx, monkeypatch, scenario):
    inverse = scenario.startswith("inverse")
    pair = "CADUSD=X" if inverse else "USDCAD=X"
    value = 1 / 1.35 if inverse else 1.35
    stamp = int((CHECK - timedelta(minutes=31 if scenario == "old" else 1)).timestamp())
    payload = chart(pair, value, stamp)
    if scenario.endswith("close"):
        payload = chart(pair, None, None, close=value)
    is_reference = scenario == "reference"
    calls = feed(monkeypatch, {"FXUSDCAD": reference()} if is_reference else {pair: payload})
    q = await quotes.get_quote("US:IBM")
    assert q.price == 135 and q.currency == "CAD" and q.native_price == 100 and q.native_currency == "USD"
    first = q.quality.fx
    assert first.unit == "USD" and first.rate_to_cad == pytest.approx(1.35)
    assert first.inverse == inverse
    assert first.checked_at == CHECK and q.quality.as_of == TRADE
    if is_reference:
        assert calls == ["IBM", "USDCAD=X", "CADUSD=X", "FXUSDCAD"]
        assert first.source == "BoC" and first.kind == "reference" and first.fallback
        assert first.as_of == date(2026, 12, 22)
    else:
        assert first.source == "Yahoo" and first.pair == pair
        assert first.kind == ("close" if scenario.endswith("close") else "spot")
    eligible = scenario in ("direct", "inverse")
    assert first.eligible == eligible
    if not eligible:
        assert q.quality.freshness != "fresh"
    seen = len(calls)
    cached = decode_snapshot(encode_snapshot(q)).value
    assert cached.quality.fx == first
    quotes._cache.store("IBM", cached.model_copy(update={"delayed": False}))
    fx[1].instant += timedelta(seconds=10)
    for _ in range(2):
        item = await evaluate()
        quality = item["quality"]
        assert quality["fx"] == first.model_dump(mode="json")
        assert datetime.fromisoformat(quality["as_of"]) == TRADE
        assert datetime.fromisoformat(quality["checked_at"]) == fx[1].instant
        assert item["triggered"] == eligible
        if not eligible:
            assert quality["reason"] == "fx_indicative" and quality["freshness"] != "fresh"
            assert item["current_value"] is None and item["event_fingerprint"] is None
            assert item["status"] == "unavailable"
    assert len(calls) == seen


@pytest.mark.parametrize("day,value", [
    ("2026-12-18", "1.35"), ("2026-12-24", "1.35"), ("", "1.35"),
    ("2026-12-22", None), ("2026-12-22", 0), ("2026-12-22", "nan"), ("2026-12-22", "inf"),
])
async def test_unverified_conversion_preserves_original(fx, monkeypatch, day, value):
    feed(monkeypatch, {"FXUSDCAD": reference(day, value)})
    quote = await quotes.get_quote("US:IBM")
    assert quote.price == quote.native_price == 100 and quote.currency == "USD"
    assert quote.fx_rate_to_cad is None and quote.quality.reason == "fx_unavailable"
    assert not (await evaluate())["triggered"]


async def test_pence_and_pounds_share_one_unscaled_cache_entry(fx, monkeypatch):
    service, clock = fx
    calls = feed(monkeypatch, {"CADGBP=X": chart("CADGBP=X", 0.5, TRADE.timestamp())})
    assert await service.rate_to_cad("GBp") == 0.02
    clock.instant += timedelta(seconds=30)
    assert await service.rate_to_cad("GBP") == 2
    rate, leg = await service._cad_rate("GBX")
    assert rate == 0.02 and leg.unit == "GBp" and leg.unit_scale == 0.01
    assert leg.as_of == TRADE and leg.checked_at == CHECK and leg.inverse
    assert calls == ["GBPCAD=X", "CADGBP=X"]


async def test_age_and_fallback_checked_again_at_threshold(fx, monkeypatch):
    service, clock = fx
    feed(monkeypatch, {"USDCAD=X": chart("USDCAD=X", 1.35, (CHECK - timedelta(minutes=29)).timestamp())})
    q = await quotes.get_quote("US:IBM")
    assert q.quality.fx.eligible
    clock.instant += timedelta(minutes=2)
    old = await evaluate()
    assert not old["triggered"] and old["quality"]["fx"]["freshness"] == "stale"
    clock.instant = CHECK
    for leg in [None, q.quality.fx.model_copy(update={"fallback": True}),
                q.quality.fx.model_copy(update={"pair": "EURCAD=X"}),
                q.quality.fx.model_copy(update={"rate_to_cad": 1.4})]:
        quotes._cache.store("IBM", q.model_copy(update={"quality": q.quality.model_copy(update={"fx": leg})}))
        assert not (await evaluate())["triggered"]
    service._spot_cache.store("USD", q.quality.fx, age_seconds=1000)
    feed(monkeypatch, {})
    assert await service.rate_to_cad("USD") is None


@pytest.mark.parametrize("stamp,price", [
    (None, 1.35), (TRADE.timestamp(), 0), (TRADE.timestamp(), float("nan")),
    (TRADE.timestamp(), float("inf")), ((CHECK + timedelta(seconds=1)).timestamp(), 1.35),
])
def test_spot_requires_usable_value_and_source_time(fx, stamp, price):
    meta = dict(symbol="USDCAD=X", regularMarketTime=stamp, regularMarketPrice=price)
    assert conversion._verified_spot(meta, "USDCAD=X", []) is None


async def test_cache_hit_cannot_extend_reference_across_utc_day(fx, monkeypatch):
    service, clock = fx
    clock.instant = CHECK.replace(hour=23, minute=59)
    calls = feed(monkeypatch, {"FXUSDCAD": reference("2026-12-19")})
    assert await service.rate_to_cad("USD") == 1.35
    clock.instant += timedelta(minutes=2)
    assert await service.rate_to_cad("USD") is None
    assert len(calls) == 3


@pytest.mark.parametrize("age_minutes,expected", [(0, "unknown"), (40, "stale")])
async def test_shared_quote_fallback_cancellation_and_indicative_fx(fx, monkeypatch, age_minutes, expected):
    import asyncio
    from app.core import resilience

    calls = feed(monkeypatch, {"FXUSDCAD": reference()})
    quote = await quotes.get_quote("US:IBM")
    # Indicative FX prevents a live price even when the stock leg is recent.
    trade_time = TRADE - timedelta(minutes=age_minutes)
    quote = quote.model_copy(update={"timestamp": trade_time})
    original = quote.model_dump()
    clock = [100.0]
    monkeypatch.setattr(resilience, "monotonic", lambda: clock[0])
    remote = AsyncMock(spec=["read", "write"])
    remote.read = AsyncMock(return_value=resilience.RemoteCacheEntry(quote, 50))
    remote.write = AsyncMock()
    cache = AsyncStaleCache(remote_backend=remote)
    monkeypatch.setattr(quotes, "_cache", cache)
    published, transformed, attempts = [], [], []
    store = cache.store

    def record(key, value, **kw):
        published.append(value)
        store(key, value, **kw)

    monkeypatch.setattr(cache, "store", record)
    started, release = asyncio.Event(), asyncio.Event()

    async def fail(symbol):
        attempts.append(symbol)
        started.set()
        await release.wait()
        raise OSError("fixture")

    monkeypatch.setattr(quotes, "_load_quote", fail)
    key = quotes.normalize_ticker("US:IBM")

    def transform(value):
        transformed.append(value)
        return value.model_copy(update={"name": "reader-only"})

    def other():
        return cache.get_or_load(key, lambda: fail("other"), fresh_seconds=25,
                                 stale_seconds=1800, on_stale=transform)

    owner = asyncio.create_task(other())
    await asyncio.wait_for(started.wait(), 2)
    survivor = asyncio.create_task(quotes.get_quote("US:IBM"))
    await asyncio.sleep(0)
    owner.cancel()
    with pytest.raises(asyncio.CancelledError):
        await owner
    clock[0] += 3
    release.set()
    result = await survivor
    assert attempts == ["other"] and remote.read.await_count == 1
    assert not transformed and published == [quote] and not cache._inflight
    assert result.quality.fallback and result.quality.freshness == expected
    assert result.quality.as_of == trade_time and result.quality.fx.as_of == date(2026, 12, 22)
    assert result.price == 135 and not result.quality.fx.eligible
    assert cache._entries[key].stored_at == 50
    assert cache.peek(key) is quote and quote.model_dump() == original
    # Local fallback, two readers with distinct transformations, same failed provider.
    remote.read.return_value = None
    clock[0] += 5
    left, right = await asyncio.gather(other(), quotes.get_quote("US:IBM"))
    assert left.name == "reader-only" and right.name == quote.name
    assert transformed == [quote] and len(attempts) == 2 and published == [quote]
    assert cache.peek(key) is quote and cache._entries[key].stored_at == 50
    item = await evaluate()
    assert not item["triggered"] and item["event_fingerprint"] is None
    assert item["quality"]["fallback"] and not item["quality"]["fx"]["eligible"]
    assert not cache._inflight and len(calls) == 4
    remote.write.assert_not_awaited()
    # A subsequent provider recovery is written once, without a reader overlay.
    refreshed = quote.model_copy(update={"name": "recovered"})
    load = AsyncMock(return_value=refreshed)
    monkeypatch.setattr(quotes, "_load_quote", load)
    fresh = await quotes.get_quote("US:IBM")
    await asyncio.sleep(0)
    assert fresh.name == "recovered" and cache.peek(key) is refreshed
    assert cache._entries[key].stored_at == clock[0] and not cache._inflight
    assert published == [quote, refreshed] and transformed == [quote]
    remote.write.assert_awaited_once()
