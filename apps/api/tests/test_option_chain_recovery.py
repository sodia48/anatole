"""No exchange or market-data requests. Names are synthetic test inputs only."""
import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.core import resilience
from app.main import app
from app.services import options as opt

NOW = datetime(2026, 12, 27, 16, 44, tzinfo=UTC)
JAN, FEB = "2027-01-15", "2027-02-19"


def mx(symbol, *, spot="100", volume="0", stamp="2026-12-24"):
    def row(day):
        fields = [day, "1", "2", "1.5", "0", "0", volume, "100", "2", "3", "2.1", "0", "0", "0"]
        return "<tr>" + "".join(f"<td>{v}</td>" for v in fields) + "</tr>"
    return (f"<h1>Option symbol: {symbol}</h1><p>Last price: {spot}</p><p>As of: {stamp}</p>"
            f'<table>{row("January 15, 2027")}{row("February 19, 2027")}</table>')


@pytest.fixture
def harness(monkeypatch):
    h = SimpleNamespace(seconds=0, page=mx("MDA"), requests=[], payload={})

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (NOW + timedelta(seconds=h.seconds)).astimezone(tz)

    async def fetch(method, url, **kwargs):
        assert url == opt._MX_QUOTES_URL
        h.requests.append(kwargs["params"]["symbol"])
        await asyncio.sleep(0)
        if isinstance(h.page, Exception):
            raise h.page
        return SimpleNamespace(text=h.page)

    async def universe():
        return [], None

    monkeypatch.setattr(resilience, "monotonic", lambda: h.seconds)
    monkeypatch.setattr(opt, "datetime", Clock)
    monkeypatch.setattr(opt.settings, "barchart_api_key", "")
    monkeypatch.setattr(opt.settings, "commodity_options_barchart_authorized", False)
    h.cache = resilience.AsyncStaleCache(max_entries=400)
    monkeypatch.setattr(opt.options_service, "_chain_cache", h.cache)
    monkeypatch.setattr(opt.options_service, "_tsx_universe", universe)
    monkeypatch.setattr(opt.shared_http_client, "request", fetch)
    h.json = AsyncMock(side_effect=lambda *a, **kw: h.payload)
    monkeypatch.setattr(opt.shared_http_client, "get_json", h.json)
    monkeypatch.setattr(opt, "_risk_free_rate", AsyncMock(return_value=(
        .03, opt.OptionSourceStatus(source="fixture", status="available"))))
    return h


async def query(symbol="MDA", expiry=None, market="tsx", expected=200):
    params = {"market": market, "symbol": symbol}
    if expiry:
        params["expiration"] = expiry
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/api/v1/options/chain", params=params)
    assert response.status_code == expected, response.text[:200]
    if expected == 200:
        assert "no-store" in response.headers["cache-control"]
    return response.json()


def unavailable(s):
    assert s["status"] == "unavailable" and s["contracts"] == [] and not s["stale"]
    assert s["analytics"]["contract_count"] is None and s["underlying_price"] is None
    assert s["source_observation_date"] is None and s["checked_at"]


@pytest.mark.parametrize("ticker", ["MDA", "RY", "VNP", "ETFTEST", "ABC.UN"])
async def test_first_click_alias_and_expiry(harness, ticker):
    harness.page = mx(ticker)
    a, b = await asyncio.gather(query(ticker), query(ticker + ".TO"))
    assert harness.requests == [ticker + "*"]
    assert a == b and a["symbol"] == ticker and a["analytics"]["contract_count"] == 4
    assert a["analytics"]["call_volume"] == a["analytics"]["put_open_interest"] == 0
    assert a["analytics"]["put_call_volume_ratio"] is None
    assert a["status"] == "available"
    for expiry in (JAN, FEB):
        selected = await query(ticker, expiry)
        assert {c["expiration"] for c in selected["contracts"]} == {expiry}
        assert selected["expirations"] == [JAN, FEB]
        assert selected["analytics"]["contract_count"] == 2
    mismatch = await query(ticker, "2027-03-19")
    unavailable(mismatch)
    assert mismatch["expirations"] == [JAN, FEB]


@pytest.mark.parametrize("bad", ["MDA.V", "MDA.L", "MDA.TO.TO", "MDA.N", "MDA.PA"])
async def test_no_alias_across_venues(harness, bad):
    await query(bad, expected=400)
    assert not harness.requests and not harness.json.called


@pytest.mark.parametrize("bad", [TimeoutError(), "", "<html>empty</html>", mx("MDAA"), mx("OTHER")])
async def test_unknown_never_negative_cached(harness, bad):
    harness.page = bad
    unavailable(await query())
    harness.page = mx("MDA")
    assert (await query())["analytics"]["contract_count"] == 4
    assert harness.requests == ["MDA*", "MDA*"]


async def test_recovery_original_age_and_strict_scope(harness):
    first = await query()
    assert first["source_observation_date"] == "2026-12-24"
    harness.page = TimeoutError()
    harness.seconds = 20
    assert not (await query())["stale"] and len(harness.requests) == 1
    for seconds in (21, 898, 900):
        harness.seconds = seconds
        old = await query("MDA.TO")
        assert old["contracts"] == first["contracts"] and old["stale"] and old["status"] == "stale"
        assert old["stale_reason"] and old["generated_at"] == first["generated_at"]
        assert old["source_observation_date"] == first["source_observation_date"]
        assert old["checked_at"] != first["checked_at"]
    unavailable(await query("RY"))
    unavailable(await query("MDA", JAN))
    harness.seconds = 901
    unavailable(await query())
    harness.page = mx("MDA", spot="104")
    recovered = await query()
    assert recovered["underlying_price"] == 104 and not recovered["stale"]
    assert recovered["generated_at"] != first["generated_at"]


async def test_unknown_fields_never_become_zero_or_atm(harness):
    harness.page = mx("MDA", spot="N/A", volume="—", stamp="")
    result = await query()
    assert result["status"] == "partial" and result["source_observation_date"] is None
    assert result["analytics"]["call_volume"] is None and result["analytics"]["put_volume"] == 0
    contracts = [opt.OptionContract.model_validate(row) for row in result["contracts"]]
    for row in contracts:
        row.implied_volatility = 22
        row.open_interest = 10
    contracts[0].open_interest = None
    stats = opt._analytics(contracts, None)
    assert stats.atm_implied_volatility is None and stats.max_pain_estimate is None
    assert stats.call_open_interest is None and stats.put_call_open_interest_ratio is None


async def test_fallback_checks_symbol_and_expiration(harness):
    harness.page = ""
    strike = {"strike": 100, "volume": 0, "openInterest": 0}
    strike["expiration"] = int(datetime.fromisoformat(JAN).replace(tzinfo=UTC).timestamp())
    result = {"underlyingSymbol": "RY.TO", "expirationDates": [strike["expiration"]],
              "options": [{"calls": [strike]}]}
    harness.payload = {"optionChain": {"result": [result]}}
    unavailable(await query())
    result["underlyingSymbol"] = "MDA.TO"
    unavailable(await query("MDA", FEB))
    valid = await query("MDA", JAN)
    assert valid["status"] == "partial" and len(valid["contracts"]) == 1
    assert valid["contracts"][0]["volume"] == 0


async def test_no_rights_no_snapshot_or_network(harness, monkeypatch):
    reader = AsyncMock()
    monkeypatch.setattr(opt.commodity_option_snapshots, "read", reader)
    unavailable(await query("CL", market="commodities"))
    reader.assert_not_called()
    assert not harness.requests and not harness.json.called


@pytest.mark.parametrize("symbol,exchange", [("RY.TO", "TOR"), ("MDA.V", "VAN"), ("MDA", "NYQ"), (None, "MX")])
async def test_fallback_barchart_no_assumed_listing(harness, monkeypatch, symbol, exchange):
    monkeypatch.setattr(opt.settings, "barchart_api_key", "fixture")
    harness.page = ""
    row = {"underlyingSymbol": symbol, "exchange": exchange, "strike": 100, "type": "call",
           "expirationDate": JAN, "openInterest": 0, "volume": 0}
    harness.payload = {"results": [row]}
    unavailable(await query())
    row.update(underlyingSymbol="MDA.TO", exchange="TOR")
    unavailable(await query(expiry=FEB))
    snapshot = await query(expiry=JAN)
    assert snapshot["status"] == "partial"
    assert snapshot["contracts"][0]["underlying"] == "MDA"
    assert snapshot["analytics"]["call_volume"] == 0
    monkeypatch.setattr(opt.settings, "barchart_api_key", "")
    unavailable(await query(expiry=JAN))


async def test_no_series_confusion_and_no_symbol_by_default(harness):
    harness.page = mx("MDA").replace("Option symbol:", "")
    unavailable(await query())
    harness.page = mx("MDA") + "<p>Underlying symbol: MDA.V</p>"
    unavailable(await query())
    harness.page = ""
    epoch = int(datetime.fromisoformat(JAN).replace(tzinfo=UTC).timestamp())
    row = {"expiration": epoch, "strike": 100, "volume": 0}
    payload = {"underlyingSymbol": "MDA.TO", "options": [{"calls": [row]}]}
    harness.payload = {"optionChain": {"result": [payload]}}
    for invalid in ("RY270115C00100000", "MDA270115P00100000", "MDA270115C00101000", "MDA270219C00100000"):
        row["contractSymbol"] = invalid
        unavailable(await query())
    row["contractSymbol"] = "MDA270115C00100000"
    assert (await query())["analytics"]["contract_count"] == 1


async def test_delayed_callback_does_not_extend_horizon(harness):
    assert "options-chain-v4" in opt.shared_data_hub.namespaces()
    first = await query()
    entry = next(iter(harness.cache._entries.values()))
    assert entry.value.status == "available"
    harness.seconds = 30
    harness.page = TimeoutError()
    old_a, old_b = await asyncio.gather(query(), query("MDA.TO"))
    assert old_a == old_b and old_b["stale"] and len(harness.requests) == 2
    assert not entry.value.stale and entry.value.checked_at.isoformat() == NOW.isoformat()
    assert old_a["generated_at"] == first["generated_at"]
    # Simulate a late publication: the entry clock alone would authorize this hit.
    harness.cache.store(next(iter(harness.cache._entries)), entry.value)
    harness.seconds = 901
    unavailable(await query())
    assert not harness.cache._inflight


async def test_other_listing_never_bound_to_a_tsx_root(harness, monkeypatch):
    async def universe():
        return [opt.OptionUniverseItem(symbol="MDA.V", provider_symbol="MDA", market="tsx",
                                       exchange="test", name="test", category="test")], None
    monkeypatch.setattr(opt.options_service, "_tsx_universe", universe)
    await query(expected=400)
    assert not harness.requests and not harness.json.called


@pytest.mark.parametrize("language", ["fr", "en"])
async def test_unavailable_inventory_never_reported_as_zero_to_assistant(harness, language):
    harness.page = ""
    payload = {"message": "Analyse la chaîne MDA" if language == "fr" else "Analyze MDA options chain",
               "context": {"language": language, "surface": "options", "route": "/options", "symbol": "MDA",
                           "metadata": {"options_market": "tsx"}}}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/api/v1/assistant/chat", json=payload)
    assert response.status_code == 200
    answer = response.json()["answer"]
    assert ("indisponible" if language == "fr" else "unavailable") in answer
    assert "0 contrats" not in answer and "0 contracts" not in answer
    assert harness.requests == ["MDA*"]
