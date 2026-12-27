from __future__ import annotations

import asyncio
import logging
import os
import random
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from functools import partial
from time import monotonic
from typing import Any, Awaitable, Callable, Generic, Hashable, Protocol, TypeVar
from urllib.parse import urlsplit

import httpx

from app.core.telemetry import performance_monitor

logger = logging.getLogger(__name__)

T = TypeVar("T")
K = TypeVar("K", bound=Hashable)

_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
_RETRYABLE_ERRORS = (
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.PoolTimeout,
    httpx.ReadError,
    httpx.ReadTimeout,
    httpx.RemoteProtocolError,
    httpx.WriteError,
    httpx.WriteTimeout,
)


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    try:
        return max(minimum, int(os.getenv(name, str(default))))
    except (TypeError, ValueError):
        return default


def _env_float(name: str, default: float, minimum: float = 0.0) -> float:
    try:
        return max(minimum, float(os.getenv(name, str(default))))
    except (TypeError, ValueError):
        return default


@dataclass(slots=True)
class HttpMetrics:
    requests: int = 0
    retries: int = 0
    failures: int = 0
    active: int = 0
    peak_active: int = 0
    last_error: str | None = None

    def as_dict(self) -> dict[str, int | str | None]:
        return {
            "requests": self.requests,
            "retries": self.retries,
            "failures": self.failures,
            "active": self.active,
            "peak_active": self.peak_active,
            "last_error": self.last_error,
        }


class SharedHttpClient:
    """Client HTTP partagé par tout le processus FastAPI.

    Il évite de recréer des pools TCP/TLS, borne la pression sur les sources
    publiques et applique des retries uniquement aux erreurs temporaires.
    """

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None
        self._start_lock: asyncio.Lock | None = None
        self._semaphore: asyncio.Semaphore | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self.metrics = HttpMetrics()

    @property
    def started(self) -> bool:
        return self._client is not None and not self._client.is_closed

    async def start(self) -> None:
        current_loop = asyncio.get_running_loop()
        if self.started and self._loop is current_loop:
            return

        # Test clients and reloaders can replace their event loop while this
        # process-level service remains alive. A pool must never cross loops.
        if self._loop is not None and self._loop is not current_loop:
            self._client = None
            self._semaphore = None
            self._start_lock = None
            self._loop = None

        if self._start_lock is None:
            self._start_lock = asyncio.Lock()

        async with self._start_lock:
            if self.started and self._loop is current_loop:
                return

            max_concurrency = _env_int("UPSTREAM_MAX_CONCURRENCY", 12)
            max_connections = _env_int("UPSTREAM_MAX_CONNECTIONS", 12)
            max_keepalive = min(
                max_connections,
                _env_int("UPSTREAM_MAX_KEEPALIVE", 6),
            )

            timeout = httpx.Timeout(
                connect=_env_float("UPSTREAM_CONNECT_TIMEOUT_SECONDS", 4.0),
                read=_env_float("UPSTREAM_READ_TIMEOUT_SECONDS", 8.0),
                write=_env_float("UPSTREAM_WRITE_TIMEOUT_SECONDS", 5.0),
                pool=_env_float("UPSTREAM_POOL_TIMEOUT_SECONDS", 3.0),
            )
            limits = httpx.Limits(
                max_connections=max_connections,
                max_keepalive_connections=max_keepalive,
                keepalive_expiry=_env_float(
                    "UPSTREAM_KEEPALIVE_EXPIRY_SECONDS",
                    30.0,
                ),
            )

            self._semaphore = asyncio.Semaphore(max_concurrency)
            self._loop = current_loop
            self._client = httpx.AsyncClient(
                timeout=timeout,
                limits=limits,
                follow_redirects=True,
                trust_env=False,
                headers={
                    "Accept": "application/json,text/plain;q=0.9,*/*;q=0.5",
                    "Accept-Encoding": "gzip, deflate",
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 Anatole/1.0"
                    ),
                },
            )

    async def close(self) -> None:
        client = self._client
        owner_loop = self._loop
        self._client = None
        self._semaphore = None
        self._start_lock = None
        self._loop = None
        if client is not None and not client.is_closed and owner_loop is asyncio.get_running_loop():
            await client.aclose()

    @staticmethod
    def _retry_after(response: httpx.Response) -> float | None:
        value = response.headers.get("Retry-After")
        if not value:
            return None

        try:
            return max(0.0, min(float(value), 10.0))
        except ValueError:
            pass

        try:
            retry_at = parsedate_to_datetime(value)
            delay = retry_at.timestamp() - __import__("time").time()
            return max(0.0, min(delay, 10.0))
        except (TypeError, ValueError, OverflowError):
            return None

    @staticmethod
    def _backoff(attempt: int) -> float:
        base = min(0.35 * (2 ** attempt), 3.0)
        return base + random.uniform(0.0, 0.18)

    async def request(
        self,
        method: str,
        url: str,
        *,
        attempts: int | None = None,
        **kwargs: Any,
    ) -> httpx.Response:
        await self.start()
        assert self._client is not None
        assert self._semaphore is not None

        max_attempts = max(
            1,
            attempts
            or _env_int("UPSTREAM_REQUEST_ATTEMPTS", 2),
        )
        last_error: Exception | None = None

        provider_name = urlsplit(url).netloc.lower() or "unknown"
        for attempt in range(max_attempts):
            self.metrics.requests += 1
            attempt_started = monotonic()
            try:
                async with self._semaphore:
                    self.metrics.active += 1
                    self.metrics.peak_active = max(
                        self.metrics.peak_active,
                        self.metrics.active,
                    )
                    try:
                        response = await self._client.request(
                            method,
                            url,
                            **kwargs,
                        )
                    finally:
                        self.metrics.active -= 1

                performance_monitor.record(
                    "upstream",
                    provider_name,
                    f"http_{response.status_code}",
                    duration_ms=(monotonic() - attempt_started) * 1000,
                )

                if response.status_code not in _RETRYABLE_STATUS_CODES:
                    response.raise_for_status()
                    return response

                if attempt == max_attempts - 1:
                    response.raise_for_status()

                self.metrics.retries += 1
                delay = self._retry_after(response)
                await asyncio.sleep(
                    delay if delay is not None else self._backoff(attempt)
                )
            except asyncio.CancelledError:
                raise
            except _RETRYABLE_ERRORS as error:
                last_error = error
                performance_monitor.record(
                    "upstream",
                    provider_name,
                    "transport_error",
                    duration_ms=(monotonic() - attempt_started) * 1000,
                )
                if attempt == max_attempts - 1:
                    break
                self.metrics.retries += 1
                await asyncio.sleep(self._backoff(attempt))
            except httpx.HTTPStatusError:
                raise

        self.metrics.failures += 1
        self.metrics.last_error = (
            f"{type(last_error).__name__}: {last_error}"
            if last_error is not None
            else "Upstream request failed"
        )
        assert last_error is not None
        raise last_error

    async def get_json(
        self,
        url: str,
        *,
        attempts: int | None = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        response = await self.request(
            "GET",
            url,
            attempts=attempts,
            **kwargs,
        )
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("Expected a JSON object")
        return payload


@dataclass(slots=True)
class _CacheEntry(Generic[T]):
    value: T
    stored_at: float


@dataclass(slots=True)
class RemoteCacheEntry(Generic[T]):
    value: T
    age_seconds: float
    sampled_at: float | None = None


@dataclass(slots=True)
class _CacheLoadResult(Generic[T]):
    value: T
    age_seconds: float = 0.0
    sampled_at: float | None = None

    def age(self) -> float:
        elapsed = 0.0 if self.sampled_at is None else max(0.0, monotonic() - self.sampled_at)
        return self.age_seconds + elapsed


class RemoteCacheBackend(Protocol[K, T]):
    async def read(self, key: K) -> RemoteCacheEntry[T] | None: ...

    async def write(
        self,
        key: K,
        value: T,
        *,
        ttl_seconds: float,
    ) -> None: ...


class AsyncStaleCache(Generic[K, T]):
    """Cache TTL avec stale-if-error et single-flight.

    Une seule coroutine recharge une clé donnée. Les autres attendent la même
    tâche au lieu de lancer un nouvel appel identique vers Yahoo. Un backend
    distant facultatif peut fournir/publier des snapshots partagés sans jamais
    remplacer le cache mémoire de premier niveau.
    """

    def __init__(
        self,
        *,
        max_entries: int = 2048,
        remote_backend: RemoteCacheBackend[K, T] | None = None,
        metric_namespace: str = "anonymous",
    ) -> None:
        self._entries: dict[K, _CacheEntry[T]] = {}
        self._inflight: dict[K, asyncio.Task[_CacheLoadResult[T]]] = {}
        self._lock: asyncio.Lock | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._background_tasks: set[asyncio.Task[None]] = set()
        self._max_entries = max_entries
        self._remote_backend = remote_backend
        self._metric_namespace = metric_namespace.strip() or "anonymous"

    def _age(self, key: K, now: float) -> float | None:
        entry = self._entries.get(key)
        return None if entry is None else now - entry.stored_at

    def peek(
        self,
        key: K,
        *,
        max_age_seconds: float | None = None,
    ) -> T | None:
        entry = self._entries.get(key)
        if entry is None:
            return None
        if (
            max_age_seconds is not None
            and monotonic() - entry.stored_at > max_age_seconds
        ):
            return None
        return entry.value

    def store(
        self,
        key: K,
        value: T,
        *,
        age_seconds: float = 0.0,
    ) -> None:
        if len(self._entries) >= self._max_entries and key not in self._entries:
            oldest_key = min(
                self._entries,
                key=lambda candidate: self._entries[candidate].stored_at,
            )
            self._entries.pop(oldest_key, None)
        self._entries[key] = _CacheEntry(
            value=value,
            stored_at=monotonic() - max(0.0, float(age_seconds)),
        )

    def _publish_remote(
        self,
        key: K,
        value: T,
        *,
        ttl_seconds: float,
    ) -> None:
        if self._remote_backend is None:
            return

        async def publish() -> None:
            try:
                await self._remote_backend.write(
                    key,
                    value,
                    ttl_seconds=ttl_seconds,
                )
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.debug("remote_cache_publish_failed", exc_info=True)

        task = asyncio.create_task(publish())
        self._background_tasks.add(task)

        def finish(completed: asyncio.Task[None]) -> None:
            self._background_tasks.discard(completed)
            if completed.cancelled():
                return
            try:
                completed.exception()
            except Exception:
                logger.debug(
                    "remote_cache_background_task_failed",
                    exc_info=True,
                )

        task.add_done_callback(finish)

    async def _load_with_remote(
        self,
        key: K,
        loader: Callable[[], Awaitable[T]],
        *,
        fresh_seconds: float,
        stale_seconds: float,
    ) -> _CacheLoadResult[T]:
        remote_stale: RemoteCacheEntry[T] | None = None

        if self._remote_backend is not None:
            load_through = getattr(
                self._remote_backend,
                "load_through",
                None,
            )
            if callable(load_through):
                coordinated = await load_through(
                    key,
                    loader,
                    fresh_seconds=fresh_seconds,
                    stale_seconds=stale_seconds,
                )
                return _CacheLoadResult(
                    value=coordinated.value,
                    sampled_at=getattr(coordinated, "sampled_at", None),
                    age_seconds=max(
                        0.0,
                        float(coordinated.age_seconds),
                    ),
                )

        if self._remote_backend is not None:
            try:
                remote = await self._remote_backend.read(key)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.debug("remote_cache_read_failed", exc_info=True)
                remote = None

            if remote is not None:
                sampled_at = monotonic()
                origin = getattr(remote, "sampled_at", None)
                remote_age = max(0.0, float(remote.age_seconds))
                if origin is not None:
                    remote_age += max(0.0, sampled_at - origin)
                if remote_age <= fresh_seconds:
                    return _CacheLoadResult(
                        value=remote.value,
                        age_seconds=remote_age,
                        sampled_at=sampled_at,
                    )
                if remote_age <= stale_seconds:
                    remote_stale = RemoteCacheEntry(
                        value=remote.value,
                        age_seconds=remote_age,
                        sampled_at=sampled_at,
                    )
                    # Public series loaders compare the incoming batch with
                    # the last verified one even on a process's first request.
                    if getattr(self._remote_backend, "warm_before_load", False):
                        current_age = self._age(key, monotonic())
                        if current_age is None or current_age > remote_age:
                            self.store(key, remote.value, age_seconds=remote_age)

        try:
            value = await loader()
        except asyncio.CancelledError:
            raise
        except Exception:
            if remote_stale is not None:
                return _CacheLoadResult(
                    value=remote_stale.value,
                    age_seconds=remote_stale.age_seconds,
                    sampled_at=remote_stale.sampled_at,
                )
            raise

        self._publish_remote(
            key,
            value,
            ttl_seconds=stale_seconds,
        )
        return _CacheLoadResult(value=value, age_seconds=0.0)

    def _finish_load(
        self,
        key: K,
        started_at: float,
        task: asyncio.Task[_CacheLoadResult[T]],
    ) -> None:
        # Runs once on the owning event loop, even if every shielded waiter
        # timed out. Retrieve failures so their tracebacks aren't held by us.
        failed = task.cancelled() or task.exception() is not None
        if self._inflight.get(key) is not task:
            return
        del self._inflight[key]
        if failed:
            return
        current = self._entries.get(key)
        if current is not None and current.stored_at > started_at:
            return  # A newer local write won the race.
        loaded = task.result()
        self.store(key, loaded.value, age_seconds=loaded.age())

    async def get_or_load(
        self,
        key: K,
        loader: Callable[[], Awaitable[T]],
        *,
        fresh_seconds: float,
        stale_seconds: float,
        on_stale: Callable[[T], T] | None = None,
    ) -> T:
        current_loop = asyncio.get_running_loop()
        if self._loop is not current_loop:
            self._inflight = {}
            self._background_tasks = set()
            self._lock = asyncio.Lock()
            self._loop = current_loop

        now = monotonic()
        entry = self._entries.get(key)
        if entry is not None and now - entry.stored_at <= fresh_seconds:
            performance_monitor.record(
                "cache",
                f"memory:{self._metric_namespace}",
                "hit",
            )
            return entry.value

        assert self._lock is not None

        joined_inflight = False
        async with self._lock:
            now = monotonic()
            entry = self._entries.get(key)
            if entry is not None and now - entry.stored_at <= fresh_seconds:
                performance_monitor.record(
                    "cache",
                    f"memory:{self._metric_namespace}",
                    "hit",
                )
                return entry.value

            task = self._inflight.get(key)
            if task is None:
                performance_monitor.record(
                    "cache",
                    f"memory:{self._metric_namespace}",
                    "miss",
                )
                task = asyncio.create_task(
                    self._load_with_remote(
                        key,
                        loader,
                        fresh_seconds=fresh_seconds,
                        stale_seconds=stale_seconds,
                    )
                )
                self._inflight[key] = task
                task.add_done_callback(partial(self._finish_load, key, now))
            else:
                joined_inflight = True
                performance_monitor.record(
                    "cache",
                    f"memory:{self._metric_namespace}",
                    "local_join",
                )

        wait_started = monotonic()
        try:
            if joined_inflight and task.done():
                # shield() returns immediately for a done task. Wait behind the
                # owner's already registered _finish_load before readers peek
                # at freshness. Cancellation only affects this reader.
                published = asyncio.Event()
                task.add_done_callback(lambda _: published.set())
                await published.wait()
            loaded = await asyncio.shield(task)
            if joined_inflight:
                performance_monitor.record(
                    "singleflight",
                    f"local:{self._metric_namespace}",
                    "peer_hit",
                    duration_ms=(monotonic() - wait_started) * 1000,
                )
            age = loaded.age()
            if loaded.sampled_at is not None and age > max(fresh_seconds, stale_seconds):
                raise TimeoutError("Remote snapshot expired while waiting")
        except asyncio.CancelledError:
            raise
        except Exception:
            entry = self._entries.get(key)
            if (
                entry is not None
                and monotonic() - entry.stored_at <= stale_seconds
            ):
                performance_monitor.record(
                    "cache",
                    f"memory:{self._metric_namespace}",
                    "stale",
                )
                return on_stale(entry.value) if on_stale is not None else entry.value
            raise
        # Transform per reader only, never in the shared callback or cache.
        if on_stale is not None and age > fresh_seconds:
            return on_stale(loaded.value)
        return loaded.value


shared_http_client = SharedHttpClient()
