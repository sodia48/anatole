"""Offline tests for the official RSS 1.0 calendar and the dated backstop."""
import ssl
from datetime import UTC, date, datetime, timedelta
from time import monotonic

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import discovery
from app.schemas.discovery import FeedStatus
from app.services import calendar, data_quality
from app.services.boc_calendar import (
    BOC_URLS, FEEDS, SCHEDULE, BankCalendar, parse_feed,
)

NOW = datetime(2026, 12, 19, 18, tzinfo=UTC)


def item(
    day="2027-01-27",
    title="Annonce du taux directeur et Rapport sur la politique monétaire",
    when="9 h 45 (HE)",
    language="fr",
    link=None,
):
    link = link or BOC_URLS[language] + day
    return f"""
    <item>
      <title>{title}</title><link>{link}</link>
      <description>{when}
      Additional details, including a different time 10:30 (ET).</description>
      <dc:date>2027-01-27T09:45:44+00:00</dc:date>
      <dc:language>{language}</dc:language>
      <cb:news><cb:occurrenceDate>{day}</cb:occurrenceDate></cb:news>
    </item>
    """


def xml(*rows):
    return f"""<?xml version="1.0"?>
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
      xmlns="http://purl.org/rss/1.0/"
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:cb="http://www.cbwiki.net/wiki/index.php/Specification_1.2/">
      <channel><title>Upcoming events</title></channel>
      {''.join(rows)}
    </rdf:RDF>""".encode()


@pytest.mark.parametrize(("language", "title", "when"), [
    ("en", "Interest Rate Announcement", "09:45 (ET)"),
    ("fr", "Annonce du taux directeur", "9\u00a0h\u00a045 (HE)"),
])
def test_rdf_uses_local_time_not_dc_date_and_keeps_only_trusted_timed_releases(language, title, when):
    body = xml(
        item("2027-04-28", title, when, language),
        item("2027-01-27", title, when, language),
        item("2027-01-27", title.upper(), when, language),
        item("2027-01-01", "Holiday", "National holiday", language),
        item("2027-04-32", title, when, language),
        item("2027-12-01", title, "10:00 (PT)", language),
        item("2027-06-21", title, "10:00 (ET)", language, "https://www.bankofcanada.ca.invalid/news"),
        item("2027-06-21", title, "10:00 (ET)", language, "https://www.banqueducanada.ca@invalid.test/news"),
        item("2027-08-02", title, when, "fr" if language == "en" else "en"),
    )
    events = parse_feed(body, language)
    assert len(events) == 2
    assert [event.starts_at.isoformat() for event in events] == [
        "2027-01-27T09:45:00-05:00", "2027-04-28T09:45:00-04:00",
    ]
    assert [event.starts_at.astimezone(UTC).hour for event in events] == [14, 13]


@pytest.mark.parametrize("payload", [
    b'<!DOCTYPE x [<!ENTITY a "bad">]><rss/>', b"a\x00b", b"x" * 524289,
], ids=["entity","binary","oversized"])
def test_no_entities_binary_or_oversized_input(payload):
    with pytest.raises(ValueError):
        parse_feed(payload, "fr")


@pytest.mark.parametrize("lang", ["fr", "en"])
async def test_denied_feed_has_no_retry_loop_uses_expiring_schedule_and_has_no_live_timestamp(lang, caplog):
    requests = []

    def denied(request):
        requests.append(request)
        return httpx.Response(403, text="Access denied. Internal diagnostic not for the UI.")

    bank = BankCalendar()
    async with httpx.AsyncClient(transport=httpx.MockTransport(denied)) as client:
        events, status = await bank.get(client, NOW, lang)
        assert len(events) == 13
        assert all(event.url == SCHEDULE[lang] for event in events)
        assert events[0].starts_at.isoformat() == "2027-01-18T11:30:00-05:00"
        assert events[5].starts_at.isoformat() == "2027-05-18T10:00:00-04:00"
        assert events[-1].starts_at.isoformat() == "2027-12-08T09:45:00-05:00"
        assert status.status == "stale"
        assert status.checked_at == NOW and status.last_success_at is None
        assert status.source_url == SCHEDULE[lang]
        assert "2026-12-19" in status.detail and "403" not in status.detail
        assert "Internal diagnostic" not in status.detail
        assert ("indisponible" if lang == "fr" else "unavailable") in status.detail
        events, status = await bank.get(client, datetime(2027, 12, 9, tzinfo=UTC), lang)
        assert events == [] and status.status == "unavailable"
        assert bank.next_check == float("inf")
        assert len(requests) == 1
    assert "status=403" in caplog.text and "Internal diagnostic" not in caplog.text


@pytest.mark.parametrize("failure", ["timeout", "network", "malformed", "empty", "403", "redirect", "429", "503"])
async def test_last_good_survives_errors_and_respects_backoff(failure):
    requests = []

    def answer(request):
        requests.append(request)
        if len(requests) != 2:
            return httpx.Response(200, content=xml(item("2027-01-18", "Survey", "11:30 (ET)", "en")))
        if failure == "timeout":
            raise httpx.ReadTimeout("timeout")
        if failure == "network":
            raise httpx.ConnectError("network")
        if failure == "malformed":
            return httpx.Response(200, content=b"<html>Access denied")
        if failure == "empty":
            return httpx.Response(200, content=xml())
        if failure == "redirect":
            return httpx.Response(302, headers={"Location": "https://invalid.test/"})
        return httpx.Response(int(failure), headers={"Retry-After": "7200"})

    bank = BankCalendar()
    async with httpx.AsyncClient(transport=httpx.MockTransport(answer), follow_redirects=True) as client:
        first, source = await bank.get(client, NOW, "en")
        assert len(first) == 13
        assert source.status == "ok" and source.last_success_at == NOW
        assert first[0].url.startswith(BOC_URLS["en"])
        assert first[1].url == SCHEDULE["en"]
        before = monotonic()
        bank.next_check = 0
        later = NOW + timedelta(hours=1)
        cached, status = await bank.get(client, later, "en")
        assert bank.next_check >= before + (7200 if failure in ("429", "503") else 900)
        assert status.status == "stale" and status.checked_at == later
        assert status.last_success_at == NOW and cached == first
        await bank.get(client, later, "en")
        assert len(requests) == 2
        if failure != "403":
            bank.next_check = 0
            _, status = await bank.get(client, later, "en")
            assert status.status == "ok" and status.last_success_at == later


def test_api_preserves_statcan_and_caches_each_locale_separately(monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW.astimezone(tz)

    monkeypatch.setattr(calendar, "datetime", Clock)
    monkeypatch.setenv("STATCAN_PROXY_URL", "https://statcan-proxy.invalid")
    bank_calls = []
    service = calendar.CalendarService()

    async def statcan(language):
        releases = [calendar._event(
            source="Statistique Canada", title=f"{language} {i}", day=date(2026, 12, 20),
            event_time=datetime.min.time(), url=calendar.STATCAN_URLS[language],
        ) for i in range(120)]
        return releases, FeedStatus(source="Statistique Canada", status="ok")

    def answer(request):
        bank_calls.append(str(request.url))
        assert request.headers["user-agent"].startswith("Anatole/")
        assert "Mozilla" not in request.headers["user-agent"]
        if str(request.url) == FEEDS["fr"]:
            return httpx.Response(200, content=xml(item(), item()))
        return httpx.Response(403)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(answer), **kw))
    monkeypatch.setattr(service, "get_statcan_events", statcan)
    monkeypatch.setattr(discovery, "calendar_service", service)
    app = FastAPI()
    app.include_router(discovery.router)
    client = TestClient(app)
    for lang, expected in [("fr", "ok"), ("en", "stale")]:
        url = f"/calendar?lang={lang}"
        response = client.get(url)
        assert response.status_code == 200
        body = response.json()
        assert client.get(url).json() == body
        assert body["source_statuses"][0]["status"] == "ok"
        assert body["source_statuses"][1]["status"] == expected
        assert sum(e["source"] == "Statistique Canada" for e in body["events"]) == 120
        matches = [e for e in body["events"] if e["starts_at"].startswith("2027-01-27")]
        assert len(matches) == 1
        assert matches[0]["source"] == "Banque du Canada"
        assert matches[0]["category"] == "Politique monétaire"
        assert matches[0]["regions"] == ["CA"]
        assert matches[0]["importance"] == "Élevée"
    assert bank_calls == [FEEDS["fr"], FEEDS["en"]]
    assert service._tls.check_hostname and service._tls.verify_mode == ssl.CERT_REQUIRED
    monkeypatch.setattr(data_quality, "calendar_service", service)
    service._cached_at["en"] = monotonic()
    calendar_quality = next(s for s in data_quality.DataQualityService().snapshot().sources if s.key == "calendar")
    assert calendar_quality.status == "degraded"
    assert calendar_quality.coverage_percent == 50
    assert calendar_quality.coverage_unit == "feeds"
    assert (calendar_quality.coverage_count, calendar_quality.coverage_total) == (1, 2)
    assert calendar_quality.technical_status == "degraded"
    assert calendar_quality.quality.fallback
    assert calendar_quality.quality.as_of is None


def test_archived_statcan_rows_do_not_delay_boc_and_keep_same_day_grace(monkeypatch):
    calls = []
    original = calendar._event

    def observe(**kwargs):
        calls.append(kwargs["title"])
        return original(**kwargs)

    monkeypatch.setattr(calendar, "_event", observe)
    events = calendar._parse_statcan_json(
        '[{"date":"2015-01-01","title":"Archive"},{"date":"2026-12-19","title":"CPI"}]',
        now=datetime(2026, 12, 19, 15, 30, tzinfo=UTC),
    )
    assert calls == ["CPI"]
    assert [event.title for event in events] == calls
