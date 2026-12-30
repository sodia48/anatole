"""Synthetic basket, real Cockpit builder and HTTP route. No startup or provider."""
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import httpx
import pytest

from app.core.config import settings
from app.main import app
from app.schemas.stocks import Quote
from app.services import cockpit, participation, tsx_composite_universe
from app.services.cockpit import cockpit_service
from app.services.market_data import market_data_service
from app.services.tsx_composite_universe import (
    CompositeConstituent, XIC_UNIVERSE_SOURCE, tsx_composite_universe_service as universe,
)

PATH = "/api/v1/discovery/psychology/participation"
NOW = datetime(2026, 12, 30, 17, tzinfo=UTC)


class Clock(datetime):
    current = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.current.astimezone(tz)


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "test")
    monkeypatch.setattr(settings, "local_participation_review", True)
    monkeypatch.setattr(universe, "as_of", "2026-12-23")
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    monkeypatch.setattr(Clock, "current", NOW)
    for module in (participation, cockpit):
        monkeypatch.setattr(module, "datetime", Clock)
    for module in (cockpit, tsx_composite_universe):
        monkeypatch.setattr(module, "monotonic", lambda: 42_000)
    for obj, key in [(cockpit_service, "_composite_cached"), (universe, "_cache")]:
        monkeypatch.setattr(obj, key, None)
    monkeypatch.setattr(cockpit_service, "_composite_cached_at", 42_000)
    monkeypatch.setattr(cockpit_service, "_schedule_composite_refresh", Mock(side_effect=AssertionError))
    fetch = AsyncMock(side_effect=AssertionError)
    for obj, name in [(universe, "get_constituents"), (cockpit_service, "get_composite"),
                      (cockpit_service, "get_tsx60"), (market_data_service, "get_quotes")]:
        monkeypatch.setattr(obj, name, fetch)
    yield
    fetch.assert_not_awaited()
    cockpit_service._schedule_composite_refresh.assert_not_called()


async def seed(monkeypatch, moves, total=206, stamp=None):
    symbols = [f"QA{i}" for i in range(total)]
    universe._cache = (42_000, [CompositeConstituent(s, "Fixture") for s in symbols])
    quotes = [
        Quote(ticker=s + ".TO", symbol=s, name="Synthetic", exchange="TOR", currency="CAD",
              price=100 + pct, previous_close=100, change=pct, change_percent=pct,
              day_high=110, day_low=90, volume=1, timestamp=stamp or Clock.current,
              source="yahoo-public-session", delayed=True)
        for s, pct in zip(symbols, moves)
    ]
    with monkeypatch.context() as patch:
        patch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=quotes))
        snapshot = await cockpit_service._build_snapshot(
            constituents=[cockpit.CockpitConstituent(s, "Fixture", "Test", None) for s in symbols],
            universe="S&P/TSX Composite", universe_as_of="2026-12-23",
            universe_source=XIC_UNIVERSE_SOURCE, previous=None, refresh_after_seconds=90,
            quote_deadline_seconds=10,
        )
    cockpit_service._composite_cached = snapshot
    return snapshot


async def request(status=200, *, raw=False):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        r = await client.get(PATH)
    assert r.status_code == status
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    if status == 503:
        assert set(body) == {"detail"}
    assert "QA0" not in r.text and "constituents" not in body
    assert "score" not in body
    return body if raw or not body.get("day") else {**body, **body["day"]}


pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize(("move", "score"), [(1, 100), (-1, 0), (0, 50), (0.001, 50), (-0.001, 50)])
async def test_all(monkeypatch, move, score):
    await seed(monkeypatch, [move] * 206)
    data = await request()
    assert data["score"] == score and data["demo"] is False
    assert data["valid"] == data["requested"] == 206
    assert data["session"] == "2026-12-30" and not data["closed"]
    assert "XIC" in data["source"] and "Yahoo" in data["source"]


async def test_unweighted_same_session(monkeypatch):
    snap = await seed(monkeypatch, [0.00101] * 120 + [-0.00101] * 80 + [0.001] * 4)
    snap.breadth.advancers = 0
    result = await request()
    assert [result[k] for k in ("advancers", "decliners", "unchanged", "valid", "requested")] == [120, 80, 4, 204, 206]
    assert result["score"] == pytest.approx(100 * 122 / 204)


@pytest.mark.parametrize(("size", "present", "status"), [(206, 195, 503), (206, 196, 200),
                                                        (200, 189, 503), (200, 190, 200)])
async def test_exact_threshold(monkeypatch, size, present, status):
    await seed(monkeypatch, [1] * present, size)
    data = await request(status)
    if status == 200:
        assert data["score"] == 100 and data["valid"] == present


async def test_exclude_each_unusable_tile(monkeypatch):
    snap = await seed(monkeypatch, [-1] * 10 + [1] * 196)
    t = snap.constituents
    t[0].carried = t[0].fallback = snap.quality.fallback = True
    snap.coverage.carried, snap.coverage.valid = 1, 205
    t[1].fallback = True
    t[2].timestamp = NOW - timedelta(days=1)
    t[3].timestamp = NOW + timedelta(seconds=1)
    t[4].currency = "USD"
    t[5].change_percent = float("nan")
    t[6].price = float("inf")
    t[7].change = float("-inf")
    t[8].timestamp = NOW - timedelta(minutes=31)
    t[9].timestamp = NOW.replace(tzinfo=None)
    value = await request()
    assert value["valid"] == value["advancers"] == 196
    assert value["score"] == 100 and value["unchanged"] == 0
    t[10].price = 0
    await request(503)


@pytest.mark.parametrize("case", [
    "tsx60", "venture", "repli", "source", "ticker", "unknown", "duplicate", "roster_duplicate",
    "roster_expired", "mixed_demo", "fake_source", "missing", "cache_fallback", "future", "clock",
    "quality", "mixed_dates", "stale_quote", "wrong_count", "naive", "small",
])
async def test_no_substitution(monkeypatch, case):
    size = 60 if case == "small" else 206
    s = await seed(monkeypatch, [1] * size, size)
    t = s.constituents[0]
    if case in {"tsx60", "venture", "repli"}:
        s.universe = {"tsx60": "S&P/TSX 60", "venture": "TSX Venture", "repli": "S&P/TSX Composite — repli TSX 60"}[case]
    elif case == "source":
        s.universe_source += "?"
    elif case == "ticker":
        t.ticker = "QA0.V"
    elif case == "unknown":
        t.symbol, t.ticker = "ZZ", "ZZ.TO"
    elif case == "duplicate":
        s.constituents[1] = t
    elif case == "roster_duplicate":
        universe._cache[1][1] = universe._cache[1][0]
    elif case == "roster_expired":
        universe._cache = (42_000 - universe.cache_ttl_seconds, universe._cache[1])
    elif case == "mixed_demo":
        t.source = "demo-explicit"
    elif case == "fake_source":
        t.source = ""
    elif case == "missing":
        s.coverage = None
    elif case == "cache_fallback":
        s.quality.fallback = True
    elif case == "future":
        s.generated_at = NOW + timedelta(seconds=1)
    elif case == "clock":
        cockpit_service._composite_cached_at += 1
    elif case == "quality":
        s.quality.provenance = "demo"
    elif case in {"mixed_dates", "stale_quote"}:
        for row in s.constituents[:11]:
            row.timestamp -= timedelta(days=1) if case == "mixed_dates" else timedelta(minutes=30)
    elif case == "wrong_count":
        s.coverage.requested -= 1
    elif case == "naive":
        s.generated_at = NOW.replace(tzinfo=None)
    await request(503)


async def test_cold_demo_and_expiry(monkeypatch):
    await request(503)
    await seed(monkeypatch, [1] * 206)
    cockpit_service._composite_cached_at -= 89
    result = await request()
    assert datetime.fromisoformat(result["expires_at"]) == NOW + timedelta(seconds=1)
    cockpit_service._composite_cached_at -= 1
    await request(503)
    cockpit_service._composite_cached_at = 42_000
    Clock.current = NOW + timedelta(seconds=90)
    await request(503)
    monkeypatch.setattr(settings, "market_data_provider", "demo")
    demo = await request()
    assert demo["demo"] and demo["day"] is demo["four_weeks"] is None and "valid" not in demo


async def test_close_holiday_and_open(monkeypatch):
    # TSX early close, then Christmas, weekend and Boxing Day holiday.
    close = datetime(2026, 12, 24, 18, tzinfo=UTC)
    Clock.current = datetime(2026, 12, 29, 14, 29, 50, tzinfo=UTC)
    await seed(monkeypatch, [0] * 206, stamp=close)
    result = await request()
    assert result["closed"] and result["session"] == "2026-12-24"
    assert datetime.fromisoformat(result["expires_at"]) == Clock.current + timedelta(seconds=10)
    Clock.current += timedelta(seconds=10)
    await request(503)
    Clock.current = datetime(2028, 1, 2, 15, tzinfo=UTC)
    await seed(monkeypatch, [1] * 206)
    await request(503)


@pytest.mark.parametrize("env,flag", [
    ("test", False), ("preview", True), ("development", True), ("staging", True),
    ("production", True), ("production", False), ("", True),
])
async def test_lock_precedes_cache_and_ignores_request(monkeypatch, env, flag):
    assert type(settings).model_fields["local_participation_review"].default is False
    await seed(monkeypatch, [1] * 206)
    monkeypatch.setattr(settings, "app_env", env)
    monkeypatch.setattr(settings, "local_participation_review", flag)
    for obj, key in ((cockpit_service, "peek_composite"), (universe, "peek_tickers")):
        monkeypatch.setattr(obj, key, Mock(side_effect=AssertionError))
    assert await request(raw=True) == {"disabled": True}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        r = await client.get(PATH + "?local_participation_review=true", headers={"X-App-Env": "test"})
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    assert r.json() == {"disabled": True}


@pytest.mark.parametrize("as_of", ["2026-12-22", "2026-12-31", "bad"])
async def test_conflicting_roster_date(monkeypatch, as_of):
    snapshot = await seed(monkeypatch, [1] * 206)
    universe.as_of = as_of
    if as_of != "2026-12-22":
        snapshot.universe_as_of = as_of
    await request(503)


def history(prices):
    dates = participation.completed_closes(NOW)
    return {
        f"QA{i}": participation.ReviewSeries(
            ticker=f"QA{i}.TO", currency="CAD",
            closes=tuple(zip(dates, [100] * 20 + [price])), confirmed_at=NOW,
            verified_actions=True, complete=True, basis="adjusted-close",
        )
        for i, price in enumerate(prices)
    }


async def test_twenty_sessions_without_certified_history_never_shows_day_as_month(monkeypatch):
    await seed(monkeypatch, [1] * 206)
    raw = await request(raw=True)
    assert raw["day"]["score"] == 100 and not raw["day"]["closed"]
    period = raw["four_weeks"]
    assert period["score"] is None and period["valid"] == 0 and period["requested"] == 206
    assert period["advancers"] is period["unchanged"] is period["decliners"] is None
    assert (period["start"], period["session"]) == ("2026-11-27", "2026-12-29")
    assert period["closed"]
    dates = participation.completed_closes(NOW)
    assert len(set(dates)) == len(dates) == 21
    assert dates[-2] == datetime(2026, 12, 24, 18, tzinfo=UTC)
    assert dates[-1] == datetime(2026, 12, 29, 21, tzinfo=UTC)
    assert participation.completed_closes(NOW.replace(hour=21))[-1] == NOW.replace(hour=21)
    assert participation.completed_closes(NOW.replace(year=2028)) == ()


async def test_independent_windows_on_the_same_roster_fixtures_only(monkeypatch):
    await seed(monkeypatch, [-1] * 206)
    calculate = participation.four_weeks

    def synthetic(expected, now, fixtures):
        assert fixtures == {}
        return calculate(expected, now, history([101] * 120 + [98] * 80 + [100] * 4))

    monkeypatch.setattr(participation, "four_weeks", synthetic)
    raw = await request(raw=True)
    month = raw["four_weeks"]
    assert raw["day"]["score"] == 0 and month["score"] == pytest.approx(12200 / 204)
    assert [month[k] for k in ("advancers", "decliners", "unchanged", "valid", "requested")] == [120, 80, 4, 204, 206]


@pytest.mark.parametrize("end,score", [
    (102, 100), (97, 0), (100, 50), (100.001, 50), (99.999, 50), (99.99899, 0), (100.00101, 100),
])
async def test_adjusted_threshold(end, score):
    roster = {f"QA{i}" for i in range(200)}
    data = history([end] * 190)
    assert participation.four_weeks(roster, NOW, data).score == score
    del data["QA0"]
    reading = participation.four_weeks(roster, NOW, data)
    assert reading.valid == 189 and reading.score is None


@pytest.mark.parametrize("case", [
    "gap", "wrong_ticker", "other_venue", "currency", "duplicate", "out_of_order", "intraday", "holiday",
    "open", "missing", "zero", "nan", "split", "raw", "future", "premature", "fallback", "unknown",
])
async def test_reject_non_comparable_endpoints_and_interior(monkeypatch, case):
    roster = {f"QA{i}" for i in range(200)}
    data = history([103] * 190)
    first = data["QA0"]
    rows = list(first.closes)
    changes = {
        "wrong_ticker": dict(ticker="QA1.TO"), "other_venue": dict(ticker="QA0.V"),
        "currency": dict(currency="USD"), "raw": dict(basis="raw-close"),
        "future": dict(confirmed_at=NOW + timedelta(seconds=1)),
        "premature": dict(confirmed_at=rows[-1][0] - timedelta(seconds=1)),
        "fallback": dict(fallback=True), "open": dict(complete=False),
    }
    if case == "gap":
        del rows[7]
    elif case == "duplicate":
        rows[10] = rows[9]
    elif case == "out_of_order":
        rows[8], rows[9] = rows[9], rows[8]
    elif case == "intraday":
        rows[-1] = (NOW, 110)
    elif case == "holiday":
        rows[-1] = (NOW.replace(day=28, hour=21), 110)
    elif case == "missing":
        del rows[0]
    elif case in ("zero", "nan"):
        rows[9] = (rows[9][0], 0 if case == "zero" else float("nan"))
    elif case == "split":
        rows[-1] = (rows[-1][0], 50)
        changes[case] = dict(verified_actions=False)
    if case == "unknown":
        data["EXTRA"] = data.pop("QA0")
    else:
        data["QA0"] = replace(first, closes=tuple(rows), **changes.get(case, {}))
    reading = participation.four_weeks(roster, NOW, data)
    assert reading.valid == 189 and reading.score is None


async def test_twenty_completed_sessions_across_the_year_end_holidays():
    def window(end):
        closes = participation.completed_closes(end)
        return closes[0], closes[-1], len(set(closes)), len(closes)

    dec30 = datetime(2026, 12, 30, 21, tzinfo=UTC)
    dec31 = datetime(2026, 12, 31, 21, tzinfo=UTC)
    jan04 = datetime(2027, 1, 4, 21, tzinfo=UTC)
    assert window(dec30) == (datetime(2026, 11, 30, 21, tzinfo=UTC), dec30, 21, 21)
    assert window(dec31) == (datetime(2026, 12, 1, 21, tzinfo=UTC), dec31, 21, 21)
    assert window(jan04) == (datetime(2026, 12, 2, 21, tzinfo=UTC), jan04, 21, 21)
