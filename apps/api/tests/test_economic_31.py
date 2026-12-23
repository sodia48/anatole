import asyncio
import time
from datetime import date

import pytest
from sqlalchemy import create_engine, inspect

from app.core.data_hub import SharedDataHub
from app.core.public_snapshots import DurablePublicBatches, install
from app.services import economic_refresh, rates_intelligence, sovereign
from app.services.economic_quality import quality_summary


@pytest.mark.asyncio
async def test_durable_recovery_refresh_and_private_cache_exclusion(tmp_path):
    uri = "sqlite:///" + str(tmp_path / "public.db")
    engine = create_engine(uri)
    hub = SharedDataHub()
    assert await install(engine, hub)
    assert inspect(engine).get_table_names() == ["public_economic_snapshots"]
    with pytest.raises(ValueError):
        DurablePublicBatches(engine, "accounts")
    assert hub.cache("accounts")._remote_backend is None
    table = DurablePublicBatches(engine, "fixed-income-register-v2")
    batch = {"rows": [{"issuer": "Test"}]}
    old = int(time.time() * 1000) - 40000
    table._write("QC", batch, old)
    table._write("QC", {"rows": []}, old + 1)
    table._write("QC", {"rows": [1], "stale": True}, old + 2)
    table._write("QC", {"rows": [2]}, old - 1)
    engine.dispose()
    engine = create_engine(uri)
    other = SharedDataHub()
    first = other.cache("fixed-income-register-v2")
    await install(engine, other)
    attempts = []
    async def failure():
        attempts.append(first.peek("QC"))
        raise ValueError("source unavailable")
    async def load():
        return await first.get_or_load("QC", failure, fresh_seconds=2, stale_seconds=3600)
    assert await asyncio.gather(*(load() for _ in range(8))) == [batch] * 8
    assert attempts == [batch]
    assert first.peek("QC", max_age_seconds=2) is None
    engine.dispose()


@pytest.mark.asyncio
async def test_anonymous_public_signal_no_browser(monkeypatch):
    from app.services import rates_series
    async def fake():
        stamp = economic_refresh.datetime.now(economic_refresh.TORONTO).date().isoformat()
        return {"5Y": {"freshness": "delayed", "history": [[stamp, 2.5]]}}
    monkeypatch.setattr(rates_series, "canadian", fake)
    signal = await economic_refresh._rates()
    assert signal["matched"] is True and signal["observation"]["x"] == 2.5
    assert set(signal) == {"condition", "observation", "matched"}


def test_quality_no_hidden_accounts_no_counts_for_unknown():
    result = quality_summary({}, None, None, {}, None)
    assert result["registry"] is None and result["complete"] is None
    assert result["funds"]["status"] == "unavailable"
    assert "account" not in str(result) and "user" not in str(result)
    registry = {"as_of":"2026-12-01", "coverage":{"unique_count": 2}, "issues":[
        {"issuer_level":"municipal", "issuer":"A", "currency":"CAD", "coupon_percent":0,
         "isin":"example", "maturity_date":"2030-01-01","outstanding_amount":1, "official_url":"https://example.org"},
        {"issuer_level":"corporate", "stale":True},
    ]}
    result = quality_summary(registry, None, {}, {}, None)
    assert result["complete"] == 1 and result["old_issues"] == 1
    assert result["unexpired"] == {"municipal":1, "corporate":1}


def test_announcements_include_emergency_and_holds_and_prefer_updated_rate():
    rows = rates_intelligence.merge_announcements([], "2026-12-20")
    assert len({x["date"] for x in rows}) == len(rows) >= 82
    changes = {x["date"]:x["change_bps"] for x in rows}
    assert changes["2020-03-13"] == -50 and changes["2020-03-27"] == -50
    assert changes["2020-07-15"] == 0 and "2020-03-16" not in changes
    merged = rates_intelligence.merge_announcements([{**rows[0], "rate":4.25}], "2026-12-20")
    assert merged[0]["rate"] == 4.25 and len(merged)==len(rows)


def test_daily_curves_preserve_missing_values_and_methods(monkeypatch):
    monkeypatch.setattr(sovereign,"today",lambda:date(2026,12,20))
    jp = sovereign.parse_country("JP", b"Date,2Y,3Y,10Y\n2026/12/4,1.23,,2.12\n2027/1/1,1,2,3")
    assert jp["2Y"] == {"2026-12-04":1.23} and jp["3Y"] == {}
    au = sovereign.parse_country("AU", b"Series ID,FCMYGBAG2D,FCMYGBAG3D,FCMYGBAG10D\n16-Dec-2026,4,5,6")
    assert au["10Y"]["2026-12-16"]==6
    de = ";"+";".join(f"BBSIS.D.I.ZST.ZI.EUR.S1311.B.A604.R{x}XX.R.A.A._Z._Z.A" for x in ("02","05","10"))
    assert sovereign.parse_country("DE", (de+"\n2026-12-16;2,1;3,3;4,45").encode())["5Y"]["2026-12-16"]==3.3
    with pytest.raises(ValueError):
        sovereign.parse_country("JP", b"Wrong,2Y,10Y")
