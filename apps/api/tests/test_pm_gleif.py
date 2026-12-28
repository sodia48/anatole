"""No network, no real account database. Replay the admitted projection, not publisher addresses."""
import json
from collections import defaultdict
from datetime import timedelta
from types import SimpleNamespace
from urllib.error import HTTPError

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event

from app.api.routes import private_markets
from app.services import pm_gleif as g, pm_runtime as job, pm_watch


@pytest.fixture
def db(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path.as_posix()}/legal.db")
    monkeypatch.delenv("PM_GLEIF_LEGAL", raising=False)
    monkeypatch.setattr(pm_watch, "_ready", None)
    pm_watch.prepare(engine)
    monkeypatch.setattr(private_markets, "account_service", SimpleNamespace(engine=engine))
    monkeypatch.setattr(g, "build_opener", lambda *_: pytest.fail("unexpected access"))
    yield engine
    engine.dispose()


def clock(stamp, delta):
    return (g.instant(stamp) + timedelta(seconds=delta)).isoformat().replace("+00:00", "Z")


def fixture():
    # Reconstruct just the allowlist for deterministic parser tests.
    seed = g.unpack(g.SEED.read_bytes())
    by_lei = defaultdict(list)
    for entry in seed.entries.values():
        by_lei[entry.event.lei].append(entry.event)
    data = []
    for lei, rows in by_lei.items():
        row = rows[0]
        entity = {
            "legalAddress": {"country": "CA", "city": "FORBIDDEN"}, "status": row.entity,
            "legalName": {"name": row.organization or "FORBIDDEN"}, "category": row.category,
            "jurisdiction": row.jurisdiction, "registeredAs": "FORBIDDEN",
            "eventGroups": [{"events": [{"type": r.kind, "effectiveDate": r.effective,
                                       "recordedDate": r.recorded, "status": r.status,
                                       "validationDocuments": r.validation,
                                       "validationReference": "FORBIDDEN"}]} for r in rows],
        }
        data.append({"id": lei, "attributes": {"entity": entity, "lei": lei,
                    "registration": {"lastUpdateDate": row.updated, "status": row.registration}}})
    # A fifth synthetic record outside the reviewed set. Never persist its ID.
    from copy import deepcopy
    extra = deepcopy(data[-1])
    extra["id"] = extra["attributes"]["lei"] = "0" * 18 + "98"
    extra["attributes"]["entity"]["legalName"]["name"] = "FORBIDDEN"
    data.append(extra)
    snap = seed.edition.model_dump()
    meta = {"goldenCopy": {"publishDate": snap.pop("golden_copy")},
            "pagination": {"total": snap.pop("population"), "currentPage": 1, "perPage": 5}}
    return {"data": data, "meta": meta}, snap


def test_exact_source_replay_and_recorded_watermark():
    data, receipt = fixture()
    assert receipt["sha256"] == "9bd4d4d61079ee013ef3c4079fde04e7041a738378a636cb51b545f4f2ec1d55"
    edition, rows = g.project(data, receipt)
    assert len({r.lei for r in rows.values()}) == 4 and edition.population == 4574
    first, count = g.stage(None, edition, rows)
    assert count == 8 and first == g.unpack(g.SEED.read_bytes())
    assert sum(r.kind == "DISSOLUTION" for r in rows.values()) == 4
    assert "FORBIDDEN" not in g.pack(first)
    assert g.stage(first, edition, rows)[1] == 0
    since = g.instant("2026-12-22T00:00:00Z")
    assert sum(g.instant(r.recorded) > since for r in rows.values()) == 4
    assert sum(g.instant(r.effective) > since for r in rows.values()) == 2
    assert first.watermark == "2026-12-27T14:26:17Z"


def revised(status="COMPLETED"):
    data, receipt = fixture()
    receipt["sha256"] = "e" * 64
    meta = data["meta"]["goldenCopy"]
    meta["publishDate"] = clock(meta["publishDate"], 3600)
    item = data["data"][0]["attributes"]
    stamp = clock(item["registration"]["lastUpdateDate"], 1)
    item["registration"]["lastUpdateDate"] = stamp
    e = item["entity"]["eventGroups"][0]["events"][0]
    e.update(status=status, recordedDate=stamp)
    return data, receipt


def test_revision_tombstone_and_no_inference_from_missing_page(db):
    base = g.current(db)
    edition, rows = g.project(*revised())
    changed, n = g.stage(base, edition, rows)
    assert n == 3  # entity update changes the three observations' evidence
    assert len(changed.entries) == 8
    key = next(iter(rows))
    assert changed.entries[key].version == 2
    assert changed.entries[key].previous == base.entries[key].digest
    subset = dict(rows)
    subset.pop(key)
    assert g.stage(changed, edition, subset)[0].entries[key] == changed.entries[key]
    withdrawn, _ = g.stage(base, *g.project(*revised("WITHDRAWN_CANCELLED")))
    assert withdrawn.entries[key].event.status == "WITHDRAWN_CANCELLED"
    assert g.stage(withdrawn, *g.project(*revised("WITHDRAWN_CANCELLED")))[1] == 0
    with pytest.raises(ValueError):
        g.stage(withdrawn, *g.project(*fixture()))


@pytest.mark.parametrize("defect", ["scope", "malformed", "unsupported", "foreign", "duplicate", "short", "future",
                                     "mixed", "unknown", "ambiguous", "older", "stale", "status", "invalid_lei"])
def test_bad_page_keeps_prior(db, monkeypatch, defect):
    data, receipt = revised()
    a = data["data"][0]["attributes"]
    e = a["entity"]["eventGroups"][0]["events"][0]
    if defect == "scope":
        a["registration"]["status"] = "ISSUED"
    if defect == "malformed":
        data["meta"] = {}
    if defect == "unsupported":
        for r in data["data"]:
            for group in r["attributes"]["entity"]["eventGroups"]:
                group["events"][0]["type"] = "MERGER"
    if defect == "foreign":
        a["entity"]["legalAddress"]["country"] = "US"
    if defect == "duplicate":
        data["data"][1] = data["data"][0]
    if defect == "short":
        data["data"].pop()
    if defect == "future":
        e["recordedDate"] = "2040-01-02T00:00:00Z"
    if defect == "mixed":
        a["entity"]["eventGroups"][0]["events"].append(dict(e, status="WITHDRAWN_CANCELLED"))
    if defect == "unknown":
        e["effectiveDate"] = None
    if defect == "ambiguous":
        e["effectiveDate"] = clock(e["effectiveDate"], -86400)
    if defect == "older":
        data["meta"]["goldenCopy"]["publishDate"] = "2026-12-28T07:00:00Z"
    if defect == "stale":
        e["recordedDate"] = clock(e["recordedDate"], -10)
    if defect == "status":
        e["status"] = "UNVERIFIED"
    if defect == "invalid_lei":
        a["lei"] = data["data"][0]["id"] = "X" * 18 + "99"
    before = g.current(db)
    monkeypatch.setattr(g, "acquire", lambda: (data, receipt))
    g.scheduled(db)
    after = g.current(db)
    assert after.status == "review"
    assert after.entries == before.entries and after.edition == before.edition


@pytest.mark.parametrize("code", [301, 401, 403, 429])
def test_provider_refusal_and_optout(db, monkeypatch, code):
    calls = []

    def refused():
        calls.append(1)
        raise HTTPError(g.URL, code, "denied", {}, None)

    monkeypatch.setattr(g, "acquire", refused)
    monkeypatch.setenv("PM_GLEIF_LEGAL", "invalid")
    g.scheduled(db)
    assert not calls
    monkeypatch.delenv("PM_GLEIF_LEGAL")
    g.scheduled(db)
    db.dispose()
    g.scheduled(db)
    assert calls == [1] and g.current(db).status == "blocked"
    assert g.public(db, "", 1, "")["total"] == 8


def test_worker_and_public_route(db, tmp_path, monkeypatch):
    app = FastAPI()
    app.include_router(private_markets.router, prefix="/api/v1")
    client = TestClient(app)
    path = "/api/v1/private-markets/legal-events"
    initial = client.get(path)
    assert initial.status_code == 200 and "no-store" in initial.headers["cache-control"]
    payload = initial.json()
    assert payload["total"] == 8 and payload["source"]["license"] == "CC0-1.0"
    assert all(not r["economic_transaction"] and not r["funding"]
               and r["amount"] is None and r["currency"] is None for r in payload["items"])
    assert client.get(path, params={"lei":"549300U6PU98BPOEO175"}).json()["items"][0]["effective"].startswith("2019-10-01")
    for suffix in ["?lei=xyz", "?lei=a&lei=b", "?page=0", "?since=2015"]:
        assert client.get(path+suffix).status_code == 422
    monkeypatch.setattr(job.idx, "ROOT", tmp_path)
    for target in ("SOURCE", "RATES"):
        file = tmp_path / target
        file.write_bytes(b"test")
        monkeypatch.setattr(job, target, file)
    from app.services import pm_versions
    monkeypatch.setattr(pm_versions, "versions", lambda: {})
    monkeypatch.setattr(job, "audit_monthly", lambda *_: None)
    monkeypatch.setattr(job.private_deals, "update_bundle", lambda *_: {"changed":False, "warnings":[]})
    monkeypatch.setattr(job.pm_fx, "refresh", lambda *_: False)
    monkeypatch.setattr(job, "archive", lambda *_: {"nsff": {}, "sources": {}})
    monkeypatch.setattr(job.pm_culture, "collect", lambda previous: previous)
    monkeypatch.setattr(job, "publish", lambda *_: pytest.fail("V1 rebuild"))
    calls = []

    def feed():
        calls.append(1)
        return revised("WITHDRAWN_CANCELLED")

    monkeypatch.setattr(g, "acquire", feed)
    job.scheduled(db, check_versions=True)
    job.scheduled(db, check_versions=True)
    assert calls == [1]
    assert client.get(path + "?page=2&version=" + payload["version"]).status_code == 409
    latest = client.get(path).json()
    assert latest["total"] == 7 and latest["status"] == "published"
    assert "FORBIDDEN" not in json.dumps(latest)
    monkeypatch.setattr(g, "acquire", lambda: (_ for _ in ()).throw(TimeoutError()))
    g.scheduled(db)
    assert client.get(path).json()["status"] == "unavailable"
    assert client.get(path).json()["total"] == 7
    monkeypatch.setenv("PM_GLEIF_LEGAL", "0")
    assert client.get(path).status_code == 404
    monkeypatch.delenv("PM_GLEIF_LEGAL")
    with db.begin() as tx:
        tx.execute(pm_watch.imports.update().where(pm_watch.imports.c.source == g.KEY).values(payload="{}"))
    assert client.get(path).status_code == 503


def test_no_redirect_unique_keys_and_exact_request(db, monkeypatch):
    with pytest.raises(ValueError):
        json.loads('{"a":1,"a":2}', object_pairs_hook=g.unique)
    assert g.NoRedirect().redirect_request(None,None,None,None,None,None) is None
    calls = []

    class Fake:
        def open(self, request, timeout):
            calls.append((request.full_url, timeout))
            raise TimeoutError()

    monkeypatch.setattr(g,"build_opener",lambda _:Fake())
    g.scheduled(db)
    assert calls == [(g.URL,10)]
    assert g.current(db).status == "unavailable"


def test_real_http_boundary_using_an_in_memory_response(db, monkeypatch):
    from email.message import Message
    from io import BytesIO
    data, _ = fixture()
    raw = json.dumps(data).encode()
    headers = Message()
    headers["Content-Type"] = g.MEDIA + "; charset=UTF-8"

    class Response(BytesIO):
        length = None
        status = 200

        def geturl(self):
            return g.URL

    class Client:
        def open(self, req, timeout):
            assert req.full_url == g.URL and timeout == 10
            res = Response(raw)
            res.headers = headers
            return res

    monkeypatch.setattr(g, "build_opener", lambda _: Client())
    parsed, receipt = g.acquire()
    assert receipt["sha256"] == g.hashlib.sha256(raw).hexdigest()
    assert receipt["bytes"] == len(raw)
    assert len(g.project(parsed, receipt)[1]) == 8
    monkeypatch.setattr(g, "LIMIT", 50)
    with pytest.raises(ValueError):
        g.acquire()
    monkeypatch.setenv("PM_GLEIF_LEGAL","0")
    with pytest.raises(PermissionError):
        g.acquire()


def test_no_partial_publication_or_rollback(db, monkeypatch):
    before = g.current(db)
    def race():
        separate = before.model_copy(update={"status": "blocked"})
        with db.begin() as tx:
            pm_watch.upsert(tx, pm_watch.imports, {"source": g.KEY}, {"payload": g.pack(separate), "stamp": "test"})
        return revised()

    monkeypatch.setattr(g, "acquire", race)
    with pytest.raises(ValueError, match="concurrent"):
        g.scheduled(db)
    assert g.current(db).status == "blocked"
    assert g.current(db).entries == before.entries


def test_unavailable_authority_and_corrupt_seed_fail_closed(db, tmp_path, monkeypatch):
    copy = tmp_path/"corrupt.json"
    changed = json.loads(g.SEED.read_bytes())
    changed["ledger"]["watermark"] = "1999-01-01T00:00:00Z"
    copy.write_text(json.dumps(changed),encoding="utf8")
    monkeypatch.setattr(g,"SEED",copy)
    with pytest.raises(ValueError):
        g.public(db, "", 1, "")


def test_deterministic_pagination_and_foreign_cursor(db, monkeypatch):
    data, receipt = revised()
    groups = data["data"][0]["attributes"]["entity"]["eventGroups"]
    for offset in (3,5,9):
        e = groups[1]["events"][0].copy()
        e["effectiveDate"] = clock(e["effectiveDate"], -86400 * offset)
        groups.append({"events": [e]})
    monkeypatch.setattr(g, "acquire", lambda: (data, receipt))
    g.scheduled(db)
    first = g.public(db, "", 1, "")
    tail = g.public(db, "", 2, first["version"])
    assert first["more"] and not tail["more"]
    assert len({r["id"] for r in first["items"]+tail["items"]}) == first["total"] == 11
    with pytest.raises(g.EditionChanged):
        g.public(db, first["items"][0]["lei"], 2, first["version"])
    with pytest.raises(g.EditionChanged):
        g.public(db, "", 3, first["version"])


def test_institutional_identity_gate_before_storage_and_on_reload(db, monkeypatch):
    data, receipt = fixture()
    extra = data["data"][-1]["id"]
    assert g.valid_lei(extra) and extra not in g.GENERAL_ALLOWED
    # A reviewed name cannot authorize the same name on an unreviewed LEI.
    monkeypatch.setitem(g.LABELS, extra, "FORBIDDEN")
    edition, rows = g.project(data, receipt)
    assert all(r.lei != extra for r in rows.values())
    assert g.public(db, extra, 1, "")["total"] == 0
    candidate = next(r for r in rows.values() if r.category == "GENERAL")
    bad = candidate.model_copy(update={"lei": extra, "organization": None})
    with pytest.raises(ValueError, match="unreviewed"):
        bad.check(edition)
    fund = next(r for r in rows.values() if r.category == "FUND")
    monkeypatch.setitem(g.LABELS, fund.lei, "FORBIDDEN")
    with pytest.raises(ValueError, match="unreviewed"):
        fund.model_copy(update={"organization": "FORBIDDEN"}).check(edition)
    monkeypatch.setattr(g, "GENERAL_ALLOWED", frozenset())
    with pytest.raises(ValueError, match="unreviewed"):
        g.current(db)
    funds = g.project(data, receipt)[1]
    assert len(funds) == 6 and all(r.organization is None for r in funds.values())


@pytest.mark.parametrize("prior", [False, True])
@pytest.mark.parametrize("failure", ["crash", "write"])
def test_refusal_survives_failed_finalization_and_restart(db, monkeypatch, prior, failure):
    if prior:
        monkeypatch.setattr(g, "acquire", fixture)
        g.scheduled(db)
    before = g.current(db)
    calls = []

    def interrupt(conn, cursor, statement, parameters, context, many):
        if statement.lstrip().upper().startswith("UPDATE"):
            if failure == "crash":
                raise SystemExit("simulated crash")
            raise OSError("simulated write failure")

    def refused():
        calls.append(1)
        # Independent reader must already see the committed block.
        assert g.current(db).status == "inflight"
        g.scheduled(db)
        event.listen(db, "before_cursor_execute", interrupt)
        raise HTTPError(g.URL, 403, "denied", {}, None)

    monkeypatch.setattr(g, "acquire", refused)
    with pytest.raises(SystemExit if failure == "crash" else OSError):
        g.scheduled(db)
    db.dispose()
    restarted = create_engine(db.url)
    try:
        g.scheduled(restarted)
        assert calls == [1]
        pending = g.current(restarted)
        assert pending.status == "inflight" and pending.entries == before.entries
        assert pending.edition == before.edition and pending.checked == before.checked
        assert g.public(restarted, "", 1, "")["total"] == 8
    finally:
        restarted.dispose()


def test_first_write_failure_prevents_request(db, monkeypatch):
    @event.listens_for(db, "before_cursor_execute")
    def disk_full(conn, cursor, statement, parameters, context, many):
        if statement.lstrip().upper().startswith("INSERT"):
            raise OSError("no space")

    monkeypatch.setattr(g, "acquire", lambda: pytest.fail("request without commit"))
    with pytest.raises(OSError, match="no space"):
        g.scheduled(db)
    assert g.current(db).status == "published"


def test_finalization_requires_own_attempt(db, monkeypatch):
    def replaced():
        with db.begin() as tx:
            tx.execute(pm_watch.imports.update().where(pm_watch.imports.c.source == g.KEY).values(stamp="other"))
        return revised()

    monkeypatch.setattr(g, "acquire", replaced)
    with pytest.raises(ValueError, match="concurrent"):
        g.scheduled(db)
    assert g.current(db).status == "inflight"
