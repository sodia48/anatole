"""No live network or user data. Amounts in the federal table are already dollars."""

import asyncio
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.resilience import AsyncStaleCache
from app.main import app
from app.services import bond_registry as registry
from app.services.bond_auctions import merge_calendar, parse_auction_csv
from app.services.bond_register_sources import canada_bonds, new_brunswick_bonds, ontario_bonds, quebec_archive, quebec_bonds

TODAY = date(2026, 12, 20)


def table(header, *rows):
    cells = "".join("<tr><td>" + row.replace("|", "</td><td>") + "</td></tr>" for row in (header, *rows))
    return f"<table>{cells}</table>"


FED = table(
    "En date du|Échéance|Émission|Taux du coupon|ISIN|Type d'instrument|Encours|Ajustement pour l'inflation",
    "2026-12-16|2027-02-01|2024-11-01|3,0000|CA135087S547|BD-FIX|17 484 667 000|-",
    "2026-12-16|2027-12-01|2026-12-02|0,0000|CA1350Z7FT68|MM-TBILL|9 600 000 000|-",
) + table("En date du|Encours", "2026-12-16|27 084 667 000")

QC = "Émissions de référence au Canada" + table(
    "|Coupon (%)|Date d’émission|Date d’échéance|Encours 1 (M$)",
    "|6,25|2000|2032|4&nbsp;200", "|3,25|2022|2032|8 400",
) + "En date du 29 juin 2026."

ON = "Issued and Outstanding Amounts are denominated in millions of their corresponding currency" + table(
    "Bond Type|Issue Date|Maturity Date|Coupon|Currency|Amount Issued|Amount Outstanding|CUSIP|Series|Comment",
    "Domestic|11/8/2012|6/2/2062|3.25%|CAD|525.0|525.0|68323ABP8|DMTN216|Reopening",
    "Domestic|11/6/2012|6/2/2023|2.85%|CAD|12,100.0|0.0|68323ABN3|DMTN215|",
)
NB = "As of December 4, 2026 Public debt outstanding " + table(
    "Maturity|Series|Security Issued|Amount Outstanding|Currency|ISIN / CUSIP|Offering Circular",
    "2036-06-03|RL|3.80% of June 3, 2036|1.4 billion|CAD|CA642869AP69 / 642869AP6|PDF",
    "2036-06-03|RL|3.80% of June 3, 2036|1 billion|CAD|CA642869AP69 / 642869AP6|PDF",
    "2028-02-24|HW|3.625% of February 24, 2028|500 million|USD|US642869AM37 / 642869AM3|PDF",
)

BOND = """Valet
"OBSERVATIONS"
AUC_BOND_AUCTION_DATE,AUC_BOND_ISSUE_DATE,AUC_BOND_MATURITY_DATE,AUC_BOND_TERM_YEARS,AUC_BOND_COUPON_RATE,AUC_BOND_AMOUNT,AUC_BOND_AVG_YIELD,AUC_BOND_COVERAGE,AUC_BOND_BID_DEADLINE,AUC_BOND_STATUS
2026-12-17,2026-12-18,2059-06-01,30,3.75,3000.000,4.126,2.308,12:00,Results
"""
SCHED = """AUC_SCHED_AUCTION_DATE,AUC_SCHED_DELIVERED,AUC_SCHED_MATURITY_DATE,AUC_SCHED_TERM_YEARS,AUC_SCHED_FURTHER_DETAILS,AUC_SCHED_AUCTION_TYPE,AUC_SCHED_AMOUNT_MATURING
2027-01-06,2027-01-07,2029-02-01,2,2026-12-31,Bond - Nominal,1250
"""


@pytest.fixture(autouse=True)
def private_cache(monkeypatch):
    monkeypatch.setattr(registry, "_CACHE", AsyncStaleCache())
    monkeypatch.setattr(registry, "_RETRY_AFTER", {})


def test_canada_principal_units_zero_coupon_and_official_snapshot_reconciliation():
    fixed, bill = canada_bonds(FED, TODAY)
    assert fixed["outstanding_amount"] == 17_484_667_000 and fixed["coupon_percent"] == 3
    assert fixed["cusip"] == "135087S54" and fixed["bond_type"] == "fixed"
    assert bill["bond_type"] == "bill" and bill["coupon_percent"] == 0
    assert not canada_bonds(FED.replace("27 084", "28 084"), TODAY)
    assert not canada_bonds(FED.replace("2026-12-16", "2026-12-15", 1), TODAY)


def test_quebec_benchmark_no_fabricated_date_or_collapsing_same_year():
    older, newer = quebec_bonds(QC, TODAY)
    assert older["maturity_date"] is None and older["maturity_year"] == 2032
    assert newer["issue_year"] == 2022 and newer["outstanding_amount"] == 8_400_000_000
    assert older["coupon_percent"] == 6.25
    assert quebec_bonds(QC.replace("29 juin", "31 juin"), TODAY) == []
    assert quebec_bonds(QC.replace("M$", "G$"), TODAY) == []
    assert len(quebec_archive()) == 22


def test_ontario_enforces_units_dates_and_currency_and_excludes_matured():
    row, = ontario_bonds(ON, TODAY)
    assert row["outstanding_amount"] == 525_000_000 and row["issue_date"] == "2012-11-08"
    assert row["maturity_date"] == "2062-06-02" and row["observed_at"] is None
    assert ontario_bonds(ON.replace("millions", "thousands"), TODAY) == []
    assert ontario_bonds(ON.replace("CAD", "?"), TODAY) == []


def test_new_brunswick_conflicting_balance_never_summed_or_arbitrarily_selected():
    conflicting, usd = new_brunswick_bonds(NB, TODAY)
    assert conflicting["balance_conflict"] and conflicting["outstanding_amount"] is None
    assert usd["currency"] == "USD" and usd["outstanding_amount"] == 500_000_000
    assert len(new_brunswick_bonds(NB.replace(" / 642869AM3", " / 642869AP6"), TODAY)) == 1


def test_auction_does_not_conflate_coupon_award_yield_and_offer():
    result, = parse_auction_csv(BOND, "AUC_BOND", TODAY)
    assert result["coupon_percent"] == 3.75 and result["average_yield"] == 4.126
    assert result["awarded_amount"] == 3_000_000_000 and result["offered_amount"] is None
    assert result["coverage_ratio"] == 2.308 and result["status"] == "result"
    assert parse_auction_csv(BOND.replace("2059-", "2019-"), "AUC_BOND", TODAY) == []
    assert parse_auction_csv(BOND.replace("Results", "Cancelled"), "AUC_BOND", TODAY) == []


def test_auction_single_price_not_misrepresented_as_average():
    raw = BOND.replace("AUC_BOND_", "AUC_BOND_RR_").replace("AVG_YIELD", "ALLOTMENT_YIELD").replace("Results", "")
    row, = parse_auction_csv(raw, "AUC_BOND_RR", TODAY)
    assert row["allotment_yield"] == 4.126 and row["average_yield"] is None and row["status"] == "result"


def test_schedule_merge_preserves_official_details_and_ignores_maturing_amount():
    row, = parse_auction_csv(SCHED, "AUC_SCHED", TODAY)
    assert row["status"] == "tentative" and row["announcement_date"] == "2026-12-31"
    assert row["offered_amount"] is row["awarded_amount"] is row["auction_time"] is None
    tender = parse_auction_csv(BOND, "AUC_BOND", TODAY)[0]
    scheduled = dict(row, auction_date=tender["auction_date"], maturity_date=tender["maturity_date"],
                     term="30Y", announcement_date="2026-12-10")
    for pair in ([tender, scheduled], [scheduled, tender]):
        merged, = merge_calendar(pair)
        assert merged["announcement_date"] == "2026-12-10" and merged["status"] == "result"
        assert merged["average_yield"] == 4.126 and merged["schedule_url"].endswith("AUC_SCHED/csv")


@pytest.mark.asyncio
async def test_failed_refresh_keeps_previous_good_snapshot_and_marks_stale(monkeypatch):
    calls = []

    async def fetch(key, url, today):
        calls.append(key)
        if len(calls) > 1:
            raise TimeoutError()
        return canada_bonds(FED, TODAY), False

    monkeypatch.setattr(registry, "_fetch", fetch)
    results = await asyncio.gather(*[registry._source("CA", registry.CANADA, TODAY, 60) for _ in range(4)])
    assert len(calls) == 1 and results[0][1]["status"] == "available"
    registry._CACHE.store("CA", registry._CACHE.peek("CA"), age_seconds=120)
    stale, info = await registry._source("CA", registry.CANADA, TODAY, 60)
    assert len(stale) == 2 and all(row["stale"] for row in stale)
    assert info["status"] == "stale" and info["checked_at"] == results[0][1]["checked_at"]
    await registry._source("CA", registry.CANADA, TODAY, 60)
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_toronto_reopening_uses_only_last_balance_and_hides_conflicting_coupon(monkeypatch):
    from app.services.municipal_debt_sources import parse_toronto_issues
    issues = parse_toronto_issues(table(
        "Settled Date|Coupon|Maturity Date|Currency|Issue Amount|CUSIP|Total Debenture Outstanding as of Settlement Date",
        "October 29, 2024|4.55%|October 29, 2054|CAD|$200 million|891288EH1|$200 million",
        "December 4, 2025|4.5%|October 29, 2054 (reopening)|CAD|$200 million|891288EH1|$400 million",
    ))

    async def profile(_):
        return SimpleNamespace(recent_issues=issues, quality=SimpleNamespace(freshness="delayed"))

    monkeypatch.setattr(registry.municipal_debt_service, "profile", profile)
    rows, stale = await registry._fetch("Toronto", registry.TORONTO_ISSUES_URL, TODAY)
    assert not stale and len(rows) == 1
    assert rows[0]["outstanding_amount"] == 400_000_000 and rows[0]["coupon_percent"] is None


def test_registry_and_calendar_endpoints_isolate_failed_sources(monkeypatch):
    async def fetch(key, url, today):
        if key == "CA":
            return canada_bonds(FED, TODAY), False
        if key == "AUC_BOND":
            return parse_auction_csv(BOND, key, TODAY), False
        raise TimeoutError

    monkeypatch.setattr(registry, "_fetch", fetch)
    with TestClient(app) as client:
        result = client.get("/api/v1/fixed-income/registry")
        assert result.status_code == 200
        data = result.json()
        assert data["total"] == len(data["issues"])
        assert data["coverage"]["unique_count"] == 26 + 70 + 4 + len(registry.published_terms())
        assert data["total"] + data["coverage"]["history_count"] == data["coverage"]["unique_count"]
        assert all(r["stale"] for r in data["issues"] if r["issuer"] in ("Province of Alberta", "City of Ottawa"))
        assert sum(r.get("issuer_level") == "federal" for r in data["issues"]) == 2
        assert all(row["stale"] for row in data["issues"] if row.get("jurisdiction") == "QC")
        assert any(row["status"] == "unavailable" for row in data["sources"])
        assert {row["bond_type"] for row in data["issues"]} >= {"linked", "sustainable", "bill", "benchmark"}
        auctions = client.get("/api/v1/fixed-income/auctions")
        assert auctions.status_code == 200
        assert auctions.json()["auctions"][0]["auction_date"] == "2026-12-17"
