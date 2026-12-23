"""Funds API tests. Only public identities and synthetic valuations are used."""

import json
import os
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, call

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.routes.funds import router
from app.services import funds
from funds_fixtures import approve


URL = "/api/v1/discovery/funds"


def identity(code, series, **extra):
    return dict(
        manager="Société témoin", name="Portefeuille Équilibre", currency="CAD",
        category="balanced", code=code, series=series, as_of="2024-01-01",
        source_url=f"https://funds.example/{code}", **extra,
    )


A, F = identity("TST101", "A"), identity("TST102", "F")
USD = {**identity("TST103", "A"), "currency": "USD"}
OTHER = {**identity("TST104", "A"), "manager": "Autre"}
DATA_A = dict(
    A, as_of="2024-06-30", nav=20, nav_date="2024-06-28", risk="low_medium", risk_date="2024-06-20",
    mer_date="2024-06-20", management_fee_date="2024-06-20",
    assets=90000, assets_date="2024-06-27", mer_pct=1.2, management_fee_pct=1,
    returns={"1y": 8, "3y": 2}, returns_date="2024-05-31",
    holdings_date="2024-03-31", holdings=[{"name": "One", "weight_pct": 7}],
    sectors=[{"name": "Tech", "weight_pct": 20}],
)
DATA_F = dict(
    F, as_of="2024-06-30", mer_pct=0.5, risk="low_medium", risk_date="2024-06-20", mer_date="2024-06-20",
    returns={"1y": 9, "3y": 3}, returns_date="2024-05-31",
    holdings_date="2024-03-31", holdings=[{"name": "One", "weight_pct": 4}],
)


@pytest.fixture(autouse=True)
def providers(monkeypatch):
    history = AsyncMock(return_value=SimpleNamespace(status="unavailable"))
    holdings = AsyncMock(return_value=SimpleNamespace(status="unavailable"))
    monkeypatch.setattr(funds.etf_history_service, "snapshot", history)
    monkeypatch.setattr(funds.etf_holdings_service, "snapshot", holdings)
    return history, holdings


@pytest.fixture
def synthetic(tmp_path, monkeypatch):
    identities = tmp_path / "identities.json"
    identities.write_text(json.dumps([A, F, USD, OTHER]), encoding="utf-8")
    feed = tmp_path / "feed.json"
    feed.write_text(json.dumps([DATA_A, DATA_F]), encoding="utf-8")
    approve(feed)
    store = funds.SeriesStore(identities, feed)
    monkeypatch.setattr(funds, "store", store)
    return store


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(router, prefix=URL)
    with TestClient(app) as api:
        yield api


def test_public_directory_preserves_172_etfs_and_adds_documented_series(client, providers, monkeypatch):
    public = funds.SeriesStore(funds.DATA / "funds_directory.json")
    monkeypatch.setattr(funds, "store", public)
    pages = [client.get(URL, params={"kind": "mutual", "sort": "code", "offset": offset,
                                     "limit": 100}).json() for offset in range(0, len(public.base), 100)]
    mutual = [row for page in pages for row in page["items"]]
    assert [row["code"] for row in mutual] == sorted(public.base)
    assert all(page["series"] == page["total"] == len(public.base) == 122 for page in pages)
    assert pages[0]["mutual_funds"] == len({(r["manager"], r["name"]) for r in mutual}) == 62
    assert len({(r["manager"], r["name"], r["series"], r["currency"]) for r in mutual}) == len(mutual)
    assert all(set(row) <= {"kind", "code", "manager", "series", "currency", "source_url", "source_name",
                            "as_of", "category", "name", "alias", "document_only", "coverage"} for row in mutual)
    for row in mutual:
        assert row["document_only"]
        original = public.base[row["code"]]
        assert original.source_url.startswith("https://")
        assert row["as_of"] == original.as_of.isoformat()
        if row["manager"] in {"Fidelity", "Mackenzie", "CI"}:
            assert "source_url" not in row
            assert row["source_name"] == f"{original.manager} · {original.code}"
        else:
            assert row["source_url"] == original.source_url
    assert len({row["manager"] for row in mutual}) == 15
    pages = [client.get(URL, params={"kind": "etf", "sort": "code", "offset": offset,
                                     "limit": 100}).json() for offset in (0, 100)]
    etfs = [row["code"] for page in pages for row in page["items"]]
    assert len(etfs) == len(set(etfs)) == pages[0]["etfs"] == pages[0]["total"] == 175
    assert len(set(etfs) - {"WSRI", "WSRD", "WSHR"}) == 172
    assert set(etfs).isdisjoint(public.base)
    assert etfs == sorted(etfs)
    for provider in providers:
        provider.assert_not_called()


def test_public_identities_distinguish_currencies_and_series_sharing_a_document(client, monkeypatch):
    public = funds.SeriesStore(funds.DATA / "funds_directory.json")
    monkeypatch.setattr(funds, "store", public)
    matches = client.get(URL, params={"kind": "mutual", "manager": "TD", "currency": "USD"}).json()
    assert {(r["code"], r["series"]) for r in matches["items"]} == {("TDB952", "e"), ("TDB2558", "F")}
    for row in matches["items"]:
        assert row["name"] == "TD U.S. Index Fund"
        assert row["currency"] == "USD"
    matches = client.get(URL, params={"q": "djt02404", "selected": "DJT02104,DJT02404"}).json()
    assert [r["code"] for r in matches["items"]] == ["DJT02404"]
    a, k = matches["selected"]
    assert a["source_url"] == k["source_url"] and a["name"] == k["name"]
    assert (a["series"], k["series"]) == ("A", "K")
    assert client.get(URL, params={"q": "mfc027"}).json()["items"][0]["code"] == "MFC027"


@pytest.mark.parametrize("code", ["MFC027", "FID233", "CIG837", "AIM1553"])
def test_restricted_links_leave_a_traceable_reference_without_deep_link(client, monkeypatch, code):
    public = funds.SeriesStore(funds.DATA / "funds_directory.json")
    monkeypatch.setattr(funds, "store", public)
    original = public.base[code]
    expected = f"{original.manager} · {original.code}"
    selected = client.get(URL, params={"selected": code}).json()["selected"][0]
    analysis = client.get(f"{URL}/{code}/analysis").json()["fund"]
    comparison = client.get(f"{URL}/compare", params={"selected": code}).json()["items"][0]
    for row in (selected, analysis, comparison):
        assert "source_url" not in row
        assert row["source_name"] == expected
        assert row["as_of"] == original.as_of.isoformat()
    for lang in ("fr", "en"):
        _, answer, reference = funds.explain_series(code, lang, "RFG / MER")
        assert reference == f"{expected} · {original.as_of}"
        assert original.source_url not in answer


def test_filters_families_missing_fees_and_selection_outside_page(client, synthetic):
    params = dict(kind="mutual", q="equilibre", manager=A["manager"], category="balanced",
                  currency="CAD", risk="low_medium", max_mer=1.2, sort="mer", limit=1,
                  selected=" tst101, TST101 ,vfv")
    response = client.get(URL, params=params)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    page = response.json()
    assert (page["mutual_funds"], page["series"], page["total"]) == (2, 4, 2)
    assert [r["code"] for r in page["items"]] == ["TST102"]
    assert [r["code"] for r in page["selected"]] == ["TST101", "VFV"]
    assert not {"holdings", "sectors", "nav_history"}.intersection(page["selected"][0])
    assert client.get(URL, params={"kind": "mutual", "max_mer": 0.5}).json()["total"] == 1
    assert client.get(URL, params={"q": "tst103", "currency": "USD"}).json()["total"] == 1


@pytest.mark.parametrize("endpoint", ["", "/compare"])
def test_selection_limits_and_unknown_codes(client, synthetic, endpoint):
    five = "TST101,TST102,TST103,TST104,VFV"
    assert client.get(URL + endpoint, params={"selected": five + ",vfv"}).status_code == 200
    assert client.get(URL + endpoint, params={"selected": five + ",XIC"}).status_code == 422
    assert client.get(URL + endpoint, params={"selected": "TST999"}).status_code == 404


def test_mutual_analysis_never_calls_market_services(client, synthetic, providers):
    response = client.get(f"{URL}/tst101/analysis", params={"other": "TST102"})
    assert response.status_code == 200
    body = response.json()
    item = body["fund"]
    assert item["basis"] == "nav"
    assert {s["code"] for s in item["siblings"]} == {"TST101", "TST102", "TST103"}
    assert item["as_of"] == "2024-06-30" and item["assets_date"] == "2024-06-27"
    assert item["returns_date"] == "2024-05-31" and item["holdings_date"] == "2024-03-31"
    assert body["points"] == [{"date": "2024-06-28", "value": 20}]
    assert body["metrics"]["return_pct"] is None and item["returns"]["1y"] == 8
    assert body["overlap"]["partial"] and body["overlap"]["overlap_pct"] == 4
    assert client.get(f"{URL}/TST999/analysis").status_code == 404
    assert client.get(f"{URL}/VFV/analysis?other=TST999").status_code == 404
    assert client.get(f"{URL}/TST101/analysis?window=2y").status_code == 422
    assert client.get(f"{URL}/TST103/analysis").json()["points"] == []
    for provider in providers:
        provider.assert_not_called()


@pytest.mark.parametrize("patch", [
    {"nav": 10}, {"nav_date": "2023-05-20"}, {"assets": 5}, {"returns": {"1y": 7}},
    {"nav": -1, "nav_date": "2023-05-20"}, {"source_url": "http://funds.example"},
    {"holdings": [{"name": "One", "weight_pct": 30}]},
    {"nav_history": [{"date": "2024-01-15", "value": 20}] * 2},
    {"holdings_date": "2024-01-03", "sectors": [{"name": n, "weight_pct": 51} for n in "XY"]},
    {"as_of": "9999-01-01"}, {"calendar_returns": {"9999": 20}},
])
def test_reject_incomplete_or_invalid_data(patch):
    with pytest.raises(ValidationError):
        funds.Series.model_validate({**A, **patch})


def refresh(store, batch):
    # Give each test write a distinct version even on coarse-grained file systems.
    stamp = store.feed.stat().st_mtime + 5
    store.feed.write_text(json.dumps(batch), encoding="utf-8")
    os.utime(store.feed, (stamp, stamp))
    approve(store.feed)
    return store.snapshot()


def test_feed_cache_outage_recovery_and_independent_dates(synthetic, client):
    initial, stale = synthetic.snapshot()
    assert not stale
    synthetic.feed.unlink()
    assert synthetic.snapshot() == (synthetic.base, True)
    assert client.get(URL).json()["stale"]
    last_known = client.get(f"{URL}/TST101/analysis").json()["fund"]
    assert last_known["stale"] and "nav" not in last_known and "nav_date" not in last_known
    synthetic.feed.touch()
    new = dict(A, as_of="2024-07-10", nav=21, nav_date="2024-07-08",
               holdings_date="2024-06-30", holdings=[{"name": "Two", "weight_pct": 5}])
    updated, stale = refresh(synthetic, [new])
    row = updated["TST101"]
    assert not stale and row.sectors is None and row.holdings[0].name == "Two"
    assert row.nav == 21 and row.nav_history is None and row.returns_date is None
    assert updated["TST102"] == synthetic.base["TST102"] != initial["TST102"]
    assert not client.get(URL).json()["stale"]


@pytest.mark.parametrize("payload", ["{", "[]", json.dumps([DATA_A, DATA_A])])
def test_corrupt_first_feed_falls_back_to_identities(synthetic, payload):
    synthetic.feed.write_text(payload, encoding="utf-8")
    rows, stale = synthetic.snapshot()
    assert stale and rows == synthetic.base and rows["TST101"].nav is None


@pytest.mark.parametrize("language,question,expected", [
    ("fr", "Quels frais ?", "RFG"), ("en", "What is the NAV?", "NAV")
])
def test_explain_series_stays_in_family_and_cites_valuation(synthetic, providers, language, question, expected):
    title, answer, url = funds.explain_series("TST101", language, question)
    assert "TST101" in title and url == DATA_A["source_url"]
    assert expected in answer and "2024-06-28" in answer
    assert "TST102" in answer and "TST104" not in answer
    for provider in providers:
        provider.assert_not_called()


@pytest.mark.parametrize("patch", [
    {"as_of": "2024-06-01"}, {"nav_date": "2024-06-10"}, {"assets_date": "2024-05-31"},
    {"returns_date": "2024-04-30"}, {"holdings_date": "2023-12-31"},
    {"source_url": "https://untrusted.example"}, {"currency": "USD"}, {"code": "TST999"},
])
def test_invalid_feed_rejected_atomically(synthetic, patch):
    original, _ = synthetic.snapshot()
    rows, stale = refresh(synthetic, [dict(DATA_F, mer_pct=0.8), {**DATA_A, **patch}])
    assert stale and rows == synthetic.base and rows["TST102"].mer_pct is None
    assert original["TST102"].mer_pct == 0.5


def history(values, *, start=1, currency="CAD", basis="price", stale=False):
    day = datetime(2024, 1, start, tzinfo=UTC)
    points = []
    for value in values:
        while day.weekday() >= 5:
            day += timedelta(days=1)
        points.append(SimpleNamespace(timestamp=day, close=value))
        day += timedelta(days=1)
    return SimpleNamespace(status="available", points=points, native_currency=currency,
                           return_basis=basis, stale=stale, source_name="Synthetic")


def test_etf_native_currency_metrics_and_dated_composition(client, synthetic, providers):
    prices, positions = providers
    values = [100 + i + (-1) ** i for i in range(66)]
    prices.return_value = history(values, currency="USD", basis="total")
    positions.return_value = SimpleNamespace(
        status="available", source_url="https://funds.example/positions", source_name="Synthetic",
        composition_as_of="2024-03-31", stale=False, sectors=[], regions=[],
        holdings=[SimpleNamespace(name="One", weight_percent=5, symbol="ONE")],
    )
    data = client.get(f"{URL}/VFV/analysis?rate=2&window=3y&other=TST101").json()
    prices.assert_awaited_once_with("VFV", "3y", native_currency=True)
    positions.assert_awaited_once_with("VFV", limit=25)
    result = data["metrics"]
    assert result["currency"] == "USD" and result["basis"] == "total_return"
    assert result["return_pct"] == pytest.approx(100 * (values[-1] / values[0] - 1))
    assert result["risk_free_pct"] == 2 and result["sharpe"] is not None
    assert result["beta"] is None and result["volatility_pct"] > 0
    assert data["fund"]["holdings_date"] == "2024-03-31"
    assert data["overlap"]["overlap_pct"] == 5


def test_etf_outage_does_not_create_prices_or_weights(client, synthetic, providers):
    prices, positions = providers
    prices.side_effect = positions.side_effect = TimeoutError()
    response = client.get(f"{URL}/XIC/analysis")
    assert response.status_code == 200
    body = response.json()
    assert not body["points"] and not body["fund"].get("holdings")
    assert body["metrics"]["return_pct"] is None and body["metrics"]["warnings"]


def test_compare_rejects_incompatible_return_and_portfolio_dates(client, synthetic, providers):
    path = URL + "/compare?selected=TST101,TST102&window=3y"

    def compare():
        return [item["published_return"] for item in client.get(path).json()["items"]]

    assert compare() == [2, 3]
    refresh(synthetic, [DATA_A, DATA_F, dict(USD, returns={"3y": 5}, returns_date="2024-05-31", as_of="2024-06-30")])
    mixed = client.get(path.replace("TST102", "TST103")).json()["items"]
    assert [item["published_return"] for item in mixed] == [None, None]
    refresh(synthetic, [DATA_A, dict(DATA_F, returns_date="2024-06-30", holdings_date="2024-06-30")])
    assert compare() == [None, None]
    result = client.get(f"{URL}/TST101/analysis?other=TST102").json()
    assert result["overlap"]["overlap_pct"] is None
    for provider in providers:
        provider.assert_not_called()


def test_comparison_uses_only_common_observed_price_endpoints(client, synthetic, providers, monkeypatch):
    # Isolate catalogue entries so a failed isolation assertion cannot contaminate other tests.
    monkeypatch.setattr(funds, "ETF", {code: row.copy() for code, row in funds.ETF.items()})
    prices, positions = providers
    prices.side_effect = [history([70, 100, 110]), history([50, 40, 45], start=2)]
    items = client.get(URL + "/compare?selected=VFV,XIC,TST101").json()["items"]
    prices.assert_has_awaits([call(code, "1y", native_currency=True) for code in ("VFV", "XIC")])
    assert prices.await_count == 2
    positions.assert_not_called()
    assert [r["price_change"] for r in items[:2]] == pytest.approx([10, -20])
    assert all((r["start"], r["end"]) == ("2024-01-02", "2024-01-03") for r in items[:2])
    assert items[2]["published_return"] == 8 and "price_change" not in items[2]
    # Per-request observations must never become part of the process-wide catalogue.
    selected = client.get(URL, params={"selected": "VFV,XIC"}).json()["selected"]
    assert all(not {"price_change", "start", "end"}.intersection(r) for r in selected)
    prices.side_effect = TimeoutError()
    retry = client.get(URL + "/compare?selected=VFV,XIC").json()["items"]
    assert all(r.get("price_change") is None for r in retry)


@pytest.mark.parametrize("options", [{"currency": "USD"}, {"basis": "total"}, {"stale": True}, {"start": 3}])
def test_comparison_suppresses_noncomparable_prices(client, synthetic, providers, options):
    prices, _ = providers
    prices.side_effect = [history([20, 22, 24]), history([3, 4, 5], **options)]
    items = client.get(URL + "/compare?selected=VFV,XIC").json()["items"]
    assert len(items) == 2 and all(r.get("price_change") is None for r in items)


def test_calendar_updates_retain_history_and_allow_corrections(synthetic, client):
    _, stale = refresh(synthetic, [dict(DATA_A, calendar_returns={"2021": 2, "2022": -4})])
    assert not stale
    update = dict(A, as_of="2024-07-30", calendar_returns={"2022": -3, "2023": 5},
                  returns={"1y": 9}, returns_date="2024-06-30")
    merged = funds.merge_series(synthetic.snapshot()[0]["TST101"], funds.Series.model_validate(update))
    records, stale = refresh(synthetic, [merged.model_dump(mode="json", exclude_none=True)])
    assert not stale
    assert records["TST101"].returns == {"1y": 9}
    result = client.get(URL + "/compare?selected=TST101&window=3y").json()
    assert result["items"][0]["calendar_returns"] == {"2021": 2, "2022": -3, "2023": 5}
    assert result["curves"][0]["dates"] == ["2020", "2021", "2022", "2023"]
    assert result["curves"][0]["lines"]["TST101"][-1] == pytest.approx(1.02 * .97 * 1.05)
