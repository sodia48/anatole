"""Public identifiers, entirely synthetic positions. No live SEC calls."""
from datetime import date
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from app.api.routes import institutions as routes
from app.services.institutions import InstitutionService
from app.services.institution_identity import isin_cusip, valid_cusip
from app.services.institution_markets import INDEX, identity, SECURITIES
from app.services.institution_store import InstitutionStore
from test_institution_store import fixture_data

BASE = "/institutions/security/"
MU = "595112103"


@pytest.fixture
def data(tmp_path, monkeypatch):
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'indices.db'}"))
    store.create_schema()
    snapshot, details = fixture_data()
    for i, item in enumerate(details):
        position = item.holdings[0]
        position.ticker = "MU"
        position.cusip = MU
        position.issuer = "TEST"
        if i:
            position.put_call = "CALL"
            item.holdings.append(position.model_copy(update={"put_call": "PUT"}))
    store.publish(snapshot, details)
    app = FastAPI()
    app.include_router(routes.router)
    monkeypatch.setattr(routes, "institution_service", InstitutionService(store=store))
    return TestClient(app), store, snapshot.report_period


def lookup(data, q, path="activity", **params):
    response = data[0].get(BASE + path, params={"q": q, "scope": "shares", **params})
    assert response.status_code == 200, response.text
    return response.json()


def test_dated_source_index():
    assert valid_cusip(MU) and isin_cusip("US5951121038") == MU
    assert not valid_cusip("ABCDEFGHI") and not valid_cusip("595112104")
    assert not isin_cusip("US5951121037")
    assert all(valid_cusip(row["cusip"]) for row in SECURITIES.values())
    assert all(row["source"].startswith("https://") for row in SECURITIES.values())
    with pytest.raises(TypeError):
        INDEX[0]["MU"] = ()
    for key in ["US:MU", "NASDAQ:MU", "Micron Technology, Inc.", MU, "US5951121038"]:
        assert identity(key).cusip == MU
    assert identity("MU").state == "choose"
    assert {x.code for x in identity("MU").listings} == {"MU.TO", "US:MU"}
    assert identity("TSX:MU").listings == identity("MU.TO").listings
    assert identity("MU.TO").listings[0].since == "2025-12-19"
    assert identity("MU.NE").listings[0].until == "2025-12-18"
    assert identity("ZMIC").listings[0].issuer.startswith("BMO")
    assert identity("NA").state == "choose"
    assert identity("CA:NA").cusip == "633067103"
    assert identity("US:NA").listings[0].issuer == "Nano Labs Ltd"
    assert identity("US:NA").cusip is None
    assert identity("BOMBARDIER INC").state == "choose"
    assert identity("BBD-A.TO").cusip == "097751879"
    assert identity("BBD.B.TO").cusip == "097751861"
    for key in ["US:RY", "NYSE:RY", "RY.TO", "CA:RY", "RY", "CA7800871021"]:
        assert identity(key).cusip == "780087102"


@pytest.mark.parametrize("q", ["US:MU.TO", "CA:US:MU", "US5951121037", "ABCDEFGHI", "595112104",
                              "INTL:MU", "MU.V", "NYSE:MU", "ZMIC.TO", "US:VNP", "TSX:AAPL"])
def test_never_take_a_conflicting_market_or_invalid_identifier(data, q):
    result = lookup(data, q)
    assert result["state"] == "unknown" and result["flow"] is None
    assert not data[0].get("/institutions/markets", params={"q": q}).json()["results"]


def test_receipt_and_choice_are_not_declarations(data):
    client, store, _ = data
    for q in ("MU.TO", "ZMIC.NE", "MU.NE", "CA:MU"):
        result = lookup(data, q)
        assert result["state"] == "unlinked" and not result["flow"]
        choice, = result["choices"]
        assert choice["currency"] == "CAD" and choice["kind"] == "CDR"
        assert choice["underlying"] == "US:MU" and choice["cusip"] is None
        for path in ("holdings", "history", "activity"):
            assert client.get(BASE + path, params={"q": q}).status_code == 400
        assert not client.get("/institutions/markets", params={"q": q}).json()["results"]
    for q in ("MU", "NA", "BOMBARDIER INC", "Micron"):
        assert lookup(data, q)["state"] == "choose"
        answer = client.get("/institutions/markets", params={"q": q}).json()
        assert not answer["results"] and not answer["funds"]
    for region, code in (("CA", "MU.TO"), ("US", "US:MU")):
        choice, = client.get("/institutions/markets", params={"q": "MU", "market": region}).json()["suggestions"]
        assert choice["code"] == code
    empty = lookup(data, "RY.TO")
    assert empty["state"] == "empty" and empty["flow"] is None
    assert not store.verified_ticker_exists("MU")


def test_share_scope_is_applied_before_counts_paging_and_history(data):
    client, store, period = data
    for key in ("US:MU", "NASDAQ:MU", MU, "US5951121038", "Micron Technology, Inc."):
        overview = lookup(data, key)
        assert overview["state"] == "linked" and overview["report_period"] == str(period)
        assert overview["choices"][0]["currency"] == "USD"
        flow = overview["flow"]
        assert flow["institution_names"] == ["Manager 1"]
        assert flow["shares"] == 100 and flow["institutions_holding"] == 1
        assert flow["current_reported_value"] == 1000 and flow["aggregate_share_change"] == 50
        page = lookup(data, key, "holdings", limit=1)
        assert page["total"] == 1 and page["results"][0]["put_call"] is None
        assert lookup(data, key, "holdings", limit=1, offset=1)["results"] == []
        point, = lookup(data, key, "history")["periods"]
        assert (point["managers_holding"], point["shares"], point["value"]) == (1, 100, 1000)
        assert len(point["filing_urls"]) == 1
    for region, count in [("CA", 0), ("US", 1)]:
        market = client.get("/institutions/markets", params={"q": "US:MU", "market": region}).json()
        assert len(market["results"]) == count
    legacy = client.get(BASE + "activity", params={"q": MU}).json()
    assert legacy["institutions_holding"] == 2 and legacy["shares"] is None
    assert client.get(BASE + "holdings", params={"q": MU}).json()["total"] == 3
    h = store.holdings
    with store.engine.begin() as conn:
        conn.execute(h.delete().where(h.c.put_call == ""))
    assert lookup(data, "US:MU")["state"] == "empty"
    assert lookup(data, "US:MU", "history")["periods"] == []


def test_exact_no_issuer_scan_index_error_and_old_snapshot(data, monkeypatch):
    client, store, period = data
    queries = []
    event.listen(store.engine, "before_cursor_execute", lambda c, u, sql, *args: queries.append(sql))
    for q in ("US:MU", MU, "ZMIC", "MU", "INTL:MU", "VNP.TO", "NOTFOUND.TO"):
        assert client.get("/institutions/markets", params={"q":q}).status_code == 200
    assert not any("LIKE" in sql.upper() and "institution_holdings" in sql for sql in queries)
    monkeypatch.setattr("app.services.institutions.latest_due_13f_period", lambda _: date(2026,9,30))
    previous = lookup(data, "US:MU")
    assert previous["stale"] and previous["report_period"] == str(period)
    def unavailable():
        raise OperationalError("fixture", {}, Exception("offline"))
    monkeypatch.setattr(store, "latest_snapshot", unavailable)
    assert client.get(BASE+"activity", params={"q":"US:MU","scope":"shares"}).status_code == 503
    assert lookup(data, "MU.TO")["state"] == "unlinked"


def test_partial_issuer_query_does_not_certify_a_symbol(data, monkeypatch):
    client, store, _ = data
    assert lookup(data, "EST")["state"] == "unknown"
    # The separate market search can still find issuer descriptions.
    rows = client.get("/institutions/markets", params={"q": "EST"}).json()["results"]
    assert len(rows) == 3
    assert all(row["issuer"] == "TEST" for row in rows)
    assert lookup(data, "EST.TO")["state"] == "unknown"
    assert not client.get("/institutions/markets", params={"q": "EST.TO"}).json()["results"]

    def invalid():
        raise ValueError("snapshot invalid")
    monkeypatch.setattr(store, "latest_snapshot", invalid)
    assert client.get(BASE+"activity", params={"q": "US:MU", "scope": "shares"}).status_code == 503


def test_principal_and_options_cannot_supply_missing_share_observation(data):
    client, store, _ = data
    h = store.holdings.c
    with store.engine.begin() as conn:
        conn.execute(store.holdings.update().where(
            (h.cusip == MU) & (h.put_call == "")
        ).values(amount_type="PRN"))
    for q in ("US:MU", MU):
        activity = lookup(data, q)
        assert activity["state"] == "empty" and activity["flow"] is None
        assert lookup(data, q, "holdings")["total"] == 0
        assert lookup(data, q, "history")["periods"] == []
        assert not client.get("/institutions/markets", params={"q": q}).json()["results"]
    assert lookup(data, "MU.TO")["state"] == "unlinked"
    assert lookup(data, "MU")["state"] == "choose"
    assert client.get(BASE + "holdings", params={"q": MU}).json()["total"] == 3


@pytest.mark.parametrize(("q", "filters", "expected"), [
    ("RY.TO", {"market": "CA", "exchange": "TSX"}, "CAD"),
    ("US:RY", {"market": "US", "exchange": "NYSE"}, "USD"),
    ("RY.TO", {"market": "US"}, None),
    ("RY.TO", {"exchange": "NYSE"}, None),
    ("US:RY", {"market": "CA"}, None),
    ("US:RY", {"exchange": "TSX"}, None),
])
def test_explicit_listing_respects_market_and_venue(tmp_path, monkeypatch, q, filters, expected):
    # The two listings refer to a single instrument. Its 13F records do not
    # identify an execution venue. Only the directory choice can be filtered.
    store = InstitutionStore(create_engine(f"sqlite:///{tmp_path / 'cross-listed.db'}"))
    store.create_schema()
    snapshot, details = fixture_data()
    for item in details:
        holding = item.holdings[0]
        holding.ticker, holding.cusip, holding.issuer = "RY", "780087102", "TEST"
    store.publish(snapshot, details)
    app = FastAPI()
    app.include_router(routes.router)
    monkeypatch.setattr(routes, "institution_service", InstitutionService(store=store))
    with TestClient(app) as client:
        response = client.get("/institutions/markets", params={"q": q, **filters})
    store.engine.dispose()
    assert response.status_code == 200
    page = response.json()
    if expected is None:
        assert not page["suggestions"]
        assert not page["results"] and not page["funds"] and not page["disclosures"]
        return
    choice, = page["suggestions"]
    assert (choice["code"], choice["currency"], choice["exchanges"]) == (q, expected, [filters["exchange"]])
    assert sorted(row["shares"] for row in page["results"]) == [100, 200]
    assert {row["cusip"] for row in page["results"]} == {"780087102"}
