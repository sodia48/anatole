"""Offline network, refresh and publication integrity checks."""
import asyncio
from collections import Counter
from datetime import UTC, datetime, timedelta
from time import monotonic
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from app.services import calendar
from app.services.boc_calendar import FEEDS

JSON = calendar.STATCAN_JSON_URLS["fr"]
HTML = calendar.STATCAN_URLS["fr"]
BANK = FEEDS["fr"]
YEAR = datetime.now(UTC).year + 1


def successful(url):
    if url == JSON:
        return httpx.Response(200, json=[{
            "title": "Enquête sur la population active",
            "date": f"{YEAR}-02-01",
            "description": f"janvier {YEAR}",
        }])
    if url == HTML:
        return httpx.Response(200, text=(
            f"<html><h1>Calendrier {YEAR}</h1><h2>2 février</h2>"
            "<ul><li>Produit intérieur brut du Québec</li></ul></html>"
        ))
    assert url == BANK
    return httpx.Response(200, text=f"""<rdf:RDF
        xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
        xmlns="http://purl.org/rss/1.0/"
        xmlns:dc="http://purl.org/dc/elements/1.1/"
        xmlns:cb="http://www.cbwiki.net/wiki/index.php/Specification_1.2/">
        <item><title>Annonce du taux directeur</title>
        <link>https://www.banqueducanada.ca/annonce/</link>
        <dc:language>fr</dc:language><description>9 h 45 (HE)</description>
        <cb:news><cb:occurrenceDate>{YEAR}-02-03</cb:occurrenceDate></cb:news>
        </item></rdf:RDF>""")


@pytest.fixture
def setup(monkeypatch):
    monkeypatch.delenv("STATCAN_PROXY_URL", raising=False)
    original = httpx.AsyncClient
    calls = Counter()
    service = calendar.CalendarService()
    service.retry_delay = 0

    def install(handler):
        async def respond(request):
            url = str(request.url)
            calls[url] += 1
            return await handler(url)

        monkeypatch.setattr(
            httpx, "AsyncClient",
            lambda **kw: original(transport=httpx.MockTransport(respond), **kw),
        )
        return service, calls

    return install


@pytest.mark.parametrize("lang", ["fr", "en"])
async def test_unsupported_json_relay_uses_official_feed_once(setup, monkeypatch, lang):
    relay = "https://relay.invalid/feeds"
    monkeypatch.setenv("STATCAN_PROXY_URL", relay)
    direct = calendar.STATCAN_JSON_URLS[lang]

    async def handler(url):
        if url == direct:
            return successful(JSON)
        params = parse_qs(urlsplit(url).query)
        assert url.startswith(relay + "?") and params["lang"] == [lang]
        if params["resource"] == ["calendar-json"]:
            return httpx.Response(400)
        assert params["resource"] == ["calendar"]
        return successful(HTML)

    service, calls = setup(handler)
    events, status = await service.get_statcan_events(lang)
    assert status.status == "ok"
    assert len(events) == 2 and events[0].url == direct
    assert events[1].url == calendar.STATCAN_URLS[lang]
    assert service._statcan[lang, "json"].last_success
    assert await service.get_statcan_events(lang) == (events, status)
    assert calls == {
        f"{relay}?resource=calendar-json&lang={lang}": 1,
        f"{relay}?resource=calendar&lang={lang}": 1,
        direct: 1,
    }


@pytest.mark.parametrize("code", [400, 401, 403, 429, 503])
async def test_no_repeat_of_direct_400_or_fallback_on_refusal(setup, monkeypatch, code):
    if code != 400:
        monkeypatch.setenv("STATCAN_PROXY_URL", "https://relay.invalid/feeds")

    async def handler(url):
        return httpx.Response(code) if url == JSON or "calendar-json" in url else successful(HTML)

    service, calls = setup(handler)
    events, status = await service.get_statcan_events()
    assert status.status == "partial" and len(events) == 1
    assert calls[JSON] == (1 if code == 400 else 0)
    assert sum(calls.values()) == 2


async def test_parallel_first_read_one_retry_and_shared_cache(setup):
    all_started = asyncio.Event()

    async def handler(url):
        if len(calls) == 3:
            all_started.set()
        await asyncio.wait_for(all_started.wait(), timeout=1)
        if url == JSON and calls[url] == 1:
            raise httpx.ReadTimeout("interrupted")
        return successful(url)

    service, calls = setup(handler)
    snapshots = await asyncio.gather(*[service.get_snapshot() for _ in range(8)])
    assert all(item is snapshots[0] for item in snapshots)
    assert [s.status for s in snapshots[0].source_statuses] == ["ok", "ok"]
    assert await service.get_snapshot() is snapshots[0]
    events, status = await service.get_statcan_events()
    assert status.last_success_at and status.checked_at
    assert "QC" in events[0].regions and "ON" in events[0].regions
    assert events[1].regions == ["QC"]
    assert calls == {JSON: 2, HTML: 1, BANK: 1}


async def test_blocked_channel_cannot_hold_other_publications_or_repeat_requests(setup):
    async def handler(url):
        if url == JSON:
            await asyncio.Event().wait()
        return successful(url)

    service, calls = setup(handler)
    service.statcan_attempt_seconds = 0.05
    await service._verified_tls()
    first = await asyncio.wait_for(service.get_snapshot(), timeout=2)
    assert [s.status for s in first.source_statuses] == ["partial", "ok"]
    assert first.events[0].regions == ["QC"]
    assert 0 < first.refresh_after_seconds <= service.failure_cache_ttl_seconds
    assert await service.get_snapshot() is first
    assert calls == {JSON: 2, HTML: 1, BANK: 1}


async def test_expired_snapshot_immediate_during_single_refresh_and_recovery(setup):
    started = asyncio.Event()
    release = asyncio.Event()

    async def handler(url):
        if url == JSON and calls[url] == 2:
            started.set()
            await release.wait()
            return httpx.Response(503, headers={"Retry-After": "7200"})
        return successful(url)

    service, calls = setup(handler)
    first = await service.get_snapshot()
    previous = first.source_statuses[0].last_success_at
    service._cached_at["fr"] -= 3600
    service._statcan["fr", "json"].next_check = 0
    stale = await asyncio.wait_for(service.get_snapshot(), timeout=1)
    await asyncio.wait_for(started.wait(), timeout=1)
    assert stale.generated_at == first.generated_at and stale.events == first.events
    assert [s.status for s in stale.source_statuses] == ["stale", "ok"]
    assert stale.source_statuses[0].last_success_at == previous
    assert first.source_statuses[0].status == "ok"
    readers = await asyncio.gather(*(service.get_snapshot() for _ in range(6)))
    assert all(s == stale for s in readers)
    task = service._refreshing["fr"]
    release.set()
    partial = await task
    assert partial.events == first.events
    assert partial.source_statuses[0].status == "partial"
    assert partial.source_statuses[0].last_success_at == previous
    assert service._statcan["fr", "json"].next_check > monotonic() + 7100
    assert await service.get_snapshot() is partial
    assert calls == {JSON: 2, HTML: 1, BANK: 1}

    service._statcan["fr", "json"].next_check = 0
    service._cached_at["fr"] -= 3600
    await service.get_snapshot()
    refreshed = await service._refreshing["fr"]
    assert refreshed.source_statuses[0].status == "ok"
    assert calls == {JSON: 3, HTML: 1, BANK: 1}


async def test_last_good_expires_and_never_uses_a_fallback_as_live(setup):
    async def handler(url):
        return successful(url) if calls[url] == 1 else httpx.Response(403)

    service, calls = setup(handler)
    initial, _ = await service.get_statcan_events()
    for channel in service._statcan.values():
        channel.next_check = 0
    events, status = await service.get_statcan_events()
    assert status.status == "stale" and events == initial
    for channel in service._statcan.values():
        channel.last_success -= timedelta(days=2)
    events, status = await service.get_statcan_events()
    assert status.status == "unavailable" and status.last_success_at is None
    assert all(e.url == calendar.STATCAN_ANNUAL_SCHEDULE_URLS["fr"] for e in events)
    assert calls == {JSON: 2, HTML: 2}
