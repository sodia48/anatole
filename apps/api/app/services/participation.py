"""Descriptive, equal-count participation of the basket followed by Anatole only."""
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from math import isfinite
from typing import Literal

from pydantic import BaseModel

from app.core.config import settings
from app.services.cockpit import _canonical_symbol, cockpit_service
from app.services.equity_sessions import equity_window
from app.services.market_data import market_data_service
from app.services.tsx_composite_universe import XIC_UNIVERSE_SOURCE, tsx_composite_universe_service

MIN_COVERAGE = 95  # Operational publication rule, not a calibrated confidence level.
FLAT_PCT = 0.001  # Same unrounded change_percent convention as Cockpit.


class Disabled(BaseModel):
    disabled: Literal[True] = True


class Window(BaseModel):
    start: date | None = None
    session: date
    closed: bool
    valid: int
    requested: int
    score: float | None = None
    advancers: int | None = None
    decliners: int | None = None
    unchanged: int | None = None


class Participation(BaseModel):
    generated_at: datetime
    expires_at: datetime
    refresh_after_seconds: int = 30
    demo: bool = False
    four_weeks: Window | None = None
    day: Window | None = None
    source: str


def _window(requested, changes, session, closed, start=None) -> Window:
    valid = len(changes)
    result = Window(start=start, session=session, closed=closed, valid=valid, requested=requested)
    if valid * 100 >= MIN_COVERAGE * requested and valid:
        up = sum(v > FLAT_PCT for v in changes)
        down = sum(v < -FLAT_PCT for v in changes)
        flat = valid - up - down
        result.advancers, result.decliners, result.unchanged = up, down, flat
        result.score = 100 * (up + 0.5 * flat) / valid
    return result


def completed_closes(now: datetime) -> tuple[datetime, ...]:
    """Return 21 exact TSX boundaries, skipping today's still-open session."""
    ends = []
    cursor = now
    for _ in range(22):
        state, start, end = equity_window("TSX", cursor)
        if start is None or end is None:
            break
        if state == "closed" and end <= now:
            ends.append(end)
            if len(ends) == 21:
                return tuple(reversed(ends))
        cursor = start - timedelta(seconds=1)
    return ()


@dataclass(frozen=True)
class ReviewSeries:
    """Synthetic input contract only. Never infer corporate-action coverage from OHLCV."""
    ticker: str
    currency: str
    # Pairs of scheduled close instant and price on a common adjusted basis.
    closes: tuple[tuple[datetime, float], ...]
    confirmed_at: datetime
    verified_actions: bool
    complete: bool
    basis: str
    fallback: bool = False


def four_weeks(expected: set[str], now: datetime, fixtures: dict[str, ReviewSeries]) -> Window | None:
    ends = completed_closes(now)
    if not ends:
        return None
    changes = []
    for key in expected:
        series = fixtures.get(key)
        if (series is None or series.ticker != key.replace(".", "-") + ".TO"
                or series.currency != "CAD" or series.basis != "adjusted-close" or series.fallback
                or series.verified_actions is not True or series.complete is not True
                or series.confirmed_at.tzinfo is None or not ends[-1] <= series.confirmed_at <= now
                or tuple(t for t, _ in series.closes) != ends
                or not all(type(v) in (int, float) and isfinite(v) and v > 0 for _, v in series.closes)):
            continue
        first, last = series.closes[0][1], series.closes[-1][1]
        # Classify without rounding even exactly at +/- 0.001 percent.
        begin, finish = Decimal(str(first)), Decimal(str(last))
        delta = (finish - begin) * 100_000
        changes.append(1 if delta > begin else -1 if delta < -begin else 0)
    return _window(len(expected), changes, ends[-1].date(), True, ends[0].date())


def participation() -> Participation | Disabled | None:
    # No request-controlled override or privileged production mode. Check before
    # touching either cache, demo state or the clock. A new release is required
    # before a real history source or a public derived-data right can be enabled.
    if settings.app_env != "test" or settings.local_participation_review is not True:
        return Disabled()
    now = datetime.now(UTC)
    if market_data_service.demo_mode:
        return Participation(demo=True, source="demo", generated_at=now, expires_at=now + timedelta(seconds=30))
    cached = cockpit_service.peek_composite()
    roster = tsx_composite_universe_service.peek_tickers()
    if not cached or not roster:
        return None
    snapshot, ttl = cached
    tickers, roster_ttl = roster
    # Cockpit can substitute today's build date when XIC has no as-of date.
    # Compare first-party dates only when available; never infer historical membership.
    roster_date = tsx_composite_universe_service.as_of
    if roster_date:
        try:
            if roster_date != snapshot.universe_as_of or date.fromisoformat(roster_date) > now.date():
                return None
        except ValueError:
            return None
    expected = {_canonical_symbol(ticker) for ticker in tickers}
    c = snapshot.coverage
    q = snapshot.quality
    generated = snapshot.generated_at
    if (
        snapshot.universe != "S&P/TSX Composite" or snapshot.universe_source != XIC_UNIVERSE_SOURCE
        or not c or not q or q.provenance != "provider" or q.currency != "CAD"
        or q.availability != "available" or generated.tzinfo is None or q.checked_at.tzinfo is None
        or not generated <= q.checked_at <= now
        or len(expected) < 150 or "" in expected or len(expected) != len(tickers)
        or c.requested != len(expected) or c.missing != c.requested - len(snapshot.constituents)
        or c.carried != sum(t.carried for t in snapshot.constituents)
        or c.valid + c.carried != len(snapshot.constituents)
        or (q.fallback and not c.carried)
    ):
        return None

    state, start, end = equity_window("TSX", now)
    if not start or not end or not start <= generated:
        return None
    expires = min(generated + timedelta(seconds=cockpit_service.composite_cache_ttl_seconds),
                  now + timedelta(seconds=min(ttl, roster_ttl)))
    if expires <= now:
        return None
    # Do not retain a reading across an open, a close or the end of calendar coverage.
    if state == "open":
        expires = min(expires, end)
    else:
        next_state, next_start, _ = equity_window("TSX", expires)
        if next_state == "unknown":
            return None
        if next_state == "open" and next_start:
            expires = min(expires, next_start)

    changes = []
    seen: set[str] = set()
    for tile in snapshot.constituents:
        key = _canonical_symbol(tile.symbol)
        if (key in seen or key not in expected or tile.source != "yahoo-public-session"
                or not tile.ticker.endswith(".TO") or _canonical_symbol(tile.ticker) != key):
            return None
        seen.add(key)
        if tile.carried or tile.fallback:
            continue
        if (tile.currency != "CAD" or tile.price <= 0
                or not all(isfinite(v) for v in (tile.price, tile.change, tile.change_percent))):
            continue
        stamp = tile.timestamp
        if stamp.tzinfo is None or not start <= stamp <= min(end, q.checked_at):
            continue
        # Same 30-minute observation guard as market_observation. While closed
        # measure from the actual session end (including early closes).
        deadline = stamp + timedelta(minutes=30)
        if state == "open":
            if deadline <= now:
                continue
            expires = min(expires, deadline)
        elif deadline < end:
            continue
        changes.append(tile.change_percent)

    day = _window(c.requested, changes, start.date(), state == "closed")
    # Neither the chart close nor an empty list of events certifies comparability.
    # No history reader, ingestion or HTTP fixture parameter. Fail closed on 20D.
    period = four_weeks(expected, now, {})
    if day.score is None and (period is None or period.score is None):
        return None
    return Participation(
        day=day, four_weeks=period, generated_at=generated, expires_at=expires,
        source="Cockpit Anatole · BlackRock XIC holdings · Yahoo (delayed)",
    )
