from __future__ import annotations

import asyncio
import hashlib
import html
import io
import logging
import os
import re
import tempfile
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from html.parser import HTMLParser
from time import monotonic
from typing import Any
from urllib.parse import urljoin
from xml.etree import ElementTree

import httpx

from app.schemas.ipo_insiders import (
    IpoInstrumentType,
    IpoItem,
    IpoSnapshot,
    IpoSourceStatus,
    IpoSummary,
)


TMX_URL = "https://www.tsx.com/en/news/new-company-listings"
SEC_CURRENT_URL = "https://www.sec.gov/cgi-bin/browse-edgar"
SEC_FORM_PREFIX = re.compile(
    r"^\s*(S-1MEF|S-1/A|S-1|F-1MEF|F-1/A|F-1|424B4)\s*[-:]\s*",
    re.IGNORECASE,
)
LOG = logging.getLogger(__name__)
CACHE_SECONDS = 1800
STALE_SECONDS = 6 * 3600
RETRY_SECONDS = 60
PUBLISHED = {"final", "range", "reference"}
REQUEST_TIMEOUT_SECONDS = 22
PRICE_ENRICHMENT_LIMIT = int(os.getenv("IPO_PRICE_ENRICHMENT_LIMIT", "90"))
PRICE_CONCURRENCY = max(2, int(os.getenv("IPO_PRICE_CONCURRENCY", "8")))

INSTRUMENT_LABELS = {
    "company": "Société",
    "etf": "ETF",
    "cdr": "CDR",
    "fund": "Fonds",
    "other": "Autre",
}


@dataclass(frozen=True)
class PriceData:
    status: str = "not_published"
    verified_at: datetime | None = None
    price: float | None = None
    low: float | None = None
    high: float | None = None
    currency: str = ""
    label: str = "Prix non publié"
    source_url: str | None = None
    instrument_type: IpoInstrumentType | None = None

    @property
    def published(self) -> bool:
        return self.status in PUBLISHED


def unavailable(url: str) -> PriceData:
    return PriceData(status="unavailable", label="Document indisponible", source_url=url)


class TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[dict[str, str]]] = []
        self._row: list[dict[str, str]] | None = None
        self._cell: dict[str, str] | None = None
        self._parts: list[str] = []
        self._href = ""

    def handle_starttag(self, tag, attrs) -> None:
        tag = tag.lower()
        if tag == "tr":
            self._row = []
        elif tag in {"td", "th"} and self._row is not None:
            self._cell = {"text": "", "href": ""}
            self._parts = []
            self._href = ""
        elif tag == "a" and self._cell is not None:
            self._href = str(dict(attrs).get("href") or "")

    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"td", "th"} and self._cell is not None:
            self._cell["text"] = " ".join(" ".join(self._parts).split())
            self._cell["href"] = self._href
            if self._row is not None:
                self._row.append(self._cell)
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._row:
                self.rows.append(self._row)
            self._row = None


class PlainTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        cleaned = clean_text(data)
        if cleaned:
            self.parts.append(cleaned)

    def text(self) -> str:
        return " ".join(self.parts)


def clean_text(value: Any) -> str:
    return " ".join(
        html.unescape(str(value or "")).replace("\xa0", " ").split()
    ).strip()


def html_to_text(value: str) -> str:
    parser = PlainTextParser()
    parser.feed(value)
    return parser.text()


def parse_datetime(value: str) -> datetime | None:
    text = clean_text(value)
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        return (
            parsed.replace(tzinfo=UTC)
            if parsed.tzinfo is None
            else parsed.astimezone(UTC)
        )
    except ValueError:
        pass
    for fmt in ("%B %d, %Y", "%b %d, %Y", "%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    return None


def parse_number(value: str) -> float | None:
    try:
        return float(value.replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def normalize_currency(token: str, default: str) -> str:
    value = clean_text(token).upper().replace(" ", "")
    if value in {"C$", "CAD", "CAD$", "CDN$", "CDN"}:
        return "CAD"
    if value in {"US$", "USD", "USD$"}:
        return "USD"
    if value == "$":
        return default
    return default


def price_label(
    status: str,
    *,
    price: float | None = None,
    low: float | None = None,
    high: float | None = None,
    currency: str = "",
) -> str:
    suffix = f" {currency}" if currency else ""
    if status == "final" and price is not None:
        return f"{price:,.2f}{suffix}"
    if status == "range" and low is not None and high is not None:
        return f"{low:,.2f}–{high:,.2f}{suffix}"
    if status == "reference" and price is not None:
        return f"≈ {price:,.2f}{suffix}"
    return "Prix non publié"


def extract_company_symbols(value: str) -> tuple[str, list[str]]:
    text = clean_text(value)
    match = re.search(r"\(([^()]*)\)\s*$", text)
    if match is None:
        return text, []
    company = text[: match.start()].strip()
    symbols = [
        part.strip().upper()
        for part in match.group(1).split(",")
        if part.strip()
    ]
    return company or text, symbols


def classify_instrument(company: str) -> str:
    text = f" {company.lower()} "
    if " cdr " in text or "cdr (" in text:
        return "cdr"
    if any(
        token in text
        for token in (" etf ", "exchange traded fund", "highshares", "coreshares")
    ):
        return "etf"
    if any(
        token in text
        for token in (" fund ", " fonds ", " portfolio ", " pool ", " class ")
    ):
        return "fund"
    if any(token in text for token in (" warrant", " debenture", " notes ")):
        return "other"
    return "company"


def item_id(*parts: str) -> str:
    return hashlib.sha1("|".join(parts).encode()).hexdigest()[:18]


def parse_tmx_listings(html_text: str) -> list[IpoItem]:
    parser = TableParser()
    parser.feed(html_text)
    output: list[IpoItem] = []
    for row in parser.rows:
        if len(row) < 2:
            continue
        date_text = clean_text(row[0].get("text"))
        company_text = clean_text(row[1].get("text"))
        if not date_text or not company_text or date_text.lower() == "date":
            continue
        event_date = parse_datetime(date_text)
        if event_date is None:
            continue
        company, symbols = extract_company_symbols(company_text)
        instrument_type = classify_instrument(company)
        symbol = symbols[0] if symbols else ""
        output.append(
            IpoItem(
                id=item_id("tmx", event_date.date().isoformat(), company, symbol),
                event_date=event_date,
                company=company,
                symbol=symbol,
                symbols=symbols,
                exchange="TSX / TSXV",
                country="Canada",
                event_type="Nouvelle inscription",
                status="Cotée",
                instrument_type=instrument_type,
                instrument_label=INSTRUMENT_LABELS[instrument_type],
                source_name="TMX — nouvelles inscriptions",
                source_url=urljoin(TMX_URL, row[1].get("href") or TMX_URL),
                official=True,
                confidence_score=95,
                focus_available=instrument_type == "company" and bool(symbol),
            )
        )
    return output


def _tmx_security(html_text: str, symbol: str) -> tuple[str, str | None]:
    """Match the symbol in either layout. None permits the single-issue parser."""
    table = TableParser()
    table.feed(html_text)
    columns: list[str] = []
    fields: dict[str, str] = {}
    for row in table.rows:
        cells = [cell["text"].strip().lower() for cell in row]
        if {"security", "symbol"} <= set(cells):
            columns = cells
        elif columns and len(cells) == len(columns):
            issue = dict(zip(columns, cells))
            if issue["symbol"] == symbol.lower():
                return issue["security"], issue.get("issue price", "")
        elif len(cells) == 2:
            fields[cells[0].rstrip(":")] = cells[1]
    # Never borrow a neighbouring security's price from a multi-issue notice.
    if columns:
        return "", ""
    if fields.get("symbol") == symbol.lower():
        return fields.get("security", ""), None
    if "symbol" in fields:
        return "", ""
    return "", None


def parse_tmx_issue_price(
    html_text: str, source_url: str = "", *, symbol: str = ""
) -> PriceData:
    text = html_to_text(html_text)
    trading_currency_match = re.search(
        r"Trading currency\s*:?\s*(CDN\$|CAD\$?|C\$|USD\$?|US\$)",
        text,
        flags=re.IGNORECASE,
    )
    default_currency = normalize_currency(
        trading_currency_match.group(1) if trading_currency_match else "",
        "",
    )
    security, raw = _tmx_security(html_text, symbol) if symbol else ("", None)
    instrument: IpoInstrumentType | None = None
    if re.search(r"\betf\b", security):
        instrument = "etf"
    elif re.search(r"\b(?:preferred|preference)\b", security):
        instrument = "other"
    if raw is not None:
        match = re.fullmatch(
            r"(?P<currency>CDN\$|CAD\$?|C\$|USD\$?|US\$|\$)\s*"
            r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
            raw,
            flags=re.IGNORECASE,
        )
    else:
        match = re.search(
            r"Issue price per security\s*:?\s*"
            r"(?P<currency>CDN\$|CAD\$?|C\$|USD\$?|US\$|\$)?\s*"
            r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
            text,
            flags=re.IGNORECASE,
        )
    if raw is None and match is None:
        match = re.search(
            r"(?:Initial public offering|Offering) price(?: per security)?\s*:?\s*"
            r"(?P<currency>CDN\$|CAD\$?|C\$|USD\$?|US\$|\$)?\s*"
            r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
            text,
            flags=re.IGNORECASE,
        )
    if match is None:
        return PriceData(source_url=source_url or None, instrument_type=instrument)
    currency, price = _currency_and_number(match, default_currency)
    if price is None or price <= 0:
        return PriceData(source_url=source_url or None, instrument_type=instrument)
    return PriceData(
        status="final",
        price=price,
        currency=currency,
        label=price_label("final", price=price, currency=currency),
        source_url=source_url or None,
        instrument_type=instrument,
    )


def find_node(entry: ElementTree.Element, name: str) -> ElementTree.Element | None:
    namespace = "{http://www.w3.org/2005/Atom}"
    node = entry.find(f"{namespace}{name}")
    return node if node is not None else entry.find(name)


def sec_company_from_title(title: str, form: str) -> tuple[str, str]:
    text = SEC_FORM_PREFIX.sub("", clean_text(title))
    text = re.sub(
        r"\s*\(\d{7,12}\)\s*\(Filer\)\s*$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\s*\(CIK[^)]*\)\s*$",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()
    symbol_match = re.search(r"\(([A-Z][A-Z0-9.\-]{1,9})\)\s*$", text)
    symbol = ""
    if symbol_match is not None:
        symbol = symbol_match.group(1)
        text = text[: symbol_match.start()].strip()
    return text, symbol


def parse_sec_atom(xml_text: str, form: str) -> list[IpoItem]:
    try:
        root = ElementTree.fromstring(xml_text)
    except ElementTree.ParseError:
        return []
    namespace = "{http://www.w3.org/2005/Atom}"
    entries = root.findall(f"{namespace}entry") or root.findall("entry")
    output: list[IpoItem] = []
    for entry in entries:
        title_node = find_node(entry, "title")
        updated_node = find_node(entry, "updated")
        link_node = find_node(entry, "link")
        title = clean_text(title_node.text if title_node is not None else "")
        prefix = SEC_FORM_PREFIX.match(title)
        filing_form = prefix.group(1).upper() if prefix else form
        company, symbol = sec_company_from_title(title, filing_form)
        if not company:
            continue
        source_url = (
            str(link_node.attrib.get("href") or "")
            if link_node is not None
            else "https://www.sec.gov/search-filings"
        )
        output.append(
            IpoItem(
                id=item_id("sec", filing_form, company, source_url),
                event_date=parse_datetime(
                    updated_node.text if updated_node is not None else ""
                ),
                company=company,
                symbol=symbol,
                symbols=[symbol] if symbol else [],
                exchange="NYSE / Nasdaq à confirmer",
                country="États-Unis",
                event_type=f"Dépôt réglementaire {filing_form}",
                status="Dossier déposé",
                instrument_type="company",
                instrument_label="Société",
                source_name=f"SEC EDGAR — formulaire {filing_form}",
                source_url=source_url,
                official=True,
                confidence_score=85,
                focus_available=False,
            )
        )
    return output


def extract_sec_primary_document_url(index_html: str, index_url: str) -> str | None:
    for row_match in re.finditer(
        r"<tr[^>]*>(?P<row>.*?)</tr>",
        index_html,
        flags=re.IGNORECASE | re.DOTALL,
    ):
        row = row_match.group("row")
        if not re.search(
            r">\s*(?:S-1MEF|S-1/A|S-1|F-1/A|F-1|424B4)\s*<",
            row,
            flags=re.IGNORECASE,
        ):
            continue
        href_match = re.search(
            r'href=["\'](?P<href>[^"\']+\.(?:htm|html))["\']',
            row,
            flags=re.IGNORECASE,
        )
        if href_match:
            return urljoin(index_url, href_match.group("href"))
    for href in re.findall(
        r'href=["\']([^"\']+\.(?:htm|html))["\']',
        index_html,
        flags=re.IGNORECASE,
    ):
        if "-index." not in href.lower() and "/ixviewer/" not in href.lower():
            return urljoin(index_url, href)
    return None


def _currency_and_number(match: re.Match[str], default: str = "USD") -> tuple[str, float | None]:
    token = match.groupdict().get("currency")
    currency = normalize_currency(token, default) if token else ""
    value = parse_number(match.group("price"))
    return currency, value


def parse_sec_offer_price(html_text: str, source_url: str = "") -> PriceData:
    text = html_to_text(html_text)

    range_patterns = (
        r"(?:initial public offering price|public offering price|offering price|price range)"
        r".{0,180}?(?:between|from)\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<low>[0-9][0-9,]*(?:\.[0-9]+)?)\s*"
        r"(?:and|to|through|-)\s*"
        r"(?P<currency2>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<high>[0-9][0-9,]*(?:\.[0-9]+)?)",
        r"(?:between|from)\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<low>[0-9][0-9,]*(?:\.[0-9]+)?)\s*"
        r"(?:and|to|through|-)\s*"
        r"(?P<currency2>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<high>[0-9][0-9,]*(?:\.[0-9]+)?)"
        r".{0,100}?(?:per share|per unit|initial public offering)",
    )
    for pattern in range_patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE | re.DOTALL)
        if match is None:
            continue
        low = parse_number(match.group("low"))
        high = parse_number(match.group("high"))
        if low is None or high is None or low <= 0 or high < low:
            continue
        token = match.group("currency") or match.group("currency2")
        currency = normalize_currency(token, "USD") if token else ""
        return PriceData(
            status="range",
            low=low,
            high=high,
            currency=currency,
            label=price_label("range", low=low, high=high, currency=currency),
            source_url=source_url or None,
        )

    reference_match = re.search(
        r"(?:assumed|estimated)\s+(?:initial\s+)?public offering price"
        r".{0,80}?(?:of|is|at)\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
        text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if reference_match is not None:
        currency, value = _currency_and_number(reference_match)
        if value is not None and value > 0:
            return PriceData(
                status="reference",
                price=value,
                currency=currency,
                label=price_label("reference", price=value, currency=currency),
                source_url=source_url or None,
            )

    final_patterns = (
        r"(?:initial public offering price|public offering price|offering price)"
        r"(?:\s+(?:for|of)\s+.{0,100}?)?\s*"
        r"(?:is|was|will be|of|at)\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)"
        r"(?:\s+per\s+(?:share|unit|ADS|common share))?",
        r"(?:we are offering|we are offering to sell).{0,220}?"
        r"(?:at an offering price of|at a price to the public of)\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)?\s*"
        r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
        r"Public offering price\s*(?:per\s+[^$]{0,60})?\s*"
        r"(?P<currency>US\$|USD\$?|C\$|CAD\$?|\$)\s*"
        r"(?P<price>[0-9][0-9,]*(?:\.[0-9]+)?)",
    )
    for pattern in final_patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE | re.DOTALL)
        if match is None:
            continue
        currency, value = _currency_and_number(match)
        if value is None or value <= 0:
            continue
        return PriceData(
            status="final",
            price=value,
            currency=currency,
            label=price_label("final", price=value, currency=currency),
            source_url=source_url or None,
        )

    return PriceData(source_url=source_url or None)


def apply_price(item: IpoItem, price: PriceData) -> IpoItem:
    if price.instrument_type:
        item = item.model_copy(update={
            "instrument_type": price.instrument_type,
            "instrument_label": INSTRUMENT_LABELS[price.instrument_type],
            "focus_available": False,
        })
    if not price.published:
        return item.model_copy(update={
            "offer_price_status": price.status, "offer_price_label": price.label,
            "price_source_url": price.source_url, "price_verified_at": price.verified_at,
        })
    confidence = item.confidence_score
    if price.status == "final":
        confidence = max(confidence, 97)
    elif price.status == "range":
        confidence = max(confidence, 92)
    elif price.status == "reference":
        confidence = max(confidence, 78)
    return item.model_copy(
        update={
            "price_verified_at": price.verified_at,
            "offer_price": price.price,
            "offer_price_low": price.low,
            "offer_price_high": price.high,
            "offer_currency": price.currency,
            "offer_price_status": price.status,
            "offer_price_label": price.label,
            "price_source_url": price.source_url,
            "confidence_score": confidence,
        }
    )


def deduplicate_ipo_items(items: list[IpoItem]) -> list[IpoItem]:
    output: list[IpoItem] = []
    seen: set[str] = set()
    for item in sorted(
        items,
        key=lambda current: current.event_date
        or datetime.min.replace(tzinfo=UTC),
        reverse=True,
    ):
        # Event IDs include the TMX listing date or the SEC filing URL.
        # A second filing by the same issuer must survive pagination.
        if item.id in seen:
            continue
        seen.add(item.id)
        output.append(item)
    return output


def summarize_ipo(items: list[IpoItem]) -> IpoSummary:
    return IpoSummary(
        total=len(items),
        canada=sum(item.country == "Canada" for item in items),
        united_states=sum(item.country == "États-Unis" for item in items),
        companies=sum(item.instrument_type == "company" for item in items),
        newly_listed=sum(item.status == "Cotée" for item in items),
        regulatory_filings=sum(item.status == "Dossier déposé" for item in items),
    )


class IpoService:
    def __init__(self) -> None:
        self._cached: IpoSnapshot | None = None
        self._cached_at = 0.0
        self._failed_lists: set[str] = set()
        self._verified: dict[str, tuple[float, list[IpoItem], IpoSourceStatus]] = {}
        self._refresh: asyncio.Task[IpoSnapshot] | None = None
        self._enrichment: asyncio.Task[None] | None = None
        self._active_groups = None
        self._lock = asyncio.Lock()
        # All three feeds refresh together. Keep a single budget for detail documents.
        self._price_slots = asyncio.Semaphore(PRICE_CONCURRENCY)
        self._price_cache: dict[str, tuple[float, PriceData]] = {}
        # No price is inferred from a transport failure. Only hold a retry
        # deadline, scoped to this generation's eligible document identities.
        self._retry_prices: dict[str, float] = {}

    @staticmethod
    def headers(sec: bool = False) -> dict[str, str]:
        if sec:
            return {
                "User-Agent": os.getenv(
                    "SEC_USER_AGENT",
                    "Anatole/0.5.2 https://github.com/sodia48/anatole",
                ),
                "Accept": "text/html,application/xhtml+xml,application/xml,text/xml,*/*",
            }
        return {
            "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 Chrome/149 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "fr-CA,fr;q=0.9,en;q=0.8",
        }

    async def cached_price(self, key: str) -> PriceData | None:
        cached = self._price_cache.get(key)
        if cached and monotonic() - cached[0] < CACHE_SECONDS * 4:
            return cached[1]
        return None

    async def _document(self, client: httpx.AsyncClient, url: str, *, sec: bool = False) -> str:
        # HTTPX .get() retains both the entire body and its decoded text. Spool
        # large responses until complete, then decode only the document being
        # parsed. Cancellation and read errors close both stream and scratch.
        with tempfile.SpooledTemporaryFile(max_size=128 * 1024) as body:
            async with client.stream("GET", url, headers=self.headers(sec=sec)) as response:
                response.raise_for_status()
                encoding = response.encoding or "utf-8"
                async for block in response.aiter_bytes(chunk_size=65536):
                    body.write(block)
            body.seek(0)
            with io.TextIOWrapper(body, encoding=encoding, errors="replace", newline="") as text:
                document = text.read()
                if not document.strip() or "<title>Access Denied" in document or "Undeclared Automated Tool" in document:
                    raise ValueError("No readable official document")
                return document

    async def tmx_price(
        self,
        client: httpx.AsyncClient,
        item: IpoItem,
    ) -> PriceData:
        cache_key = f"{item.source_url}#{item.symbol}"
        cached = await self.cached_price(cache_key)
        if cached is not None:
            return cached
        if not item.source_url or item.source_url.rstrip("/") == TMX_URL.rstrip("/"):
            return PriceData()
        try:
            document = await self._document(client, item.source_url)
            price = parse_tmx_issue_price(document, item.source_url, symbol=item.symbol)
        except Exception:
            return unavailable(item.source_url)
        price = replace(price, verified_at=datetime.now(UTC))
        self._price_cache[cache_key] = (monotonic(), price)
        return price

    async def sec_price(
        self,
        client: httpx.AsyncClient,
        item: IpoItem,
    ) -> PriceData:
        cached = await self.cached_price(item.source_url)
        if cached is not None:
            return cached
        if not item.source_url:
            return PriceData()
        document_url = item.source_url
        try:
            source_text = await self._document(client, item.source_url, sec=True)
            if "-index." in item.source_url.lower() or "Filing Detail" in source_text:
                primary = extract_sec_primary_document_url(source_text, item.source_url)
                if not primary:
                    return unavailable(item.source_url)
                document_url = primary
                del source_text
                source_text = await self._document(client, primary, sec=True)
            price = parse_sec_offer_price(source_text, document_url)
        except Exception:
            return unavailable(document_url)
        price = replace(price, verified_at=datetime.now(UTC))
        self._price_cache[item.source_url] = (monotonic(), price)
        return price

    async def _quote(self, client, item):
        async with self._price_slots:
            if item.country == "Canada":
                return await self.tmx_price(client, item)
            return await self.sec_price(client, item)

    async def enrich_prices(
        self,
        client: httpx.AsyncClient,
        items: list[IpoItem],
    ) -> list[IpoItem]:
        candidates = [
            item
            for item in items
            if item.instrument_type == "company"
        ][:PRICE_ENRICHMENT_LIMIT]
        candidate_ids = {item.id for item in candidates}

        async def enrich(item: IpoItem) -> IpoItem:
            if item.id not in candidate_ids:
                return item
            return apply_price(item, await self._quote(client, item))

        return list(await asyncio.gather(*(enrich(item) for item in items)))

    async def download_tmx(self, client: httpx.AsyncClient):
        try:
            response = await client.get(TMX_URL, headers=self.headers())
            response.raise_for_status()
            items = parse_tmx_listings(response.text)
            if not items and not re.search(
                r"\bno (?:new )?listings (?:available|found)\b", html_to_text(response.text), re.I
            ):
                # An empty table (including a headings-only page) is not proof of zero listings.
                return [], IpoSourceStatus(
                    source="TMX", status="partial", count=0,
                    detail="Table vide ou structure non reconnue.", url=TMX_URL,
                )
            return items, IpoSourceStatus(
                source="TMX", status="available", count=len(items), url=TMX_URL, verified_at=datetime.now(UTC),
            )
        except Exception as exc:
            return self._failure("TMX", TMX_URL, exc)

    @staticmethod
    def _failure(source, url, exc):
        return [], IpoSourceStatus(
            source=source, url=url, status="unavailable", count=0,
            detail=f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__,
        )

    async def download_sec(self, client: httpx.AsyncClient, form: str):
        source = f"SEC {form}"
        url = "https://www.sec.gov/search-filings"
        try:
            response = await client.get(
                SEC_CURRENT_URL,
                params={"action": "getcurrent", "type": form, "owner": "exclude", "count": "60", "output": "atom"},
                headers=self.headers(sec=True),
            )
            response.raise_for_status()
            root = ElementTree.fromstring(response.text)
            items = parse_sec_atom(response.text, form)
            atom = "{http://www.w3.org/2005/Atom}"
            entries = root.findall(f"{atom}entry") or root.findall("entry")
            ns = atom if root.tag == atom + "feed" else ""
            # A bare Atom envelope is not positive evidence of zero filings.
            # Accept either of the existing namespaces for populated feeds.
            empty_confirmed = (
                (root.findtext(ns + "title") or "").strip()
                and (root.findtext(ns + "id") or "").strip()
                and parse_datetime(root.findtext(ns + "updated") or "")
                and not any(child.tag.rsplit("}", 1)[-1] == "entry" for child in root.iter())
            )
            if (root.tag not in (f"{atom}feed", "feed") or len(entries) != len(items)
                    or (not entries and not empty_confirmed)):
                return [], IpoSourceStatus(
                    source=source, url=url, status="partial", count=0, detail="Structure Atom non reconnue.",
                )
            return items, IpoSourceStatus(
                source=source, url=url, status="available", count=len(items), verified_at=datetime.now(UTC),
            )
        except Exception as exc:
            return self._failure(source, url, exc)

    @staticmethod
    def _client():
        return httpx.AsyncClient(
            timeout=httpx.Timeout(REQUEST_TIMEOUT_SECONDS, connect=10), follow_redirects=True,
        )

    @staticmethod
    def _key(item):
        return f"{item.source_url}#{item.symbol}" if item.country == "Canada" else item.source_url

    def _expired(self, source):
        if not source.stale:
            return False
        previous = self._verified.get(source.source)
        return not previous or monotonic() - previous[0] >= STALE_SECONDS

    def _publish(self, groups):
        # Always replace the immutable view, never mutate a previously paged response.
        sources = []
        rows = []
        for items, source in groups:
            # A prospectus may finish after a retained listing has expired.
            # Filter each publication without mutating any previously returned page.
            if self._expired(source):
                items = []
                source = source.model_copy(update={"stale": False, "count": 0, "verified_at": None})
            priced = sum(item.offer_price_status in PUBLISHED for item in items)
            pending = sum(item.offer_price_status == "pending" for item in items)
            failed = sum(item.offer_price_status == "unavailable" for item in items)
            sources.append(source.model_copy(update={
                "priced": priced, "pending": pending, "price_errors": failed,
            }))
            rows.extend(items)
        rows = deduplicate_ipo_items(rows)
        incomplete = any(s.status != "available" or s.price_errors for s in sources)
        self._cached = IpoSnapshot(
            items=rows, sources=sources, summary=summarize_ipo(rows), generated_at=datetime.now(UTC),
            prices_pending=sum(item.offer_price_status == "pending" for item in rows),
            refresh_after_seconds=RETRY_SECONDS if incomplete else CACHE_SECONDS,
        )
        return self._cached

    async def _lists(self, force):
        async with self._client() as client:
            async def read(name, fetch, *args):
                previous = self._verified.get(name)
                if not force and previous and name not in self._failed_lists and monotonic() - previous[0] < CACHE_SECONDS:
                    return previous[1:]
                items, status = await fetch(client, *args)
                if status.status == "available":
                    self._failed_lists.discard(name)
                    items = deduplicate_ipo_items(items)
                    status = status.model_copy(update={"count": len(items)})
                    self._verified[name] = (monotonic(), items, status)
                    return items, status
                self._failed_lists.add(name)
                if previous and monotonic() - previous[0] < STALE_SECONDS:
                    items = previous[1]
                    status = status.model_copy(update={
                        "stale": True, "count": len(items), "verified_at": previous[2].verified_at,
                    })
                else:
                    self._verified.pop(name, None)
                return items, status

            results = await asyncio.gather(
                read("TMX", self.download_tmx),
                read("SEC S-1", self.download_sec, "S-1"),
                read("SEC F-1", self.download_sec, "F-1"),
            )

        now = monotonic()
        self._price_cache = {k: v for k, v in self._price_cache.items() if now - v[0] < CACHE_SECONDS * 4}
        groups = []
        jobs = {}
        retries = {}
        for items, status in results:
            prepared = []
            candidates = 0
            for item in items:
                key = self._key(item)
                price = await self.cached_price(key)
                if item.instrument_type == "company":
                    candidates += 1
                if price is None:
                    eligible = (item.instrument_type == "company" and candidates <= PRICE_ENRICHMENT_LIMIT
                                and item.source_url and item.source_url.rstrip("/") not in (
                                    TMX_URL.rstrip("/"), "https://www.sec.gov/search-filings"))
                    if eligible and self._retry_prices.get(key, 0) > now:
                        retries[key] = self._retry_prices[key]
                        price = unavailable(item.source_url)
                    elif eligible:
                        # One document per listing (TMX includes the security symbol).
                        jobs.setdefault(key, item)
                        price = PriceData(status="pending", label="Vérification en cours")
                    else:
                        price = PriceData(status="not_checked", label="Prix non vérifié")
                prepared.append(apply_price(item, price))
            groups.append((prepared, status))
        self._cached_at = monotonic()
        self._retry_prices = retries
        initial = self._publish(groups)
        if jobs:
            self._active_groups = groups
            self._enrichment = asyncio.create_task(self._prices(groups, list(jobs.values())))
        return initial

    async def _prices(self, groups, candidates):
        # No queue of HTTP bodies: each worker requests one document at a time.
        # Mutations are confined to the staging lists. The public snapshot owns
        # a separate list of immutable row versions, replaced at most every 2s.
        waiting = iter(candidates)
        positions = {}
        for rows, _ in groups:
            for pos, row in enumerate(rows):
                if row.offer_price_status == "pending":
                    positions.setdefault(self._key(row), []).append((rows, pos))

        async def worker(client):
            for item in waiting:
                price = await self._quote(client, item)
                if price.status == "unavailable":
                    self._retry_prices[self._key(item)] = monotonic() + RETRY_SECONDS
                for rows, pos in positions.pop(self._key(item)):
                    rows[pos] = apply_price(rows[pos], price)

        try:
            async with self._client() as client:
                async with asyncio.TaskGroup() as group:
                    running = {group.create_task(worker(client))
                               for _ in range(min(PRICE_CONCURRENCY, len(candidates)))}
                    outstanding = len(positions)
                    while running:
                        _, running = await asyncio.wait(running, timeout=2)
                        if running and outstanding != len(positions):
                            self._publish(groups)
                            outstanding = len(positions)
        except Exception as exc:
            LOG.warning("ipo_price_refresh_failed reason=%s", type(exc).__name__)
        finally:
            # Cancellation cannot leave a permanently pending publication.
            for occurrences in positions.values():
                for rows, pos in occurrences:
                    rows[pos] = apply_price(rows[pos], unavailable(rows[pos].source_url))
            self._publish(groups)
            self._active_groups = None

    async def snapshot(self, force_refresh: bool = False) -> IpoSnapshot:
        # All callers, including simultaneous manual refreshes, share a single
        # list request and price pass. A disconnected reader owns neither task.
        async with self._lock:
            if self._enrichment and not self._enrichment.done():
                if self._active_groups and any(self._expired(s) for s in self._cached.sources):
                    return self._publish(self._active_groups)
                return self._cached
            if self._refresh is None or self._refresh.done():
                if not force_refresh and self._cached and not self._cached.prices_pending:
                    deadline = self._cached_at + self._cached.refresh_after_seconds
                    if self._retry_prices:
                        # Keep the list clock independent of each document.
                        if not self._failed_lists:
                            deadline = self._cached_at + CACHE_SECONDS
                        deadline = min(deadline, min(self._retry_prices.values()))
                    for name in self._failed_lists:
                        if name in self._verified:
                            deadline = min(deadline, self._verified[name][0] + STALE_SECONDS)
                    if monotonic() < deadline:
                        return self._cached
                self._refresh = asyncio.create_task(self._lists(force_refresh))
            task = self._refresh
        return await asyncio.shield(task)

    async def settled_snapshot(self, force_refresh=False):
        current = await self.snapshot(force_refresh=force_refresh)
        task = self._enrichment
        if task and current.prices_pending:
            await asyncio.shield(task)
            return self._cached
        return current


ipo_service = IpoService()
