"""Synthetic input quality and public API contracts. No provider or startup jobs."""
import asyncio
from datetime import UTC, date, datetime, timedelta
from time import monotonic
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from fastapi import FastAPI

from app.api.routes import discovery
from app.core.config import settings
from app.core.resilience import AsyncStaleCache
from app.schemas.stocks import Candle, Quote, Technicals
from app.services import cockpit, market_data, psychology
from app.services.equity_sessions import EASTERN
from app.services.market_data import NativeBars, market_data_service
from app.services.psychology import PsychologyService
from app.services.tsx60 import TSX60

NOW = datetime(2026, 12, 29, 15, tzinfo=UTC)
CLOSE = datetime(2026, 12, 24, 18, tzinfo=UTC)
INDEX = "^GSPTSE"


class Clock(datetime):
    current = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.current.astimezone(tz)


@pytest.fixture(autouse=True)
def frozen(monkeypatch):
    for module in (psychology, cockpit, market_data):
        monkeypatch.setattr(module, "datetime", Clock)
    monkeypatch.setattr(Clock, "current", NOW)
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")


def candle(day, value):
    opening = datetime(day.year, day.month, day.day, 9, 30, tzinfo=EASTERN)
    return Candle(time=int(opening.timestamp()), open=value, high=value, low=value, close=value, volume=0)


def history():
    day = CLOSE.date()
    days = []
    while len(days) < 51:
        if day.weekday() < 5 and day != date(2026, 10, 12):
            days.append(day)
        day -= timedelta(days=1)
    rows = [candle(day, 100 + i) for i, day in enumerate(reversed(days))]
    return NativeBars(rows, {
        "symbol": INDEX, "currency": "CAD", "exchangeName": "TOR", "instrumentType": "INDEX",
        "dataGranularity": "1d", "exchangeTimezoneName": "America/Toronto",
        "regularMarketTime": int(CLOSE.timestamp()),
    }, retrieved_at=NOW.timestamp())


async def inputs(monkeypatch):
    quotes = [Quote(
        ticker=entry.symbol + ".TO", symbol=entry.symbol, name=entry.symbol, exchange="TOR",
        currency="CAD", previous_close=100, price=101, change=1, change_percent=1,
        day_high=101, day_low=100, volume=0, source="fixture", timestamp=NOW, delayed=True,
    ) for entry in TSX60]
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=quotes))
    snapshot = await cockpit.CockpitService().get_tsx60()
    monkeypatch.setattr(psychology.cockpit_service, "get_tsx60", AsyncMock(return_value=snapshot))
    bars = history()
    batch = AsyncMock(return_value={INDEX: bars})
    monkeypatch.setattr(market_data_service, "get_history_many_strict", batch)
    return snapshot, bars


async def request(monkeypatch, service):
    monkeypatch.setattr(discovery, "psychology_service", service)
    app = FastAPI()
    app.include_router(discovery.router, prefix="/api/v1/discovery")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        return await client.get("/api/v1/discovery/psychology")


@pytest.mark.asyncio
async def test_public_route_previous_close_open_breadth_one_fetch(monkeypatch):
    _, bars = await inputs(monkeypatch)
    bars.append(candle(NOW, 1))  # still forming, must not enter any component
    service = PsychologyService()
    response = await request(monkeypatch, service)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    payload = response.json()
    assert payload["index_session"] == "2026-12-24" and payload["breadth_session"] == "2026-12-29"
    assert not payload["stale"] and payload["stale_reason"] is None
    assert payload["change_50d"] == 50 and payload["change_20d"] == 15.38
    assert [item["score"] for item in payload["components"]] == [100, 100, 100, 82, 100]
    assert payload["score"] == 97.1
    assert (await request(monkeypatch, service)).json() == payload
    psychology.cockpit_service.get_tsx60.assert_awaited_once_with(wait_for_refresh=True)
    market_data_service.get_history_many_strict.assert_awaited_once_with(
        [INDEX], range_="1y", interval="1d", exact_symbols=True,
    )


@pytest.mark.asyncio
async def test_explicit_demo_no_provider_session_or_cross_mode_reuse(monkeypatch):
    monkeypatch.setattr(settings, "market_data_provider", "demo")
    monkeypatch.setattr(psychology, "cockpit_service", cockpit.CockpitService())
    service = PsychologyService()
    response = await request(monkeypatch, service)
    payload = response.json()
    assert response.status_code == 200 and payload["source"] == "DEMO"
    assert payload["index_session"] is None and payload["breadth_session"] is None
    assert len(payload["components"]) == 5
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    assert not service._fresh(monotonic()) and not service._usable_stale(monotonic())


@pytest.mark.asyncio
async def test_original_acquisition_time_survives_a_chart_cache_hit(monkeypatch):
    bars = history()
    chart = {
        "meta": dict(bars.meta, regularMarketTime=bars.market_time),
        "timestamp": [c.time for c in bars],
        "indicators": {"quote": [{k: [getattr(c, k) for c in bars]
                                   for k in ("open", "high", "low", "close", "volume")}]},
    }
    source = AsyncMock(return_value={"chart": {"result": [chart]}})
    monkeypatch.setattr(market_data.shared_http_client, "get_json", source)
    provider = market_data.YahooProvider()
    provider._chart_cache = AsyncStaleCache()
    Clock.current = CLOSE - timedelta(minutes=1)
    first = await provider.history(INDEX, "1y", "1d", normalize_symbol=False)
    Clock.current = CLOSE + timedelta(minutes=1)
    replay = await provider.history(INDEX, "1y", "1d", normalize_symbol=False)
    source.assert_awaited_once()
    assert replay.retrieved_at == first.retrieved_at == CLOSE.timestamp() - 60
    with pytest.raises(RuntimeError, match="close not yet observed"):
        psychology._closed_bars(replay, Clock.current, CLOSE, CLOSE.date())


@pytest.mark.parametrize(("checked", "end", "day"), [
    (CLOSE, CLOSE, 24),
    (datetime(2026, 12, 28, 16, tzinfo=UTC), CLOSE, 24),
    (NOW, CLOSE, 29),
    (datetime(2026, 12, 29, 21, tzinfo=UTC), datetime(2026, 12, 29, 21, tzinfo=UTC), 29),
])
def test_regular_and_early_close_holiday_and_open_session(checked, end, day):
    assert psychology._windows(checked) == (end, date(2026, 12, day))


def test_unreviewed_calendar_is_not_a_session():
    with pytest.raises(RuntimeError, match="Unknown TSX"):
        psychology._windows(NOW.replace(year=2028))


def test_long_history_checks_sma200_calendar_and_clock():
    bars = history()
    prior = datetime.fromtimestamp(bars[0].time, EASTERN)
    while len(bars) < 200:
        prior, _ = psychology._windows(prior - timedelta(seconds=1))
        bars.insert(0, candle(prior.date(), 90))
        prior = prior.replace(hour=9, minute=30)
    assert psychology._closed_bars(bars, NOW, CLOSE, NOW.date()) == bars
    bars[2].time -= 3600
    with pytest.raises(RuntimeError, match="session"):
        psychology._closed_bars(bars, NOW, CLOSE, NOW.date())


@pytest.mark.asyncio
async def test_closed_holiday_keeps_december_24_observation(monkeypatch):
    Clock.current = NOW.replace(day=28)
    snapshot, bars = await inputs(monkeypatch)
    for tile in snapshot.constituents:
        tile.timestamp = CLOSE
    snapshot.quality = psychology.market_observation(
        CLOSE, Clock.current, exchange="TSX", delayed=True, demo=False, fallback=False, currency="CAD",
    )
    snapshot.coverage.first_session = snapshot.coverage.last_session = "2026-12-24"
    bars.retrieved_at = Clock.current.timestamp()
    service = PsychologyService()
    current = await service.get_snapshot()
    assert current.index_session == current.breadth_session == CLOSE.date()
    assert current.generated_at == Clock.current
    Clock.current += timedelta(seconds=1800)
    assert not service._usable_stale(monotonic())


@pytest.mark.asyncio
@pytest.mark.parametrize("damage", [
    lambda rows: rows.meta.update(symbol="^OTHER"),
    lambda rows: rows.meta.update(currency="USD"),
    lambda rows: rows.meta.update(exchangeName="VAN"),
    lambda rows: rows.meta.update(instrumentType="ETF"),
    lambda rows: rows.meta.update(dataGranularity="1wk"),
    lambda rows: rows.meta.update(exchangeTimezoneName=None),
    lambda rows: setattr(rows, "retrieved_at", None),
    lambda rows: setattr(rows, "market_time", CLOSE.timestamp() - 1),
    lambda rows: setattr(rows, "market_time", NOW.timestamp() + 1),
    lambda rows: rows.pop(0),
    lambda rows: rows.append(rows[-1]),
    lambda rows: rows.reverse(),
    lambda rows: rows.append(candle(NOW + timedelta(days=1), 1)),
    lambda rows: rows.insert(0, candle(date(2026, 10, 1), 1)) or rows.pop(20),
    lambda rows: setattr(rows[-1], "close", float("nan")),
    lambda rows: setattr(rows[-20], "close", 0),
    lambda rows: setattr(rows[0], "close", -1),
    lambda rows: setattr(rows[-2], "close", float("inf")),
    lambda rows: rows.append(candle(NOW, 1).model_copy(update={"fallback": True})),
], ids=["index", "currency", "venue", "kind", "interval", "zone", "unknown-retrieval",
        "pre-close", "future-print", "50-only", "duplicate", "reversed", "future",
        "missing-day", "nan", "zero", "negative", "infinite", "fallback-on-open-bar"])
async def test_no_calculation_with_unproven_composite(monkeypatch, damage):
    _, bars = await inputs(monkeypatch)
    damage(bars)
    no_compute = Mock(side_effect=AssertionError)
    monkeypatch.setattr(market_data_service, "calculate_technicals", no_compute)
    service = PsychologyService()
    with pytest.raises(RuntimeError):
        await service.get_snapshot()
    assert service._cached is None
    no_compute.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize(("field", "value"), [
    ("coverage", None), ("quality", None), ("coverage.valid", 59), ("coverage.requested", 0),
    ("coverage.carried", 1), ("coverage.missing", 1), ("coverage.first_session", "2026-12-24"),
    ("quality.freshness", "unknown"), ("quality.freshness", "stale"), ("quality.fallback", True),
    ("quality.provenance", "demo"), ("quality.availability", "unavailable"),
    ("quality.as_of", None), ("quality.currency", "USD"), ("universe_source", ""),
    ("constituents.0.source", "demo-fallback"), ("constituents.0.carried", True),
    ("constituents.0.timestamp", NOW + timedelta(seconds=1)),
    ("constituents.0.timestamp", NOW - timedelta(minutes=40)),
    ("constituents.0.symbol", "UNKNOWN"), ("breadth.advancers", 0),
    ("breadth.advance_ratio", float("nan")), ("sectors", []),
    ("quality.checked_at", NOW.replace(tzinfo=None)),
    ("sectors.0.change_percent", float("inf")), ("sectors.0.carried", 1),
])
async def test_no_formula_with_unproven_breadth(monkeypatch, field, value):
    snapshot, _ = await inputs(monkeypatch)
    obj = snapshot
    *parts, leaf = field.split(".")
    for key in parts:
        obj = obj[int(key)] if key.isdigit() else getattr(obj, key)
    setattr(obj, leaf, value)
    no_compute = Mock(side_effect=AssertionError)
    monkeypatch.setattr(market_data_service, "calculate_technicals", no_compute)
    service = PsychologyService()
    with pytest.raises(RuntimeError):
        await service.get_snapshot()
    assert service._cached is None
    no_compute.assert_not_called()


@pytest.mark.asyncio
async def test_unverified_trend_is_cold_503_no_store(monkeypatch):
    await inputs(monkeypatch)
    monkeypatch.setattr(market_data_service, "calculate_technicals", lambda _: Technicals(trend="unknown"))
    service = PsychologyService()
    response = await request(monkeypatch, service)
    assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
    assert "score" not in response.json() and service._cached is None


@pytest.mark.asyncio
async def test_last_good_keeps_dates_and_age_then_expires_even_on_timeout(monkeypatch):
    _, bars = await inputs(monkeypatch)
    service = PsychologyService()
    original = await service.get_snapshot()
    service._cached_at -= 70
    old_time = service._cached_at
    bars[-1].fallback = True
    assert (await service.get_snapshot()).stale_reason == "refreshing"
    with pytest.raises(RuntimeError):
        await service._refresh_task
    marked = (await request(monkeypatch, service)).json()
    assert marked == {**original.model_dump(mode="json"), "stale": True, "stale_reason": "unavailable"}
    with pytest.raises(RuntimeError):
        await service._refresh_task
    assert service._cached_at == old_time and service._cached is original
    service._cached_at = monotonic() - service.stale_ttl_seconds
    service.cold_wait_seconds = .01
    event = asyncio.Event()
    monkeypatch.setattr(service, "_refresh", event.wait)
    response = await request(monkeypatch, service)
    assert response.status_code == 503 and "score" not in response.json()
    assert not service._refresh_task.done()
    event.set()
    await service._refresh_task


@pytest.mark.asyncio
async def test_simultaneous_cockpit_swr_and_psychology_share_one_shielded_refresh(monkeypatch):
    snapshot, _ = await inputs(monkeypatch)
    service = cockpit.CockpitService()
    monkeypatch.setattr(psychology, "cockpit_service", service)
    service._cached = snapshot
    service._cached_at = monotonic() - service.cache_ttl_seconds - 1
    started, release = asyncio.Event(), asyncio.Event()

    async def build(**kwargs):
        started.set()
        await release.wait()
        return snapshot.model_copy()

    refresh = AsyncMock(side_effect=build)
    monkeypatch.setattr(service, "_build_snapshot", refresh)
    ordinary = await asyncio.wait_for(service.get_tsx60(), 1)
    assert ordinary.quality.fallback and not snapshot.quality.fallback
    await asyncio.wait_for(started.wait(), 1)
    cancelled_reader = asyncio.create_task(service.get_tsx60(wait_for_refresh=True))
    await asyncio.sleep(0)
    cancelled_reader.cancel()
    with pytest.raises(asyncio.CancelledError):
        await cancelled_reader
    assert not service._tsx60_refresh_task.done()
    psychology_reader = PsychologyService()
    psychology_reader.cold_wait_seconds = .01
    with pytest.raises(RuntimeError, match="synchronisation"):
        await psychology_reader.get_snapshot()
    assert not psychology_reader._refresh_task.done()
    release.set()
    result = await asyncio.wait_for(psychology_reader._refresh_task, 1)
    assert not result.stale and (await psychology_reader.get_snapshot()) is result
    assert await service.get_tsx60() is service._cached
    refresh.assert_awaited_once()
    market_data_service.get_history_many_strict.assert_awaited_once()


@pytest.mark.asyncio
async def test_fresh_clock_never_crosses_close_as_current(monkeypatch):
    observation = NOW.replace(hour=20, minute=59, second=59)
    Clock.current = observation
    snapshot, _ = await inputs(monkeypatch)
    for tile in snapshot.constituents:
        tile.timestamp = observation
    snapshot.quality = psychology.market_observation(
        observation, observation, exchange="TSX", delayed=True, demo=False, fallback=False, currency="CAD",
    )
    service = PsychologyService()
    original = await service.get_snapshot()
    Clock.current = NOW.replace(hour=21)
    assert not service._fresh(monotonic())
    marked = await service.get_snapshot()
    assert marked.stale and marked.index_session == original.index_session
    with pytest.raises(RuntimeError):
        await service._refresh_task
