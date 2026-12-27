from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.accounts import SyncedWorkspaceData
from app.schemas.workspace import AlertEvaluateRequest, AlertRule
from app.services.alerts import AlertService, _condition, market_data_service
from app.services.watchlist import WatchlistService


def rule(metric="price", operator="above", threshold=20, **extra):
    return AlertRule(id="RULE", symbol="NA", metric=metric, operator=operator, threshold=threshold, **extra)


def prices(count=366):
    now = int(datetime.now(UTC).timestamp())
    return [SimpleNamespace(time=now - 86400 * (count - 1 - i), close=20, high=21, low=18, volume=100) for i in range(count)]


def test_old_and_personalized_workspace_round_trip():
    old = SyncedWorkspaceData(watchlist=["RY"])
    assert old.pro_cockpit is None
    data = {**old.model_dump(), "pro_cockpit": {
        "active": 8, "updated": 1234, "layouts": {
            "8": {"name": "Ressources", "template": 5, "widgets": ["watch", "map"], "half": ["map"]},
        }, "notes": {"RY": {"color": "#330066", "label": "Banques", "note": "Réviser le dossier"}},
    }}
    restored = SyncedWorkspaceData.model_validate_json(SyncedWorkspaceData.model_validate(data).model_dump_json())
    assert restored.pro_cockpit.layouts["8"].name == "Ressources"
    assert restored.pro_cockpit.notes["RY"].note == "Réviser le dossier"
    data["pro_cockpit"]["notes"]["RY"]["color"] = "invalid"
    with pytest.raises(ValidationError):
        SyncedWorkspaceData.model_validate(data)


@pytest.mark.parametrize(("metric", "field", "value"), [("high_52w", "high", 22), ("low_52w", "low", 17)])
def test_record_requires_complete_prior_window_and_strict_break(metric, field, value):
    candles = prices()
    assert _condition(rule(metric), {}, candles)[0] is False
    setattr(candles[-1], field, value)
    assert _condition(rule(metric), {}, candles)[0] is True
    assert _condition(rule(metric), {}, candles[-300:])[0] is None
    setattr(candles[-3], field, 0)
    assert _condition(rule(metric), {}, candles)[0] is None


@pytest.mark.parametrize(("direction", "last"), [("above", 23), ("below", 17)])
def test_cross_only_on_transition(direction, last):
    candles = prices(51)
    candles[-1].close = last
    test = rule("ma_cross", operator=direction)
    assert _condition(test, {}, candles)[0] is True
    assert _condition(test, {}, candles[1:])[0] is None
    candles[-2].close = last
    assert _condition(test, {}, candles)[0] is False


@pytest.mark.asyncio
async def test_combined_thresholds_share_histories_and_distinguish_missing(monkeypatch, regular_session):
    calls = []
    quote = SimpleNamespace(symbol="NA", ticker="NA.TO", name="Bank", source="test",
                            timestamp=datetime.now(UTC), exchange="TSX", currency="CAD",
                            price=21, volume=260, change_percent=1)

    async def quotes(symbols):
        assert symbols == ["NA"]
        return [quote]

    async def history(symbols, **kwargs):
        calls.append(kwargs["range_"])
        return {"NA": prices(62)}

    monkeypatch.setattr(market_data_service, "get_quotes", quotes)
    monkeypatch.setattr(market_data_service, "get_history_many", history)
    monkeypatch.setattr(market_data_service, "calculate_technicals",
                        lambda _: SimpleNamespace(rsi_14=None, trend=""))
    extra = [{"metric": "relative_volume", "operator": "above", "threshold": 2}]
    rules = [
        rule(conditions=extra),
        rule("rsi_14", "below", 30, conditions=extra),
        rule("rsi_14", "below", 30, conditions=extra, match="any"),
        rule(threshold=23, conditions=extra),
        rule(enabled=False, conditions=extra),
    ]
    snapshot = await AlertService().evaluate(AlertEvaluateRequest(rules=rules))
    assert calls == ["3mo"]
    assert [r.status for r in snapshot.items] == [
        "triggered", "unavailable", "triggered", "monitoring", "disabled"
    ]
    assert snapshot.items[0].event_fingerprint
    assert snapshot.items[0].event_fingerprint == snapshot.items[2].event_fingerprint

    calls.clear()
    mixed = await AlertService().evaluate(AlertEvaluateRequest(rules=[rule(), rule("high_52w")]))
    assert sorted(calls) == ["2y", "3mo"]
    assert [r.status for r in mixed.items] == ["triggered", "unavailable"]


@pytest.mark.asyncio
async def test_list_details_use_existing_candles_and_do_not_change_quotes(monkeypatch):
    async def history(symbols, **kwargs):
        assert kwargs["exact_symbols"] and symbols == ["RY.TO"]
        return {"RY.TO": prices(24)}

    monkeypatch.setattr(market_data_service, "get_history_many_strict", history)
    from app.schemas.watchlist import WatchlistSnapshot
    snapshot = WatchlistSnapshot.model_construct(
        items=[SimpleNamespace(ticker="RY.TO")], generated_at=datetime.now(UTC)
    )
    extra = await WatchlistService().with_details(snapshot)
    assert extra.details["RY.TO"].sector == "Financials"
    assert len(extra.details["RY.TO"].closes) == 21
    assert extra.items == snapshot.items
    assert snapshot.details is None
