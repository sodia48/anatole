"""Synthetic prices for unit tests only. No outbound requests."""
import asyncio
from datetime import UTC, date, datetime, timedelta
from statistics import correlation, stdev

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
from app.services import research_comparison as rc
from app.services.native_history import native_history, read_chart
from app.services.market_data import market_data_service


def fixture_chart():
    stamps = [int(datetime(2025, 1, d, 21, tzinfo=UTC).timestamp()) for d in (3, 1, 2, 4)]
    return {
        "meta": {"symbol": "AAPL", "currency": "USD", "exchangeTimezoneName": "UTC"},
        "timestamp": stamps,
        "indicators": {"quote": [{
            "open": [104, 100, 97, 50], "close": [101, 99, 101, 51],
            "low": [98, 90, 90, 49], "high": [110, 101, 112, 30], "volume": [0, None, 125, 3],
        }]},
        "events": {"splits": {"event": {"date": stamps[0], "numerator": 2, "denominator": 1}},
                   "dividends": {"event": {"date": stamps[1], "amount": 0.4}}},
    }


def test_exact_instrument_ohlc_and_events():
    payload = fixture_chart()
    series = read_chart("US:AAPL", "AAPL", payload)
    assert series["unit"] == "USD" and series["as_of"] == "2025-01-03"
    assert [r["volume"] for r in series["points"]] == [None, 125, 0]
    assert [r["close"] for r in series["points"]] == [99, 101, 101]
    assert [e["value"] for e in series["events"]] == [0.4, 2]
    with pytest.raises(ValueError):
        read_chart("AAPL.TO", "AAPL.TO", payload)
    payload["meta"].pop("currency")
    with pytest.raises(ValueError):
        read_chart("US:AAPL", "AAPL", payload)


def test_native_quotes_no_fx_or_simulated_data(monkeypatch):
    async def chart(ticker, window, interval, *, normalize_symbol):
        assert (ticker, window, interval, normalize_symbol) == ("AAPL", "5y", "1d", False)
        return fixture_chart()
    monkeypatch.setattr(market_data_service.yahoo, "chart", chart)
    monkeypatch.setattr(type(market_data_service), "demo_mode", False)
    assert asyncio.run(native_history("US:AAPL", "3y"))["currency"] == "USD"
    monkeypatch.setattr(type(market_data_service), "demo_mode", True)
    with pytest.raises(RuntimeError):
        asyncio.run(native_history("US:AAPL", "1y"))


def row(values, freq="daily", rate=False):
    return dict(observations=values, frequency=freq, rate=rate, unit="%" if rate else "CAD")


def test_prices_rates_and_missing_sessions():
    days = [(date(2024, 2, 1) + timedelta(days=d)).isoformat() for d in range(30)]
    prices = {d: 100 + (i % 4) for i,d in enumerate(days) if i != 2}
    rates = {d: 4.5 - i//3 * 0.1 for i,d in enumerate(days)}
    spec = rc.Comparison(symbols=["NA.TO", "BOC:10Y"])
    result = rc.compare_histories([row(prices), row(rates, rate=True)], spec)
    stock, rate = result["series"]
    assert days[2] not in result["periods"]
    assert result["samples"] == 28 and stock["points"][0][2] == 100
    assert stock["drawdown"] == pytest.approx(-300/103)
    assert rate["change"] == pytest.approx(-90)
    assert rate["points"][-1][2] == pytest.approx(80)
    values = list(prices.values())
    moves = [y/x-1 for x,y in zip(values, values[1:])]
    levels = [rates[d] for d in prices]
    changes = [y-x for x,y in zip(levels, levels[1:])]
    assert stock["vol"] == pytest.approx(100 * stdev(moves) * 252**0.5)
    assert result["matrix"][0][1] == pytest.approx(correlation(moves, changes))
    assert result["matrix"][1][0] == pytest.approx(result["matrix"][0][1])
    spec.window = "custom"
    spec.start, spec.end = date(2024,2,5), date(2024,2,9)
    small = rc.compare_histories([row(prices), row(rates, rate=True)], spec)
    assert small["samples"] == 4 and small["matrix"][0][1] is None
    assert small["series"][0]["vol"] is None


def test_monthly_alignment_and_gaps():
    price = row({"2024-01-02": 1, "2024-01-31": 2, "2024-02-29": 3, "2024-05-01": 4})
    rate = row({"2024-01-01": 0, "2024-02-01": 0, "2024-05-01": 1}, "monthly", True)
    result = rc.compare_histories([price,rate], rc.Comparison(symbols=["RY","BOC:CPI"]))
    assert result["frequency"] == "monthly" and result["samples"] == 1
    assert result["series"][0]["points"][0] == ["2024-01-31",2,100]
    assert result["series"][1]["points"][0][2] is None
    assert result["series"][1]["change"] == 100


@pytest.mark.parametrize("symbols", [["RY"], ["RY.TO","ry.to"], ["RY","https://example.invalid"],
                                     ["NA","BOC:MISSING"], ["NA"]*6, ["RY","RY.TO"]])
def test_identifiers(symbols):
    with pytest.raises(ValidationError):
        rc.Comparison(symbols=symbols)


def test_routes_partial_and_missing(monkeypatch):
    async def source(s,window):
        if s == "BOC:10Y":
            raise TimeoutError
        return dict(row({"2025-01-02": 9, "2025-01-03": 10}), symbol=s)
    monkeypatch.setattr(rc,"source",source)
    client = TestClient(app)
    url = "/api/v1/analysis/cross-market"
    response = client.post(url,json={"symbols":["NA.TO","^GSPTSE","BOC:10Y"]})
    assert response.status_code == 200 and response.json()["missing"] == ["BOC:10Y"]
    assert response.json()["result"]["observations"] == 2
    assert client.post(url,json={"symbols":["RY","BOC:10Y"]}).json()["result"] is None
    assert client.post(url,json={"symbols":["RY","TSLA"],"window":"custom"}).status_code == 422
    assert client.get("/api/v1/analysis/native-history",params={"symbol":"//example"}).status_code == 422
    assert client.get("/api/v1/analysis/containing-funds", params={"symbol":"US:NA"}).json()["funds"] == []
