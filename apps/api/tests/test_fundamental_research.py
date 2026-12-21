from datetime import UTC, datetime, timedelta

import pytest

from app.services.fundamental_intelligence import build_fundamental_diagnostic, sector_family
from app.services.fundamental_research import enrich_diagnostic
from app.services.stock_sector_analysis import extract_official_sector_metrics
from test_fundamental_intelligence import sample_snapshot


def research(snapshot):
    return enrich_diagnostic(snapshot, build_fundamental_diagnostic(snapshot))


def test_proof_and_history():
    snapshot = sample_snapshot()
    row = snapshot.annual_financials[0]
    row.field_sources["total_revenue"] = row.source.model_copy(update={"form": "10-K/A", "revised": True})
    result = research(snapshot)
    margin = next(m for m in result.measures if m.key == "net_margin")
    point = margin.observations[0]
    assert point.value == pytest.approx(100 / 1200 * 100)
    assert point.equation == "A ÷ B × 100"
    assert [t.value for t in point.terms] == [100, 1200]
    assert point.terms[1].source.revised and point.terms[1].source.form == "10-K/A"
    assert point.terms[0].native_currency == "CAD"
    assert set(margin.averages) == {3}
    assert next(m for m in result.measures if m.key == "revenue").averages[3] == pytest.approx(3100/3)
    snapshot.annual_financials[-1].currency = "USD"
    assert not next(m for m in research(snapshot).measures if m.key == "revenue").averages


def test_signals_no_lookahead_no_mixed_currencies():
    snap = sample_snapshot()
    row = snap.annual_financials[0]
    snap.quarterly_financials = [
        row.model_copy(update={
            "period_type":"quarterly", "period_end":row.period_end - timedelta(days=i*91),
            "total_revenue":revenue, "total_debt":140 if i == 0 else 100,
            "diluted_average_shares":125 if i == 0 else 100, "share_repurchases":-20,
        }) for i, revenue in enumerate([120,110,95,97,100,100])
    ]
    changes = {c.key:c for c in research(snap).changes}
    assert changes["quarter_total_revenue"].value == 10
    assert changes["growth"].value == pytest.approx(10)
    assert changes["debt"].value == pytest.approx(40)
    assert changes["debt"].kind == "vulnerability"
    assert changes["dilution"].value == 25
    assert changes["repurchases"].value == 20
    assert changes["margin"].unit == "pp"
    snap.quarterly_financials[0].currency = "USD"
    assert {"quarter_total_revenue", "debt", "margin", "growth"}.isdisjoint(c.key for c in research(snap).changes)
    snap.quarterly_financials[0].currency = "CAD"
    snap.sector = "Banks"
    assert "debt" not in [c.key for c in research(snap).changes]


def test_valuation_rank_uses_distinct_days_and_ignores_stale_snapshots():
    snap = sample_snapshot()
    snap.ticker = "RANK.TO"
    for i, pe in enumerate([10, 20, 25, 30, 22]):
        snap.generated_at = datetime(2026, 2, 1+i, tzinfo=UTC)
        snap.metrics.trailing_pe = pe
        result = research(snap)
        assert result.valuations[0].count == i+1
        if i < 4:
            assert result.valuations[0].percentile is None
    assert research(snap).valuations[0].percentile == 50
    snap.stale = True
    assert not research(snap).valuations


@pytest.mark.parametrize(("industry", "line", "expected"), [
    ("Banks", "Gross loans: $124,500 million", "loans"),
    ("Insurance", "Gross written premiums: $250 million", "premiums"),
    ("REIT", "Weighted average remaining lease term: 4.5 years", "lease_term"),
    ("Gold", "AISC: US$1,400 per ounce", "gold_aisc"),
    ("Oil & Gas", "Average daily production: 56,000 boe/d", "production_boe"),
    ("Software", "Monthly recurring revenue: $42 million", "monthly_recurring_revenue"),
    ("Telecom", "ARPU: $54.10", "arpu"),
    ("Airlines", "Load factor: 82.4%", "load_factor"),
    ("Retail", "Same-store sales growth: −1.2%", "same_store"),
    ("Utilities", "Rate base: $25,400 million", "rate_base"),
])
def test_sector_fact_requires_unambiguous_units_and_published_source(industry, line, expected):
    snap = sample_snapshot(sector=industry)
    options = {"family":sector_family(snap), "source_url":"https://issuer.example/q4.pdf",
               "source_name":"Q4", "filed_at":snap.generated_at}
    point, = extract_official_sector_metrics("Quarter ended 2025-12-31 "+line, **options)
    assert point.key == expected
    assert point.period_end == datetime(2025,12,31,tzinfo=UTC)
    assert point.period_type == "quarterly"
    assert extract_official_sector_metrics("Target "+line, **options) == []
    assert extract_official_sector_metrics(line+" 42%", **options) == []
    assert extract_official_sector_metrics(line+" "+line, **options) == []
    snap.sector_metrics = [point]
    assert any(m.status == "available" and m.key == expected for m in research(snap).sector_metrics)
