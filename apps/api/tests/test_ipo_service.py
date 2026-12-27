import asyncio
from datetime import UTC, datetime

import httpx
import pytest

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


EMPTY_ATOM = """<feed xmlns="http://www.w3.org/2005/Atom">
<title>Latest filings</title><id>urn:synthetic:edgar</id>
<updated>2026-07-20T16:15:00-04:00</updated></feed>"""


class Listings:
    """Mock the wire only. A blocked prospectus must not hold up listing pages."""

    def __init__(self):
        self.html = TMX_HTML.replace("Ni-Co Energy Inc. (NICE)", '<a href="/nice">Ni-Co Energy Inc. (NICE)</a>')
        self.sec = SEC_ATOM
        self.document = SEC_FINAL_HTML
        self.hold = asyncio.Event()
        self.hold.set()
        self.started = asyncio.Event()
        self.calls = []

    async def __call__(self, request):
        url = str(request.url)
        self.calls.append(url)
        if "browse-edgar" in url:
            if request.url.params["type"] == "F-1":
                return httpx.Response(200, text=EMPTY_ATOM)
            return httpx.Response(200, text=self.sec)
        if "new-company-listings" in url:
            return httpx.Response(503) if self.html is None else httpx.Response(200, text=self.html)
        if url.endswith("/nice"):
            return httpx.Response(200, text=TMX_DETAIL_HTML)
        if "-index" in url:
            return httpx.Response(200, text=SEC_INDEX_HTML)
        self.started.set()
        await self.hold.wait()
        return httpx.Response(503) if self.document is None else httpx.Response(200, text=self.document)

    def service(self):
        service = IpoService()
        service._client = lambda: httpx.AsyncClient(transport=httpx.MockTransport(self))
        return service


async def test_first_pages_precede_documents_and_refresh_is_single_flight():
    wire = Listings()
    wire.hold.clear()
    service = wire.service()
    first = await asyncio.wait_for(asyncio.gather(*(service.snapshot(True) for _ in range(10))), 2)
    await wire.started.wait()
    initial = first[0]
    assert all(row is initial for row in first)
    assert initial.prices_pending == 2 and len(initial.items) == 3
    assert all(s.verified_at and not s.stale for s in initial.sources)
    assert initial.sources[-1].status == "available" and initial.sources[-1].count == 0
    assert sum("browse-edgar" in url for url in wire.calls) == 2
    assert (await service.snapshot(True)) is initial
    assert [i.offer_price_status for i in initial.items].count("pending") == 2
    assert all(i.offer_price is None and not i.price_verified_at for i in initial.items)
    waiter = asyncio.create_task(service.settled_snapshot())
    await asyncio.sleep(0)
    waiter.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiter
    assert not service._enrichment.done()
    # TMX can finish while SEC is still waiting. A reader sees the complete
    # directory at every revision, and its initial copy never changes.
    async with asyncio.timeout(5):
        while (partial := await service.snapshot()) is initial:
            await asyncio.sleep(0.05)
    assert partial.prices_pending == 1
    assert [s.priced for s in partial.sources] == [1, 0, 0]
    assert [i.id for i in partial.items] == [i.id for i in initial.items]
    assert next(i for i in partial.items if i.symbol == "NICE").offer_price == 23
    wire.hold.set()
    result = await service.settled_snapshot()
    assert initial.prices_pending == 2 and not result.prices_pending
    assert [s.priced for s in result.sources] == [1, 1, 0]
    assert [s.verified_at for s in initial.sources] == [s.verified_at for s in result.sources]
    assert all(row.price_verified_at for row in result.items if row.offer_price)
    assert result.generated_at != initial.generated_at
    assert len(wire.calls) == 6
    assert await service.snapshot() is result
    assert len(wire.calls) == 6


async def test_one_failed_source_retains_only_its_last_verified_rows_then_expires():
    wire = Listings()
    service = wire.service()
    good = await service.settled_snapshot()
    wire.html = None
    wire.sec = SEC_ATOM.replace("Example Holdings", "New Holdings").replace("example-index", "new-index")
    mixed = await service.settled_snapshot(True)
    old, current, empty = mixed.sources
    assert old.status == "unavailable" and old.stale and old.verified_at == good.sources[0].verified_at
    assert current.status == "available" and current.count == 1 and empty.count == 0
    assert mixed.summary.canada == 2 and mixed.summary.united_states == 1
    assert "New Holdings Inc." in {i.company for i in mixed.items}
    assert [i for i in mixed.items if i.symbol == "NICE"][0].offer_price == 23
    _, rows, status = service._verified["TMX"]
    service._verified["TMX"] = (-999999, rows, status)
    expired = await service.settled_snapshot(True)
    assert not expired.summary.canada and not expired.sources[0].stale
    assert not expired.sources[0].verified_at


async def test_verified_empty_replaces_history_but_bad_structure_does_not():
    wire = Listings()
    service = wire.service()
    await service.settled_snapshot()
    wire.html = "<table><tr><th>Date</th><th>Company</th></tr></table>"
    wire.sec = "<html><body>Access denied</body></html>"
    broken = await service.settled_snapshot(True)
    assert all(s.status == "partial" and s.stale for s in broken.sources[:2])
    assert broken.summary.total == 3
    wire.html = "<p>No new listings available</p>"
    wire.sec = EMPTY_ATOM
    empty = await service.settled_snapshot(True)
    assert empty.summary.total == 0 and not empty.items
    assert all(s.status == "available" and s.verified_at and not s.stale for s in empty.sources)


async def test_document_failure_is_not_a_negative_cache_or_a_zero(monkeypatch):
    clock = [1000.]
    monkeypatch.setattr("app.services.ipo.monotonic", lambda: clock[0])
    wire = Listings()
    wire.document = None
    service = wire.service()
    failed = await service.settled_snapshot()
    row = next(i for i in failed.items if i.country != "Canada")
    assert row.offer_price_status == "unavailable" and row.offer_price is None
    assert row.price_verified_at is None and row.source_url not in service._price_cache
    assert failed.sources[1].price_errors == 1
    wire.document = SEC_FINAL_HTML
    clock[0] += failed.refresh_after_seconds + 1
    recovered = await service.settled_snapshot()
    assert recovered.sources[1].priced == 1
    assert sum("browse-edgar" in url for url in wire.calls) == 2
    assert sum(url.endswith("/nice") for url in wire.calls) == 1
    wire.sec = SEC_ATOM.replace("example-index", "later-index")
    wire.document = "<p>Offering terms have not been determined.</p>"
    result = await service.settled_snapshot(True)
    row = next(i for i in result.items if i.country != "Canada")
    assert row.offer_price_status == "not_published" and row.price_verified_at
    assert row.offer_price is None and row.offer_currency == ""


async def test_cancelled_enrichment_can_be_retried():
    wire = Listings()
    wire.hold.clear()
    service = wire.service()
    await service.snapshot()
    await wire.started.wait()
    service._enrichment.cancel()
    with pytest.raises(asyncio.CancelledError):
        await service._enrichment
    assert not service._cached.prices_pending and service._cached.sources[1].price_errors == 1
    wire.hold.set()
    assert (await service.settled_snapshot(True)).sources[1].priced == 1


def test_undocumented_price_currency_and_date_are_not_filled_in():
    assert parse_tmx_issue_price("Issue price per security: 8.50").currency == ""
    assert parse_sec_offer_price("Public offering price is 8.50 per share").currency == ""
    assert parse_sec_atom(SEC_ATOM.replace("2026-07-20T16:15:00-04:00", ""), "S-1")[0].event_date is None

@pytest.mark.parametrize("bare", ['<feed xmlns="http://www.w3.org/2005/Atom"/>',
                                  "<feed/>", "<feed><title>Filings</title></feed>"])
async def test_unproven_emptiness_retains_only_verified_records(monkeypatch, bare):
    clock = [1000.]
    monkeypatch.setattr("app.services.ipo.monotonic", lambda: clock[0])
    wire = Listings()
    service = wire.service()
    good = await service.settled_snapshot()
    wire.sec = bare
    clock[0] += 6 * 3600 - 1
    held = await service.settled_snapshot(True)
    item = held.sources[1]
    assert item.stale and item.status == "partial" and item.count == 1
    assert item.verified_at == good.sources[1].verified_at
    assert held.sources[0].count == 2 and held.sources[2].status == "available"
    clock[0] += 2
    lost = await service.settled_snapshot()
    assert not lost.sources[1].stale and lost.sources[1].status == "partial"
    assert not lost.sources[1].verified_at and lost.summary.canada == 2
    wire.sec = SEC_ATOM
    clock[0] += 60
    recovered = await service.settled_snapshot()
    assert recovered.sources[1].count == 1 and not recovered.sources[1].stale
    assert recovered.sources[1].status == "available" and recovered.sources[1].verified_at


async def test_slow_failure_retries_from_failure_not_list_start(monkeypatch):
    clock = [1000.]
    monkeypatch.setattr("app.services.ipo.monotonic", lambda: clock[0])
    wire = Listings()
    service = wire.service()
    wire.hold.clear()
    wire.document = None
    initial = await service.snapshot()
    await asyncio.wait_for(wire.started.wait(), 2)
    clock[0] += 70
    wire.hold.set()
    await service._enrichment
    failed = service._cached
    calls = list(wire.calls)
    assert failed.sources[1].price_errors == 1 and failed.prices_pending == 0
    assert len(service._retry_prices) == 1
    wire.document = SEC_FINAL_HTML
    for elapsed in (71, 129.999):
        clock[0] = 1000 + elapsed
        assert await service.settled_snapshot() is failed
        assert wire.calls == calls
    clock[0] = 1130
    left, right = await asyncio.gather(service.settled_snapshot(), service.settled_snapshot())
    assert left.sources[1].priced == right.sources[1].priced == 1
    assert not service._retry_prices
    assert sum("-index" in url for url in wire.calls) == 2
    assert sum("browse-edgar" in url for url in wire.calls) == 2
    assert left.sources[1].verified_at == initial.sources[1].verified_at


async def test_stale_source_expires_during_slow_price_work(monkeypatch):
    clock = [1000.]
    monkeypatch.setattr("app.services.ipo.monotonic", lambda: clock[0])
    wire = Listings()
    wire.sec = EMPTY_ATOM
    service = wire.service()
    await service.settled_snapshot()
    clock[0] += 6 * 3600 - 1
    wire.html = None
    wire.sec = SEC_ATOM
    wire.hold.clear()
    view = await service.snapshot()
    try:
        await asyncio.wait_for(wire.started.wait(), 2)
        assert view.sources[0].stale and view.summary.canada == 2
        calls = list(wire.calls)
        clock[0] += 1
        expired = await service.snapshot()
        assert expired.summary.canada == 0 and expired.summary.united_states == 1
        assert not expired.sources[0].verified_at and not expired.sources[0].stale
        assert expired.sources[0].status == "unavailable" and expired.sources[1].pending == 1
        assert wire.calls == calls and view.summary.canada == 2
    finally:
        wire.hold.set()
        await service._enrichment
    assert service._cached.summary.canada == 0 and service._cached.sources[1].priced == 1
