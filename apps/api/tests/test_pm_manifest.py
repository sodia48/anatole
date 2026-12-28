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
    monkeypatch.setattr(idx, "blocked", None)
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
    engine = create_engine("sqlite:///" + (tmp_path / "state.sqlite").as_posix())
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


def reference_fixture():
    return {
        "provider": "Fixture", "indicator": "capital", "area": "QC", "sector": "test",
        "segment": "test", "start": "2023-01-01", "end": "2023-12-31", "period": "year",
        "unit": "CAD", "url": "https://example.invalid/series", "edition": "1",
        "revision": 1, "published": "2024-01-03", "checked": "2024-01-04",
        "rights": "link-only", "precision": "dollar", "exclusion": "Unverified",
    }


def test_registry_change_at_same_mtime_cannot_be_acknowledged(slot, tmp_path, monkeypatch):
    import os

    ref = job.pm_reference
    path = tmp_path / "references.json"
    row = reference_fixture()
    path.write_text(json.dumps([row]), encoding="utf8")
    monkeypatch.setattr(ref, "SNAPSHOT", path)
    engine, builds = slot
    assert job.bootstrap(engine)
    snapshot = metadata()
    assert ref.current()[0]["url"] == row["url"]
    stamp = path.stat()
    # Content is different despite the unchanged file timestamp.
    path.write_text(json.dumps([dict(row, amount=123)]), encoding="utf8")
    os.utime(path, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
    with pytest.raises(ValueError, match="Restricted observation"):
        restart(engine)
    assert metadata() == snapshot and status() == "stale"
    assert not idx.INDEX.with_suffix(".part").exists()
    path.write_text(json.dumps([row]), encoding="utf8")
    assert job.bootstrap(engine) and len(builds) == 3 and status() == "complete"


def test_registry_expiry_and_withdrawal_are_not_new_zeroes(tmp_path, monkeypatch):
    from datetime import date

    ref = job.pm_reference
    row = dict(reference_fixture(), rights="synthetic", exclusion="", amount=0, count=1)
    key = tuple(row[k] for k in ref.KEY[:5])
    monkeypatch.setattr(ref, "GRANTS", {key: "synthetic"})
    path = tmp_path / "fixture.json"
    path.write_text(json.dumps([row]), encoding="utf8")
    monkeypatch.setattr(ref, "SNAPSHOT", path)
    now = [date.fromisoformat(row["checked"]) + timedelta(days=365)]
    monkeypatch.setattr(ref, "today", lambda: now[0])
    assert ref.current()[0]["amount"] == 0 and ref.current()[0]["count"] == 1
    now[0] += timedelta(days=1)
    expired = ref.current()[0]
    assert expired["expired"] and not expired.keys() & {"amount", "count"}
    now[0] -= timedelta(days=1)
    ref.GRANTS.clear()
    with pytest.raises(ValueError, match="Unapproved dataset"):
        ref.current()


def test_original_reader_survives_rebuild_and_provenance_changes(slot, monkeypatch):
    engine, builds = slot
    assert job.bootstrap(engine)
    prev = metadata()
    load = idx.load_index

    def check_old(*args):
        assert status() == "stale" and metadata()["updated_at"] == prev["updated_at"]
        return load(*args)

    monkeypatch.setattr(idx, "load_index", check_old)
    monkeypatch.setenv("RENDER_GIT_COMMIT", "c" * 40)
    with closing(idx.connect()) as db:
        assert restart(engine)
        assert json.loads(db.execute("SELECT value FROM meta").fetchone()[0]) == prev
        assert db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
    assert status() == "complete" and metadata()["manifest"]["revision"] == "c" * 40
    assert len(builds) == 3


def test_checkpoint_hash_does_not_materialize_default_again(tmp_path, monkeypatch):
    from hashlib import sha256
    from pathlib import Path

    bundled = tmp_path / "seed"
    candidate = tmp_path / "candidate"
    bundled.write_bytes(b"bundled edition")
    candidate.write_bytes(b"accepted version")
    original = Path.read_bytes

    def guarded_read(path):
        assert path != bundled, "matching checkpoint only needs the bundled digest"
        return original(path)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "read_bytes", guarded_read)
        item = job.pack(candidate, bundled)
        assert item["base"] == sha256(b"bundled edition").hexdigest()
        assert job.unpack(item, bundled) == b"accepted version"
        with pytest.raises(ValueError, match="Invalid public checkpoint"):
            job.unpack(dict(item, hash="invalid"), bundled)
    bundled.write_bytes(b"new seed")
    assert job.unpack(item, bundled) == b"new seed"


def changed_edition(engine, tmp_path, monkeypatch, key, *, promoted=False):
    # Synthetic bytes. The slot fixture publishes an actual private FTS5 database.
    import gzip

    def sample(edition):
        raw = json.dumps({"version": 1, "edition": edition}).encode()
        return gzip.compress(raw, mtime=0) if key == "sec" else json.dumps({"rates": {}, "edition": edition}).encode()

    defaults = {"sec": tmp_path / "sec-seed.gz", "fx": tmp_path / "fx-seed.json"}
    defaults["sec"].write_bytes(gzip.compress(b'{"version":1}', mtime=0))
    defaults["fx"].write_bytes(b'{"rates":{}}')
    monkeypatch.setattr(job.private_deals, "BUNDLE", defaults["sec"])
    monkeypatch.setattr(job.pm_fx, "OUT", defaults["fx"])
    seeded = defaults[key]
    override = tmp_path / ("overlay-" + key)
    override.write_bytes(sample(1))
    cache = {k: job.pack(override if k == key else path, path) for k, path in defaults.items()}
    job.state.prepare(engine)
    job.save(engine, cache)
    assert job.bootstrap(engine) and metadata()["manifest"]["external"] == [key]
    seeded.write_bytes(sample(1 if promoted else 2))
    return cache, seeded, (key, cache[key]["base"], cache[key]["hash"], manifest.file_digest(seeded))


@pytest.mark.parametrize("key", ["sec", "fx"])
def test_edition_promoting_exact_published_input_recovers(slot, tmp_path, monkeypatch, key):
    engine, builds = slot
    cache, _, transition = changed_edition(engine, tmp_path, monkeypatch, key, promoted=True)
    assert restart(engine)
    assert len(builds) == 3 and status() == "complete"
    assert metadata()["manifest"]["inputs"][key] == transition[2]
    assert not metadata()["manifest"]["external"]
    assert job.read(engine) == cache
    assert restart(engine) and len(builds) == 3


@pytest.mark.parametrize("key", ["sec", "fx"])
async def test_changed_edition_blocks_without_authorization_and_recovers_in_worker(
    slot, tmp_path, monkeypatch, caplog, key
):
    engine, builds = slot
    cache, seeded, transition = changed_edition(engine, tmp_path, monkeypatch, key)
    old = metadata()
    original = idx.INDEX.read_bytes()
    idx._pending = True
    steps = []
    scans = []

    def record(stage):
        assert status() == "complete"
        scans.append(stage)

    async def sleep(seconds):
        steps.append(seconds)
        if len(steps) == 1:
            assert seconds == 90 and not scans
            assert metadata() == old and idx.INDEX.read_bytes() == original
            public = metadata()
            assert idx.describe(public, idx.today()) == "stale"
            assert public.get("index_blocked") == key and "manifest" not in public
            assert job.read(engine) == cache and len(builds) == 2
            assert "pm_checkpoint_blocked" in caplog.text
            # A different digest or source must not authorize the transition.
            monkeypatch.setattr(job, "REVIEWED_EDITIONS", frozenset({
                (*transition[:3], "0" * 64),
                ("fx" if key == "sec" else "sec", *transition[1:]),
            }))
        elif len(steps) == 2:
            assert seconds == 90 and not scans and metadata() == old
            monkeypatch.setattr(job, "REVIEWED_EDITIONS", frozenset({transition}))
        else:
            raise asyncio.CancelledError

    monkeypatch.setattr(job.asyncio, "sleep", sleep)
    monkeypatch.setattr(job, "check_portfolio", lambda *a: record("portfolio"))
    monkeypatch.setattr(job, "scheduled", lambda *a, **kw: record("scheduled"))
    monkeypatch.setattr(job.state, "notify", lambda *a: record("notify"))
    with pytest.raises(asyncio.CancelledError):
        await job.worker(engine, True)
    assert steps == [90, 90, 300] and scans == ["portfolio", "scheduled", "notify"]
    assert metadata()["manifest"]["inputs"][key] == manifest.file_digest(seeded)
    public = metadata()
    assert idx.describe(public, idx.today()) == "complete" and "index_blocked" not in public
    assert len(builds) == 3 and job.read(engine) == cache


@pytest.mark.parametrize("key", ["sec", "fx"])
def test_changed_edition_waits_for_verified_replacement_or_matching_review(slot, tmp_path, monkeypatch, key):
    engine, builds = slot
    cache, seeded, transition = changed_edition(engine, tmp_path, monkeypatch, key)
    original = metadata()
    assert not restart(engine) and status() == "stale"
    with monkeypatch.context() as patch:
        patch.setattr(job, "REVIEWED_EDITIONS", frozenset({transition}))
        cache[key]["data"] = "YWJj"
        job.save(engine, cache)
        assert not job.bootstrap(engine) and metadata() == original
    cache[key] = job.pack(seeded, seeded)
    job.save(engine, cache)
    assert not job.bootstrap(engine) and metadata() == original
    candidate = tmp_path / "current"
    candidate.write_bytes((tmp_path / ("overlay-" + key)).read_bytes())
    cache[key] = job.pack(candidate, seeded)
    job.save(engine, cache)
    assert job.bootstrap(engine) and len(builds) == 3
    assert metadata()["manifest"]["inputs"][key] == manifest.file_digest(candidate)
    assert metadata()["manifest"]["external"] == [key] and status() == "complete"


def test_directory_preserves_utf8_bom_per_record_and_rejects_invalid_json(tmp_path):
    path = tmp_path / "directory.zip"
    first = '["Énergie"]'.encode()
    second = '["Montréal"]'.encode()
    bom = b"\xef\xbb\xbf"
    with ZipFile(path, "w") as z:
        z.writestr("example.jsonl", bom + first + b"\r\n" + bom + second)
        z.writestr("bad.jsonl", first + b"\n" + bom + b"not-json")
    with ZipFile(path) as z:
        assert list(job.private_directory._read(z, "example")) == [json.loads(bom + v) for v in (first, second)]
        with pytest.raises(json.JSONDecodeError):
            list(job.private_directory._read(z, "bad"))


@pytest.mark.parametrize("key", ["sec", "fx"])
@pytest.mark.parametrize("review_merge", [False, True])
def test_rebased_checkpoint_cannot_drop_a_published_row(slot, tmp_path, monkeypatch, key, review_merge):
    import gzip

    engine, builds = slot

    def rows(*ids):
        if key == "sec":
            lines = [{"version": 1}, *({"cik": str(i), "filings": []} for i in ids)]
            return gzip.compress(b"".join(idx.encode(x).encode() + b"\n" for x in lines), mtime=0)
        return idx.encode({"rates": {f"2024-01-0{i}": 1 + i / 10 for i in ids}}).encode()

    seed = tmp_path / "seed"
    seed.write_bytes(rows(1))
    if key == "sec":
        monkeypatch.setattr(job.private_deals, "BUNDLE", seed)
    else:
        monkeypatch.setattr(job.pm_fx, "OUT", seed)
    source = tmp_path / "overlay"
    source.write_bytes(rows(1, 2))
    cache = {k: job.pack(source if k == key else path, path)
             for k, path in (("sec", job.private_deals.BUNDLE), ("fx", job.pm_fx.OUT))}
    job.state.prepare(engine)
    job.save(engine, cache)
    assert job.bootstrap(engine)
    published, original = metadata(), idx.INDEX.read_bytes()
    prior = cache[key]
    assert published["manifest"]["external"] == [key]
    seed.write_bytes(rows(1, 3))
    source.write_bytes(rows(1))
    cache[key] = job.pack(source, seed)
    assert job._payload(cache[key]) == rows(1)  # Valid digest, missing row 2.
    job.save(engine, cache)
    assert not restart(engine) and status() == "stale" and idx.blocked == key
    assert job.read(engine) == cache and metadata() == published
    assert idx.INDEX.read_bytes() == original and len(builds) == 2
    staged = job.SOURCE if key == "sec" else job.RATES
    assert staged.read_bytes() == rows(1, 2)

    if review_merge:
        source.write_bytes(rows(1, 2, 3))
        merged = job.pack(source, seed)
        review = (key, prior["base"], prior["hash"], merged["base"], merged["hash"])
        monkeypatch.setattr(job, "REVIEWED_REBASES", frozenset({review}))
        assert not job.bootstrap(engine) and metadata() == published  # Wrong replacement.
        cache[key] = merged
    else:
        source.write_bytes(rows(1, 2))
        cache[key] = job.pack(source, seed)
    job.save(engine, cache)
    assert job.bootstrap(engine) and status() == "complete" and idx.blocked is None
    assert metadata()["manifest"]["inputs"][key] == cache[key]["hash"]
    assert staged.read_bytes() == source.read_bytes()
    assert restart(engine) and len(builds) == 3
