"""Regressions observed in the four official bond issue sources."""

from datetime import UTC, datetime
from pathlib import Path

import pytest

from app.core.resilience import AsyncStaleCache
from app.services import debt_profile_parsing as pages
from app.services import municipal_debt_sources as municipal
from app.services import provincial_debt_sources as provincial

FIXTURES = Path(__file__).parent / "fixtures" / "debt_profiles"


def test_toronto_older_dates_and_reopenings_stay_distinct():
    table = """
        <table><tr><th>Settled Date</th><th>Coupon</th><th>Maturity Date</th><th>Currency</th>
        <th>Issue Amount</th><th>CUSIP</th><th>Total Debenture Outstanding as of Settlement Date</th></tr>
        <tr><td>Sept 24, 2019</td><td>2.60%</td><td>Sept 24, 2039 (new)</td>
        <td>CAD</td><td>$200 million</td><td>891288DT6</td><td>$200 million</td></tr>
        <tr><td>Dec 16, 2020</td><td>2.60%</td><td>Sep 24, 2039&nbsp;(reopening)</td>
        <td>CAD</td><td>$130 million</td><td>891288DT6</td><td>$330 million</td></tr>
        <tr><td>Aug 31, 2017</td><td>3.5%</td><td>June 2, 2036<br>(re-opening)</td>
        <td>CAD</td><td>$200 million</td><td>891288DM1</td><td>$400 million</td></tr></table>
    """
    rows = municipal.parse_toronto_issues(table)
    assert [row.settlement_date.year for row in rows] == [2020, 2019, 2017]
    assert rows[0].cusip == rows[1].cusip == "891288DT6"
    assert rows[0].issue_amount == 130_000_000
    assert rows[0].outstanding_amount == 330_000_000
    assert all(row.yield_percent is None for row in rows)
    assert not municipal.parse_toronto_issues(table.replace("Coupon", "Yield"))
    assert not municipal.parse_toronto_issues(table.replace("%", ""))


@pytest.mark.parametrize("terms,expected", [
    ("Benchmark: Government of Canada 2.00% due June 1, 2028 Price: $99.991 Yield: 3.101%", 3.101),
    ("Benchmark: Government of Canada 2.00% due June 1, 2028", None),
    ("Market Yield: 3.101%", None),
    ("Yield: 3.101% Yield: 2.5%", None),
    ("Yield: 310.1%", None),
    ("", None),
])
def test_vancouver_never_uses_coupon_or_benchmark_as_yield(terms, expected):
    html = (FIXTURES / "vancouver.html").read_text(encoding="utf-8")
    issue, = municipal.parse_vancouver_issue(html.replace("Yield: 3.101%", terms) + " Yield: 6.00%")
    assert issue.yield_percent == expected
    assert issue.yield_source == (issue.official_url if expected is not None else None)
    assert issue.coupon_percent == 3.10 and issue.currency is None
    assert issue.spread_to_canada_bps is None


def test_new_brunswick_rejects_conflicting_cusip_without_reassigning_it():
    html = (FIXTURES / "nb-issues.html").read_text(encoding="utf-8")
    rows = provincial.parse_new_brunswick_issues(html.replace("CA642866HE01 / 642866HE0", "CA642866HA88 / 642866HB6", 1))
    assert len(rows) == 3
    assert [row.isin for row in rows if row.cusip == "642866HB6"] == ["CA642866HB61"]


@pytest.mark.asyncio
async def test_offline_issuer_archives_are_sourced_dated_and_stale(monkeypatch):
    async def unavailable(*args, **kwargs):
        raise TimeoutError

    monkeypatch.setattr(pages.shared_http_client, "request", unavailable)
    monkeypatch.setattr(pages, "_pages", AsyncStaleCache())
    van = await municipal.municipal_debt_service.profile("vancouver")
    nl = await provincial.provincial_profile("NL")
    assert van.quality.freshness == nl.quality.freshness == "stale"
    assert van.last_updated == datetime(2018, 9, 21, tzinfo=UTC)
    assert van.recent_issues[0].yield_percent == 3.101
    assert van.recent_issues[0].yield_source == municipal.MUNICIPALITIES["vancouver"][2]
    assert nl.last_verified is None
    assert nl.last_updated == datetime(2026, 11, 12, tzinfo=UTC)
    assert nl.recent_issues[0].yield_percent == 4.981
    assert nl.recent_issues[0].yield_source == provincial.NL_URL
    assert nl.borrowing_program_amount == 3_900_000_000 and nl.debt_outstanding == 26_118_000_000
    assert nl.field_sources["debt_outstanding"].official_url == provincial.PROVINCES["NL"][2]
    assert (await provincial.provincial_profile("NB")).quality.status == "unavailable"


@pytest.mark.asyncio
async def test_last_good_page_precedes_cold_start_archive_during_outage(monkeypatch):
    async def unavailable(*args, **kwargs):
        raise TimeoutError

    monkeypatch.setattr(pages.shared_http_client, "request", unavailable)
    cache = AsyncStaleCache()
    monkeypatch.setattr(pages, "_pages", cache)
    saved_page = (FIXTURES / "vancouver.html").read_text(encoding="utf-8")
    cache.store(municipal.MUNICIPALITIES["vancouver"][2], saved_page, age_seconds=3600)
    van = await municipal.municipal_debt_service.profile("vancouver")
    assert van.quality.freshness == "stale"
    assert van.bond_programs == ["Green Bond Program", "General Debenture Program"]
