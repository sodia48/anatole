"""Offline tests for publication of a private series snapshot."""

import json
import os
import sys
from pathlib import Path

import pytest

from scripts import update_fund_series as updater
from funds_fixtures import approve


A = dict(manager="Test", name="Fonds témoin", series="A", code="TST11", currency="CAD",
         category="balanced", as_of="2024-01-01", source_url="https://funds.example/a")
F = dict(A, series="F", code="TST12", source_url="https://funds.example/f")
BATCH = [dict(A, nav=10, nav_date="2024-02-29", as_of="2024-03-01", mer_pct=1.5, mer_date="2024-02-29"),
         dict(F, mer_pct=0.8, mer_date="2024-02-29", as_of="2024-03-01")]
NEXT = dict(A, nav=11, nav_date="2024-03-31", as_of="2024-04-02")


@pytest.fixture
def paths(tmp_path, monkeypatch):
    directory = tmp_path / "data" / "funds_directory.json"
    directory.parent.mkdir()
    directory.write_text(json.dumps([A, F]), encoding="utf-8")
    monkeypatch.setattr(updater, "DIRECTORY", directory)
    delta = tmp_path / "delta.json"
    delta.write_text(json.dumps(BATCH), encoding="utf-8")
    return delta, tmp_path / "funds.private.test.json"


def test_cli_relative_paths_and_restart_preserve_series(paths, monkeypatch):
    delta, target = paths
    monkeypatch.chdir(updater.ROOT)
    monkeypatch.setattr(sys, "argv", ["scripts/update_fund_series.py",
                                     "--source", os.path.relpath(delta),
                                     "--target", os.path.relpath(target)])
    updater.main()
    delta.write_text(json.dumps([NEXT]), encoding="utf-8")
    # The second import must run even when both files share an mtime.
    os.utime(delta, ns=(target.stat().st_atime_ns, target.stat().st_mtime_ns))
    updater.main()
    assert updater.SeriesStore(updater.DIRECTORY, target).snapshot()[0]["TST11"].nav is None
    approve(target)
    loaded, stale = updater.SeriesStore(updater.DIRECTORY, target).snapshot()
    assert not stale and loaded["TST12"].mer_pct == 0.8
    assert loaded["TST11"].mer_pct == 1.5
    assert [p.value for p in loaded["TST11"].nav_history] == [10, 11]
    assert updater.update(delta, target) == 2
    assert json.loads(delta.read_text(encoding="utf-8")) == [NEXT]
    assert json.loads(updater.DIRECTORY.read_text(encoding="utf-8")) == [A, F]


@pytest.mark.parametrize("payload", [
    "{", "[]", json.dumps([NEXT, NEXT]), json.dumps([NEXT, dict(F, code="TST13")]),
    json.dumps([dict(NEXT, source_url="https://different.example")]),
    json.dumps([dict(NEXT, nav_date="2024-01-15")]),
])
def test_invalid_delta_keeps_existing_snapshot(paths, payload):
    delta, target = paths
    updater.update(delta, target)
    before = target.read_bytes()
    delta.write_text(payload, encoding="utf-8")
    with pytest.raises(ValueError):
        updater.update(delta, target)
    assert target.read_bytes() == before


def test_invalid_prior_snapshot_is_not_silently_discarded(paths):
    delta, target = paths
    target.write_bytes(b"{")
    with pytest.raises(ValueError):
        updater.update(delta, target)
    assert target.read_bytes() == b"{"


def test_replace_error_keeps_prior_snapshot_and_removes_staging_file(paths, monkeypatch):
    delta, target = paths
    updater.update(delta, target)
    before = target.read_bytes()
    delta.write_text(json.dumps([NEXT]), encoding="utf-8")

    def fail(staged, final):
        assert staged.parent == final.parent and final == target
        assert json.loads(staged.read_text(encoding="utf-8"))[0]["nav"] == 11
        assert final.read_bytes() == before
        raise PermissionError

    monkeypatch.setattr(updater.os, "replace", fail)
    with pytest.raises(PermissionError):
        updater.update(delta, target)
    assert target.read_bytes() == before
    assert list(target.parent.glob("funds.private*.json")) == [target]


def test_reject_public_invalid_and_identical_targets(paths):
    delta, target = paths
    for path in (updater.DIRECTORY.parent / target.name, target.with_name("funds.json")):
        with pytest.raises(ValueError):
            updater.update(delta, path)
        assert not path.exists()
    target.write_bytes(delta.read_bytes())
    with pytest.raises(ValueError):
        updater.update(target, target)
    assert delta.read_bytes() == target.read_bytes()


@pytest.mark.parametrize("side", ["input", "output", "parent"])
def test_reject_symlinks(paths, monkeypatch, side):
    delta, target = paths
    link = {"input": delta, "output": target, "parent": target.parent}[side]
    # Simulate a link even on Windows hosts without the symlink creation privilege.
    original = Path.lstat

    def lstat(path):
        if path == link:
            return os.stat_result((0o120777,) + (0,) * 9)
        return original(path)

    monkeypatch.setattr(Path, "lstat", lstat)
    with pytest.raises(ValueError, match="Links"):
        updater.update(delta, target)
    assert not target.exists()


def test_repeated_parent_steps_are_checked_before_shortening(paths, monkeypatch):
    delta, target = paths
    folder = delta.parent / "input"
    folder.mkdir()
    monkeypatch.chdir(delta.parent)
    source = Path("input", "..") / delta.name
    original = Path.lstat

    def checked(path):
        assert ".." not in path.parts
        if path == folder:
            return os.stat_result((0o120777,) + (0,) * 9)
        return original(path)

    monkeypatch.setattr(Path, "lstat", checked)
    with pytest.raises(ValueError, match="Links"):
        updater.update(source, target)
    assert not target.exists()
    monkeypatch.setattr(Path, "lstat", original)
    long_relative = Path(*(["input", ".."] * 32), delta.name)
    assert updater.update(long_relative, target) == 2
