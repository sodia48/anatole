import asyncio
from datetime import UTC, datetime

import httpx

from app.schemas.ipo_insiders import IpoSnapshot
from app.services.ipo import (
    IpoService,
    apply_price,
    classify_instrument,
    deduplicate_ipo_items,
    extract_sec_primary_document_url,
    parse_sec_atom,
    parse_sec_offer_price,
    parse_tmx_issue_price,
    parse_tmx_listings,
    summarize_ipo,
)

TMX_HTML = """
<table>
<tr><th>Date</th><th>Company</th></tr>
<tr><td>July 15, 2026</td><td>Ni-Co Energy Inc. (NICE)</td></tr>
<tr><td>July 13, 2026</td><td>Evolve Canadian Financials Yield Fund (CFIN)</td></tr>
</table>
"""

TMX_DETAIL_HTML = """
<html><body><table>
<tr><td>Issuer:</td><td>AGT Food and Ingredients Inc.</td></tr>
<tr><td>Issue price per security:</td><td>$23.00</td></tr>
<tr><td>Trading currency:</td><td>CDN$</td></tr>
</table></body></html>
"""

SEC_ATOM = """<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<entry>
<title>S-1MEF - Example Holdings Inc. (0001234567) (Filer)</title>
<updated>2026-07-20T16:15:00-04:00</updated>
<link href="https://www.sec.gov/Archives/example-index.htm"/>
</entry>
</feed>
"""

SEC_INDEX_HTML = """
<table class="tableFile">
<tr><th>Seq</th><th>Description</th><th>Document</th><th>Type</th></tr>
<tr><td>1</td><td>Prospectus</td><td><a href="form424b4.htm">form424b4.htm</a></td><td>424B4</td></tr>
</table>
"""

SEC_FINAL_HTML = """
<html><body>
<p>The initial public offering price is $16.00 per share of common stock.</p>
</body></html>
"""

SEC_RANGE_HTML = """
<html><body>
<p>We currently estimate that the initial public offering price will be between
$14.00 and $16.00 per share.</p>
</body></html>
"""

SEC_REFERENCE_HTML = """
<html><body>
<p>Assumed initial public offering price of US$12.50 per share.</p>
</body></html>
"""


def test_tmx_parser_and_price() -> None:
    items = parse_tmx_listings(TMX_HTML)
    assert len(items) == 2
    assert items[0].symbol == "NICE"
    assert items[0].instrument_type == "company"
    assert items[1].instrument_type == "fund"

    price = parse_tmx_issue_price(
        TMX_DETAIL_HTML,
        "https://www.tsx.com/example",
    )
    assert price.status == "final"
    assert price.price == 23
    assert price.currency == "CAD"
    assert price.label == "23.00 CAD"


def test_sec_atom_parser_cleans_title() -> None:
    items = parse_sec_atom(SEC_ATOM, "S-1")
    assert len(items) == 1
    assert items[0].country == "États-Unis"
    assert items[0].company == "Example Holdings Inc."


def test_sec_final_range_and_reference_prices() -> None:
    final = parse_sec_offer_price(SEC_FINAL_HTML)
    assert final.status == "final"
    assert final.price == 16
    assert final.currency == "USD"

    price_range = parse_sec_offer_price(SEC_RANGE_HTML)
    assert price_range.status == "range"
    assert price_range.low == 14
    assert price_range.high == 16
    assert price_range.currency == "USD"

    reference = parse_sec_offer_price(SEC_REFERENCE_HTML)
    assert reference.status == "reference"
    assert reference.price == 12.5
    assert reference.currency == "USD"


def test_sec_primary_document_url() -> None:
    url = extract_sec_primary_document_url(
        SEC_INDEX_HTML,
        "https://www.sec.gov/Archives/edgar/data/1/2/filing-index.htm",
    )
    assert url == "https://www.sec.gov/Archives/edgar/data/1/2/form424b4.htm"


def test_classification_and_deduplication() -> None:
    assert classify_instrument("Hamilton Canadian Equity ETF") == "etf"
    assert classify_instrument("Microsoft CDR (CAD Hedged)") == "cdr"
    items = parse_tmx_listings(TMX_HTML)
    assert len(deduplicate_ipo_items(items + items)) == len(items)


def test_ipo_offset_preserves_full_count_and_filters(monkeypatch):
    from app.api.routes.ipo_insiders import ipo_directory, ipo_service

    rows = parse_tmx_listings(TMX_HTML)
    generated = datetime.now(UTC)

    async def snapshot(**kwargs):
        return IpoSnapshot(items=rows, summary=summarize_ipo(rows), sources=[],
                           generated_at=generated)

    monkeypatch.setattr(ipo_service, "snapshot", snapshot)
    first = asyncio.run(ipo_directory("all", "all", limit=1, offset=0, refresh=True))
    result = asyncio.run(ipo_directory("all", "all", limit=1, offset=1, refresh=False))
    empty = asyncio.run(ipo_directory("all", "all", limit=1, offset=2, refresh=False))
    assert first.generated_at == result.generated_at == empty.generated_at
    assert first.items + result.items == rows
    assert empty.total_available == 2 and not empty.items and empty.summary.total == 0
    assert result.total_available == 2
    assert result.items == rows[1:]
    assert result.summary.total == 1
    companies = asyncio.run(ipo_directory("canada", "company", limit=1, offset=0, refresh=False))
    assert companies.total_available == companies.summary.companies == 1


def test_tmx_detail_matches_symbol_for_type_and_price():
    notice = """
    <table>
    <tr><th>Security</th><th>Symbol</th><th>Issue Price</th></tr>
    <tr><td>Preferred Units</td><td>EX.PR.A</td><td>$25.00</td></tr>
    <tr><td>ETF Series Units</td><td>EX</td><td>$15.00</td></tr>
    <tr><td>Trading currency:</td><td>CDN$</td></tr>
    </table>"""
    item = parse_tmx_listings(TMX_HTML.replace("NICE", "EX"))[0]
    fund = apply_price(item, parse_tmx_issue_price(notice, symbol=item.symbol))
    assert (fund.instrument_type, fund.offer_price, fund.offer_currency) == ("etf", 15, "CAD")
    assert not fund.focus_available
    preferred = parse_tmx_issue_price(notice, symbol="EX.PR.A")
    assert (preferred.instrument_type, preferred.price) == ("other", 25)
    assert not parse_tmx_issue_price(notice, symbol="MISSING").published
    vertical = """
    <table><tr><td>Security:</td><td>Series 1 Preferred Units</td></tr>
    <tr><td>Symbol:</td><td>EX.PR.A</td></tr></table>"""
    no_price = parse_tmx_issue_price(vertical, symbol="EX.PR.A")
    assert not no_price.published
    assert no_price.instrument_type == "other"


def test_deduplication_keeps_distinct_filings_and_listing_dates():
    original = parse_sec_atom(SEC_ATOM, "S-1")[0]
    amendment = SEC_ATOM.replace("S-1MEF", "S-1/A")
    second = parse_sec_atom(amendment.replace("example-index", "2-index"), "S-1")[0]
    third = parse_sec_atom(amendment.replace("example-index", "3-index"), "S-1")[0]
    assert original.event_type.endswith("S-1MEF")
    assert second.event_type.endswith("S-1/A")
    assert original.event_date == datetime(2026, 7, 20, 20, 15, tzinfo=UTC)
    assert len(deduplicate_ipo_items([original, second, third, second])) == 3
    listing = parse_tmx_listings(TMX_HTML)[0]
    relisting = parse_tmx_listings(TMX_HTML.replace("July 15", "July 17"))[0]
    assert deduplicate_ipo_items([listing, relisting, listing]) == [relisting, listing]


async def test_sec_denied_does_not_imply_zero_filings():
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(403))
    ) as client:
        rows, source = await IpoService().download_sec(client, "S-1")
    assert rows == []
    assert source.status == "unavailable"
    assert source.detail == "HTTP 403"


async def test_tmx_price_cache_keeps_securities_separate():
    notice = """
    <table><tr><th>Security</th><th>Symbol</th><th>Issue Price</th></tr>
    <tr><td>Common shares</td><td>EX</td><td>$10.00</td></tr>
    <tr><td>Preferred Units</td><td>EX.PR.A</td><td>$25.00</td></tr></table>"""
    service = IpoService()
    listing = parse_tmx_listings(TMX_HTML)[0]
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, text=notice))
    ) as client:
        for symbol, expected in (("EX", 10), ("EX.PR.A", 25), ("EX", 10)):
            item = listing.model_copy(update={
                "symbol": symbol,
                "source_url": "https://www.tsx.com/example",
            })
            assert (await service.tmx_price(client, item)).price == expected
