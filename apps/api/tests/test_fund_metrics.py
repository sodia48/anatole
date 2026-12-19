from __future__ import annotations

import json
from datetime import date, timedelta
from math import prod, sqrt

import pytest

from app.services.fund_metrics import calendar_metrics, metrics, overlap, pair_metrics


FUND = {"currency": "CAD", "basis": "total_return"}
REFERENCE = {"benchmark_currency": "CAD", "benchmark_basis": "total_return"}
PAIR = {"left_currency": "CAD", "right_currency": "CAD", "left_basis": "nav", "right_basis": "nav"}
DATES = {"left_date": "2025-03-31", "right_date": "2025-03-31"}


def levels(returns: list[float], frequency: str = "daily") -> list[dict]:
    day = date(2023, 1, 2)
    result = [{"date": day.isoformat(), "value": 100.0}]
    for index, r in enumerate(returns, 1):
        if frequency == "monthly":
            day = date(2023 + index // 12, index % 12 + 1, 2)
        else:
            day += timedelta(days=7 if frequency == "weekly" else 1)
            while day.weekday() >= 5:
                day += timedelta(days=1)
        result.append({"date": day.isoformat(), "value": result[-1]["value"] * (1 + r)})
    return result


@pytest.mark.parametrize(("frequency", "observations", "periods"), [
    ("daily", 60, 252), ("weekly", 52, 52), ("monthly", 36, 12),
])
def test_risk_units_and_minimum_history(frequency, observations, periods):
    returns = [0.02, -0.01] * (observations // 2)
    points = levels(returns, frequency)
    result = metrics(points[::-1], risk_free_pct=2.5, **FUND)
    assert result["frequency"] == frequency
    assert result["observations"] == observations
    assert result["return_pct"] == pytest.approx((prod(1 + r for r in returns) - 1) * 100)
    assert result["max_drawdown_pct"] == pytest.approx(-1)
    sigma = 0.015 * sqrt(observations / (observations - 1))
    target = 1.025 ** (1 / periods) - 1
    assert result["volatility_pct"] == pytest.approx(sigma * sqrt(periods) * 100)
    assert result["sharpe"] == pytest.approx((0.005 - target) * sqrt(periods) / sigma)
    assert result["sortino"] == pytest.approx((0.005 - target) * sqrt(2 * periods) / (0.01 + target))
    short = metrics(points[:-1], risk_free_pct=0, **FUND)
    assert short["return_pct"] is not None
    assert short["volatility_pct"] is short["max_drawdown_pct"] is short["sharpe"] is None
    assert short["warnings"]


def test_drawdown_is_from_running_peak_and_return_not_annualized_before_a_year():
    points = levels([1, -0.25, -0.2, 1] + [0] * 56)
    result = metrics(points, currency="CAD", basis="price")
    assert result["max_drawdown_pct"] == pytest.approx(-40)
    assert result["return_pct"] == pytest.approx(140)
    assert result["annualized_return_pct"] is None
    assert any("distributions" in warning for warning in result["warnings"])
    longer = metrics(levels([0.2] + [0] * 59, "weekly"), **FUND)
    assert longer["annualized_return_pct"] == pytest.approx(100 * (1.2 ** (365 / 420) - 1))


@pytest.mark.parametrize("rate", [None, -100, -120, False, float("nan"), float("inf")])
def test_no_implicit_risk_free_rate(rate):
    points = levels([0.01, -0.02] * 30)
    result = metrics(points, benchmark=points, risk_free_pct=rate, **FUND, **REFERENCE)
    assert result["risk_free_pct"] is result["sharpe"] is result["sortino"] is result["alpha_pct"] is None
    assert result["beta"] == pytest.approx(1)
    assert result["warnings"]
    json.dumps(result, allow_nan=False)


@pytest.mark.parametrize("rate", [-0.5, 0, 4])
def test_regression_only_uses_paired_returns(rate):
    reference = [0.02, -0.02] * 32
    rf = (1 + rate / 100) ** (1 / 252) - 1
    portfolio = [rf + 0.0001 - 1.5 * (r - rf) for r in reference] + [0.15]
    left, right = levels(portfolio), levels(reference)
    result = metrics(left, risk_free_pct=rate, benchmark=right, **FUND, **REFERENCE)
    assert result["observations"] == 65
    assert result["benchmark_observations"] == 64
    assert result["benchmark_end_date"] == right[-1]["date"]
    assert result["correlation"] == pytest.approx(-1)
    assert result["beta"] == pytest.approx(-1.5)
    assert result["alpha_pct"] == pytest.approx(2.52)
    assert result["covariance"] == pytest.approx(-1.5 * 0.02**2 * 64 / 63 * 252)
    reverse = pair_metrics(right, left, **PAIR)
    assert reverse["covariance"] == pytest.approx(result["covariance"])
    assert reverse["beta"] == pytest.approx(-1 / 1.5)


def test_never_pairs_single_day_and_multiday_returns():
    left = levels([0.01, -0.005] * 33)
    right = left[:16] + left[17:]
    result = pair_metrics(left, right, **PAIR)
    assert result["observations"] == 64
    assert result["correlation"] == pytest.approx(1)
    assert result["beta"] == pytest.approx(1)
    assert pair_metrics(left[:62], right, **PAIR)["covariance"] is None


def test_rejects_gaps_hidden_in_otherwise_valid_series():
    left = levels([0.02, -0.01] * 100)
    # Independently dense series, but no adjacent shared endpoints for two weeks.
    right = [row for index, row in enumerate(left) if index not in {50, 52, 54, 56, 58}]
    assert metrics(right, **FUND)["volatility_pct"] is not None
    result = pair_metrics(left, right, **PAIR)
    assert result["observations"] == 190
    assert result["correlation"] is result["covariance"] is None
    assert result["warnings"]


def test_rejects_artificial_weekend_and_thin_daily_series():
    series = levels([0.01, -0.02] * 70)
    weekend = {"date": "2023-01-07", "value": 100}
    for broken in (series + [weekend], series[::2]):
        assert metrics(broken, **FUND)["volatility_pct"] is None


def test_flat_returns_do_not_create_ratios_or_undefined_correlations():
    flat, increasing = levels([0] * 60), levels([0, 0.02] * 30)
    result = metrics(flat, risk_free_pct=0, **FUND)
    assert result["sharpe"] is result["sortino"] is None
    assert result["volatility_pct"] == result["max_drawdown_pct"] == 0
    assert metrics(increasing, risk_free_pct=0, **FUND)["sortino"] is None
    pair = pair_metrics(increasing, flat, **PAIR)
    assert pair["covariance"] == 0
    assert pair["correlation"] is pair["beta"] is None


@pytest.mark.parametrize("mismatch", [
    {"right_basis": "price"}, {"right_basis": None},
    {"left_currency": None}, {"right_currency": "USD"}, {"right_currency": "XXX"},
])
def test_no_implicit_conversion_or_comparison_between_bases(mismatch):
    points = levels([0.01, -0.02] * 32)
    result = pair_metrics(points, points, **(PAIR | mismatch))
    assert result["covariance"] is result["correlation"] is result["beta"] is None
    assert result["warnings"]


def test_rejects_inconsistent_dates_gaps_frequencies_and_conflicts():
    series = levels([0.02, -0.01] * 40)
    assert metrics(series)["return_pct"] is None
    for broken in ([], series[:1], series[:15] + series[30:],
                   series + [{"date": "2023-02-30", "value": 2}],
                   series + [dict(series[0], value=42)]):
        result = metrics(broken, **FUND)
        assert result["return_pct"] is result["volatility_pct"] is None
        assert result["warnings"]
    assert metrics(series + [series[0]], **FUND)["observations"] == 80
    assert pair_metrics(series, levels([0.01] * 80, "weekly"), **PAIR)["covariance"] is None
    solo = metrics(series, benchmark=series, benchmark_currency="CAD", benchmark_basis="price", **FUND)
    assert solo["beta"] is None and solo["volatility_pct"] is not None


@pytest.mark.parametrize("value", [False, 0, -1, float("inf"), float("nan"), 1e-310, "123", None])
def test_invalid_input_does_not_bridge_returns(value):
    series = levels([0.01] * 63)
    series[10]["value"] = value
    result = metrics(series, **FUND)
    assert result["volatility_pct"] is result["return_pct"] is None
    json.dumps(result, allow_nan=False)


def test_calendar_metrics_do_not_invent_intrayear_observations():
    result = calendar_metrics({"2024": -10.0, 2023: 10})
    assert result["return_pct"] == pytest.approx(-1)
    assert result["annualized_return_pct"] == pytest.approx((sqrt(0.99) - 1) * 100)
    assert result["start_year"] == 2023 and result["end_year"] == 2024
    assert "sharpe" not in result and "max_drawdown_pct" not in result
    for invalid in ({}, {2022: 10, 2024: 10}, {2023: -101}, {"YTD": 3}, {2023: 10, "2023": 10}):
        assert calendar_metrics(invalid)["return_pct"] is None
    assert calendar_metrics({"2023": -100})["return_pct"] == -100


def test_overlap_matches_identifiers_first_and_preserves_partial_weights():
    left = [{"name": "ABC Corp", "weight_pct": 30, "id": "ABC"},
            {"name": "Example", "weight_pct": 20},
            {"name": "One", "weight_pct": 5, "id": "ONE.A"}]
    right = [{"name": "ABC", "weight_pct": 10, "id": "abc"},
             {"name": "ABC Corp", "weight_pct": 6},
             {"name": "  Example ", "weight_pct": 27, "id": "XX"},
             {"name": "One", "weight_pct": 5, "id": "ONE.B"}]
    result = overlap(left, right, **DATES)
    assert result["overlap_pct"] == 30
    assert result["left_coverage_pct"] == 55 and result["right_coverage_pct"] == 48
    assert result["partial"] and result["warnings"]
    assert result["common_count"] == 2
    assert result["common"] == [{"name": "Example", "weight_pct": 20}, {"name": "ABC Corp", "weight_pct": 10}]
    assert overlap(right, left, **DATES)["overlap_pct"] == 30


def test_overlap_distinguishes_unavailable_from_zero():
    left = [{"name": "A", "weight_pct": 100}]
    result = overlap(left, [{"name": "A Inc", "weight_pct": 100}], **DATES)
    assert result["overlap_pct"] == 0 and not result["partial"]
    for right in ([], left * 2, [{"name": "A", "weight_pct": -1}],
                  [{"name": "A", "weight_pct": 90}, {"name": "B", "weight_pct": 11}]):
        assert overlap(left, right, **DATES)["overlap_pct"] is None
    for day in ("2025-03-30", "2025-03", None):
        assert overlap(left, left, left_date="2025-03-31", right_date=day)["overlap_pct"] is None


def test_share_classes_with_same_name_require_identifiers_and_must_be_unique():
    classes = [{"name": "Fund", "weight_pct": 10, "id": suffix} for suffix in "ABC"]
    right = [{"name": "Fund", "weight_pct": 25}]
    ambiguous = overlap(classes, right, **DATES)
    assert ambiguous["overlap_pct"] == 0
    assert any("plusieurs titres" in warning for warning in ambiguous["warnings"])
    result = overlap(classes, classes[::-1], **DATES)
    assert result["overlap_pct"] == 30 and result["common_count"] == 3
    assert overlap(classes + classes[:1], classes, **DATES)["overlap_pct"] is None
