"""Test the live SEC archive extracts without reaching EDGAR from CI."""
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from app.api.routes import institutions as routes
from app.main import app
from app.services.institution_directory import BASE, search
from app.services.institution_funds import current, parse, save, read, refresh
from app.services.institution_markets import SECURITIES, canadian_id
from app.services.institutions import InstitutionService
from test_institution_auto_sync import prepared_store


def test_public_sources(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    monkeypatch.setattr(routes, "institution_service", InstitutionService(store=store))
    client = TestClient(app)
    for q in ("5N Plus", "5N PLUS INC.", "5N+", "VNP", "VNP.TO", "33833X101", "CA33833X1015"):
        assert canadian_id(q.upper()) == "33833X101"
        response = client.get("/api/v1/discovery/institutions/markets", params={"q": q})
        assert response.status_code == 200
        result = response.json()
        assert result["suggestions"][0]["ticker"] == "VNP"
        assert not result["results"]
        reports = {r["accession"]: (r["observed"], Decimal(r["shares"])) for r in result["funds"]}
        assert reports == {
            "0001193125-26-441388": ("2026-08-31", 1744151),
            "0001410368-26-120602": ("2026-09-30", 227188),
            "0002000324-26-006508": ("2026-09-30", 4199),
        }


@pytest.mark.parametrize("ticker", "RY.TO TD.TO SHOP.TO DOL.TO ATD.TO BBD-B.TO GIB-A.TO CNQ.TO ENB.TO H.TO AEM.TO NVDA AAPL MSFT TSLA AMZN GOOGL".split())
def test_identities(ticker):
    rows, exact, _ = search(SECURITIES, ticker, lambda _: True)
    assert len(exact) == len(rows) == 1
    assert canadian_id(ticker) in exact
    assert rows[0]["ticker"] == ticker.removesuffix(".TO")


def test_verified_venture_and_classes(tmp_path):
    from app.services.institution_markets import market_positions
    store = prepared_store(tmp_path)
    for query in ["TOI", "TOI.V", "TOPICUS", "TOPICUS.COM INC", "CA89072T1021", "89072T102"]:
        assert canadian_id(query) == "89072T102"
        result = market_positions(store, q=query, period=None, market="CA", country=None,
                                  exchange="TSXV", sector=None, manager=None, status=None,
                                  filed_at=None, offset=0, limit=20)
        assert len(result["funds"]) == 1
        fund = result["funds"][0]
        assert Decimal(fund["shares"]) == 171736 and fund["observed"] == "2026-09-30"
    assert canadian_id("HPS.A.TO") == canadian_id("HPS-A.TO") == "408549103"
    assert canadian_id("TOI.TO") is None


def test_partial_name_preserves_fund_scope(tmp_path):
    from app.services.institution_markets import market_positions
    store = prepared_store(tmp_path)
    params = dict(q="5N", period=None, market=None, country=None, exchange=None,
                  sector=None, manager=None, filed_at=None, offset=0, limit=20)
    cards = market_positions(store, status=None, **params)["funds"]
    assert len(cards) == 3 and {row["cusip"] for row in cards} == {"33833X101"}
    assert not market_positions(store, status="new", **params)["funds"]


def test_cross_listings_and_missing():
    assert canadian_id("BBD-B.TO") != canadian_id("BBD-A.TO")
    assert canadian_id("MGM") is None
    for ticker in ("ARTG.V",):
        rows, exact, _ = search(SECURITIES, ticker, lambda _: True)
        assert not exact and rows[0]["exchanges"] == ["TSXV"]
    assert not search(SECURITIES, "VNP.TO", lambda r: "NASDAQ" in r["exchanges"])[0]


@pytest.mark.asyncio
async def test_safe_refresh(tmp_path, monkeypatch):
    from app.services import institution_funds as f
    store = prepared_store(tmp_path)
    doc = BASE[0]
    copy = dict(doc, accession="9999999999-26-000001", filed="2026-12-12")
    save(store, copy["accession"], copy)

    async def fail(*args):
        raise TimeoutError

    monkeypatch.setattr(f, "fetch", fail)
    summary = await refresh(store)
    assert summary["failed"] == len(BASE) and not summary["accepted"]
    assert current([doc, doc, *read(store).values()]) == [copy]
    with pytest.raises(ValueError):
        parse(b"<!DOCTYPE test>", 1234, "invalid", "2026-11-11", "2026-09-30")


def test_xml_identity_and_scope():
    meta = b"<submissionType>NPORT-P</submissionType><regCik>1234</regCik><seriesName>Test</seriesName><repPdDate>2026-09-30</repPdDate>"
    holding = b"<invstOrSec><name>Example</name><assetCat>EC</assetCat><units>NS</units><payoffProfile>Long</payoffProfile><cusip>33833X101</cusip><identifiers><isin value='CA33833X1015'/></identifiers><balance>1.001</balance><valUSD>0.01</valUSD></invstOrSec>"
    def run(content):
        return parse(b"<root>" + meta + content + b"</root>", 1234, "0000001234-26-000001", "2026-11-05", "2026-09-30")
    assert len(run(holding + holding.replace(b"Long", b"Short"))["rows"]) == 1
    for change in (holding.replace(b"NS", b"PA"), holding.replace(b"CA338", b"CA333"), holding.replace(b"EC", b"DBT")):
        with pytest.raises(ValueError):
            run(change)

def test_disclosures_with_different_measures():
    from app.services.institution_markets import DISCLOSURES
    ry = {d["manager"]: d for d in DISCLOSURES if d["cusip"] == "780087102"}
    assert ry["Vanguard VCN"]["shares"] == 5157264
    assert ry["BMO ZCN"]["weight"] == 7.77
    assert ry["Global X HBNK"]["weight"] == 16.44
    assert ry["Fidelity FCCL"]["rank"] == 1 and "weight" not in ry["Fidelity FCCL"]
    assert "shares" not in ry["CPP Investments"]


@pytest.mark.asyncio
async def test_stop_at_sec_rate_limit(tmp_path, monkeypatch):
    import httpx
    from app.services import institution_funds as f
    store = prepared_store(tmp_path)

    async def limited(client, address):
        return httpx.Response(429, request=httpx.Request("GET", address)).raise_for_status()

    monkeypatch.setattr(f, "fetch", limited)
    report = await refresh(store)
    assert report["limited"] and report["failed"] == 1
    assert report["pending"] == len(BASE)-1
    assert not read(store)
