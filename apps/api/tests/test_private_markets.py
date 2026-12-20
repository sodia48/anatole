"""Disposable miniature index and two authenticated accounts. No network or shared storage."""

import asyncio
from contextlib import closing
import csv
from datetime import date
import io
import json
import sqlite3
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import accounts, private_markets
from app.services import pm_index as idx, pm_queries, pm_watch
from app.services.accounts import AccountService


PUBLIC = "/api/v1/private-markets"
WATCH = "/api/v1/notifications/private-markets"
RATES = {"2026-05-01": 1.25, "2026-05-04": 1.35}
SOURCE = dict(source_name="Test releases", source_url="https://example.org/release",
              source_license="facts-links", retrieved_at="2026-06-30", published_at="2026-06-15")
REGISTRY = dict(SOURCE, source_name="Test registry", source_url="https://example.org/registry",
                source_license="OGL-Canada-2.0", license_url="https://example.org/license")
EDGAR = dict(SOURCE, source_name="Test filings", source_license="sec-edgar")


def _index(path):
    companies = [
        dict(SOURCE, id="ca-ai", editorial=True, name="Atelier Azur", aliases=["L’Atelier Montréal inc."],
             province="QC", city="Montréal", region="Île de Montréal", sector="Intelligence artificielle",
             sector_en="Artificial intelligence", subsector="Vision", subsector_en="Computer vision",
             incorporated="2019-02-01", kind="private", status="active", valuation=15_000_000,
             valuation_currency="USD", valuation_date="2026-05-01"),
        dict(EDGAR, id="sec-123", name="L'Atelier Montreal Inc.", province="QC", kind="unknown"),
        dict(REGISTRY, id="cc-123", source_key="cc", name="L'Atelier Montréal inc.", province="QC", kind="unknown"),
        dict(EDGAR, id="sec-456", name="Other Co", province="ON", city="Toronto", kind="listed", symbol="OTT",
             sector="Chimie", sector_en="Chemistry"),
        dict(REGISTRY, id="cc-456", source_key="cc", name="L'Atelier Montréal inc.", province="ON",
             city="Hamilton", kind="unknown", status="dissolved", status_date="2026-02-01"),
        dict(REGISTRY, id="cc-csv", source_key="cc", name="=1+2", province="QC", city="Montréal",
             kind="unknown", date_basis="anniversary", incorporated="2026-06-20"),
    ]
    first = dict(SOURCE, id="round", company_id="ca-ai", kind="equity", stage="A", date="2026-05-03",
                 status="closed", currency="USD", amount=8_400_000,
                 participants=[{"name": "Capital A", "amount": 1_000_000, "currency": "USD"}, "Capital B"])
    events = [
        first, dict(first, id="reprint"), dict(first),
        dict(EDGAR, id="filing", company_id="sec-123", kind="equity", date="2026-04-01",
             status="sold", currency="USD", amount=8_399_999),
        dict(SOURCE, id="debt", company_id="ca-ai", kind="debt", date="2026-06-01",
             status="announced", currency="CAD", amount=1_000_000, participants=["Capital B"]),
        dict(EDGAR, id="sold", company_id="sec-456", kind="equity", date="2026-06-30",
             status="sold", currency="CAD", amount=2_000_000, participants=["Capital C"]),
        dict(SOURCE, id="unknown", company_id="sec-456", kind="debt", date="2026-01-01", status="closed"),
        dict(SOURCE, id="cancel", company_id="ca-ai", kind="equity", date="2026-04-03",
             status="cancelled", currency="CAD", amount=1_500_000, participants=["Unconfirmed"]),
        dict(SOURCE, id="rumour", company_id="ca-ai", kind="equity", date="2026-04-28",
             status="unconfirmed", currency="CAD", amount=99_000_000),
        dict(EDGAR, id="ipo", company_id="cc-csv", kind="ipo_filing", date="2026-06-11", status="announced"),
    ]
    aid = dict(REGISTRY, source_key="cc", id="aid", company_id="cc-123", date="2026-06-15", kind="grant",
               status="committed", amount=3_000_000, currency="CAD", program="Appui", program_en="Support",
               verification_status="reported")
    with closing(sqlite3.connect(path)) as db:
        return idx.load_index(db, companies, events, [aid], RATES, {"cc": REGISTRY})


@pytest.fixture
def api(tmp_path, monkeypatch):
    index = tmp_path / "public.sqlite"
    monkeypatch.setattr(idx, "INDEX", index)
    monkeypatch.setattr(idx, "today", lambda: date(2026, 6, 30))
    monkeypatch.setattr(pm_queries, "today", idx.today)
    monkeypatch.setattr(pm_watch, "_ready", None)
    _index(index)
    accounts_db = AccountService(f"sqlite:///{tmp_path / 'users.db'}")
    monkeypatch.setattr(accounts, "account_service", accounts_db)
    monkeypatch.setattr(private_markets, "account_service", accounts_db)
    app = FastAPI()
    app.include_router(private_markets.router, prefix="/api/v1")
    private_markets._aggregate.cache_clear()
    try:
        with TestClient(app) as client:
            yield SimpleNamespace(client=client, db=accounts_db, index=index)
    finally:
        private_markets._aggregate.cache_clear()
        accounts_db.engine.dispose()


def _get(api, route, **params):
    response = api.client.get(f"{PUBLIC}/{route}", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_historical_scope_is_identical_across_results_and_rankings(api):
    with closing(sqlite3.connect(api.index)) as db:
        db.execute("""UPDATE events SET info=json_set(info,'$.province','SK','$.city','Regina',
                   '$.sector','Métaux','$.sector_en','Metals') WHERE id='sold'""")
        db.commit()
    recap = _get(api, "overview", province="SK", sector="Metals", lang="en")
    assert recap["regions"]==[{"name":"SK","amount":2_000_000,"count":1}]
    assert recap["sectors"][0]["name"]=="Metals"
    assert recap["top"][0]["province"]=="SK"
    assert [row["name"] for row in recap["investors"]]==["Capital C"]
    assert _get(api,"deals",city="Regina")["items"][0]["id"]=="sold"
    area=next(x for x in _get(api,"map")["regions"] if x["name"]=="SK")
    assert area["municipalities"][0]["name"]=="Regina"
    assert _get(api,"companies/sec-456")["company"]["province"]=="ON"
    assert [row["name"] for row in _get(api,"overview",q="Atelier",stage="A")["investors"]]==["Capital A","Capital B"]
    grants=_get(api,"support")
    assert grants["meta"]["start"]==grants["items"][0]["date"]


def test_public_alias_join_quality_and_no_double_counting(api):
    company = _get(api, "companies/sec-123", lang="en")
    assert company["company"]["id"] == "ca-ai" == _get(api, "companies/cc-123")["company"]["id"]
    assert _get(api, "companies/cc-456")["company"]["id"] == "cc-456"
    assert company["company"]["sector"] == "Artificial intelligence"
    assert company["company"]["kind"] == "private"
    assert company["company"]["amount"] == 11_500_000
    assert company["company"]["aid"] == 3_000_000
    assert company["company"]["valuation"] == 15_000_000
    assert company["company"]["investor_count"] == 2
    grant, = company["support"]
    assert (grant["quality"], grant["status"], grant["program"]) == ("declared", "committed", "Support")
    assert grant["source_url"] == REGISTRY["source_url"]
    assert {e["id"] for e in company["events"]} == {"round", "debt", "rumour", "cancel"}
    overview = _get(api, "overview")
    assert overview["count"] == 4 and overview["priced"] == 3
    assert overview["amount"] == 13_500_000 and overview["median"] == 2_000_000
    assert overview["average"] == 4_500_000
    assert overview["meta"]["companies"] == 4 and overview["meta"]["private"] == 1
    assert overview["meta"]["investors"] == 3
    first = overview["top"][0]
    assert (first["amount"], first["currency"], first["cad"]) == (8_400_000, "USD", 10_500_000)
    assert first["fx_date"] == "2026-05-01" and first["fx_rate"] == 1.25
    assert first["quality"] == "declared"
    assert _get(api, "overview", province="NT")["amount"] is None
    with closing(idx.connect()) as db, pytest.raises(sqlite3.OperationalError):
        db.execute("UPDATE c SET amount=0")


def test_advanced_filters_match_the_same_round_and_support_accents(api):
    filters = dict(q="atelier montreal", province="QC", city="Montreal", region="Ile de Montreal",
                   sector="IA", subsector="vision", year=2019, kind="private", stage="A",
                   min_amount=5_000_000, min_total=11_500_000, min_valuation=18_750_000, min_investors=2,
                   investor="Capital A", aid="yes", radar="signals", since="2024-07-01", sort="funding")
    rows = _get(api, "companies", **filters)
    assert rows["total"] == 1 and rows["items"][0]["id"] == "ca-ai"
    for key, val in [("max_amount", 1_000_000), ("since", "2026-05-04"), ("min_total", 11_500_001),
                     ("min_valuation", 18_750_001), ("min_investors", 3), ("aid", "no"), ("radar", "filed")]:
        assert _get(api, "companies", **{**filters, key: val})["total"] == 0
    assert _get(api, "companies", q="OTT")["items"][0]["symbol"] == "OTT"
    assert _get(api, "companies", q="AI", lang="en", subsector="computer vision")["total"] == 1
    assert _get(api, "companies", year=2026)["total"] == 0  # anniversary is not incorporation
    for page in (1, 2):
        result = _get(api, "companies", page=page, limit=2, sort="name")
        assert len(result["items"]) == 2 and result["page"] == page
    compare = _get(api, "compare", ids="sec-456,ca-ai,ca-ai")
    assert [c["id"] for c in compare["items"]] == ["sec-456", "ca-ai"]
    assert len(compare["items"][1]["investors"]) == 2


def test_investors_and_network_attribute_only_individual_amounts(api):
    known = _get(api, "investors/" + idx.slug("Capital A"))
    undisclosed = _get(api, "investors/" + idx.slug("Capital B"))
    assert known["investor"]["amount"] == 1_250_000 and undisclosed["investor"]["amount"] is None
    assert known["partners"] == [{"id": idx.slug("Capital B"), "name": "Capital B", "count": 1}]
    assert all(p["cad"] is None for e in undisclosed["events"] for p in e["participants"] if p["name"] == "Capital B")
    assert _get(api, "investors", q="Capital B")["items"][0]["amount"] is None
    graph = _get(api, "network", province="QC")
    assert {n["name"] for n in graph["nodes"]} == {"Capital A", "Capital B", "Atelier Azur"}
    assert sorted(e["count"] for e in graph["edges"]) == [1, 2]


def test_investor_filters_apply_to_participating_rounds_and_investee_city(api):
    for investor in ("Capital A", idx.slug("Capital A")):
        assert [r["id"] for r in _get(api, "deals", investor=investor)["items"]] == ["round"]
        assert _get(api, "overview", investor=investor)["amount"] == 10_500_000
    assert {i["name"] for i in _get(api, "investors", city="Montreal")["items"]} == {"Capital A", "Capital B"}


def test_coverage_map_radar_news_and_support_projections(api):
    radar = _get(api, "radar")
    assert {r["id"]: r["radar"] for r in radar["items"]} == {"ca-ai": "signals", "cc-csv": "filed"}
    assert all(r["signals"] for r in radar["items"])
    regions = {r["name"]: r for r in _get(api, "map", period="YTD")["regions"]}
    assert set(regions) == idx.REGIONS and regions["NT"]["amount"] is None
    assert regions["QC"]["amount"] == 11_500_000 and regions["ON"]["dissolved"] == 1
    assert regions["QC"]["municipalities"][0]["name"] == "Montréal"
    assert regions["QC"].get("created") is None
    digest = _get(api, "news")["digest"]
    assert [d["period"] for d in digest] == ["day", "week", "month"]
    assert [d["amount"] for d in digest] == [2_000_000, 2_000_000, 3_000_000]
    for params in ({}, {"province": "QC", "city": "Montreal"}):
        support = _get(api, "support", lang="en", **params)
        assert support["total"] == 1 and support["ranking"][0]["id"] == "ca-ai"
        assert support["projects"][0]["name"] == "Support"
        assert support["items"][0]["quality"] == "declared"


def test_csv_is_filtered_licensed_and_safe_for_spreadsheets(api):
    response = api.client.get(PUBLIC + "/companies.csv")
    assert response.status_code == 200 and "attachment" in response.headers["content-disposition"]
    assert response.headers["cache-control"] == "no-store"
    assert response.content.startswith(b"\xef\xbb\xbf")
    rows = {row["id"]: row for row in csv.DictReader(io.StringIO(response.content.decode("utf-8-sig")))}
    assert set(rows) == {"sec-456", "cc-456", "cc-csv"}
    assert rows["cc-csv"]["name"] == "'=1+2" and rows["cc-csv"]["license_url"] == REGISTRY["license_url"]
    assert all(row["transformation"] and row["source_url"] for row in rows.values())
    for text in ("@test", "  +1", "-12", "\tX", "\nX", "\rX"):
        assert private_markets.cell(text) == "'" + text
    response = api.client.get(PUBLIC + "/companies.csv", params={"city": "Montreal"})
    assert response.status_code == 200
    assert [r["id"] for r in csv.DictReader(io.StringIO(response.content.decode("utf-8-sig")))] == ["cc-csv"]


def test_invalid_requests_and_unavailable_index(api):
    for route, params, status in [
        ("companies", {"limit": 51}, 422), ("compare", {"ids": "a,b,c,d,e,f"}, 422),
        ("companies", {"year": -1}, 422), ("overview", {"min_amount": "nan"}, 422),
        ("overview", {"period": "ALL"}, 422), ("companies/absent", {}, 404),
        ("investors/absent", {}, 404), ("overview/extra", {}, 404), ("bad-view", {}, 404),
    ]:
        assert api.client.get(PUBLIC + "/" + route, params=params).status_code == status
    assert _get(api, "companies", q='"*')["total"] == 0
    api.index.rename(api.index.with_suffix(".backup"))
    for route in ("companies", "overview", "companies.csv"):
        response = api.client.get(PUBLIC + "/" + route)
        assert response.status_code == 503 and response.headers["retry-after"] == "5"
        assert response.headers["cache-control"] == "no-store"


def test_fx_calendar_bounds_rounding_and_input_quality():
    fx = idx.FX(RATES)
    assert fx.cad(0.02, "USD", "2026-05-02") == (0.03, "2026-05-01", 1.25)
    assert fx.cad(1, "USD", "2026-05-09") == (1.35, "2026-05-04", 1.35)
    for day, currency in [("2026-04-30", "USD"), ("2026-05-10", "USD"), ("2026-05-04", "EUR")]:
        assert fx.cad(10, currency, day) == (None, None, None)
    assert fx.cad(None, "CAD", "2026-05-01") == (None, None, None)
    assert fx.cad(10, "CAD", "2026-05-01") == (10, None, None)
    with pytest.raises(ValueError):
        idx.FX({"2026-01-01": 0}).cad(1, "USD", "2026-01-01")
    assert idx.money(None) is None
    for amount in (True, 0, -1, float("nan"), float("inf"), "23"):
        with pytest.raises(ValueError):
            idx.money(amount)
    with pytest.raises(ValueError):
        idx.origin(dict(SOURCE, id="invalid", source_url=""))
    assert pm_queries.start_on("1M", date(2024, 3, 31)) == date(2024, 2, 29)
    assert pm_queries.start_on("1Y", date(2024, 2, 29)) == date(2023, 2, 28)


def _sign_in(api, name):
    session = asyncio.run(api.db.register(email=f"{name}@example.org", password="PrivateFixture2026!", display_name=None))
    return {"Authorization": "Bearer " + session.token, "X-Anatole-Account": session.user.id}


def _change(api, headers, action, **fields):
    response = api.client.post(WATCH, headers=headers, json={"action": action, **fields})
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


def test_alert_permissions_saved_searches_and_favorites_are_account_scoped(api):
    user, other = _sign_in(api, "owner"), _sign_in(api, "other")
    assert api.client.get(WATCH).status_code == 401
    assert api.client.post(WATCH, json={"action": "favorite", "target_id": "ca-ai"}).status_code == 401
    assert api.client.get(WATCH, headers={"Authorization": user["Authorization"]}).status_code == 422
    wrong = {**user, "X-Anatole-Account": other["X-Anatole-Account"]}
    assert api.client.get(WATCH, headers=wrong).status_code == 409
    assert api.client.post(WATCH, headers=wrong, json={"action": "favorite", "target_id": "ca-ai"}).status_code == 409
    for payload, code in [
        ({"action": "alert", "target_id": "unknown", "kind": "funding"}, 404),
        ({"action": "favorite", "target_id": "ca-ai", "user_id": other["X-Anatole-Account"]}, 422),
        ({"action": "alert", "target_id": "ca-ai", "kind": "bogus"}, 422),
        ({"action": "alert", "target_id": "ca-ai"}, 422),
        ({"action": "save", "name": "Bad", "query": "min_total=-42"}, 422),
        ({"action": "save", "name": "Bad", "query": "unknown=true"}, 422),
    ]:
        assert api.client.post(WATCH, headers=user, json=payload).status_code == code
    for key in ("ca-ai", "ca-ai", idx.slug("Capital A")):
        state = _change(api, user, "favorite", target_id=key)
    assert [r["kind"] for r in state["favorites"]] == ["company", "investor"]
    _change(api, user, "save", name="Test", query="sector=IA&province=QC")
    state = _change(api, user, "save", name="Updated", query="province=QC&sector=IA")
    search, = state["searches"]
    assert search["name"] == "Updated" and search["query"] == "province=QC&sector=IA"
    alert, = _change(api, user, "alert", target_id="ca-ai", kind="funding")["alerts"]
    assert "seen" not in alert
    assert api.client.post(WATCH, headers=other, json={"action": "toggle_alert", "id": alert["id"]}).status_code == 404
    assert api.client.get(WATCH, headers=other).json() == json.loads(pm_watch.EMPTY)
    current = api.client.get(WATCH, headers=user)
    assert current.headers["cache-control"] == "private, no-store"
    assert current.json()["alerts"] == [alert]
    assert not _change(api, user, "remove_alert", id=alert["id"])["alerts"]
    assert not _change(api, user, "remove_search", id=search["id"])["searches"]
    assert len(_change(api, user, "unfavorite", target_id="ca-ai")["favorites"]) == 1


def _publish(api, events, stamp, add_grant=False):
    with closing(sqlite3.connect(api.index)) as db:
        idx.add_events(db, events, idx.FX(RATES), {})
        if add_grant:
            db.execute("INSERT INTO support SELECT 'new-aid',company_id,'2026-06-23',kind,status,amount,currency,cad,info "
                       "FROM support WHERE id='aid'")
        db.execute("UPDATE meta SET value=json_set(value,'$.updated_at',?)", (stamp,))
        db.commit()


def test_server_evaluates_new_items_once_and_does_not_replay_when_reenabled(api):
    user = _sign_in(api, "subscriber")
    for target, kind in [("ca-ai", "funding"), ("ca-ai", "funding"), (idx.slug("Capital A"), "funding"),
                         ("ca-ai", "acquisition"), ("ca-ai", "support"), ("ca-ai", "leadership"), ("ca-ai", "ipo")]:
        state = _change(api, user, "alert", kind=kind, target_id=target)
    assert len(state["alerts"]) == 6
    assert pm_watch.notify(api.db.engine) == 1 and pm_watch.notify(api.db.engine) == 0
    assert not api.client.get(WATCH, headers=user).json()["history"]
    events = [
        dict(SOURCE, id="new-" + kind.replace("_", "-"), company_id="ca-ai", kind=kind, status="announced", date="2026-06-25")
        for kind in ("acquisition", "leadership", "ipo_filing")
    ]
    round_ = dict(SOURCE, id="new-round", company_id="ca-ai", kind="growth", status="closed",
                  date="2026-06-25", amount=100, currency="CAD", participants=["Capital A"])
    events.extend((round_, dict(round_, id="not-confirmed", status="unconfirmed", amount=50),
                   dict(round_, id="withdrawn", status="cancelled", amount=80)))
    _publish(api, events, "2026-06-25T12:00:00Z", add_grant=True)
    assert pm_watch.notify(api.db.engine) == 1 and pm_watch.notify(api.db.engine) == 0
    state = api.client.get(WATCH, headers=user).json()
    assert sorted(r["kind"] for r in state["history"]) == ["acquisition", "funding", "ipo", "leadership", "support"]
    assert len({r["event"] for r in state["history"]}) == 5
    assert not any("seen" in a for a in state["alerts"])
    for rule in state["alerts"]:
        if rule["kind"] == "funding":
            _change(api, user, "toggle_alert", id=rule["id"])
    _publish(api, [dict(round_, id="off", amount=200)], "2026-06-26T12:00:00Z")
    pm_watch.notify(api.db.engine)
    for rule in state["alerts"]:
        if rule["kind"] == "funding":
            _change(api, user, "toggle_alert", id=rule["id"])
    pm_watch.notify(api.db.engine)
    assert len(api.client.get(WATCH, headers=user).json()["history"]) == 5
    _publish(api, [dict(round_, id="on", amount=300)], "2026-06-27T12:00:00Z")
    pm_watch.notify(api.db.engine)
    assert len(api.client.get(WATCH, headers=user).json()["history"]) == 6
