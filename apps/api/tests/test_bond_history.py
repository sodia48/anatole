"""Offline regressions for dated issue evidence, not a live market-data test."""

from datetime import date

import pytest

from fastapi.testclient import TestClient

from app.core.resilience import AsyncStaleCache
from app.main import app
from app.services import bond_registry as registry
from app.services.bond_auctions import parse_auction_csv
from app.services.bond_expansion import alberta_text, benchmarks, municipal_finance_bc, ottawa_bonds, published_terms
from app.services.bond_history import attach_auction_history, attach_transactions, auction_history, transactions

TODAY = date(2026, 12, 20)
BILLS = """AUC_TBILL_ISIN,AUC_TBILL_AUCTION_DATE,AUC_TBILL_ISSUE_DATE,AUC_TBILL_MATURITY_DATE,AUC_TBILL_AMOUNT,AUC_TBILL_AVG_YIELD,AUC_TBILL_OUTSTANDING_PRIOR,AUC_TBILL_OUTSTANDING_AFTER
CA1350Z7NP54,1998-11-10,1998-11-11,1998-12-10,600,4.2,,2700
CA1350Z7NP54,2009-09-02,2009-09-03,2009-12-04,700,3.0,0,700
CA1350Z7NP54,2009-10-01,2009-10-02,2009-12-04,500,3.1,700,1200
CA1350Z7NP54,2009-10-01,2009-10-02,2009-12-04,500,3.1,700,1200
"""
PBPP = """PBPP_TRANSACTION_TRADE_DATE,Trade date,Trade date,daily
PBPP_TRANSACTION_TRADE_DATE,PBPP_TRANSACTION_ISIN,PBPP_TRANSACTION_ISSUER_NAME,PBPP_TRANSACTION_SECURITY_MATURITY_DATE,PBPP_TRANSACTION_COUPON,PBPP_TRANSACTION_AMOUNT_PURCHASED
2020-05-07,CA013051DG93,Province of Alberta,2022-12-15,2.55,2000000
2020-05-09,CA013051DG93,Province of Alberta,2022-12-15,2.55,1500000
"""


def html(*rows):
    return "<table>" + "".join("<tr><td>" + row.replace("|", "</td><td>") + "</td></tr>" for row in rows) + "</table>"


def test_recycled_isin_tap_and_unknown_original_terms():
    assert not parse_auction_csv(BILLS, "AUC_TBILL", TODAY)
    rows = parse_auction_csv(BILLS, "AUC_TBILL", TODAY, history=True)
    sales = auction_history(rows, TODAY.isoformat())
    assert len(sales) == 2
    issues = []
    attach_auction_history(issues, sales, {})
    first, second = issues
    assert "issue_date" not in first and "issue_amount" not in first
    assert second["issue_date"] == "2009-09-03" and second["issue_amount"] == 700_000_000
    assert second["reopenings"] == 1 and second["auction_count"] == 2
    assert second["yield_percent"] == 3 and second["coupon_percent"] == 0
    assert all("outstanding_amount" not in r for r in issues)
    assert sales[second["isin"], second["maturity_date"]][-1]["after_amount"] == 1_200_000_000


def test_current_balance_wins_over_earlier_auctions():
    sales = auction_history(parse_auction_csv(BILLS, "AUC_TBILL", TODAY, history=True), TODAY.isoformat())
    rows = [dict(isin="CA1350Z7NP54", issuer_level="federal", maturity_date="2009-12-04",
                 outstanding_amount=850_000_000, issue_date="2009-09-03")]
    attach_auction_history(rows, sales, {})
    assert len(rows) == 2 and rows[0]["outstanding_amount"] == 850_000_000 and rows[0]["reopenings"] == 1


def test_secondary_purchases_are_not_issues_or_current_balances():
    row, = transactions(PBPP, "PBPP_TRANSACTION_DATA", TODAY)
    assert row["observed_at"] == "2020-05-09" and row["jurisdiction"] == "AB"
    assert not {"issue_amount", "outstanding_amount", "market_yield", "yield_percent"} & row.keys()
    active = [dict(row, outstanding_amount=60_000_000)]
    attach_transactions(active, [row])
    assert len(active) == 1 and active[0]["outstanding_amount"] == 60_000_000
    assert not transactions(PBPP.replace("2.55,150", "2.15,150"), "PBPP_TRANSACTION_DATA", TODAY)
    agency, = transactions(PBPP.replace("Province of Alberta", "Alberta Capital Finance Authority"), "PBPP_TRANSACTION_DATA", TODAY)
    assert agency["pooled"] and "borrower" not in agency
    corp, = transactions(PBPP.replace("PBPP", "CBPP").replace("Province of Alberta", "Emera Inc."), "CBPP_TRANSACTION_DATA", TODAY)
    assert corp["sector"] == "energy" and corp["issuer_level"] == "corporate"


def test_alberta_separates_issued_amount_and_checked_breakdown():
    content = """Term debt outstanding as of September 16, 2026
    Date Bond Type Coupon Rate Currency Outstanding Issued Government Lending ISIN CUSIP Settlement
    Jun 1-27 Bond 2.55% CAD 4,967,700,000 5,000,000,000 4,207,700,000 760,000,000 CA013051DW44 013051DW4 Mar 3-17
    Mar 2-27 Bond 3.17% CAD 40,721,000 40,721,000 40,721,000 Mar 2-12
    """
    bond, loan = alberta_text(content, TODAY)
    assert bond["outstanding_amount"] == 4_967_700_000 and bond["issued_total"] == 5_000_000_000
    assert bond["issue_date"] == "2017-03-03" and bond["maturity_date"] == "2027-06-01"
    assert not loan["isin"] and loan["outstanding_amount"] == 40_721_000
    assert len(alberta_text(content.replace("760,000,000", "760,000"), TODAY)) == 1
    assert not alberta_text(content.replace("Outstanding Issued", "Issued Outstanding"), TODAY)
    assert not alberta_text(content.replace("September 16, 2026", "January 1, 2027"), TODAY)


def test_municipal_borrower_is_never_inferred_from_location():
    mfa, = municipal_finance_bc(html("CUSIP|Maturity Date|Coupon|Amount|Type|Circulars",
                                     "62620DAQ4|01-June-27|3.350|655,000,000|5 yr Bullet|New Reopening"), TODAY)
    assert mfa["pooled"] and not mfa.get("city") and mfa["jurisdiction"] == "BC"
    assert mfa["reported_amount"] == 655_000_000 and mfa["outstanding_amount"] == 655_000_000
    assert mfa["observed_at"] == "2025-12-31" and mfa["balance_archive"] and mfa["balance_url"].endswith("#page=32")
    changed, = municipal_finance_bc(html("CUSIP|Maturity Date|Coupon|Amount|Type|Circulars",
                                         "62620DAQ4|01-June-27|3.350|675,000,000|5 yr Bullet|New Reopening"), TODAY)
    assert changed["reported_amount"] == 675_000_000 and "outstanding_amount" not in changed
    shares = [s for s in published_terms() if s.get("city") == "Mississauga"]
    assert sum(s["outstanding_amount"] for s in shares) == 144_156_000
    assert all(s["borrower"] != s["issuer"] for s in shares)
    ottawa, = ottawa_bonds(html("Year|Stage|Issuance", "2017|LRT (Inaugural Issue 3.259% of Nov 2047)|$102,000,000",
                                "2019|LRT (Re-open Nov 2047)|$200,000,000"), TODAY)
    assert ottawa["maturity_month"] == "2047-11" and "maturity_date" not in ottawa
    assert ottawa["issue_amount"] == 102_000_000 and ottawa["reopenings"] == 1


def test_current_benchmark_matched_by_due_date_and_coupon():
    ref = benchmarks("The current benchmark bond issues 2 year - 2028.11.01, 3.00% (2026.10.23);", TODAY)
    row = dict(issuer_level="federal", jurisdiction="CA", bond_type="fixed", maturity_date="2028-11-01", coupon_percent=3)
    other = dict(row, coupon_percent=4)
    for r in (row, other):
        registry._classify(r, [dict(ref[0], stale=False)])
    assert row["benchmark"] == "2" and "benchmark" not in other and "market_yield" not in row


def test_paginated_maturities_and_exact_auction_endpoint(monkeypatch):
    async def fetch(key, url, today):
        if key == "AUC_TBILL":
            return parse_auction_csv(BILLS, key, today, history=True), False
        raise TimeoutError

    monkeypatch.setattr(registry, "_CACHE", AsyncStaleCache())
    monkeypatch.setattr(registry, "_RETRY_AFTER", {})
    monkeypatch.setattr(registry, "_fetch", fetch)
    url = "/api/v1/fixed-income/"
    with TestClient(app) as client:
        snapshot = client.get(url + "registry?history=true&offset=1&limit=1").json()
        assert len(snapshot["issues"]) == 1 and snapshot["coverage"]["history_count"] >= 2
        end = snapshot["total"] - 1
        snapshot = client.get(url + f"registry?history=true&offset={end}&limit=1").json()
        assert snapshot["issues"][0]["maturity_date"] == "1998-12-10"
        assert client.get(url + "registry?limit=0").status_code == 422
        assert client.get(url + "security?isin=CA1350Z7NP54&maturity_date=2009-12-04").json()["total"] == 2
        assert client.get(url + "security?isin=CA1350Z7NP54&maturity_date=2011-12-04").status_code == 404
        assert client.get(url + "security?isin=invalid&maturity_date=2011-12-04").status_code == 422


def test_change_detection_persists_only_confirmed_balance_deltas():
    row = dict(isin="CA135087S547", maturity_date="2027-02-01", observed_at="2026-02-12",
               currency="CAD", outstanding_amount=123_000_000)
    prior = {"rows": [row]}
    current = dict(row, outstanding_amount=125_000_000, observed_at="2026-02-13")
    new = dict(row, maturity_date="2027-02-02")
    registry._record_changes("CA", [current, new], prior, "2026-02-14")
    assert current["balance_change"]["delta"] == 2_000_000 and current["balance_change"]["prior_date"] == "2026-02-12"
    assert new["first_seen_at"] == "2026-02-14" and "balance_change" not in new
    steady = dict(row, outstanding_amount=125_000_000, observed_at="2026-02-15")
    registry._record_changes("CA", [steady], {"rows": [current]}, "2026-02-15")
    assert steady["balance_change"] == current["balance_change"]
    with pytest.raises(ValueError, match="Earlier"):
        registry._record_changes("CA", [row], {"rows": [current]}, "2026-02-16")
    with pytest.raises(ValueError, match="Truncated"):
        registry._record_changes("CA", [row], {"rows": [current] * 25}, "2026-02-16")


def test_public_archives_reconcile_with_issuer_totals_without_adding_reopenings_twice():
    rows = registry.archive("AB")
    assert len(rows) == 70
    assert {c: sum(r["outstanding_amount"] for r in rows if r["currency"] == c)
            for c in {r["currency"] for r in rows}} == {
        "CAD": 69_351_827_000, "AUD": 3_785_000_000, "EUR": 5_272_000_000, "NZD": 128_000_000,
        "SEK": 2_500_000_000, "CHF": 585_000_000, "USD": 7_539_650_000,
    }
    issues = registry.archive("Ottawa")
    assert len(issues) == 4
    assert sum(r["issue_amount"] + sum(t["amount"] for t in r["taps"]) for r in issues) == 1_472_000_000
    assert sum(r["reported_amount"] for r in published_terms() if r["issuer"] == "City of Moncton") == 142_551_000
