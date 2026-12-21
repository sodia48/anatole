import statistics
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.services.portfolio_intelligence import (
    _pearson, build_correlation_matrix, build_portfolio_risk_reading, factor_sensitivity,
)
from app.services.portfolio_sectors import FUND, UNCLASSIFIED, direct_metadata


class PortfolioRegression(unittest.TestCase):
    def test_geography_is_not_a_sector(self):
        for ticker, market in (("VFV", "CA"), ("XIC", "CA"), ("SPY", "US"), ("QQQ", "US")):
            self.assertEqual(direct_metadata(ticker, market, "Fund")[1], FUND)

    def test_direct_equity_preserves_market_identity(self):
        self.assertEqual(direct_metadata("RY", "CA", "Bank")[1], "Financials")
        self.assertEqual(direct_metadata("VFV", "US", "Unrelated")[1], UNCLASSIFIED)
        self.assertEqual(direct_metadata("UNKNOWN", "CA", "Unknown")[1], UNCLASSIFIED)

    def test_risk_summary_excludes_unallocated(self):
        pos = [SimpleNamespace(weight_percent=100)]
        corr = SimpleNamespace(highest_pair=None)
        weights = [(FUND, 75), (UNCLASSIFIED, 20), ("Energy", 5)]
        self.assertIn("Energy", build_portfolio_risk_reading(pos, weights, corr)[0])
        self.assertFalse(any("secteur" in s for s in build_portfolio_risk_reading(pos, weights[:2], corr)))

    def test_pearson_and_means(self):
        a = list(range(80))
        with patch("statistics.mean", wraps=statistics.mean) as count:
            self.assertAlmostEqual(_pearson(a, [-x for x in a]), -1)
            self.assertEqual(count.call_count, 2)
        self.assertIsNone(_pearson(a, [1] * len(a)))
        self.assertIsNone(_pearson(a[:39], a[:39]))
        self.assertIsNone(_pearson(a, a[:-1]))

    def test_factor_retains_last_120_sessions(self):
        x = {i: float(i) for i in range(155)}
        y = {i: (i * 2.5 if i >= 35 else -100) for i in x}
        self.assertEqual(factor_sensitivity(y, x), (2.5, 120))
        self.assertEqual(factor_sensitivity(y, {i: 1 for i in x}), (None, 120))
        self.assertEqual(factor_sensitivity({}, x), (None, 0))

    def test_matrix_uses_each_pair_only_once(self):
        positions = [SimpleNamespace(symbol=c) for c in "ABC"]
        history = {s: [SimpleNamespace(time=i * 86400, close=10 + i * k)
                       for i in range(60 - k)] for k, s in enumerate("ABC", 1)}
        with patch("app.services.portfolio_intelligence._pearson", wraps=_pearson) as count:
            result = build_correlation_matrix(positions, history)
        self.assertEqual(count.call_count, 3)
        self.assertEqual(result.observations[0][2], 56)
        for table in (result.values, result.observations):
            self.assertEqual(table, [list(row) for row in zip(*table)])


def test_portfolio_roundtrip_and_aggregation():
    from app.schemas.accounts import SyncedWorkspaceData
    from app.schemas.workspace import PortfolioAnalyzeRequest, PortfolioPerformanceRequest
    from app.services.portfolio_symbols import distinguish_listings, portfolio_provider_ticker
    import pytest

    rows = [dict(symbol=f"T{i}", quantity=1, average_cost=80, market="CA", account="TFSA",
                 statement=dict(broker="CSV", currency="CAD", price=100)) for i in range(101)]
    for count in (11, 30, 31, 100):
        restored = SyncedWorkspaceData.model_validate_json(SyncedWorkspaceData(portfolio=rows[:count]).model_dump_json())
        assert sum(p.statement.price * p.quantity for p in restored.portfolio) == count * 100
        assert len(PortfolioAnalyzeRequest(positions=rows[:count]).positions) == count
        assert len(PortfolioPerformanceRequest(positions=[
            dict(symbol=x["symbol"], weight_percent=100/count) for x in rows[:count]
        ]).positions) == count
    with pytest.raises(ValueError):
        SyncedWorkspaceData(portfolio=rows)
    one = dict(symbol="ABC", quantity=2, average_cost=10, market="CA", account="TFSA")
    result = PortfolioAnalyzeRequest(positions=[one, {**one, "account":"RRSP", "quantity":3},
                                                {**one, "market":"US"}])
    assert len(result.positions) == 2 and result.positions[0].quantity == 5
    assert [portfolio_provider_ticker(x.symbol, x.market) for x in distinguish_listings(result.positions)] == ["ABC", "US:ABC"]
    assert direct_metadata("AAPL", "US", "")[1] == "Information Technology"
    assert direct_metadata("TOI.V", "CA", "")[1] == "Technology"
