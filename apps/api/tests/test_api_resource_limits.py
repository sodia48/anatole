"""Bounded SEC fetches and crash recovery. All responses and databases stay local."""

import asyncio
import json
import os
import sqlite3
import sys
from contextlib import closing
from types import SimpleNamespace

import httpx
import pytest

from app.services import ipo, pm_index as idx
from app.services.institutions import InstitutionService


async def test_detail_downloads_share_slots_and_keep_tail_price(monkeypatch):
    monkeypatch.setattr(ipo, "PRICE_CONCURRENCY", 2)
    service = ipo.IpoService()
    active = peak = closed = 0
    docs = []

    class Document(httpx.AsyncByteStream):
        async def __aiter__(self):
            nonlocal peak, active
            active += 1
            peak = max(peak, active)
            await asyncio.sleep(0)
            yield b"<p>notes</p>" * 17000 + b"<p>Qu\xc3"
            yield b"\xa9bec</p><p>Initial public offering price is $16.25 per share.</p>"

        async def aclose(self):
            nonlocal closed, active
            closed += 1
            active -= 1

    def respond(req):
        response = httpx.Response(200, stream=Document())
        docs.append(response)
        return response

    def items(name):
        return [
            SimpleNamespace(
                id=f"{name}-{i}", source_url=f"https://example.org/{name}{i}.html",
                country="USA", instrument_type="company",
            )
            for i in range(4)
        ]

    monkeypatch.setattr(ipo, "apply_price", lambda item, price: price.price)
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        first, second = await asyncio.gather(
            service.enrich_prices(client, items("S")), service.enrich_prices(client, items("F"))
        )
        assert await service.enrich_prices(client, items("S")) == first
    assert first == second == [16.25] * 4
    assert peak == 2 and active == 0 and closed == len(docs) == 8
    for doc in docs:
        with pytest.raises(httpx.ResponseNotRead):
            _ = doc.content


@pytest.mark.parametrize("failure", [httpx.ReadError, asyncio.CancelledError, OSError])
async def test_document_closes_scratch_on_failure(monkeypatch, failure):
    files = []
    spool = ipo.tempfile.SpooledTemporaryFile

    def track(**kwargs):
        files.append(spool(**kwargs))
        return files[-1]

    class Broken(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"a" * 262144
            raise failure("interrupted")

    monkeypatch.setattr(ipo.tempfile, "SpooledTemporaryFile", track)
    response = httpx.Response(200, stream=Broken())
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: response)) as client:
        with pytest.raises(failure):
            await ipo.IpoService()._document(client, "https://example.org/test")
    assert response.is_closed and files[0].closed


async def test_one_pass_submissions_keep_results_and_interactive_cache(monkeypatch):
    async def fetch(url):
        return httpx.Response(200, json={"url": url})

    interactive = InstitutionService()
    discovery = InstitutionService(cache_submissions=False)
    for service in (interactive, discovery):
        monkeypatch.setattr(service, "_sec_request", fetch)
    for cik in ("123", "456"):
        assert await discovery.get_submissions(cik, force_refresh=True) == await interactive.get_submissions(cik)
    assert len(interactive._submissions_cache) == 2
    assert not discovery._submissions_cache


@pytest.mark.skipif(sys.platform != "linux", reason="Render directory flock")
def test_only_reuse_released_slot_for_same_revision(tmp_path, monkeypatch):
    monkeypatch.setenv("RENDER_SERVICE_ID", "local")
    monkeypatch.setenv("RENDER_GIT_COMMIT", "one")
    monkeypatch.setattr(idx.tempfile, "gettempdir", lambda: str(tmp_path))
    root, fd = idx._workspace()
    other, second = idx._workspace()
    os.close(fd)
    try:
        assert root != other
        reused, third = idx._workspace()
        os.close(third)
        assert root == reused
        monkeypatch.setenv("RENDER_GIT_COMMIT", "two")
        new, fourth = idx._workspace()
        os.close(fourth)
        assert new not in (root, other)
    finally:
        os.close(second)


def test_restore_disk_full_retry_and_atomic_swap(tmp_path, monkeypatch):
    path = tmp_path / "markets.sqlite"
    monkeypatch.setattr(idx, "INDEX", path)
    monkeypatch.setattr(idx, "_pending", True)
    path.write_bytes(b"invalid")
    assert idx.restore() is None
    with pytest.raises(FileNotFoundError):
        idx.connect()
    path.unlink()
    counts = dict(initializing=False, companies=1, support=1, deals=1)

    def create(conn, *args):
        conn.executescript("""
            CREATE TABLE c(id INTEGER);
            INSERT INTO c VALUES (1);
            CREATE TABLE events(deal INTEGER);
            INSERT INTO events VALUES(1);
            CREATE TABLE support(id INTEGER);
            INSERT INTO support VALUES (1);
            CREATE TABLE lookup(name TEXT);
            INSERT INTO lookup VALUES ('test');
            CREATE TABLE meta(value TEXT);
        """)
        conn.execute("INSERT INTO meta VALUES (?)", (json.dumps(counts),))
        conn.commit()
        return counts

    with closing(sqlite3.connect(path)) as db:
        create(db)
        db.execute("INSERT INTO events VALUES (1)")
        db.commit()
        assert idx.restore() is None
        db.execute("DELETE FROM events WHERE rowid=2")
        db.commit()
    with pytest.raises(FileNotFoundError):
        idx.connect()
    assert idx.restore() == counts
    digest = path.read_bytes()
    part = path.with_suffix(".part")
    part.write_bytes(b"abandoned")
    directory = SimpleNamespace(iter_companies=lambda: [], iter_support=lambda: [], manifest=lambda: {"sources": {}})

    def fail(conn, *args):
        assert conn.execute("PRAGMA temp_store").fetchone()[0] == 1
        conn.execute("PRAGMA max_page_count=2")
        conn.execute("CREATE TABLE test(value BLOB)")
        conn.execute("INSERT INTO test VALUES(zeroblob(65536))")

    monkeypatch.setattr(idx, "load_index", fail)
    with pytest.raises(sqlite3.OperationalError) as exc:
        idx.build(path, directory=directory)
    assert exc.value.sqlite_errorcode == sqlite3.SQLITE_FULL
    assert path.read_bytes() == digest and not part.exists()
    monkeypatch.setattr(idx, "load_index", create)
    with monkeypatch.context() as patch:
        def denied(*args):
            raise PermissionError("rename failed")

        patch.setattr(idx.os, "replace", denied)
        with pytest.raises(PermissionError):
            idx.build(path, directory=directory)
    assert path.read_bytes() == digest and not part.exists()
    assert idx.build(path, directory=directory) == counts
    with closing(idx.connect()) as db:
        assert db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        assert db.execute("SELECT count(*) FROM events").fetchone()[0] == 1
