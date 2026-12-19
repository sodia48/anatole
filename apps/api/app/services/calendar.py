from __future__ import annotations

import asyncio
import hashlib
import html
import json
import logging
import os
import re
import ssl
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from html.parser import HTMLParser
from math import ceil
from time import monotonic
from urllib.parse import urlencode, urljoin
from zoneinfo import ZoneInfo

import httpx

from app.schemas.discovery import CalendarSnapshot, EconomicEvent, FeedStatus
from app.services.boc_calendar import BOC_URLS, BankCalendar, _retry_delay
from app.services.regions import economic_regions
from app.services.statcan_releases import merge_statcan_events, release_note, release_url

logger = logging.getLogger(__name__)

CALENDAR_LANGUAGES = ("fr", "en")

STATCAN_URLS = {
    "fr": "https://www150.statcan.gc.ca/n1/dai-quo/cal2-fra.htm",
    "en": "https://www150.statcan.gc.ca/n1/dai-quo/cal2-eng.htm",
}
STATCAN_JSON_URLS = {
    "fr": "https://www150.statcan.gc.ca/n1/dai-quo/ssi/homepage/schedule-key_indicators-fra.json",
    "en": "https://www150.statcan.gc.ca/n1/dai-quo/ssi/homepage/schedule-key_indicators-eng.json",
}
STATCAN_ANNUAL_SCHEDULE_URLS = {
    "fr": "https://www150.statcan.gc.ca/release-diffusion/2026-fra.pdf",
    "en": "https://www150.statcan.gc.ca/n1/en/release-diffusion/2026-eng.pdf",
}
TORONTO = ZoneInfo("America/Toronto")

# Dated safety net transcribed from Statistics Canada's official 2026-2027
# major economic release schedule (catalogue 11-001-X, modified 2026-06-10).
# It is used only when both live StatCan calendar channels fail, and expires
# with the source document so these dates can never silently roll forward.
STATCAN_ANNUAL_SCHEDULE_VALID_UNTIL = date(2027, 3, 31)
STATCAN_ANNUAL_SCHEDULE = (
    ("2026-08-17", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2026-09-14", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2026-10-19", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2026-11-16", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2026-12-14", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2027-01-18", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2027-02-16", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2027-03-15", "Consumer Price Index", "Indice des prix à la consommation"),
    ("2026-09-04", "Labour Force Survey", "Enquête sur la population active"),
    ("2026-10-09", "Labour Force Survey", "Enquête sur la population active"),
    ("2026-11-06", "Labour Force Survey", "Enquête sur la population active"),
    ("2026-12-04", "Labour Force Survey", "Enquête sur la population active"),
    ("2027-01-08", "Labour Force Survey", "Enquête sur la population active"),
    ("2027-02-05", "Labour Force Survey", "Enquête sur la population active"),
    ("2027-03-12", "Labour Force Survey", "Enquête sur la population active"),
    ("2026-08-27", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2026-09-24", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2026-10-29", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2026-11-26", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2026-12-23", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2027-01-28", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2027-02-25", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2027-03-31", "Payroll employment, earnings and hours, and job vacancies", "Emploi salarié, rémunération, heures travaillées et postes vacants"),
    ("2026-08-21", "Retail trade", "Commerce de détail"),
    ("2026-09-24", "Retail trade", "Commerce de détail"),
    ("2026-10-23", "Retail trade", "Commerce de détail"),
    ("2026-11-20", "Retail trade", "Commerce de détail"),
    ("2026-12-18", "Retail trade", "Commerce de détail"),
    ("2027-01-22", "Retail trade", "Commerce de détail"),
    ("2027-02-19", "Retail trade", "Commerce de détail"),
    ("2027-03-19", "Retail trade", "Commerce de détail"),
    ("2026-09-15", "Wholesale trade", "Commerce de gros"),
    ("2026-10-15", "Wholesale trade", "Commerce de gros"),
    ("2026-11-13", "Wholesale trade", "Commerce de gros"),
    ("2026-12-15", "Wholesale trade", "Commerce de gros"),
    ("2027-01-14", "Wholesale trade", "Commerce de gros"),
    ("2027-02-15", "Wholesale trade", "Commerce de gros"),
    ("2027-03-16", "Wholesale trade", "Commerce de gros"),
    ("2026-09-14", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2026-10-15", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2026-11-13", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2026-12-14", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2027-01-15", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2027-02-12", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2027-03-15", "Monthly Survey of Manufacturing", "Enquête mensuelle sur les industries manufacturières"),
    ("2026-09-16", "Building permits", "Permis de bâtir"),
    ("2026-10-14", "Building permits", "Permis de bâtir"),
    ("2026-11-12", "Building permits", "Permis de bâtir"),
    ("2026-12-11", "Building permits", "Permis de bâtir"),
    ("2027-01-15", "Building permits", "Permis de bâtir"),
    ("2027-02-11", "Building permits", "Permis de bâtir"),
    ("2027-03-11", "Building permits", "Permis de bâtir"),
    ("2026-08-19", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2026-09-21", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2026-10-21", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2026-11-19", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2026-12-18", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2027-01-22", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2027-02-18", "Investment in building construction", "Investissement en construction de bâtiments"),
    ("2027-03-18", "Investment in building construction", "Investissement en construction de bâtiments"),
)

_MONTHS = {
    "january": 1,
    "february": 2,
    "march": 3,
    "april": 4,
    "may": 5,
    "june": 6,
    "july": 7,
    "august": 8,
    "september": 9,
    "october": 10,
    "november": 11,
    "december": 12,
    "janvier": 1,
    "février": 2,
    "fevrier": 2,
    "mars": 3,
    "avril": 4,
    "mai": 5,
    "juin": 6,
    "juillet": 7,
    "août": 8,
    "aout": 8,
    "septembre": 9,
    "octobre": 10,
    "novembre": 11,
    "décembre": 12,
    "decembre": 12,
}
_MONTH_PATTERN = "|".join(
    sorted(
        (re.escape(name) for name in _MONTHS),
        key=len,
        reverse=True,
    )
)
_FULL_DATE_MONTH_FIRST_RE = re.compile(
    rf"^({_MONTH_PATTERN})\s+(\d{{1,2}}),?\s+(\d{{4}})$",
    re.IGNORECASE,
)
_FULL_DATE_DAY_FIRST_RE = re.compile(
    rf"^(\d{{1,2}})\s+({_MONTH_PATTERN})\s+(\d{{4}})$",
    re.IGNORECASE,
)
_SHORT_DATE_MONTH_FIRST_RE = re.compile(
    rf"^({_MONTH_PATTERN})\s+(\d{{1,2}})$",
    re.IGNORECASE,
)
_SHORT_DATE_DAY_FIRST_RE = re.compile(
    rf"^(\d{{1,2}})\s+({_MONTH_PATTERN})$",
    re.IGNORECASE,
)
_YEAR_RE = re.compile(r"\b(20\d{2})\b")
_TIME_RE = re.compile(
    r"\b([01]?\d|2[0-3])\s*(?::|h)\s*([0-5]\d)\b",
    re.IGNORECASE,
)
_PHONE_RE = re.compile(r"\([A-Za-zÀ-ÿ .'-]+,\s*(?:\+?1[-.\s]?)?\d{3}[-.\s]\d{3}[-.\s]\d{4}\)\s*$")
_NUMBER_PREFIX_RE = re.compile(r"^\s*\d+\.\s*")

_BLOCK_TAGS = {
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "li",
    "p",
    "time",
    "article",
    "div",
    "span",
}
_SKIP_TAGS = {"script", "style", "svg", "noscript", "nav", "footer"}

_RETRYABLE_ERRORS = (
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.ReadError,
    httpx.ReadTimeout,
    httpx.RemoteProtocolError,
)

_HIGH_KEYWORDS = (
    "consumer price index",
    "gross domestic product",
    "labour force survey",
    "payroll employment",
    "retail trade",
    "international merchandise trade",
    "interest rate announcement",
    "monetary policy report",
    "employment",
    "unemployment",
    "indice des prix à la consommation",
    "produit intérieur brut",
    "enquête sur la population active",
    "emploi salarié",
    "commerce de détail",
    "commerce international de marchandises",
    "annonce du taux directeur",
    "rapport sur la politique monétaire",
    "emploi",
    "chômage",
)
_MEDIUM_KEYWORDS = (
    "industrial product",
    "raw materials price",
    "manufacturing",
    "wholesale trade",
    "housing price",
    "building construction",
    "business outlook survey",
    "consumer expectations",
    "market participants survey",
    "senior loan officer survey",
    "summary of deliberations",
    "financial stability report",
    "indice des prix des produits industriels",
    "indice des prix des matières brutes",
    "fabrication",
    "commerce de gros",
    "logement",
    "construction de bâtiments",
    "enquête sur les perspectives des entreprises",
    "enquête sur les attentes des consommateurs",
    "enquête auprès des participants au marché",
    "enquête auprès des responsables du crédit",
    "résumé des délibérations",
    "rapport sur la stabilité financière",
)

_CATEGORY_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Inflation", ("consumer price", "price index", "inflation", "indice des prix", "prix à la consommation")),
    ("Travail", ("labour", "employment", "unemployment", "payroll", "earnings", "job vacanc", "travail", "emploi", "chômage", "rémunération", "salaire", "postes vacants", "population active")),
    ("Croissance", ("gross domestic product", "gdp", "economic accounts", "business openings", "productivity", "produit intérieur brut", "pib", "comptes économiques", "productivité")),
    ("Commerce", ("international trade", "merchandise trade", "retail trade", "wholesale trade", "exports", "imports", "commerce international", "commerce de marchandises", "commerce de détail", "commerce de gros", "exportations", "importations")),
    ("Logement", ("housing", "building construction", "condominium", "new home", "mortgage", "logement", "construction de bâtiments", "résidentiel", "hypothécaire")),
    ("Énergie", ("energy", "petroleum", "natural gas", "crude oil", "pipeline", "electricity", "énergie", "pétrole", "gaz naturel", "électricité", "oléoduc")),
    ("Industrie", ("manufacturing", "mineral production", "industrial product", "machinery and equipment", "fabrication", "production minérale", "produits industriels", "machines et matériel", "industries manufacturières", "industrie manufacturière")),
    ("Transport", ("transport", "railway", "airport", "aircraft", "transit", "freight rail", "ferroviaire", "aéroport", "aéronef")),
    ("Politique monétaire", ("interest rate", "monetary policy", "summary of deliberations", "taux directeur", "politique monétaire", "résumé des délibérations")),
    ("Enquêtes", ("survey", "consumer expectations", "market participants", "loan officer", "enquête", "attentes des consommateurs", "participants au marché", "responsables du crédit")),
    ("Stabilité financière", ("financial stability", "stabilité financière")),
)


@dataclass(frozen=True, slots=True)
class HtmlBlock:
    tag: str
    text: str
    href: str | None = None
    is_release_title: bool = False


class _BlockParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[HtmlBlock] = []
        self._stack: list[dict[str, object]] = []
        self._skip_depth = 0
        self._anchor_href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.casefold()
        if tag in _SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if tag == "a":
            self._anchor_href = dict(attrs).get("href")
            if self._anchor_href:
                for frame in self._stack:
                    if not frame.get("href"):
                        frame["href"] = self._anchor_href
        if tag in _BLOCK_TAGS:
            classes = (dict(attrs).get("class") or "").split()
            self._stack.append({
                "tag": tag, "parts": [], "href": self._anchor_href,
                "release": "rtitle" in classes,
            })

    def handle_data(self, data: str) -> None:
        if self._skip_depth or not self._stack:
            return
        for frame in self._stack:
            parts = frame["parts"]
            assert isinstance(parts, list)
            parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.casefold()
        if tag in _SKIP_TAGS:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth:
            return
        if tag == "a":
            self._anchor_href = None
        if tag not in _BLOCK_TAGS:
            return
        for index in range(len(self._stack) - 1, -1, -1):
            frame = self._stack[index]
            if frame["tag"] != tag:
                continue
            self._stack.pop(index)
            parts = frame["parts"]
            assert isinstance(parts, list)
            text = _clean_text(" ".join(str(part) for part in parts))
            if text:
                href = frame.get("href")
                self.blocks.append(
                    HtmlBlock(tag=tag, text=text, href=str(href) if href else None,
                              is_release_title=bool(frame["release"]))
                )
            break


def _clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(value or "")).strip()


def _extract_blocks(content: str) -> list[HtmlBlock]:
    parser = _BlockParser()
    parser.feed(content)
    output: list[HtmlBlock] = []
    for block in parser.blocks:
        if not output or block != output[-1]:
            output.append(block)
    return output


def _parse_full_date(value: str) -> date | None:
    cleaned = _clean_text(value)

    match = _FULL_DATE_MONTH_FIRST_RE.match(cleaned)
    if match:
        month_name, day_value, year_value = match.groups()
        return date(
            int(year_value),
            _MONTHS[month_name.casefold()],
            int(day_value),
        )

    match = _FULL_DATE_DAY_FIRST_RE.match(cleaned)
    if match:
        day_value, month_name, year_value = match.groups()
        return date(
            int(year_value),
            _MONTHS[month_name.casefold()],
            int(day_value),
        )

    return None


def _parse_short_date(value: str, year: int) -> date | None:
    cleaned = _clean_text(value)

    match = _SHORT_DATE_MONTH_FIRST_RE.match(cleaned)
    if match:
        month_name, day_value = match.groups()
        return date(
            year,
            _MONTHS[month_name.casefold()],
            int(day_value),
        )

    match = _SHORT_DATE_DAY_FIRST_RE.match(cleaned)
    if match:
        day_value, month_name = match.groups()
        return date(
            year,
            _MONTHS[month_name.casefold()],
            int(day_value),
        )

    return None


def _importance(title: str) -> str:
    lowered = title.casefold()
    if any(keyword in lowered for keyword in _HIGH_KEYWORDS):
        return "Élevée"
    if any(keyword in lowered for keyword in _MEDIUM_KEYWORDS):
        return "Moyenne"
    return "Faible"


def _category(title: str) -> str:
    lowered = title.casefold()
    for category, keywords in _CATEGORY_RULES:
        if any(keyword in lowered for keyword in keywords):
            return category
    return "Autre"


def _event_id(source: str, title: str, starts_at: datetime) -> str:
    payload = f"{source}|{title.casefold()}|{starts_at.isoformat()}"
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:16]


def _event(
    *,
    source: str,
    title: str,
    day: date,
    event_time: time,
    url: str,
    description: str | None = None,
) -> EconomicEvent:
    starts_at = datetime.combine(day, event_time, tzinfo=TORONTO)
    region_text = f"{title} {description or ''}"
    return EconomicEvent(
        id=_event_id(source, title, starts_at),
        title=title,
        country="Canada",
        currency="CAD",
        category=_category(title),
        importance=_importance(title),
        starts_at=starts_at,
        source=source,
        url=url,
        description=description,
        regions=(
            ["CA"]
            if source == "Banque du Canada"
            else economic_regions(region_text)
        ),
    )


def _strip_statcan_item(value: str) -> str:
    text = _NUMBER_PREFIX_RE.sub("", _clean_text(value))
    text = re.sub(r"^\(lockup\)\s*", "", text, flags=re.IGNORECASE)
    text = _PHONE_RE.sub("", text).strip(" -–—")
    return text


def _parse_statcan_html(
    content: str,
    *,
    now: datetime,
    language: str = "en",
    url: str | None = None,
) -> list[EconomicEvent]:
    blocks = _extract_blocks(content)
    source_url = url or STATCAN_URLS[language]
    year = now.astimezone(TORONTO).year
    for block in blocks:
        if block.tag in {"h1", "h2"} and "upcoming releases" not in block.text.casefold():
            year_match = _YEAR_RE.search(block.text)
            if year_match:
                year = int(year_match.group(1))
                break

    current_day: date | None = None
    events: list[EconomicEvent] = []
    # StatCan's list has optional </li> tags and separate contact paragraphs.
    # rtitle includes the reference period, even for the last item of each day.
    structured = any(block.is_release_title for block in blocks)
    for block in blocks:
        parsed_day = _parse_short_date(block.text, year)
        if parsed_day is not None and block.tag in {"h2", "h3", "h4"}:
            if current_day and current_day.month == 12 and parsed_day.month == 1:
                year += 1
                parsed_day = parsed_day.replace(year=year)
            current_day = parsed_day
            continue
        is_release = block.is_release_title if structured else block.tag == "li"
        if current_day is None or not is_release:
            continue
        title = _strip_statcan_item(block.text)
        if not title or title.casefold().startswith("contact"):
            continue
        if re.fullmatch(r"\([^)]*\)", title):
            continue
        if len(title) < 5:
            continue
        events.append(
            _event(
                source="Statistique Canada",
                title=title,
                day=current_day,
                event_time=time(8, 30),
                url=release_url(source_url, block.href),
                description=release_note(language),
            )
        )

    cutoff = now.astimezone(TORONTO) - timedelta(hours=2)
    return [event for event in events if event.starts_at >= cutoff]


def _parse_statcan_json(
    content: str,
    *,
    now: datetime,
    language: str = "en",
    url: str | None = None,
) -> list[EconomicEvent]:
    """Parse StatCan's official JavaScript-array calendar service safely.

    The service documentation calls the response a JavaScript Array and its
    example uses unquoted object keys. Accept both that representation and
    strict JSON without evaluating remote code.
    """
    source_url = url or STATCAN_JSON_URLS[language]
    try:
        payload = json.loads(content)
    except json.JSONDecodeError:
        normalized = re.sub(
            r"([,{]\s*)(date|type|title|description|url)\s*:",
            r'\1"\2":',
            content,
        )
        payload = json.loads(normalized)
    if not isinstance(payload, list):
        raise ValueError("Le calendrier JSON de StatCan n'est pas une liste")

    # Most entries in StatCan's multi-year feed are archived. Skip them
    # before the regional classification, link and model work.
    cutoff = now.astimezone(TORONTO) - timedelta(hours=2)
    release_time = time(8, 30)
    events: list[EconomicEvent] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        title = _clean_text(str(item.get("title") or ""))
        raw_date = str(item.get("date") or "").strip()
        if not title or len(raw_date) < 10:
            continue
        try:
            release_day = date.fromisoformat(raw_date[:10])
        except ValueError:
            continue

        if datetime.combine(release_day, release_time, tzinfo=TORONTO) < cutoff:
            continue
        raw_url = str(item.get("url") or "").strip()
        reference_period = _clean_text(str(item.get("description") or ""))
        events.append(
            _event(
                source="Statistique Canada",
                title=title,
                day=release_day,
                event_time=release_time,
                url=release_url(source_url, raw_url),
                description=release_note(language, reference_period),
            )
        )

    return sorted(events, key=lambda event: event.starts_at)


def _statcan_official_schedule_fallback(
    *,
    now: datetime,
    language: str,
) -> list[EconomicEvent]:
    today = now.astimezone(TORONTO).date()
    if today > STATCAN_ANNUAL_SCHEDULE_VALID_UNTIL:
        return []

    source_url = STATCAN_ANNUAL_SCHEDULE_URLS[language]
    description = (
        "Date du calendrier annuel officiel 2026-2027 de Statistique Canada, "
        "utilisée seulement lorsque les canaux live sont indisponibles."
        if language == "fr"
        else "Date from Statistics Canada's official 2026-2027 annual schedule, "
        "used only when the live channels are unavailable."
    )
    events: list[EconomicEvent] = []
    for raw_day, title_en, title_fr in STATCAN_ANNUAL_SCHEDULE:
        release_day = date.fromisoformat(raw_day)
        if release_day < today:
            continue
        events.append(
            _event(
                source="Statistique Canada",
                title=title_fr if language == "fr" else title_en,
                day=release_day,
                event_time=time(8, 30),
                url=source_url,
                description=description,
            )
        )
    return events


def statcan_official_schedule_events(
    *,
    now: datetime,
    language: str,
) -> list[EconomicEvent]:
    """Expose the dated official schedule for bounded downstream fallbacks."""
    normalized_language = "en" if language.lower().startswith("en") else "fr"
    return _statcan_official_schedule_fallback(
        now=now,
        language=normalized_language,
    )


def _is_boc_holiday(title: str) -> bool:
    lowered = title.casefold()
    return any(
        keyword in lowered
        for keyword in (
            "holiday",
            "civic holiday",
            "labour day",
            "thanksgiving day",
            "remembrance day",
            "christmas day",
            "boxing day",
            "truth and reconciliation",
            "jour férié",
            "fête du travail",
            "action de grâce",
            "jour du souvenir",
            "noël",
            "lendemain de noël",
            "vérité et réconciliation",
        )
    )


def _parse_boc_html(
    content: str,
    *,
    now: datetime,
    url: str | None = None,
) -> list[EconomicEvent]:
    blocks = _extract_blocks(content)
    source_url = url or BOC_URLS["en"]
    events: list[EconomicEvent] = []
    for index, block in enumerate(blocks):
        day = _parse_full_date(block.text)
        if day is None:
            continue

        title_block: HtmlBlock | None = None
        for candidate in blocks[index + 1 : index + 6]:
            if _parse_full_date(candidate.text) is not None:
                break
            if candidate.tag in {"h2", "h3", "h4", "h5"} and candidate.text:
                title_block = candidate
                break
        if title_block is None:
            continue
        title = title_block.text
        if _is_boc_holiday(title):
            continue

        parsed_time = None
        description: str | None = None
        for candidate in blocks[index + 1 : index + 10]:
            if candidate is title_block:
                continue
            if _parse_full_date(candidate.text) is not None:
                break
            time_match = _TIME_RE.search(candidate.text)
            if time_match:
                parsed_time = time(int(time_match.group(1)), int(time_match.group(2)))
                continue
            if (
                candidate.tag == "p"
                and len(candidate.text) > 25
                and "content type" not in candidate.text.casefold()
                and "type(s) de contenu" not in candidate.text.casefold()
            ):
                description = candidate.text[:500]
                break

        if parsed_time is None:
            continue
        href = title_block.href
        event_url = urljoin(source_url, href) if href else source_url
        events.append(
            _event(
                source="Banque du Canada",
                title=title,
                day=day,
                event_time=parsed_time,
                url=event_url,
                description=description,
            )
        )

    cutoff = now.astimezone(TORONTO) - timedelta(hours=2)
    deduped: dict[tuple[str, datetime], EconomicEvent] = {}
    for event in events:
        if event.starts_at >= cutoff:
            deduped[(event.title.casefold(), event.starts_at)] = event
    return list(deduped.values())


def _proxy_url(
    resource: str,
    language: str,
) -> str | None:
    base = os.getenv("STATCAN_PROXY_URL", "").strip()
    if not base:
        return None
    separator = "&" if "?" in base else "?"
    return (
        f"{base}{separator}"
        f"{urlencode({'resource': resource, 'lang': language})}"
    )


@dataclass
class _StatCanChannel:
    events: list[EconomicEvent]
    checked_at: datetime
    last_success: datetime | None
    next_check: float
    failed: bool


class CalendarService:
    cache_ttl_seconds = 1800.0
    failure_cache_ttl_seconds = 90.0
    stale_limit = timedelta(hours=24)
    statcan_attempt_seconds = 2.5
    retry_delay = 0.2

    def __init__(self) -> None:
        self._cached: dict[str, CalendarSnapshot] = {}
        self._cached_at: dict[str, float] = {}
        self._refreshing: dict[str, asyncio.Task[CalendarSnapshot]] = {}
        self._statcan: dict[tuple[str, str], _StatCanChannel] = {}
        self._tls: ssl.SSLContext | None = None
        self._tls_lock = asyncio.Lock()
        self._boc = {language: BankCalendar() for language in CALENDAR_LANGUAGES}
        self._statcan_locks = {language: asyncio.Lock() for language in CALENDAR_LANGUAGES}

    async def _verified_tls(self) -> ssl.SSLContext:
        # Loading the default CA bundle can block the event loop for seconds on
        # Windows. Reuse httpx's normal, fully verified trust context.
        if self._tls is None:
            async with self._tls_lock:
                if self._tls is None:
                    self._tls = await asyncio.to_thread(httpx.create_ssl_context)
        return self._tls

    @staticmethod
    def _normalize_language(
        language: str,
    ) -> str:
        return (
            "en"
            if language.strip().lower() == "en"
            else "fr"
        )

    def _cache_is_fresh(
        self,
        language: str,
        now: float,
    ) -> bool:
        cached = self._cached.get(language)
        cached_at = self._cached_at.get(
            language,
            0.0,
        )
        if cached is None:
            return False
        return now - cached_at < cached.refresh_after_seconds

    async def _load_channel(
        self,
        client: httpx.AsyncClient,
        now: datetime,
        language: str,
        kind: str,
    ) -> _StatCanChannel:
        """Each channel has its own freshness and last successful publication set."""
        key = (language, kind)
        cached = self._statcan.get(key)
        if cached and monotonic() < cached.next_check:
            return cached

        is_json = kind == "json"
        url = (STATCAN_JSON_URLS if is_json else STATCAN_URLS)[language]
        parse = _parse_statcan_json if is_json else _parse_statcan_html
        proxy = _proxy_url("calendar-json" if is_json else "calendar", language)
        delay = self.failure_cache_ttl_seconds
        # At most two requests, including a potential switch to the official feed.
        retry_delay = self.retry_delay
        for attempt, target in enumerate((proxy or url, url), start=1):
            if attempt == 2:
                await asyncio.sleep(retry_delay)
            via_relay = bool(proxy) and attempt == 1
            channel = "proxy" if via_relay else "direct"
            started = monotonic()
            code = None
            try:
                async with asyncio.timeout(self.statcan_attempt_seconds):
                    response = await client.get(target)
                code = response.status_code
                response.raise_for_status()
                content = response.text
                if not is_json and "<html" not in content[:1000].casefold() and "<!doctype html" not in content[:1000].casefold():
                    raise ValueError("Invalid HTML")
                events = parse(content, now=now, language=language, url=url)
                if not events:
                    raise ValueError("No upcoming releases")
            except (TimeoutError, httpx.HTTPError, ValueError, TypeError, OverflowError) as exc:
                logger.warning(
                    "statcan_feed lang=%s kind=%s channel=%s attempt=%d error=%s status=%s duration_ms=%d",
                    language, kind, channel, attempt, type(exc).__name__, code, round((monotonic() - started) * 1000),
                )
                if code in (429, 503):
                    delay = _retry_delay(response.headers.get("retry-after", ""), now, 3600)
                    break
                # Older relays accept "calendar" but reject "calendar-json".
                # Use only the fixed public JSON URL, never retry a direct 400.
                if via_relay and is_json and code == 400:
                    retry_delay = 0
                    continue
                if not (isinstance(exc, (TimeoutError, *_RETRYABLE_ERRORS))
                        or (code and code >= 500) or (via_relay and code == 200)):
                    break
            else:
                logger.info(
                    "statcan_feed lang=%s kind=%s channel=%s attempt=%d status=%d events=%d duration_ms=%d",
                    language, kind, channel, attempt, code, len(events), round((monotonic() - started) * 1000),
                )
                checked = datetime.now(UTC)
                result = _StatCanChannel(events, checked, checked, monotonic() + self.cache_ttl_seconds, False)
                self._statcan[key] = result
                return result

        result = _StatCanChannel(
            cached.events if cached else [], datetime.now(UTC), cached.last_success if cached else None,
            monotonic() + delay, True,
        )
        self._statcan[key] = result
        return result

    def _statcan_due(self, language: str) -> float:
        return min(
            (channel.next_check for (lang, _), channel in self._statcan.items() if lang == language),
            default=monotonic() + self.cache_ttl_seconds,
        )

    async def get_statcan_events(
        self, language: str = "fr",
    ) -> tuple[list[EconomicEvent], FeedStatus]:
        """Provincial and national requests share both channels, independently of the Bank."""
        language = self._normalize_language(language)
        async with self._statcan_locks[language]:
            now = datetime.now(UTC)
            if (language, "html") not in self._statcan or (language, "json") not in self._statcan or self._statcan_due(language) <= monotonic():
                async with httpx.AsyncClient(
                    verify=await self._verified_tls(),
                    timeout=self.statcan_attempt_seconds,
                    headers={
                        "User-Agent": "Anatole/2.0 (+https://github.com/sodia48/anatole)",
                        "Accept": "application/json,text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
                        "Accept-Language": language + "-CA",
                    },
                    follow_redirects=True,
                ) as client:
                    await asyncio.gather(
                        self._load_channel(client, now, language, "json"),
                        self._load_channel(client, now, language, "html"),
                    )
            channels = [self._statcan[language, kind] for kind in ("json", "html")]
            cutoff = now - timedelta(hours=2)
            rows = [
                [event for event in channel.events if event.starts_at >= cutoff]
                if channel.last_success and now - channel.last_success <= self.stale_limit else []
                for channel in channels
            ]
            events = merge_statcan_events(*rows)
            fr = language == "fr"
            latest = [c.last_success for c, found in zip(channels, rows) if found and c.last_success]
            if events:
                fresh = sum(bool(found) and not c.failed for c, found in zip(channels, rows))
                status = ("stale", "partial", "ok")[fresh]
                detail = (f"{len(events)} événements" if fr else f"{len(events)} events")
                if fresh < 2:
                    detail += " · " + ", ".join(
                        f"{label} " + (("en cache" if fr else "cached") if found else
                                      ("indisponible" if fr else "unavailable"))
                        for label, c, found in zip(("JSON", "HTML"), channels, rows) if c.failed or not found
                    )
            else:
                events = _statcan_official_schedule_fallback(now=now, language=language)
                status = "unavailable"
                detail = ("Calendrier annuel officiel daté." if fr else "Dated annual schedule.") if events else (
                    "Aucune date vérifiable." if fr else "No verifiable dates."
                )
            return events, FeedStatus(
                source="Statistique Canada — Indicateurs clés",
                status=status, detail=detail,
                checked_at=max(c.checked_at for c in channels),
                last_success_at=min(latest, default=None),
                source_url=events[0].url if not latest and events else STATCAN_URLS[language],
            )

    async def _fetch_boc(
        self,
        client: httpx.AsyncClient,
        now: datetime,
        language: str,
    ) -> tuple[list[EconomicEvent], FeedStatus]:
        releases, status = await self._boc[language].get(client, now, language)
        events = [
            _event(source="Banque du Canada", title=item.title, day=item.day,
                   event_time=item.at, url=item.url)
            for item in releases
        ]
        return events, status

    async def _refresh_snapshot(self, language: str) -> CalendarSnapshot:
        now = datetime.now(UTC)
        async with httpx.AsyncClient(verify=await self._verified_tls()) as client:
            (stats, stat_status), (bank, bank_status) = await asyncio.gather(
                self.get_statcan_events(language),
                self._fetch_boc(client, now, language),
            )

        # Each provider has already resolved its own identities. Distinct
        # reference periods may share a title and publication timestamp.
        events = sorted(stats + bank, key=lambda event: event.starts_at)
        next_check = min(self._statcan_due(language), self._boc[language].next_check)
        snapshot = CalendarSnapshot(
            events=events,
            source_statuses=[stat_status, bank_status],
            generated_at=now,
            refresh_after_seconds=max(1, ceil(min(self.cache_ttl_seconds, next_check - monotonic()))),
        )
        self._cached[language] = snapshot
        self._cached_at[language] = monotonic()
        return snapshot

    def _finish_refresh(self, language: str, task: asyncio.Task[CalendarSnapshot]) -> None:
        self._refreshing.pop(language, None)
        if not task.cancelled() and (error := task.exception()) is not None:
            logger.warning("calendar_refresh_failed lang=%s error=%s", language, type(error).__name__)

    async def get_snapshot(self, language: str = "fr") -> CalendarSnapshot:
        language = self._normalize_language(language)
        clock = monotonic()
        if self._cache_is_fresh(language, clock):
            return self._cached[language]

        # The warmer and all HTTP callers join one task per language. A
        # disconnect must not abort another caller's refresh.
        task = self._refreshing.get(language)
        if task is None:
            task = asyncio.create_task(self._refresh_snapshot(language))
            self._refreshing[language] = task
            task.add_done_callback(lambda done: self._finish_refresh(language, done))

        cached = self._cached.get(language)
        now = datetime.now(UTC)
        if cached and now - cached.generated_at < self.stale_limit:
            events = [
                event for event in cached.events
                if event.starts_at >= (now if event.source == "Banque du Canada" else now - timedelta(hours=2))
            ]
            if events:
                message = "Actualisation en cours." if language == "fr" else "Refreshing."
                due = (self._statcan_due(language), self._boc[language].next_check)
                statuses = [
                    status.model_copy(update={"status": "stale", "detail": message})
                    if status.status == "ok" and deadline <= clock else status
                    for status, deadline in zip(cached.source_statuses, due)
                ]
                return cached.model_copy(update={
                    "events": events, "source_statuses": statuses, "refresh_after_seconds": 30,
                })
        return await asyncio.shield(task)


calendar_service = CalendarService()
