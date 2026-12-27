import asyncio

import pytest

from app.core.resilience import AsyncStaleCache, SharedHttpClient


def test_shared_http_client_never_reuses_a_pool_across_event_loops():
    client = SharedHttpClient()

    async def first_loop():
        await client.start()
        assert client._client is not None
        return client._client

    async def second_loop():
        await client.start()
        assert client._client is not None
        instance = client._client
        await client.close()
        return instance

    assert asyncio.run(first_loop()) is not asyncio.run(second_loop())


@pytest.mark.asyncio
async def test_single_flight_runs_loader_once():
    cache = AsyncStaleCache[str, int]()
    calls = 0

    async def loader() -> int:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.02)
        return 42

    results = await asyncio.gather(
        *[
            cache.get_or_load(
                "same",
                loader,
                fresh_seconds=10,
                stale_seconds=60,
            )
            for _ in range(20)
        ]
    )

    assert results == [42] * 20
    assert calls == 1


@pytest.mark.asyncio
async def test_stale_value_is_used_when_reload_fails():
    cache = AsyncStaleCache[str, int]()
    cache.store("quote", 7)

    async def loader() -> int:
        raise RuntimeError("temporary upstream failure")

    result = await cache.get_or_load(
        "quote",
        loader,
        fresh_seconds=0,
        stale_seconds=60,
    )

    assert result == 7

def test_stale_cache_rebinds_its_async_lock_across_event_loops():
    cache = AsyncStaleCache[str, int]()

    async def first_loop():
        return await cache.get_or_load(
            "first",
            lambda: asyncio.sleep(0, result=1),
            fresh_seconds=10,
            stale_seconds=60,
        )

    async def second_loop():
        return await cache.get_or_load(
            "second",
            lambda: asyncio.sleep(0, result=2),
            fresh_seconds=10,
            stale_seconds=60,
        )

    assert asyncio.run(first_loop()) == 1
    assert asyncio.run(second_loop()) == 2


@pytest.mark.asyncio
async def test_abandoned_loads_publish_once_with_bounded_capacity_and_original_age(monkeypatch):
    from app.core import resilience

    now = 100.0
    monkeypatch.setattr(resilience, "monotonic", lambda: now)
    cache = AsyncStaleCache[str, int](max_entries=2)
    for key in ("a", "b", "c"):
        started, release = asyncio.Event(), asyncio.Event()

        async def load():
            started.set()
            await release.wait()
            return 42

        caller = asyncio.create_task(
            cache.get_or_load(key, load, fresh_seconds=5, stale_seconds=60)
        )
        await started.wait()
        worker = cache._inflight[key]
        caller.cancel()
        with pytest.raises(asyncio.CancelledError):
            await caller
        assert not worker.cancelled()
        release.set()
        await worker
        await asyncio.sleep(0)
        assert not cache._inflight
        now += 1

    assert set(cache._entries) == {"b", "c"}
    assert cache.peek("c", max_age_seconds=5) == 42
    now += 61
    assert await cache.get_or_load(
        "c", lambda: asyncio.sleep(0, result=43), fresh_seconds=5, stale_seconds=60
    ) == 43


@pytest.mark.asyncio
async def test_abandoned_error_is_observed_and_does_not_poison_next_call():
    cache = AsyncStaleCache[str, int]()
    started, release = asyncio.Event(), asyncio.Event()
    finished = asyncio.Event()

    async def fail():
        started.set()
        await release.wait()
        raise RuntimeError("late provider failure")

    caller = asyncio.create_task(
        cache.get_or_load("x", fail, fresh_seconds=5, stale_seconds=60)
    )
    await started.wait()
    caller.cancel()
    with pytest.raises(asyncio.CancelledError):
        await caller
    cache._inflight["x"].add_done_callback(lambda _: finished.set())
    release.set()
    await asyncio.wait_for(finished.wait(), timeout=2)
    assert not cache._inflight and cache.peek("x") is None
    assert await cache.get_or_load(
        "x", lambda: asyncio.sleep(0, result=9), fresh_seconds=5, stale_seconds=60
    ) == 9


@pytest.mark.asyncio
async def test_cancelled_waiter_preserves_other_waiter_and_newer_cache_write():
    cache = AsyncStaleCache[str, int]()
    started, release = asyncio.Event(), asyncio.Event()
    calls = 0

    async def load():
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()
        return 42

    def join():
        return asyncio.create_task(
            cache.get_or_load("x", load, fresh_seconds=5, stale_seconds=60)
        )

    first = join()
    await started.wait()
    second = join()
    await asyncio.sleep(0)
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first
    cache.store("x", 99)
    release.set()
    assert await second == 42
    assert calls == 1 and not cache._inflight
    assert cache.peek("x") == 99


@pytest.mark.asyncio
async def test_cancelled_loader_clears_flight_and_preserves_previous_entry():
    cache = AsyncStaleCache[str, int]()
    cache.store("x", 2, age_seconds=8)

    async def load():
        raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        await cache.get_or_load("x", load, fresh_seconds=5, stale_seconds=60)
    assert not cache._inflight
    assert cache.peek("x", max_age_seconds=5) is None
    assert cache.peek("x", max_age_seconds=60) == 2


@pytest.mark.asyncio
async def test_cancelled_waiter_does_not_rejuvenate_remote_fallback():
    from app.core.resilience import RemoteCacheEntry

    class Remote:
        async def read(self, key):
            return RemoteCacheEntry(value=7, age_seconds=45)

        async def write(self, key, value, *, ttl_seconds):
            pytest.fail("a stale fallback must not be republished")

    cache = AsyncStaleCache[str, int](remote_backend=Remote())
    started, release = asyncio.Event(), asyncio.Event()

    async def fail():
        started.set()
        await release.wait()
        raise RuntimeError("unavailable")

    caller = asyncio.create_task(
        cache.get_or_load("x", fail, fresh_seconds=5, stale_seconds=60)
    )
    await started.wait()
    worker = cache._inflight["x"]
    caller.cancel()
    with pytest.raises(asyncio.CancelledError):
        await caller
    release.set()
    await worker
    await asyncio.sleep(0)
    assert not cache._inflight
    assert cache.peek("x", max_age_seconds=30) is None
    assert cache.peek("x", max_age_seconds=60) == 7
