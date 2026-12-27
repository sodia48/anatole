"""Small, offline publication tests. No packaged ledger, network or user accounts."""
from contextlib import closing
import hashlib
import json
import sqlite3

import pytest

from app.services import pm_history as history, pm_index as idx


def disclosure(n, **changes):
    return dict({
        "id": f"pmh-demo-{n}", "company": f"Atelier {n}", "date": "2020-03-02",
        "category": "equity", "status": "closed", "reviewed": "2020-03-04",
        "rights": "facts-links", "sources": [f"https://example.invalid/history/{n}"],
        "amount": 125, "currency": "CAD",
        "participants": [{"name": "Example Fund", "role": "lead", "amount": 25, "currency": "CAD"}],
    }, **changes)


def write_rows(path, rows):
    data = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in rows)
    path.write_bytes(data)
    path.with_suffix(".sha256").write_text(hashlib.sha256(data).hexdigest())


@pytest.fixture
def ledger(tmp_path, monkeypatch):
    path = tmp_path / "demo.jsonl"
    monkeypatch.setattr(history, "LEDGER", path)
    return path


@pytest.fixture
def db():
    with closing(sqlite3.connect(":memory:")) as conn:
        conn.executescript(idx.SCHEMA)
        yield conn


@pytest.mark.parametrize("line_end", [b"\n", b"\r\n"])
def test_streamed_checksum_handles_boundaries_and_bom(ledger, line_end):
    # Put CR at the end of a 64 KiB block. A lone CR, BOM and final unterminated
    # line must be preserved. The format tolerates only CRLF -> LF normalization.
    data = b"\xef\xbb\xbf" + b"a" * (65536 - 4) + line_end + b"x\ry" + line_end + b"end\r"
    ledger.write_bytes(data)
    expected = hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest()
    assert history._ledger_digest(ledger) == expected


def test_bad_checksum_precedes_database_access(ledger):
    write_rows(ledger, [disclosure(1)])
    ledger.write_bytes(b"{}")
    with pytest.raises(ValueError, match="checksum"):
        history.publish(None, None)


def test_first_event_reaches_scratch_before_next_record(db, ledger, monkeypatch):
    write_rows(ledger, [])

    def records():
        yield disclosure(1)
        assert db.execute("SELECT id FROM events").fetchone() == ("pmh-demo-1",)
        yield disclosure(2, secondary_included=True)

    monkeypatch.setattr(history, "records", records)
    assert history.publish(db, idx.FX({})) == 2
    assert db.execute("SELECT id,funding,cad FROM events ORDER BY id").fetchall() == [
        ("pmh-demo-1", 1, 125), ("pmh-demo-2", 0, 125),
    ]
    assert db.execute("SELECT count(*) FROM participants").fetchone() == (2,)
    db.rollback()
    assert db.execute("SELECT count(*) FROM events").fetchone() == (0,)


def test_incoming_aliases_share_issuer_without_self_conflict(db, ledger):
    db.execute("INSERT INTO c(id,name,info) VALUES('issuer','Original','{}')")
    db.execute("INSERT INTO alias VALUES('old','issuer')")
    write_rows(ledger, [disclosure(1, issuer_id="old"), disclosure(2, issuer_id="issuer")])
    assert history.publish(db, idx.FX({})) == 2
    assert db.execute("SELECT id,company_id FROM events ORDER BY id").fetchall() == [
        ("pmh-demo-1", "issuer"), ("pmh-demo-2", "issuer"),
    ]
    assert db.in_transaction


@pytest.mark.parametrize(("stamp", "license"), [("2020-03-02", "test"), ("2019-12-02", "sec-edgar")])
def test_competing_preexisting_deal_still_rejected(db, ledger, stamp, license):
    db.execute("INSERT INTO c(id,name,info) VALUES('issuer','Original','{}')")
    db.execute("INSERT INTO events(id,company_id,date,deal,info) VALUES('prior','issuer',?,1,?)",
               (stamp, json.dumps({"source_license": license})))
    write_rows(ledger, [disclosure(1), disclosure(2, issuer_id="issuer")])
    with pytest.raises(ValueError, match="competing announcement"):
        history.publish(db, idx.FX({}))
    assert db.in_transaction
    assert db.execute("SELECT id FROM events").fetchall() == [("prior",)]
    assert db.execute("SELECT id FROM c").fetchall() == [("issuer",)]
    assert not db.execute("SELECT * FROM participants").fetchall()


@pytest.mark.parametrize("change", [{"rights": "pending"}, {"id": "pmh-demo-1"},
                                      {"date": "2020-02-31"}, {"currency": "USD"}])
def test_late_rejection_cannot_publish_a_prefix(db, ledger, change):
    write_rows(ledger, [disclosure(1), disclosure(2, **change)])
    with pytest.raises(ValueError):
        history.publish(db, idx.FX({}))
    for table in ("events", "c", "investors", "participants"):
        assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)
    write_rows(ledger, [disclosure(1)])
    assert history.publish(db, idx.FX({})) == 1


@pytest.mark.parametrize("disk_full", [False, True])
def test_late_failure_discards_part_and_keeps_last_good(tmp_path, ledger, monkeypatch, disk_full):
    # Resolve imports that bind paths before redirecting DATA to the test directory.
    from app.services import pm_culture, pm_reference, private_deals
    monkeypatch.setattr(pm_reference, "SNAPSHOT", tmp_path / "references.json")
    monkeypatch.setattr(pm_culture, "SEED", tmp_path / "culture.json")
    monkeypatch.setattr(private_deals, "BUNDLE", tmp_path / "deals.jsonl.gz")
    (tmp_path / "pm_editorial.json").write_text('{"companies":[],"events":[]}')
    (tmp_path / "pm_fx.json").write_text('{"rates":{}}')
    monkeypatch.setattr(idx, "DATA", tmp_path)
    out = tmp_path / "markets.sqlite"
    with closing(sqlite3.connect(out)) as prior:
        prior.execute("CREATE TABLE prior AS SELECT 'last-good' AS label")
        prior.commit()
    original = out.read_bytes()

    def fill(conn, *_args):
        conn.executescript(idx.SCHEMA)
        if disk_full:
            # Limit just the unpublished scratch DB to its existing pages.
            pages = conn.execute("PRAGMA page_count").fetchone()[0]
            conn.execute(f"PRAGMA max_page_count={pages}")
        history.publish(conn, idx.FX({}))
        conn.commit()
        return {"deals": 1, "support": 1}

    from types import SimpleNamespace
    directory = SimpleNamespace(iter_companies=lambda: (), iter_support=lambda: (), manifest=lambda: {"sources": {}})
    monkeypatch.setattr(idx, "load_index", fill)
    last = disclosure(2, announced_name="x" * 65537) if disk_full else disclosure(2, rights="refused")
    write_rows(ledger, [disclosure(1), last])
    with pytest.raises(sqlite3.OperationalError if disk_full else ValueError) as exc:
        idx.build(out, directory=directory, production={"fixture": True})
    if disk_full:
        assert exc.value.sqlite_errorcode == sqlite3.SQLITE_FULL
    else:
        assert "rights" in str(exc.value)
    assert out.read_bytes() == original
    assert not out.with_suffix(".part").exists()
    assert not idx.BUILD.locked()
