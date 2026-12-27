"""The basket dividend and the sector move have different denominators."""
from datetime import UTC, datetime
from math import fsum

import pytest

from app.schemas.stocks import Quote
from app.services.cockpit import CockpitConstituent, CockpitService
from app.services.market_data import market_data_service
from app.services.session_quotes import SessionQuoteService, quote_trace


def quote(symbol, change, day=24):
    return Quote(ticker=symbol + ".TO", symbol=symbol, name=symbol, exchange="TSX",
                 currency="CAD", price=100 + change, previous_close=100, change=change,
                 change_percent=change, day_high=105, day_low=95, volume=5,
                 timestamp=datetime(2026, 12, day, 18, tzinfo=UTC), source="fixture", delayed=True)


async def basket(patch, rows, previous=None):
    calls = []
    async def quotes(symbols, **kwargs):
        calls.append(symbols)
        quote_trace.get().completed = len(symbols)
        return [quote(symbol, value) for symbol, _, _, value in rows if value is not None]

    patch.setattr(market_data_service, "get_quotes", quotes)
    result = await CockpitService()._build_snapshot(
        constituents=[CockpitConstituent(s, s, group, weight) for s, group, weight, _ in rows],
        universe="S&P/TSX Composite", universe_source="XIC (fixture)", universe_as_of="2026-12-24",
        previous=previous, refresh_after_seconds=90, quote_deadline_seconds=1)
    assert len(calls) == 1
    assert all(row.currency == "CAD" for row in result.constituents)
    return result


@pytest.mark.parametrize("total", [80, 100, 99.917])
async def test_basket_exact_denominator(monkeypatch, total):
    result = await basket(monkeypatch, [
        ("A", "Financials", 33.2, .60), ("B", "Consumer Staples", 3.3, .87),
        ("C", "Energy", total - 36.5, -.23), ("D", "Energy", 20, None),
        ("E", "Industrials", 0, -2), ("BIP.UN", "Materials", None, 2)])
    sectors = {s.sector:s for s in result.sectors}
    assert sectors["Financials"].contribution_pp == pytest.approx(33.2 * .6 / total)
    assert sectors["Consumer Staples"].contribution_pp == pytest.approx(3.3 * .87 / total)
    assert sectors["Energy"].contribution_pp < 0
    assert sectors["Industrials"].contribution_pp is sectors["Materials"].contribution_pp is None
    assert fsum(s.contribution_pp for s in result.sectors if s.contribution_pp is not None) == result.weighted_change_percent
    c = result.coverage
    assert (c.completed,c.valid,c.missing,c.zero_weights,c.unknown_weights) == (6,5,1,1,1)
    assert c.first_session == c.last_session == "2026-12-24" and c.carried == 0
    assert any(t.symbol == "BIP.UN" and t.weight_status == "unknown" for t in result.constituents)


async def test_previous_session_and_subset(monkeypatch):
    old = await basket(monkeypatch, [("A", "Financials", 75, 2)])
    old.constituents[0].timestamp = datetime(2026, 12, 23, 21, tzinfo=UTC)
    result = await basket(monkeypatch, [("A","Financials",75,None),("B","Energy",25,-.4)], old)
    assert result.weighted_change_percent == pytest.approx(1.4)
    assert [s.contribution_pp for s in result.sectors] == [1.5, -.1]
    c = result.coverage
    assert c.first_session < c.last_session and c.carried == 1
    assert c.latest_weight == 25 and c.latest_change_percent == -.4
    assert (c.requested,c.completed,c.valid,c.missing) == (2,2,1,0)


async def test_precision_missing_and_zero(monkeypatch):
    result = await basket(monkeypatch, [("A","Financials",.00314,0),("B","Financials",.00419,1.222223),
                                       ("C","Energy",1,0),("D","Utilities",3,float("nan"))])
    assert result.sectors[0].contribution_pp == 0 and result.coverage.missing == 1
    assert result.sectors[1].contribution_pp == pytest.approx(.00419*1.222223/1.00733)
    empty = await basket(monkeypatch, [("A","Financials",None,.5),("B","Energy",0,-1)])
    assert empty.coverage.method == "unweighted" and not empty.coverage.used_weight
    assert all(s.contribution_pp is None for s in empty.sectors)


async def test_completed_is_not_valid(monkeypatch):
    service = SessionQuoteService()
    async def read(ticker):
        if ticker == "B":
            raise ValueError("unavailable")
        return quote(ticker, 1)
    monkeypatch.setattr(service, "get_quote", read)
    monkeypatch.setattr(market_data_service, "get_quotes", service.get_quotes)
    snapshot = await CockpitService()._build_snapshot(
        constituents=[CockpitConstituent(s, s, "Energy", 25) for s in ("A", "A", "B")],
        universe="TSX", universe_source="fixture", universe_as_of="2026-12-24",
        previous=None, refresh_after_seconds=90, quote_deadline_seconds=1)
    c = snapshot.coverage
    assert (c.requested, c.completed, c.valid, c.missing) == (2, 2, 1, 1)
    assert quote_trace.get() is None

async def test_composite_distinguishes_zero_from_missing_without_dropping_a_real_symbol(monkeypatch):
    from app.services.tsx_composite_universe import CompositeConstituent, tsx_composite_universe_service

    async def holdings():
        return [CompositeConstituent("BIP.UN", "Fixture", "Energy", 0.0),
                CompositeConstituent("OTHER", "Fixture", "Other", None),
                CompositeConstituent("TINY", "Fixture", "Other", 0.0017)]
    monkeypatch.setattr(tsx_composite_universe_service, "get_constituents", holdings)
    constituents = await CockpitService()._composite_constituents()
    assert [(x.symbol, x.weight) for x in constituents] == [("BIP.UN", 0.0), ("OTHER", None), ("TINY", 0.0017)]


async def test_fresh_cache_of_last_close_vs_fallback_on_failure(monkeypatch):
    from app.core.resilience import AsyncStaleCache
    from app.services.session_quotes import QuoteTrace

    service = SessionQuoteService()
    service._cache = AsyncStaleCache(max_entries=2)
    close = quote("A", 2)
    key = service.normalize_ticker("A")
    calls = []

    async def fail(symbol):
        calls.append(symbol)
        raise ValueError("offline")

    monkeypatch.setattr(service, "_load_quote", fail)
    recorder = QuoteTrace()
    token = quote_trace.set(recorder)
    try:
        service._cache.store(key, close)
        result = await service.get_quote("A")
        assert result.model_dump(exclude={"quality"}) == close.model_dump(exclude={"quality"})
        assert service._cache.peek(key) is close
        assert result.quality.as_of == close.timestamp
        assert result.quality.fallback is bool(calls)
        assert not recorder.carried and not calls
        service._cache.store(key, close, age_seconds=120)
        result = await service.get_quote("A")
        assert result.model_dump(exclude={"quality"}) == close.model_dump(exclude={"quality"})
        assert service._cache.peek(key) is close
        assert result.quality.as_of == close.timestamp
        assert result.quality.fallback is bool(calls)
        assert recorder.carried == {"A"} and calls == ["A"]
        assert close.timestamp.date().isoformat() == "2026-12-24"
    finally:
        quote_trace.reset(token)


async def test_join_at_completion_does_not_label_a_fresh_quote_as_carried(monkeypatch):
    import asyncio
    from app.core.resilience import AsyncStaleCache
    from app.services.session_quotes import QuoteTrace

    service = SessionQuoteService()
    service._cache = AsyncStaleCache(max_entries=2)
    completed = asyncio.Event()
    calls = []
    close = quote("A", 2)

    async def load(symbol):
        calls.append(symbol)
        # The other reader becomes runnable just before the cache callback.
        completed.set()
        return close

    async def second_reader():
        await completed.wait()
        trace = QuoteTrace()
        token = quote_trace.set(trace)
        try:
            return await service.get_quote("A"), trace
        finally:
            quote_trace.reset(token)

    monkeypatch.setattr(service, "_load_quote", load)
    first, (second, trace) = await asyncio.wait_for(
        asyncio.gather(service.get_quote("A"), second_reader()), timeout=2
    )
    for reader in (first, second):
        assert reader.model_dump(exclude={"quality"}) == close.model_dump(exclude={"quality"})
        assert reader.quality.as_of == close.timestamp
        assert not reader.quality.fallback
    assert calls == ["A"]
    assert not trace.carried
    assert service._cache.peek(service.normalize_ticker("A")) is close
