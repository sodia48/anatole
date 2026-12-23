"""Synthetic import and recovery only. No real account, SEDAR+ or EDGAR access."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import event

from app.services import institution_funds as funds, institution_lookup as lookup
from app.services.institution_collector import CollectionResult, collect_recent_13f
from app.services.institution_directory import BASE
from app.services.institution_markets import market_positions
from app.services.institution_store import InstitutionStore
from test_institution_auto_sync import prepared_store
from scripts import sync_institution_store as sync


def find(store, text="VNP.TO", **filters):
    args = dict(period=None, q=text, market=None, country=None, exchange=None,
                sector=None, manager=None, status=None, filed_at=None, limit=20, offset=0)
    return market_positions(store, **{**args, **filters})


def amendment(key, row):
    return dict(BASE[0], filed="2026-12-15", accession=key, rows=[row])


def test_cached_read_is_isolated_amended_and_bounded(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    other = InstitutionStore(store.engine)
    initial = find(store)
    assert initial["nport_state"] == "available" and len(initial["funds"]) == 3
    doc = BASE[0]
    row = next(x for x in doc["rows"] if x["cusip"] == "33833X101")
    revised = amendment("9999999999-26-000001", dict(row, shares="1.0200", usd="0"))
    funds.save(other, revised["accession"], revised)
    reads = []

    @event.listens_for(store.engine, "before_cursor_execute")
    def count(conn, cursor, statement, parameters, context, many):
        if "institution_fund_reports.payload" in statement:
            reads.append(statement)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: find(store), range(3)))
    assert len(reads) == 1
    cards = results[0]["funds"]
    assert len(cards) == 3 and all(r["reports"] == initial["reports"] for r in results)
    updated = next(r for r in cards if r["series"] == doc["series"])
    assert updated["shares"] == "1.0200" and updated["usd"] == "0"
    updated["shares"] = "tampered"
    assert "tampered" not in str(find(store))
    assert find(store, row["isin"])["funds"] == results[1]["funds"]
    assert len(reads) == 1
    # A subsequent whole-report amendment removes the original issuer.
    replacement = next(x for x in doc["rows"] if x["cusip"] != row["cusip"])
    revised = amendment("9999999999-26-000002", replacement)
    funds.save(other, revised["accession"], revised)
    latest = find(store)
    assert len(latest["funds"]) == 2 and len(reads) == 2
    monkeypatch.setattr(lookup, "MAX_ROWS", 1)
    cold = InstitutionStore(store.engine)
    assert find(cold) == latest
    assert cold.public_lookup.index is None
    assert find(cold, "TOI.V") == find(store, "TOI.V")
    with store.engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT * FROM account_users").all() == [("account-sentinel",)]


def test_issuer_fallback_respects_filters_generation_and_opaque_cache_keys(tmp_path):
    store = prepared_store(tmp_path)
    rows = find(store, "VIDIA CORP")["results"]
    assert rows and all(x["issuer"] == "NVIDIA CORP" for x in rows)
    assert find(store, "VIDIA CORP", offset=20)["results"] == []
    assert not find(store, "VIDIA CORP", market="CA")["results"]
    assert find(store, "VIDIA CORP")["results"] == rows
    with store.engine.begin() as conn:
        conn.execute(store.holdings.update().values(issuer="Changed"))
        conn.execute(store.snapshots.update().values(published_at="2026-12-16T01:00:00Z"))
    assert find(store, "VIDIA CORP")["results"] == []
    for n in range(37):
        assert find(store, f"missing-{n}")["results"] == []
    assert len(store.public_lookup.pages) == 32
    assert all(isinstance(k, bytes) and len(k) == 32 for k in store.public_lookup.pages)


def test_unavailable_funds_do_not_mean_zero_or_hide_13f(tmp_path):
    store = prepared_store(tmp_path)
    store.nport.drop(store.engine)
    assert find(store)["nport_state"] == "bundle"
    store.nport.create(store.engine)
    with store.engine.begin() as conn:
        conn.execute(store.nport.insert().values(accession="9999999999-26-000001", payload="{bad"))
    result = find(store, "NVDA")
    assert result["results"] and result["nport_state"] == "unavailable"
    assert result["reports"] is None and result["series"] is None
    assert result["quarter_stale"] == ((date.today() - result["period"]).days > 180)


def scheduled():
    return SimpleNamespace(if_new=True, current_zip=None, current_url=None, previous_zip=None,
                           previous_url=None, report_period=None, limit=100)


@pytest.mark.parametrize("status,exit_code", [("success", 0), ("no_new", 0), ("partial", 1),
                                               ("failed", 1), ("exception", 1)])
def test_sync_preserves_independent_results(capfd, monkeypatch, status, exit_code):
    async def direct(store, limit):
        return CollectionResult(100, 0, 0, None, 0, True)

    async def refresh(store):
        if status == "exception":
            raise RuntimeError("private-detail-must-not-leak")
        return dict(status=status, failed=int(status == "failed"), pending=int(status == "partial"))

    monkeypatch.setattr(sync, "collect_recent_13f", direct)
    monkeypatch.setattr(sync, "refresh", refresh)
    assert sync.run_sync(None, scheduled()) == exit_code
    out, err = capfd.readouterr()
    assert '13F {"status": "no_new"' in out and "N-PORT" in out
    assert "private-detail" not in out + err


@pytest.mark.parametrize("code,outcome", [(403, "access_denied"), (429, "rate_limited")])
def test_shared_sec_stop_is_terminal_for_run(tmp_path, monkeypatch, capfd, code, outcome):
    store = prepared_store(tmp_path)
    calls = []

    class Worker:
        async def get_submissions(self, cik, force_refresh):
            calls.append(cik)
            httpx.Response(code, request=httpx.Request("GET", "https://example.invalid")).raise_for_status()

    async def stopped(store, limit):
        report = await collect_recent_13f(store, worker=Worker(), limit=limit)
        assert report.blocked == outcome and report.pending > 0
        return report

    def forbidden(*args, **kwargs):
        pytest.fail("SEC requested after stop")

    monkeypatch.setattr(sync, "collect_recent_13f", stopped)
    monkeypatch.setattr(sync, "refresh", forbidden)
    monkeypatch.setattr(sync, "discover_dataset_urls", forbidden)
    assert sync.run_sync(store, scheduled()) == 1 and len(calls) == 1
    assert outcome in capfd.readouterr().out


def mock_sec(monkeypatch, count):
    requests = []
    keyed = {f["cik"]: (i, f) for i, f in enumerate(BASE, 1)}

    async def synthetic(client, address):
        requests.append(address)
        if "submissions" in address:
            cik = int(address.split("CIK")[1].split(".")[0])
            i, doc = keyed[cik]
            n = count(i)
            return json.dumps({"filings": {"recent": {
                "accessionNumber": [f"{i:010}-26-{j:06}" for j in range(n)],
                "form": ["NPORT-P"] * n, "reportDate": [doc["observed"]] * n,
                "filingDate": ["2026-12-10"] * n,
            }}}).encode()
        cik = int(address.split("/data/")[1].split("/")[0])
        i, doc = keyed[cik]
        # Genuine form of a skipped record: another series of this registrant.
        return (f'<root><submissionType>NPORT-P</submissionType><regCik>{cik}</regCik>'
                f'<seriesId>unrelated-{i}</seriesId><repPdDate>{doc["observed"]}</repPdDate></root>').encode()

    monkeypatch.setattr(funds, "fetch", synthetic)
    return requests


@pytest.mark.parametrize("count", [8, 9])
async def test_document_lookahead_budget_and_resumption(tmp_path, monkeypatch, count):
    store = prepared_store(tmp_path)
    requests = mock_sec(monkeypatch, lambda i: count if i == 1 else 0)
    result = await funds.refresh(store)
    assert result["checked"] == len(BASE) - (count > 8)
    assert result["pending"] == result["truncated"] == int(count > 8)
    assert result["limited"] is (count > 8)
    assert result["skipped"] == 8 and result["accepted"] == result["failed"] == 0
    assert len(requests) == len(BASE) + 8
    requests.clear()
    second = await funds.refresh(store)
    assert second["status"] == "no_new" and second["skipped"] == count - 8
    assert len(requests) == len(BASE) + count - 8


async def test_global_document_budget(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    requests = mock_sec(monkeypatch, lambda i: 10)
    result = await funds.refresh(store)
    assert len(requests) <= 54 and result["skipped"] == 47
    assert result["status"] == "partial" and result["pending"] == len(BASE)
    assert result["truncated"] == 6 and not result["checked"] and not result["failed"]
    assert (await funds.refresh(store))["status"] == "partial"
    assert (await funds.refresh(store))["status"] == "no_new"


@pytest.mark.parametrize("code,status", [(403, "access_denied"), (429, "rate_limited")])
async def test_fund_denial_keeps_prior_reports(tmp_path, monkeypatch, code, status):
    store = prepared_store(tmp_path)
    key = "9999999999-26-000001"
    funds.save(store, key, amendment(key, BASE[0]["rows"][0]))
    prior = funds.read(store)
    requests = []

    async def deny(client, address):
        requests.append(address)
        httpx.Response(code, request=httpx.Request("GET", address)).raise_for_status()

    monkeypatch.setattr(funds, "fetch", deny)
    result = await funds.refresh(store)
    assert len(requests) == 1 and result["status"] == status and result["limited"]
    assert result["pending"] == len(BASE) - 1 and funds.read(store) == prior


async def test_accepted_document_replay_and_amendment(tmp_path, monkeypatch):
    store = prepared_store(tmp_path)
    reader = InstitutionStore(store.engine)
    before = find(reader)
    doc = BASE[0]
    filings = []
    requests = []

    async def get(client, address):
        if "submissions" in address:
            rows = filings if str(doc["cik"]).zfill(10) in address else []
            return json.dumps({"filings": {"recent": {
                "accessionNumber": rows, "form": ["NPORT-P/A"] * len(rows),
                "reportDate": [doc["observed"]] * len(rows), "filingDate": ["2026-12-15"] * len(rows),
            }}}).encode()
        requests.append(address)
        return (f'<root><submissionType>NPORT-P/A</submissionType><regCik>{doc["cik"]}</regCik>'
                f'<seriesId>{doc["series"]}</seriesId><seriesName>Fixture</seriesName>'
                f'<repPdDate>{doc["observed"]}</repPdDate><invstOrSec><name>5N PLUS INC</name>'
                '<assetCat>EC</assetCat><units>NS</units><payoffProfile>Long</payoffProfile>'
                '<cusip>33833X101</cusip><identifiers><isin value="CA33833X1015"/></identifiers>'
                f'<balance>{len(filings)}.01</balance><valUSD>0</valUSD></invstOrSec></root>').encode()

    monkeypatch.setattr(funds, "fetch", get)
    for i in (1, 2):
        filings.append(f"9999999999-26-{i:06}")
        result = await funds.refresh(store)
        assert result["status"] == "success" and result["accepted"] == 1
        updated = find(reader)
        assert updated["reports"] == before["reports"] and len(updated["funds"]) == 3
        assert [(r["shares"], r["usd"]) for r in updated["funds"] if r["series"] == doc["series"]] == [
            (f"{i}.01", "0")
        ]
        assert (await funds.refresh(store))["status"] == "no_new"
        assert len(requests) == i


def test_13f_failure_still_reports_healthy_funds(monkeypatch, capsys):
    async def unavailable(store, limit):
        return CollectionResult(2, 1, 0, None, 0, True)

    async def healthy(store):
        return {"status": "success", "accepted": 1}

    monkeypatch.setattr(sync, "collect_recent_13f", unavailable)
    monkeypatch.setattr(sync, "refresh", healthy)
    assert sync.run_sync(None, scheduled()) == 1
    log = capsys.readouterr().out
    assert '13F {"status": "partial"' in log and 'N-PORT {"status": "success"' in log
