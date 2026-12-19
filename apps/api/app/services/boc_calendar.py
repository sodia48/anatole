"""Bank of Canada upcoming events. No market-data proxy and no HTML scraping."""
from __future__ import annotations

import asyncio
import html
import logging
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from email.utils import parsedate_to_datetime
from time import monotonic
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

import httpx

from app.schemas.discovery import FeedStatus

logger = logging.getLogger(__name__)

BOC_URLS = {
    "fr": "https://www.banqueducanada.ca/medias/evenements-a-venir/",
    "en": "https://www.bankofcanada.ca/press/upcoming-events/",
}
FEEDS = {
    "fr": "https://www.banqueducanada.ca/content_type/evenements-a-venir/feed/",
    "en": "https://www.bankofcanada.ca/content_type/upcoming-events/feed/",
}
SCHEDULE = {
    "fr": "https://www.banqueducanada.ca/2026/07/banque-canada-publie-calendrier-2027-annonces-taux-directeur-autres-grandes-publications/",
    "en": "https://www.bankofcanada.ca/2026/07/bank-canada-publishes-2027-schedule-policy-interest-rate-announcements-other-major-publications/",
}
TORONTO = ZoneInfo("America/Toronto")
_SOURCE = "Banque du Canada — événements"
_RSS = "{http://purl.org/rss/1.0/}"
_CB = "{http://www.cbwiki.net/wiki/index.php/Specification_1.2/}"
_DC = "{http://purl.org/dc/elements/1.1/}"
_TIME = re.compile(r"^([01]?\d|2[0-3])\s*(?::|h)\s*([0-5]\d)\s*\((?:HE|ET)\)", re.I)
_MAX_BYTES = 512 * 1024

# Adapted from the two Bank of Canada schedules above, published 2026-07-27.
# Announcements with a simultaneous report count as one event. No date inference.
VERIFIED = date(2026, 12, 19)
_MAJOR_RELEASES = (
    ("2027-01-18", "surveys"), ("2027-01-27", "report"),
    ("2027-03-03", "decision"), ("2027-04-19", "surveys"),
    ("2027-04-28", "report"), ("2027-05-18", "stability"),
    ("2027-06-02", "decision"), ("2027-07-12", "surveys"),
    ("2027-07-21", "report"), ("2027-09-08", "decision"),
    ("2027-10-18", "surveys"), ("2027-10-27", "report"),
    ("2027-12-08", "decision"),
)
_RELEASES = {
    "decision": (time(9, 45), "Annonce du taux directeur", "Interest rate announcement"),
    "report": (time(9, 45), "Annonce du taux directeur et rapport sur la politique monétaire",
               "Interest rate announcement and Monetary Policy Report"),
    "surveys": (time(11, 30), "Enquête sur les perspectives des entreprises et attentes des consommateurs",
                "Business Outlook Survey and Canadian Survey of Consumer Expectations"),
    "stability": (time(10), "Rapport sur la stabilité financière", "Financial Stability Report"),
}


@dataclass(frozen=True)
class Release:
    title: str
    day: date
    at: time
    url: str

    @property
    def starts_at(self) -> datetime:
        return datetime.combine(self.day, self.at, tzinfo=TORONTO)


def parse_feed(content: bytes, language: str) -> list[Release]:
    """RSS 1.0 uses the occurrence date + explicitly stated local time, not dc:date."""
    if len(content) > _MAX_BYTES or b"\x00" in content or b"<!DOCTYPE" in content or b"<!ENTITY" in content:
        raise ValueError("Unsupported feed")
    root = ElementTree.fromstring(content.decode("utf-8-sig"))
    origin = BOC_URLS[language].split("/", 3)[2]
    unique = {}
    for node in root.findall(_RSS + "item"):
        if node.findtext(_DC + "language") != language:
            continue
        title = " ".join(html.unescape(node.findtext(_RSS + "title", "")).split())
        link = node.findtext(_RSS + "link", "").strip()
        if not title or len(title) > 300 or not link.startswith(f"https://{origin}/"):
            continue
        # Holidays, untimed entries and ambiguous time zones cannot be timed safely.
        text = html.unescape(node.findtext(_RSS + "description", "")).strip()
        match = _TIME.match(text)
        if not match:
            continue
        try:
            day = date.fromisoformat(node.findtext(f"{_CB}news/{_CB}occurrenceDate", ""))
        except ValueError:
            continue
        at = time(int(match[1]), int(match[2]))
        unique[(day, at, title.casefold())] = Release(title, day, at, link)
    return sorted(unique.values(), key=lambda item: item.starts_at)


def _supplement(language: str, now: datetime, horizon: date | None) -> list[Release]:
    """Do not reintroduce changed or withdrawn releases inside the feed's date range."""
    if not VERIFIED <= now.astimezone(TORONTO).date() <= date(2027, 12, 8):
        return []
    events = []
    for iso, kind in _MAJOR_RELEASES:
        day = date.fromisoformat(iso)
        if horizon and day <= horizon:
            continue
        at, fr, en = _RELEASES[kind]
        event = Release(fr if language == "fr" else en, day, at, SCHEDULE[language])
        if event.starts_at >= now:
            events.append(event)
    return events


def _retry_delay(value: str, now: datetime, minimum: float) -> float:
    if not value:
        return minimum
    try:
        if value.isdecimal():
            return max(minimum, float(value))
        return max(minimum, (parsedate_to_datetime(value) - now).total_seconds())
    except (TypeError, ValueError, OverflowError):
        return minimum


class BankCalendar:
    """Per-language circuit and last valid feed. Caller serializes refreshes per language."""

    def __init__(self) -> None:
        self.releases: list[Release] = []
        self.last_success: datetime | None = None
        self.last_checked: datetime | None = None
        self.next_check = 0.0
        self.failed = False

    async def _refresh(self, client: httpx.AsyncClient, now: datetime, language: str) -> None:
        self.last_checked = now
        delay = 900.0
        code = None
        started = monotonic()
        headers = {
            "User-Agent": "Anatole/2.0 (+https://github.com/sodia48/anatole)",
            "Accept": "application/rss+xml, application/rdf+xml, application/xml, text/xml",
            "Accept-Language": language + "-CA",
        }
        try:
            async with asyncio.timeout(5):
                async with client.stream(
                    "GET", FEEDS[language], headers=headers, follow_redirects=False, timeout=4
                ) as response:
                    code = response.status_code
                    if code in (401, 403, 404, 410):
                        delay = float("inf")  # Requires operator review, not a retry loop.
                    elif code in (429, 503):
                        delay = _retry_delay(response.headers.get("retry-after", ""), now, 3600)
                    response.raise_for_status()
                    if code != 200:
                        raise ValueError("Unexpected response")
                    payload = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(payload) + len(chunk) > _MAX_BYTES:
                            raise ValueError("Oversized feed")
                        payload.extend(chunk)
            releases = [item for item in parse_feed(bytes(payload), language) if item.starts_at >= now]
            if not releases:
                raise ValueError("No upcoming timed releases")
        except (TimeoutError, httpx.HTTPError, ElementTree.ParseError, ValueError) as exc:
            self.failed = True
            logger.warning(
                "boc_calendar_sync lang=%s status=%s error=%s retry_after_s=%s duration_ms=%d",
                language, code, type(exc).__name__, delay, round((monotonic() - started) * 1000),
            )
        else:
            self.releases = releases
            self.last_success = now
            self.failed = False
            delay = 1800.0
            logger.info(
                "boc_calendar_sync lang=%s status=200 events=%d duration_ms=%d",
                language, len(releases), round((monotonic() - started) * 1000),
            )
        self.next_check = monotonic() + delay

    async def get(
        self, client: httpx.AsyncClient, now: datetime, language: str,
    ) -> tuple[list[Release], FeedStatus]:
        if monotonic() >= self.next_check:
            await self._refresh(client, now, language)
        items = [item for item in self.releases if item.starts_at >= now]
        extra = _supplement(language, now, items[-1].day if items else None)
        status = "ok" if items and not self.failed else ("stale" if items or extra else "unavailable")
        fr = language == "fr"
        if status == "ok":
            detail = "Flux officiel vérifié." if fr else "Official feed verified."
        elif items:
            detail = ("Mise à jour indisponible. Dernier calendrier conservé." if fr
                      else "Update unavailable. Showing the last verified calendar.")
        else:
            detail = ("Le flux officiel est indisponible." if fr else "The official feed is unavailable.")
        if extra:
            detail += (f" Dates du calendrier annuel vérifié le {VERIFIED}." if fr
                       else f" Annual schedule dates verified on {VERIFIED}.")
        return items + extra, FeedStatus(
            source=_SOURCE, status=status, detail=detail,
            source_url=SCHEDULE[language] if extra and not items else BOC_URLS[language],
            checked_at=self.last_checked, last_success_at=self.last_success,
        )
