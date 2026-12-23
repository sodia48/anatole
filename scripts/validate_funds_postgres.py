"""One-shot synthetic check for a disposable local Postgres, never an application database."""
import argparse
from datetime import UTC, datetime, timedelta
import json
import os
from pathlib import Path
import sys

import psycopg

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps/api"))


def validate(port: int):
    if not 1024 <= port <= 65535:
        raise ValueError("Invalid local port")
    for key in list(os.environ):
        if key.startswith(("PG", "FUNDS_")) or "DATABASE" in key:
            del os.environ[key]
    os.environ["APP_ENV"] = "test"
    os.environ["ACCOUNT_DATABASE_URL"] = "sqlite:///:memory:"
    from app.services import fund_storage, funds

    # Explicit loopback and test-only credentials. No connections from application settings.
    prefix = f"postgresql://postgres:synthetic-local-only@127.0.0.1:{port}"
    dsn = prefix + "/institutions_synthetic"
    with psycopg.connect(dsn, autocommit=True) as db:
        if db.execute("SELECT to_regnamespace('funds_data')").fetchone()[0] is not None:
            raise RuntimeError("Expected a clean disposable schema")
        db.execute((ROOT / "scripts/funds_storage.sql").read_text(encoding="utf-8"))
        assert not fund_storage.load_publication(dsn)
        today = datetime.now(UTC).date()
        yesterday = today - timedelta(days=1)
        def observation(code, day, value):
            base = funds.store.base[code].model_dump(mode="json", exclude_none=True)
            return dict(base, nav=value, nav_date=str(day), as_of=str(day))
        def allow(code):
            db.execute("""INSERT INTO funds_data.permissions VALUES
                          (%s, 'synthetic', ARRAY['nav', 'nav_history'], %s)""", (code, today))
        def submit(*rows):
            return fund_storage.publish(dsn, json.dumps(rows).encode())

        allow("RBF266")
        first = observation("RBF266", yesterday, 10)
        assert submit(first) == 1
        assert submit(first) == 0
        newer = observation("RBF266", today, 11)
        second = observation("RBF607", today, 15)
        for invalid in ([newer, second], [dict(newer, risk="high", risk_date=str(today))],
                        [dict(newer, mer_pct=1.0)]):
            try:
                submit(*invalid)
            except ValueError:
                pass
            else:
                raise AssertionError("Unapproved publication succeeded")
            assert fund_storage.load_publication(dsn)[0][0]["nav"] == 10
        allow("RBF607")
        assert submit(newer, second) == 2
        def restart():
            return funds.SeriesStore(funds.DATA / "funds_directory.json", database=dsn).snapshot()
        rows, stale = restart()
        assert not stale and [o.value for o in rows["RBF266"].nav_history] == [10, 11]
        assert rows["RBF607"].nav == 15
        db.execute("UPDATE funds_data.permissions SET valid_until = %s WHERE code='RBF266'", (yesterday,))
        db.execute("UPDATE funds_data.permissions SET allowed_fields=ARRAY['risk'] WHERE code='RBF607'")
        rows, stale = restart()
        assert not stale and rows["RBF266"].nav is None and rows["RBF607"].nav is None
        assert db.execute("SELECT count(*) FROM funds_data.imports").fetchone()[0] == 2
        reader = funds.SeriesStore(funds.DATA / "funds_directory.json", database=dsn)

        def replace(scope, records):
            return fund_storage.publish(dsn, json.dumps(dict(replace=scope, records=records)).encode())

        db.execute("""UPDATE funds_data.permissions SET allowed_fields =
                   ARRAY['nav','nav_history','mer_pct','risk'] WHERE code='RBF607'""")
        assert reader.snapshot()[0]["RBF607"].nav is None  # renewal alone cannot revive a removed NAV
        sample = dict(second, mer_pct=0, mer_date=str(yesterday), risk="low", risk_date=str(today))
        assert submit(sample) == 1
        assert reader.snapshot()[0]["RBF607"].nav == 15
        db.execute("UPDATE funds_data.permissions SET allowed_fields=ARRAY['mer_pct','risk'] WHERE code='RBF607'")
        public = fund_storage.load_publication(dsn)[0][0]
        assert "nav" not in public and "nav_history" not in public and "nav_date" not in public
        item = reader.snapshot()[0]["RBF607"]
        assert item.mer_pct == 0 and item.nav is None and item.risk == "low"
        risk = dict(funds.store.base["RBF607"].model_dump(mode="json", exclude_none=True),
                    risk="high", risk_date=str(today), as_of=str(today))
        assert replace(["RBF607"], [risk]) == 1
        item = reader.snapshot()[0]["RBF607"]
        assert item.mer_pct is None and item.risk == "high"
        assert replace(["RBF607"], []) == 1
        assert reader.snapshot()[0]["RBF607"].risk is None
        db.execute("UPDATE funds_data.permissions SET valid_until=%s WHERE code='RBF607'", (yesterday,))
        assert not fund_storage.load_publication(dsn)
        # A dedicated reader may use the public projection and nothing else.
        db.execute("CREATE ROLE synthetic_reader NOLOGIN")
        db.execute("GRANT USAGE ON SCHEMA funds_data TO synthetic_reader")
        db.execute("GRANT SELECT ON funds_data.active TO synthetic_reader")
        db.execute("SET ROLE synthetic_reader")
        assert not db.execute("SELECT * FROM funds_data.active").fetchall()
        assert not db.execute("SELECT has_table_privilege('funds_data.series','select')").fetchone()[0]
    print("Synthetic Postgres OK: atomic imports, field permissions, history, reload, expiry, revocation, journal")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--port", type=int, default=5432)
    validate(parser.parse_args().port)
