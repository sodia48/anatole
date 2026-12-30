"""Synthetic input quality and public API contracts. No provider or startup jobs."""
import asyncio
import logging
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


async def mock_breadth(monkeypatch, count=60):
    quotes = [Quote(
        ticker=entry.symbol + ".TO", symbol=entry.symbol, name=entry.symbol, exchange="TOR",
        currency="CAD", previous_close=100, price=101, change=1, change_percent=1,
        day_high=101, day_low=100, volume=0, source="fixture", timestamp=NOW, delayed=True,
    ) for entry in TSX60[:count]]
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=quotes))
    snapshot = await cockpit.CockpitService().get_tsx60()
    monkeypatch.setattr(psychology.cockpit_service, "get_tsx60", AsyncMock(return_value=snapshot))
    return snapshot


async def inputs(monkeypatch):
    snapshot = await mock_breadth(monkeypatch)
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
    chart = chart_fixture()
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


# The exact and normalized readers must meet at the same raw cache entry.
LEGACY = (INDEX, "1y", "1d")
EVIDENCE = (*LEGACY, "evidence-v1")


def chart_fixture():
    bars = history()
    return {
        "meta": dict(bars.meta, regularMarketTime=bars.market_time),
        "timestamp": [c.time for c in bars],
        "indicators": {"quote": [{k: [getattr(c, k) for c in bars]
                                   for k in ("open", "high", "low", "close", "volume")}]},
    }


def mock_chart(monkeypatch, *, remote=None):
    cache = AsyncStaleCache(remote_backend=remote)
    monkeypatch.setattr(market_data_service.yahoo, "_chart_cache", cache)
    source = AsyncMock(return_value={"chart": {"result": [chart_fixture()]}})
    monkeypatch.setattr(market_data.shared_http_client, "get_json", source)
    monkeypatch.setenv("HISTORY_DAILY_TTL_SECONDS", "300")
    monkeypatch.setenv("HISTORY_DAILY_STALE_SECONDS", "86400")
    return cache, source


@pytest.mark.asyncio
async def test_fresh_legacy_envelope_isolated_and_shared_with_terminal(monkeypatch):
    await mock_breadth(monkeypatch)
    cache, source = mock_chart(monkeypatch)
    old = chart_fixture()
    cache.store(LEGACY, old)
    # Same normalized strict reader and concurrency used by Terminal.
    terminal, response = await asyncio.gather(
        market_data_service.get_history_many_strict([INDEX], range_="1y", interval="1d", concurrency=8),
        request(monkeypatch, PsychologyService()),
    )
    assert len(terminal[INDEX]) == 51 and terminal[INDEX][-1].volume == 0
    assert response.status_code == 200 and response.json()["score"] == 97.1
    assert cache.peek(LEGACY) is old and "_retrieved_at" not in old
    assert cache.peek(EVIDENCE)["_retrieved_at"] == NOW.timestamp()
    Clock.current += timedelta(seconds=20)
    replay = await market_data_service.yahoo.history(*LEGACY, normalize_symbol=False)
    assert replay.retrieved_at == NOW.timestamp()
    source.assert_awaited_once()
    # The internal version must not leak into the upstream query or migrate other charts.
    assert source.await_args.args[0].endswith("/" + INDEX)
    assert source.await_args.kwargs["params"]["interval"] == "1d"
    for key in [(INDEX, "6mo", "1d"), (INDEX, "1y", "1wk"), ("RY.TO", "1y", "1d")]:
        cache.store(key, old)
        assert await market_data_service.yahoo.chart(*key, normalize_symbol=False) is old
    source.assert_awaited_once()


@pytest.mark.asyncio
async def test_preclose_daily_cache_waits_for_provider_close_without_forcing_refresh(monkeypatch):
    from copy import deepcopy

    from app.core import resilience

    close = NOW.replace(hour=21)  # 16:00 in Toronto on 29 December.
    acquired = close - timedelta(seconds=1)
    tick = 1000
    monkeypatch.setattr(resilience, "monotonic", lambda: tick)
    snapshot = await mock_breadth(monkeypatch)
    cache, source = mock_chart(monkeypatch)
    chart = source.return_value["chart"]["result"][0]
    today = candle(close.date(), 151)
    chart["timestamp"].append(today.time)
    for key, values in chart["indicators"]["quote"][0].items():
        values.append(getattr(today, key))
    chart["meta"]["regularMarketTime"] = int(acquired.timestamp())
    Clock.current = acquired
    terminal = await market_data_service.get_history_many_strict([INDEX], range_="1y", interval="1d")
    assert terminal[INDEX][-1].time == today.time
    original = cache.peek(EVIDENCE)
    assert original["_retrieved_at"] == acquired.timestamp()
    source.assert_awaited_once()

    service = PsychologyService()
    for age in (2, 300, 301):
        tick = 1000 + age
        Clock.current = acquired + timedelta(seconds=age)
        response = await request(monkeypatch, service)
        assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
        assert set(response.json()) == {"detail"} and service._cached is None
        if age <= 300:
            assert cache.peek(EVIDENCE) is original
            source.assert_awaited_once()
    # A natural reload after TTL is insufficient if the feed still lags.
    assert service._rejections == {"index_session": 3}
    assert source.await_count == 2
    assert cache.peek(EVIDENCE)["_retrieved_at"] == Clock.current.timestamp()
    assert cache.peek(EVIDENCE)["meta"]["regularMarketTime"] == int(acquired.timestamp())

    # Only the next normal load with an attested close can publish the new session.
    source.return_value = deepcopy(source.return_value)
    source.return_value["chart"]["result"][0]["meta"]["regularMarketTime"] = int(close.timestamp())
    tick += 301
    Clock.current += timedelta(seconds=301)
    for tile in snapshot.constituents:
        tile.timestamp = close
    snapshot.quality = psychology.market_observation(
        close, Clock.current, exchange="TSX", delayed=True, demo=False, fallback=False, currency="CAD",
    )
    response = await request(monkeypatch, service)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    assert response.json()["index_session"] == response.json()["breadth_session"] == "2026-12-29"
    assert source.await_count == 3 and original["_retrieved_at"] == acquired.timestamp()


@pytest.mark.asyncio
async def test_remote_envelope_age_and_failed_refresh_preserve_origin(monkeypatch):
    from app.core import resilience

    await mock_breadth(monkeypatch)
    origin = (NOW - timedelta(seconds=299)).timestamp()
    chart = dict(chart_fixture(), _retrieved_at=origin)
    remote = Mock(spec=["read", "write"])
    remote.read = AsyncMock(return_value=resilience.RemoteCacheEntry(value=chart, age_seconds=299))
    remote.write = AsyncMock()
    cache, source = mock_chart(monkeypatch, remote=remote)
    source.side_effect = RuntimeError("Synthetic failure")
    tick = 1000
    monkeypatch.setattr(resilience, "monotonic", lambda: tick)
    first = await market_data_service.yahoo.history(*LEGACY, normalize_symbol=False)
    remote.read.assert_awaited_once_with(EVIDENCE)
    assert first.retrieved_at == origin and not first[-1].fallback
    tick += 1
    assert (await request(monkeypatch, PsychologyService())).status_code == 200
    source.assert_not_awaited()
    # No backend reply at 301s. A stale local copy cannot authorize a new score.
    remote.read.return_value = None
    tick += 1
    service = PsychologyService()
    response = await request(monkeypatch, service)
    assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
    assert service._rejections == {"index_fallback": 1}
    source.assert_awaited_once()
    assert cache.peek(EVIDENCE) == chart and chart["_retrieved_at"] == origin and "_fallback" not in chart
    assert cache.peek(EVIDENCE, max_age_seconds=300) is None
    tick += 86400
    with pytest.raises(RuntimeError, match="Synthetic failure"):
        await market_data_service.yahoo.history(*LEGACY, normalize_symbol=False)
    remote.write.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("case,reason", [
    ("provider", "index_input"), ("wrong_symbol", "index_input"), ("missing", "index_provenance"),
    ("wrong_exchange", "index_identity"),
    ("before_close", "index_session"), ("volume", "history_short"), ("gap", "history_gap"),
    ("partial", "breadth_coverage"), ("fallback", "breadth_fallback"), ("mixed", "breadth_session"),
    ("unknown_source", "breadth_provenance"), ("invalid", "components"),
    ("cockpit", "breadth_input"),
])
async def test_reject_once_per_refresh_no_raw_error(monkeypatch, caplog, case, reason):
    caplog.set_level(logging.INFO, logger="app.services.market_data")
    snapshot = await mock_breadth(monkeypatch, 59 if case == "partial" else 60)
    cache, source = mock_chart(monkeypatch)
    data = source.return_value["chart"]["result"][0]
    marker = "UNTRUSTED_FIXTURE_BODY"
    cache.store(LEGACY, chart_fixture(), age_seconds=301)
    if case == "provider":
        source.side_effect = RuntimeError(marker)
    elif case == "missing":
        cache.store(EVIDENCE, data)
    elif case == "wrong_symbol":
        data["meta"]["symbol"] = marker
    elif case == "wrong_exchange":
        data["meta"]["exchangeName"] = marker
    elif case == "before_close":
        data["meta"]["regularMarketTime"] -= 1
    elif case == "volume":
        data["indicators"]["quote"][0]["volume"][-1] = None
    elif case == "gap":
        # Still 51 complete rows, but not 51 consecutive sessions.
        day, _ = psychology._windows(datetime.fromtimestamp(data["timestamp"][0], UTC) - timedelta(seconds=1))
        data["timestamp"].insert(0, candle(day.date(), 99).time)
        row = data["indicators"]["quote"][0]
        for column in row.values():
            column.insert(0, column[0])
        row["volume"][20] = None
    elif case == "partial":
        assert snapshot.coverage.requested == 60 and snapshot.coverage.valid == 59
    elif case == "fallback":
        snapshot.quality.fallback = True
    elif case == "mixed":
        snapshot.coverage.first_session = "2026-12-24"
    elif case == "unknown_source":
        snapshot.quality.provenance = "unknown"
    elif case == "invalid":
        snapshot.sectors = []
    elif case == "cockpit":
        failed = cockpit.CockpitService()
        monkeypatch.setattr(failed, "_build_snapshot", AsyncMock(side_effect=RuntimeError(marker)))
        monkeypatch.setattr(psychology, "cockpit_service", failed)
    service = PsychologyService()
    no_compute = Mock(side_effect=AssertionError)
    monkeypatch.setattr(market_data_service, "calculate_technicals", no_compute)
    responses = await asyncio.gather(request(monkeypatch, service), request(monkeypatch, service))
    for response in responses:
        assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
        assert set(response.json()) == {"detail"} and marker not in response.text and reason not in response.text
    assert service._cached is None
    no_compute.assert_not_called()
    assert marker not in caplog.text
    assert cache.peek(LEGACY) is not None and "_retrieved_at" not in cache.peek(LEGACY)
    assert service._rejections == {reason: 1}
    assert caplog.messages.count(f"psychology_refresh_rejected reason={reason} total=1") == 1
    assert source.await_count == (0 if case == "missing" else 1)

    if case == "wrong_symbol":
        assert "composite_daily_unavailable reason=identity" in caplog.messages
    if case in {"gap", "volume"}:
        kept = 51 if case == "gap" else 50
        assert f"composite_daily_rows retained={kept} dropped=1" in caplog.messages


@pytest.mark.asyncio
async def test_quote_failure_diagnostics_immediate_and_late(monkeypatch, caplog):
    mock_chart(monkeypatch)
    service = PsychologyService()
    monkeypatch.setattr(psychology, "cockpit_service", cockpit.CockpitService())
    marker = "UNTRUSTED_QUOTE_BODY"
    quotes = market_data.session_quote_service
    monkeypatch.setattr(quotes, "get_quote", AsyncMock(side_effect=RuntimeError(marker)))
    response = await request(monkeypatch, service)
    assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
    assert service._rejections == {"breadth_input": 1}
    assert marker not in caplog.text and marker not in response.text
    assert caplog.messages.count("session_quote_unavailable count=60") == 1

    release, consumed = asyncio.Event(), asyncio.Event()
    consume = quotes._consume_background_quote

    async def late(_):
        await release.wait()
        raise RuntimeError(marker)

    def observe(task):
        consume(task)
        consumed.set()

    monkeypatch.setattr(quotes, "get_quote", late)
    monkeypatch.setattr(quotes, "_consume_background_quote", observe)
    assert await quotes.get_quotes(["RY"], deadline_seconds=0.01) == []
    release.set()
    await asyncio.wait_for(consumed.wait(), 1)
    assert "session_quote_background_unavailable" in caplog.messages and marker not in caplog.text


@pytest.mark.asyncio
@pytest.mark.parametrize("age", [1799, 1800, 1801])
async def test_rejection_never_renews_original_snapshot(monkeypatch, age):
    _, bars = await inputs(monkeypatch)
    service = PsychologyService()
    original = await service.get_snapshot()
    bars.retrieved_at = None
    Clock.current += timedelta(seconds=age)
    # Even a recent insertion must not mask the age of the original calculation.
    service._cached_at -= 46
    response = await request(monkeypatch, service)
    assert response.headers["cache-control"] == "no-store"
    if age < 1800:
        assert response.status_code == 200 and response.json()["stale"]
        assert response.json()["generated_at"] == original.model_dump(mode="json")["generated_at"]
    else:
        assert response.status_code == 503 and "score" not in response.json()
    with pytest.raises(RuntimeError):
        await service._refresh_task
    assert service._cached is original and service._rejections == {"index_provenance": 1}


@pytest.mark.asyncio
@pytest.mark.parametrize("field", [
    "symbol", "instrumentType", "dataGranularity", "currency", "exchangeTimezoneName", "exchangeName",
])
@pytest.mark.parametrize("state", ["missing", "mismatch"])
async def test_bounded_identity_detail(monkeypatch, caplog, field, state):
    _, bars = await inputs(monkeypatch)
    marker = "UNTRUSTED_META\nFORGED_LOG"
    bars.meta[marker] = marker
    bars.meta["exchangeName"] = marker  # only first failure should be reported
    bars.meta[field] = None if state == "missing" else marker
    service = PsychologyService()
    replies = await asyncio.gather(request(monkeypatch, service), request(monkeypatch, service))
    for response in replies:
        assert response.status_code == 503 and response.headers["cache-control"] == "no-store"
        assert set(response.json()) == {"detail"} and "UNTRUSTED" not in response.text
        assert "field=" not in response.text and "index_identity" not in response.text
    assert service._rejections == {"index_identity": 1} and service._cached is None
    assert caplog.messages.count("psychology_refresh_rejected reason=index_identity total=1") == 1
    assert "UNTRUSTED" not in caplog.text and "FORGED_LOG" not in caplog.text
    details = [m for m in caplog.messages if m.startswith("psychology_index_identity ")]
    assert details == [f"psychology_index_identity field={field} state={state}"]


@pytest.mark.parametrize("venue", ["TOR", " tsx ", "Toronto Stock Exchange"])
def test_accepted_identity_is_quiet(caplog, venue):
    bars = history()
    bars.meta["exchangeName"] = venue
    assert psychology._closed_bars(bars, NOW, CLOSE, NOW.date()) == bars
    assert "psychology_index_identity" not in caplog.text
