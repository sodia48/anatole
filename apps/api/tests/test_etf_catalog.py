from __future__ import annotations

import asyncio
import json
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from app.data.etf_catalog import ETF_CATALOG, WEALTHSIMPLE_ETF_SOURCES
from app.services.etf_history import normalize_etf_symbol
from app.services.etf_holdings import _normalize_etf_symbol
from app.services.search import symbol_search_service
from app.services.session_quotes import session_quote_service


def test_etf_catalog_contains_at_least_one_hundred_funds() -> None:
    assert len(ETF_CATALOG) >= 100


def test_etf_catalog_has_unique_tickers() -> None:
    tickers = [item["ticker"] for item in ETF_CATALOG]
    assert len(tickers) == len(set(tickers))


def test_every_etf_is_groupable_by_sector() -> None:
    required = {
        "ticker",
        "name",
        "provider",
        "category",
        "exposure",
        "region",
    }
    for item in ETF_CATALOG:
        assert required.issubset(item)
        assert all(str(item[field]).strip() for field in required)


@pytest.mark.parametrize(("ticker", "routing", "exchange"), [
    ("WSRI", "WSRI.TO", "TSX"),
    ("WSRD", "WSRD.TO", "TSX"),
    ("WSHR", "WSHR.NE", "Cboe Canada"),
    ("XIC", "XIC.TO", "TSX"),
])
def test_canadian_etf_routing_matches_the_listing(ticker, routing, exchange):
    match, *_ = asyncio.run(symbol_search_service.search(ticker)).items
    assert match.ticker == match.symbol == ticker
    assert match.exchange == exchange and match.instrument_type == "etf"
    if ticker == "WSHR":
        assert asyncio.run(symbol_search_service.search("wshr.ne")).items[0] == match
    for route in (normalize_etf_symbol, _normalize_etf_symbol, session_quote_service.normalize_ticker):
        assert route(ticker.lower()) == route(routing) == routing
    assert session_quote_service.normalize_ticker("US:WSHR") == "WSHR"


def test_wealthsimple_services_do_not_enter_the_ticker_catalog():
    assert set(WEALTHSIMPLE_ETF_SOURCES) == {
        item["ticker"] for item in ETF_CATALOG if item["provider"] == "Wealthsimple"
    } == {"WSRI", "WSRD", "WSHR"}
    for code, url in WEALTHSIMPLE_ETF_SOURCES.items():
        assert url.startswith("https://www.wealthsimple.com/en-ca/quote/")
        assert url.endswith("/" + code.lower())

    file = Path(__file__).resolve().parents[1] / "app" / "data" / "wealthsimple_managed.json"
    portfolios = json.loads(file.read_text(encoding="utf-8"))
    assert len(portfolios) == len({p["name_en"] for p in portfolios}) == 3
    for item in portfolios:
        assert item["kind"] == "managed" and item["manager"] == "Wealthsimple"
        assert not {"code", "series", "ticker", "symbol", "mer_pct", "nav"}.intersection(item)
        assert date.fromisoformat(item["verified_at"]) <= date.today()
        for language in ("fr", "en"):
            for field in ("name", "service_fee", "underlying_mer", "conditions"):
                assert item[f"{field}_{language}"].strip()
            assert item[f"service_fee_{language}"] != item[f"underlying_mer_{language}"]
            for key in ("source_url", "fees_url"):
                url = urlsplit(item[key + ("_fr" if language == "fr" else "")])
                assert (url.scheme, url.hostname) == ("https", "help.wealthsimple.com")
                assert url.path.startswith(f"/hc/{language}-ca/articles/")
