"""Exercise the real worker, file swap and checkpoint path without any external service."""

import asyncio
from contextlib import closing
from datetime import timedelta
import json
import logging
import sqlite3
from zipfile import ZipFile

import pytest
from sqlalchemy import create_engine

from app.services import pm_index as idx, pm_manifest as manifest, pm_runtime as job


@pytest.fixture
def slot(tmp_path, monkeypatch):
    monkeypatch.setenv("RENDER_GIT_COMMIT", "a" * 40)
    monkeypatch.setattr(idx, "ROOT", tmp_path)
    monkeypatch.setattr(idx, "INDEX", tmp_path / "markets.sqlite")
    monkeypatch.setattr(idx, "_pending", False)
    monkeypatch.setattr(idx, "verified", None)
    monkeypatch.setattr(idx, "generation", 0)
    monkeypatch.setattr(job, "SOURCE", tmp_path / "forms.gz")
    monkeypatch.setattr(job, "RATES", tmp_path / "fx.json")
    monkeypatch.setattr(job.state, "_ready", None)
    directory = tmp_path / "fixture.zip"
    with ZipFile(directory, "w") as archive:
        archive.writestr("manifest.json", json.dumps({
            "schema": job.private_directory.SCHEMA, "sources": {"fixture": {}},
        }))
    monkeypatch.setattr(job.private_directory, "BUNDLE", directory)
    # A small, genuine FTS5 database. Other tests exercise the full bundle.
    builds = []

    def load(conn, companies, events, supports, rates, sources, production, inputs):
        builds.append(inputs)
        conn.executescript("""
            CREATE TABLE meta(value);
            CREATE TABLE c(id);
            INSERT INTO c VALUES(1);
            CREATE TABLE events(deal);
            INSERT INTO events VALUES(1);
            CREATE TABLE support(id);
            INSERT INTO support VALUES(1);
            CREATE VIRTUAL TABLE lookup USING fts5(search);
            INSERT INTO lookup VALUES ('Anatole');
        """)
        meta = dict(companies=1, deals=1, support=1, updated_at=idx.iso_now(),
                    initializing=not bool(sources), manifest=inputs)
        conn.execute("INSERT INTO meta VALUES(?)", (idx.encode(meta),))
        conn.commit()
        return meta

    monkeypatch.setattr(idx, "load_index", load)
    engine = create_engine("sqlite://")
    yield engine, builds
    engine.dispose()


def metadata():
    with closing(idx.connect()) as db:
        return json.loads(db.execute("SELECT value FROM meta").fetchone()[0])


def status():
    meta = metadata()
    state = idx.describe(meta, idx.today())
    assert "manifest" not in meta
    return state


def restart(engine):
    idx._pending = True
    with pytest.raises(FileNotFoundError):
        idx.connect()
    return job.bootstrap(engine)


def test_same_revision_validated_restore_skips_only_the_rebuild(slot, caplog):
    engine, builds = slot
    assert job.bootstrap(engine)
    assert len(builds) == 2 and builds[0] is None and builds[1]["external"] == []
    assert idx.describe({"initializing": True}, idx.today()) == "initializing"
    assert idx.describe({}, idx.today()) == "stale"
    assert idx.describe({"manifest": idx.verified}, idx.today()) == "stale"
    old = idx.INDEX.stat()
    job.save(engine, {"runs": [{"at": idx.iso_now()}]})
    with caplog.at_level(logging.INFO):
        assert restart(engine)
    assert "pm_restored" in caplog.text and "pm_reused" in caplog.text
    assert len(builds) == 2 and idx.INDEX.stat().st_mtime_ns == old.st_mtime_ns
    assert status() == "complete"
    idx.INDEX.unlink()
    assert job.bootstrap(engine)
    assert len(builds) == 4 and builds[2] is None


@pytest.mark.parametrize("change", ["legacy", "format", "invalid", "stamp", "day", "schema", "revision", "unknown"])
def test_untrusted_or_changed_input_rebuilds(slot, monkeypatch, change):
    engine, builds = slot
    assert job.bootstrap(engine)
    meta = metadata()
    if change == "revision":
        monkeypatch.setenv("RENDER_GIT_COMMIT", "b" * 40)
    elif change == "unknown":
        monkeypatch.delenv("RENDER_GIT_COMMIT")
    elif change == "schema":
        monkeypatch.setattr(idx, "SCHEMA", idx.SCHEMA + " ")
    elif change == "day":
        tomorrow = idx.today() + timedelta(days=1)
        monkeypatch.setattr(idx, "today", lambda: tomorrow)
        assert status() == "stale"
    else:
        if change == "legacy":
            del meta["manifest"]
        elif change == "format":
            meta["manifest"]["version"] = 0
        elif change == "invalid":
            meta["manifest"] = "not an object"
        else:
            meta["updated_at"] = "invalid"
        with closing(sqlite3.connect(idx.INDEX)) as conn, conn:
            conn.execute("UPDATE meta SET value=?", (idx.encode(meta),))
    assert restart(engine) and len(builds) == 3 and status() == "complete"


@pytest.mark.parametrize("key", ["sec", "fx", "culture", "nsff"])
def test_missing_feed_cannot_erase_a_published_override(slot, key, tmp_path):
    engine, builds = slot
    assert job.bootstrap(engine)
    cache = {}
    if key in ("sec", "fx"):
        for name, default in [("fx", job.pm_fx.OUT), ("sec", job.private_deals.BUNDLE)]:
            changed = tmp_path / name
            changed.write_bytes(default.read_bytes() + b" ")
            cache[name] = job.pack(changed if name == key else default, default)
    else:
        production = job.archive({})
        nsff = production.pop("nsff")
        cache[key] = dict(nsff if key == "nsff" else production, retrieved="2026-01-10")
    job.save(engine, cache)
    assert restart(engine) and len(builds) == 3 and builds[-1]["external"] == [key]
    original = idx.INDEX.read_bytes()
    job.save(engine, {})
    assert not restart(engine) and status() == "stale"
    assert idx.INDEX.read_bytes() == original
    job.save(engine, cache)
    assert job.bootstrap(engine) and status() == "complete" and len(builds) == 3


def test_unreachable_checkpoint_on_new_and_restored_instances(slot, monkeypatch):
    engine, builds = slot

    def offline(engine):
        raise ConnectionError

    with monkeypatch.context() as patch:
        patch.setattr(job, "read", offline)
        assert not job.bootstrap(engine) and len(builds) == 2
        assert status() == "stale" and metadata()["updated_at"]
        assert not restart(engine) and len(builds) == 2
    assert job.bootstrap(engine) and len(builds) == 2 and status() == "complete"
    previous = metadata()
    with monkeypatch.context() as patch:
        patch.setattr(job, "read", offline)
        assert not restart(engine) and status() == "stale" and metadata() == previous
    for bad in [{"sec": {}}, {"culture": {}}, {"nsff": {"years": {}}},
                {"sec": {"base": "bad"}, "fx": {"base": "bad"}}]:
        job.save(engine, bad)
        assert not restart(engine) and metadata() == previous and status() == "stale"
    job.save(engine, {})
    assert job.bootstrap(engine) and len(builds) == 2 and status() == "complete"


def test_bundle_digest_not_mtime_and_input_race(slot, tmp_path, monkeypatch):
    engine, builds = slot
    assert job.bootstrap(engine)
    old = metadata()
    original = job.private_directory.BUNDLE
    other = tmp_path / "directory.zip"
    other.write_bytes(original.read_bytes())
    monkeypatch.setattr(job.private_directory, "BUNDLE", other)
    assert restart(engine) and len(builds) == 2
    # A ZIP comment is not a directory update, but the input really changed.
    with ZipFile(other, "a") as archive:
        archive.comment = b"fixture"

    create = manifest.create

    def racing(*args):
        value = create(*args)
        if len(builds) > 2:
            value["day"] = "2099-12-31"
        return value

    with monkeypatch.context() as patch:
        patch.setattr(manifest, "create", racing)
        with pytest.raises(ValueError, match="inputs changed"):
            restart(engine)
    assert status() == "stale" and metadata() == old
    assert not idx.INDEX.with_suffix(".part").exists()
    assert job.bootstrap(engine) and len(builds) == 4 and status() == "complete"
    assert metadata()["manifest"]["bundle"]["directory"] != old["manifest"]["bundle"]["directory"]


async def test_weekly_check_deferred_and_independent(monkeypatch):
    events, pauses = [], []

    def bootstrap(engine):
        events.append("bootstrap")
        return events.count("bootstrap") > 1

    def portfolio(engine, ready):
        assert ready
        events.append("portfolio")
        raise ConnectionError

    async def sleep(seconds):
        pauses.append(seconds)
        if len(pauses) == 14:
            raise asyncio.CancelledError

    monkeypatch.setattr(job, "bootstrap", bootstrap)
    monkeypatch.setattr(idx, "verified", None)
    monkeypatch.setattr(job, "check_portfolio", portfolio)
    monkeypatch.setattr(job, "scheduled", lambda engine, check_versions: events.append("scheduled"))
    monkeypatch.setattr(job.state, "notify", lambda engine: events.append("notify"))
    monkeypatch.setattr(job.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        await job.worker(None, True)
    assert pauses == [90] + [300] * 13
    assert events == ["bootstrap"] * 2 + ["portfolio", "scheduled"] + ["notify"] * 12 + [
        "portfolio", "scheduled", "notify"
    ]
