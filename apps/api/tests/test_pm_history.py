from copy import deepcopy
import json
from pathlib import Path
import runpy
import sqlite3
import sys

import pytest

from app.services import pm_history as history
from app.services import pm_index as idx
from app.services.pm_queries import Filters, Markets

prepare = runpy.run_path(str(Path(__file__).parents[3] / "scripts/prepare_pm_history.py"))


def sample():
    return dict(id="pmh-demo", company="Synthetic Recipient", date="2017-03-01", category="equity",
                reviewed="2025-01-01", status="announced", amount=100, currency="CAD",
                sources=["https://example.org/demo"], rights="facts-links",
                participants=[dict(name=f"Fund {n}", role="participant") for n in range(5)])


def test_import_replay_correction_restore(tmp_path, monkeypatch):
    rows = list(history.records())
    assert len(rows) > 300
    assert len({x["legacy_id"] for x in rows if "legacy_id" in x}) == 6
    merge = prepare["merge"]
    assert merge(rows, rows) == (rows, [])
    r = sample()
    before = prepare["snapshot"]([r])
    corrected = dict(r, amount=150, initial=100)
    with pytest.raises(ValueError):
        merge([r], [corrected])
    after, log = merge([r], [corrected], True)
    assert len(after) == 1 and after[0]["amount"] == 150
    assert prepare["snapshot"]([log[0]["before"]]) == before
    for change in [dict(amount=0), dict(stake_percent=101), dict(extra="unreviewed"),
                   dict(currency=""), dict(id="pmh-copy"), dict(rights="pending"),
                   dict(date="2017-02-29"), dict(initial=150), dict(sources=["file:///private"]),
                   dict(participants=[dict(name="A", amount=110, currency="CAD", role="lead")])]:
        with pytest.raises(ValueError):
            merge([r], [dict(r, **change)], True)
    path = tmp_path / "trial.jsonl"
    path.write_bytes(before[0][:-2])
    path.with_suffix(".sha256").write_text(before[1])
    monkeypatch.setattr(history, "LEDGER", path)
    with pytest.raises(ValueError, match="checksum"):
        history.publish(None, None)


def test_cli_explicit_correction_and_csv_preview(tmp_path, monkeypatch):
    row = next(r for r in history.records() if "amount" in r)
    revised = dict(row, amount=row["amount"] + 1)
    candidate = tmp_path / "input.json"
    candidate.write_text(json.dumps([revised]), encoding="utf8")
    out = tmp_path / "preview"
    args = ["prepare_pm_history.py", str(candidate), "--output", str(out)]
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(ValueError, match="Explicit correction"):
        prepare["main"]()
    assert not out.exists()
    monkeypatch.setattr(sys, "argv", [*args, "--correct"])
    prepare["main"]()
    change, = json.loads((out / "changes.json").read_text("utf8"))
    assert change == dict(id=row["id"], before=row, after=revised)
    assert list(history.records(out / "example.csv")) == list(history.records(out / "example.json"))
    assert row in list(history.records())


def test_bulk_history_and_year_filter(monkeypatch):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(idx.SCHEMA)
    db.execute("INSERT INTO meta VALUES(?)", (json.dumps(dict(
        earliest="2017-01-01", sector=[], sector_en=[], sources={})),))
    rows = []
    for i in range(6000):
        r = deepcopy(sample())
        r.update(company=f"Test {i}", id=f"pmh-test-{i}", date=f"{2017+i%6}-03-01")
        rows.append(r)
    rows[0]["participants"][1]["name"] = "Investor 6"
    rows[0]["participants"][3]["name"] = "Investor 7"
    rows[0]["departures"] = ["Fund 1", "Fund 3"]
    rows.append(dict(sample(), status="cancelled"))
    monkeypatch.setattr(history, "records", lambda: iter(rows))
    history.publish(db, idx.FX({}))
    db.executescript(idx.INDEXES)
    assert idx.audit(db)["participations"] == 30000
    assert tuple(db.execute("SELECT SUM(cad*funding), SUM(deal) FROM events").fetchone()) == (600000, 6000)
    f = Markets(db, Filters(period="2017", limit=10, page=2))
    detail = f.investor(idx.slug("Fund 0"))
    assert detail["investor"]["exits"] == []
    assert f.investor(idx.slug("Fund 1"))["investor"]["exits"][0]["date"] == "2017-03-01"
    assert not Markets(db, Filters(period="2019")).investor(idx.slug("Fund 3"))["investor"]["exits"]
    assert detail["investor"]["amount"] is None
    assert detail["investor"]["quarters"] == [{"year": "2017", "quarter": 1, "count": 1000}]
    assert len(detail["partners"]) == 6 and len(detail["events"]) == 10
    assert f.execute("deals")["total"] == 1000
    assert f.execute("overview")["amount"] == 100000
    assert all(not p["amount"] for p in detail["events"][0]["participants"])


def test_dated_currency_and_joint_amount():
    fx = idx.FX({})
    assert fx.cad(15_000_000, "EUR", "2020-12-10") == (23163000, "2020-12-10", 1.5442)
    assert fx.cad(50, "EUR", "2021-12-10")[0] is None
    row = dict(sample(), joint=dict(members=["Fund 1", "Fund 2"], amount=80, currency="CAD"))
    assert list(history.validate([row])) == [row]
    row["participants"][1].update(amount=10, currency="CAD")
    with pytest.raises(ValueError):
        list(history.validate([row]))
