import asyncio
import gc
import weakref

import httpx
import pytest

from app.services.sec_edgar import SECEdgarFinancialsProvider


@pytest.mark.asyncio
async def test_heavy_responses_are_released_and_cache_only_keeps_periods(monkeypatch):
    provider = SECEdgarFinancialsProvider()
    provider.max_results = 2
    alive = []
    calls = []

    class Payload(dict):
        pass

    async def resolve(symbol, *_):
        return symbol, "Test issuer"

    async def load(cik):
        calls.append(cik)
        await asyncio.sleep(0)
        payload = Payload(cik=cik, unused=bytearray(256_000))
        alive.append(weakref.ref(payload))
        return payload

    monkeypatch.setattr(provider, "resolve_cik", resolve)
    monkeypatch.setattr(provider, "_company_facts", load)
    monkeypatch.setattr(provider, "_periods", lambda data, cik, period: [period])
    a, b, *_ = await asyncio.gather(*(provider.get_financials(s) for s in ("1","1","2","3")))
    assert calls == ["1", "2", "3"]
    assert a.annual == b.annual == ["annual"]
    a.annual.clear()
    assert b.annual == ["annual"]
    assert list(provider._results) == ["2", "3"]
    gc.collect()
    assert all(ref() is None for ref in alive)


@pytest.mark.asyncio
async def test_issuer_mismatch_is_never_cached_and_recovery_remains_possible(monkeypatch):
    provider = SECEdgarFinancialsProvider()
    async def resolve(*_):
        return "0000000001", "Test issuer"

    attempts = []
    def respond(request):
        attempts.append(request.url.path)
        return httpx.Response(200, json={"cik": 2 if len(attempts) == 1 else 1, "facts": {}})

    client = httpx.AsyncClient
    monkeypatch.setattr(provider, "resolve_cik", resolve)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(respond), **kwargs))
    with pytest.raises(ValueError, match="CIK mismatch"):
        await provider.get_financials("US:EXAMPLE")
    assert not provider._results
    assert await provider.get_financials("US:EXAMPLE") is None
    assert len(attempts) == 2


@pytest.mark.asyncio
async def test_only_one_company_facts_document_can_load_even_for_different_tickers(monkeypatch):
    provider = SECEdgarFinancialsProvider()
    current = peak = 0

    async def resolve(ticker, *_):
        return ticker, ticker

    async def load(_):
        nonlocal current, peak
        current += 1
        peak = max(peak, current)
        await asyncio.sleep(0.001)
        current -= 1
        return {"facts": {}}

    monkeypatch.setattr(provider, "resolve_cik", resolve)
    monkeypatch.setattr(provider, "_company_facts", load)
    await asyncio.gather(*(provider.get_financials(str(i)) for i in range(18)))
    assert peak == 1
