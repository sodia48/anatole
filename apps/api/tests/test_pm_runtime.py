"""Checkpoint validity, opt-in alerts and recovery use only a private test database."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine

from app.api.routes.private_markets import public_price
from app.services import pm_runtime as job, pm_index, pm_watch, fundamentals


def test_public_price_needs_verified_identity_fresh_snapshot_and_currency(monkeypatch):
    record = SimpleNamespace(
        metrics=SimpleNamespace(market_cap=250),
        source="Issuer",
        currency="CAD",
        generated_at=datetime.now(UTC),
        stale=False,
        status="available",
    )
    monkeypatch.setattr(fundamentals.fundamentals_service, "_cache", {"SHOP.TO": (0, record)})
    valid = {"id": "ca-shopify", "kind": "listed"}
    rows = [valid.copy(), dict(valid, id="sec-test", ticker="SHOP"), dict(valid, kind="unknown")]
    public_price(rows)
    assert rows[0]["market_cap"] == 250 and rows[0]["market_currency"] == "CAD"
    assert all("market_cap" not in row for row in rows[1:])
    record.generated_at -= timedelta(days=1)
    public_price([valid])
    assert "market_cap" not in valid


def test_atomic_publication_on_failure_and_exclusive_writer(tmp_path, monkeypatch):
    out = tmp_path / "markets.db"
    old = b"available"
    out.write_bytes(old)
    monkeypatch.setattr(pm_index, "load_index", lambda *a: {"deals": 0})
    with pytest.raises(ValueError):
        pm_index.build(out)
    assert out.read_bytes() == old and not out.with_suffix(".part").exists()
    with pm_index.BUILD:
        assert pm_index.build(out) is None


@pytest.fixture
def run(tmp_path, monkeypatch):
    engine = create_engine("sqlite://")
    monkeypatch.setattr(pm_watch, "_ready", None)
    monkeypatch.setattr(job.idx, "ROOT", tmp_path)
    for target in ("SOURCE", "RATES"):
        p = tmp_path / (target + ".gz")
        p.write_bytes(b"prior")
        monkeypatch.setattr(job, target, p)
    monkeypatch.setattr(job.pm_fx, "refresh", lambda _: False)
    yield engine
    engine.dispose()


def test_checkpoint_retry_preserves_last_known_good(run, monkeypatch):
    def invalid(path):
        path.write_bytes(b"incomplete")
        return {"changed": True, "warnings": []}

    def refuse(*args):
        raise ValueError("Invalid data")

    monkeypatch.setattr(job.private_deals, "update_bundle", invalid)
    monkeypatch.setattr(job, "publish", refuse)
    job.scheduled(run)
    assert job.latest(run)[0]["status"] == "failed" and job.SOURCE.read_bytes() == b"prior"
    assert "sec" not in job.read(run)
    job.scheduled(run)
    assert len(job.latest(run)) == 1


def test_unavailable_source_is_not_a_new_version(run, monkeypatch):
    def offline(path):
        raise TimeoutError("Private error details")

    monkeypatch.setattr(job.private_deals, "update_bundle", offline)
    job.scheduled(run)
    assert job.latest(run)[0]["warnings"] == ["sec-TimeoutError"]
    assert job.latest(run)[0]["status"] == "partial"
    assert job.unpack(job.read(run)["sec"], job.private_deals.BUNDLE) == b"prior"


def test_daily_publication_restarts_from_checkpoint(run, monkeypatch, tmp_path):
    def advance(path):
        path.write_bytes(b"next")
        return {"changed": True, "warnings": []}

    calls = []
    monkeypatch.setattr(job.private_deals, "update_bundle", advance)
    monkeypatch.setattr(job, "publish", lambda *args, **kw: calls.append(args[0].read_bytes()))
    job.scheduled(run)
    assert calls == [b"next"] and job.latest(run)[0]["status"] == "ok"
    job.SOURCE.unlink()
    job.bootstrap(run)
    assert calls[-1] == b"next"
    row = job.read(run)["sec"]
    with pytest.raises(ValueError):
        job.unpack(dict(row, hash="invalid"), job.private_deals.BUNDLE)
    path = tmp_path / "new-release"
    path.write_bytes(b"new edition")
    assert job.unpack(row, path) == b"new edition"
