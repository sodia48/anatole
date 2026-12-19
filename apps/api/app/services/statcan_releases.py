"""Conservative matching of Statistics Canada's JSON schedule and HTML calendar."""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from urllib.parse import urljoin, urlsplit

from app.schemas.discovery import EconomicEvent

_NOTES = {
    "fr": "Publication prévue dans Le Quotidien à 8 h 30 (heure de l’Est).",
    "en": "Scheduled for release in The Daily at 8:30 a.m. Eastern Time.",
}
_DAILY = re.compile(r"/(dq\d{6}[a-z]+)-(?:eng|fra)\.htm[l]?$", re.IGNORECASE)
_SCHEDULE = re.compile(r"/(?:cal2-(?:fra|eng)\.htm|schedule-key_indicators-(?:eng|fra)\.json)$")


def release_note(language: str, period: str = "") -> str:
    return (f"{period}. " if period else "") + _NOTES[language]


def release_url(base: str, href: str | None) -> str:
    """Only expose a publication link on an official host, otherwise the schedule."""
    if not href:
        return base
    try:
        url = urljoin(base, href)
        parsed = urlsplit(url)
    except ValueError:
        return base
    if parsed.scheme == "https" and parsed.netloc.lower() in (
        "www150.statcan.gc.ca", "www.statcan.gc.ca", "statcan.gc.ca",
    ):
        return url
    return base


def _publication_id(event: EconomicEvent) -> str:
    url = event.url or ""
    path = urlsplit(url).path
    if _SCHEDULE.search(path):
        # The same calendar URL is reused by every unpublished item.
        return ""
    daily = _DAILY.search(path)
    # Preserve other links in full, including any identifying query parameters.
    return daily.group(1).lower() if daily else url


def _heading(event: EconomicEvent) -> str:
    # The HTML rtitle includes the period inline. JSON supplies it separately.
    title = event.title
    description = event.description or ""
    for note in _NOTES.values():
        if description.endswith(". " + note):
            title += ", " + description.removesuffix(". " + note)
            break
    normalized = " ".join(title.casefold().replace("’", "'").split())
    return re.sub(r"\s*,\s*", ", ", normalized)


def merge_statcan_events(
    json_events: list[EconomicEvent], html_events: list[EconomicEvent],
) -> list[EconomicEvent]:
    """Match the complete heading, release instant and geography, never a keyword."""
    groups: dict[tuple, dict[str, EconomicEvent]] = {}
    for event in (*json_events, *html_events):
        key = event.starts_at, _heading(event), tuple(sorted(event.regions))
        group = groups.setdefault(key, {})
        group.setdefault(_publication_id(event), event)

    merged: list[EconomicEvent] = []
    for group in groups.values():
        # Only one possible direct article for a calendar-only counterpart.
        # Preserve every explicit ID and leave ambiguous matches separate.
        if "" in group and len(group) == 2:
            del group[""]
        merged.extend(group.values())

    # Old IDs use only the title and date. Disambiguate co-scheduled releases
    # with different reference periods or different official publication IDs.
    ids = Counter(event.id for event in merged)
    for i, event in enumerate(merged):
        if ids[event.id] > 1:
            key = (event.id, _heading(event), _publication_id(event), sorted(event.regions))
            unique_id = hashlib.sha256(repr(key).encode()).hexdigest()[:16]
            merged[i] = event.model_copy(update={"id": unique_id})
    return sorted(merged, key=lambda event: event.starts_at)
