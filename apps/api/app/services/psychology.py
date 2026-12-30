from __future__ import annotations

import asyncio
import logging
import math
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from enum import StrEnum
from statistics import pstdev
from time import monotonic

from app.schemas.discovery import PsychologyComponent, PsychologySnapshot
from app.schemas.market import CockpitSnapshot
from app.schemas.stocks import Candle
from app.services.cockpit import cockpit_service
from app.services.equity_sessions import EASTERN, equity_window
from app.services.market_data import NativeBars, market_data_service
from app.services.observations import market_observation
from app.services.tsx60 import TSX60

logger = logging.getLogger(__name__)

_INDEX = "^GSPTSE"
_TREND = {"Haussière": 82.0, "Mixte": 52.0, "Baissière": 24.0}


class _Reason(StrEnum):
    INDEX_INPUT = "index_input"
    INDEX_IDENTITY = "index_identity"
    INDEX_PROVENANCE = "index_provenance"
    INDEX_SESSION = "index_session"
    INDEX_FALLBACK = "index_fallback"
    HISTORY_SHORT = "history_short"
    HISTORY_GAP = "history_gap"
    HISTORY_INVALID = "history_invalid"
    BREADTH_INPUT = "breadth_input"
    BREADTH_IDENTITY = "breadth_identity"
    BREADTH_PROVENANCE = "breadth_provenance"
    BREADTH_SESSION = "breadth_session"
    BREADTH_COVERAGE = "breadth_coverage"
    BREADTH_FALLBACK = "breadth_fallback"
    MODE = "mode"
    COMPONENTS = "components"
    INTERNAL = "internal"


class _Rejected(RuntimeError):
    def __init__(self, reason: _Reason, message: str):
        super().__init__(message)
        self.reason = reason


def _windows(checked: datetime) -> tuple[datetime, date]:
    """Last completed Composite session and TSX 60 breadth session, in Toronto."""
    state, start, end = equity_window("TSX", checked)
    if start is None or end is None:
        raise _Rejected(_Reason.INDEX_SESSION, "Unknown TSX session")
    if state == "open":
        _, _, end = equity_window("TSX", start - timedelta(seconds=1))
        if end is None:
            raise _Rejected(_Reason.INDEX_SESSION, "Unknown TSX previous close")
    return end, start.date()


def _closed_bars(
    bars: list[Candle], checked: datetime, end: datetime, breadth_day: date,
) -> list[Candle]:
    if not isinstance(bars, NativeBars):
        raise _Rejected(_Reason.INDEX_PROVENANCE, "Missing native Composite history")
    meta = bars.meta
    # Report the first failed field only. Never log provider values or arbitrary keys.
    for field, expected in (
        ("symbol", _INDEX), ("instrumentType", "INDEX"), ("dataGranularity", "1d"),
        ("currency", "CAD"), ("exchangeTimezoneName", "America/Toronto"),
        ("exchangeName", None),
    ):
        value = meta.get(field)
        if field == "exchangeName":
            if str(value).strip().upper() in {"TOR", "TSX", "TORONTO STOCK EXCHANGE"}:
                continue
        elif value == expected:
            continue
        logger.warning(
            "psychology_index_identity field=%s state=%s",
            field, "missing" if value is None else "mismatch",
        )
        raise _Rejected(_Reason.INDEX_IDENTITY, "Unverified Composite identity")
    # Neither a daily bucket timestamp nor retrieval after the bell is sufficient
    # alone. A delayed feed must itself have advanced at least through the close.
    if not isinstance(bars.retrieved_at, (int, float)) or not math.isfinite(bars.retrieved_at):
        raise _Rejected(_Reason.INDEX_PROVENANCE, "Missing Composite retrieval time")
    if (not isinstance(bars.market_time, (int, float))
            or not end.timestamp() <= bars.market_time <= bars.retrieved_at <= checked.timestamp()):
        raise _Rejected(_Reason.INDEX_SESSION, "Composite close not yet observed")

    closed = []
    previous = None
    for bar in bars:
        # Check fallback before discarding any still-open daily candle. The
        # native reader marks just the final row when the entire batch is stale.
        day = datetime.fromtimestamp(bar.time, EASTERN).date()
        if bar.fallback:
            raise _Rejected(_Reason.INDEX_FALLBACK, "Fallback Composite series")
        if not math.isfinite(bar.close) or bar.close <= 0:
            raise _Rejected(_Reason.HISTORY_INVALID, "Invalid Composite series")
        if ((previous is not None and day <= previous)
                or bar.time > bars.retrieved_at or day > breadth_day or day.weekday() >= 5):
            raise _Rejected(_Reason.INDEX_SESSION, "Invalid Composite session")
        previous = day
        if day <= end.date():
            closed.append(bar)
        elif day != breadth_day:
            raise _Rejected(_Reason.INDEX_SESSION, "Unexpected Composite session")
    if len(closed) < 51:
        raise _Rejected(_Reason.HISTORY_SHORT, "Insufficient Composite history")
    # Validate the return windows and, when used, the 200-session trend.
    # The exchange calendar is bounded. Never infer prior-year sessions.
    expected = end
    window = 200 if len(closed) >= 200 else 51
    for bar in reversed(closed[-window:]):
        stamp = datetime.fromtimestamp(bar.time, EASTERN)
        if (expected is None or stamp.date() != expected.date()
                or not expected.replace(hour=9, minute=30) <= stamp <= expected):
            raise _Rejected(_Reason.HISTORY_GAP, "Missing Composite session")
        _, _, expected = equity_window("TSX", expected.replace(hour=9, minute=0))
    return closed


def _check_breadth(cockpit: CockpitSnapshot, checked: datetime, day: date) -> None:
    coverage, quality = cockpit.coverage, cockpit.quality
    if (not coverage or coverage.requested <= 0 or coverage.valid != coverage.requested
            or coverage.missing or coverage.carried):
        raise _Rejected(_Reason.BREADTH_COVERAGE, "Incomplete TSX 60 coverage")
    if quality and quality.fallback:
        raise _Rejected(_Reason.BREADTH_FALLBACK, "Fallback TSX 60 snapshot")
    if (not quality or quality.availability != "available"
            or quality.provenance not in {"provider", "official"} or quality.currency != "CAD"):
        raise _Rejected(_Reason.BREADTH_PROVENANCE, "Unverified TSX 60 source")
    if (quality.reason or quality.freshness not in {"fresh", "delayed"} or quality.session == "unknown"
            or not quality.as_of or quality.as_of.tzinfo is None or quality.checked_at.tzinfo is None
            or not quality.as_of <= quality.checked_at <= checked
            or coverage.first_session != day.isoformat() or coverage.last_session != day.isoformat()):
        raise _Rejected(_Reason.BREADTH_SESSION, "Stale or inconsistent TSX 60 session")
    tiles = cockpit.constituents
    if (len(tiles) != coverage.requested or len(tiles) != len(TSX60)
            or {t.symbol for t in tiles} != {entry.symbol for entry in TSX60}
            or not cockpit.universe_source.strip() or cockpit.universe != "S&P/TSX 60"):
        raise _Rejected(_Reason.BREADTH_IDENTITY, "Unverified TSX 60 universe")
    for tile in tiles:
        if tile.carried or tile.fallback:
            raise _Rejected(_Reason.BREADTH_FALLBACK, "Carried TSX 60 observation")
        if tile.currency != "CAD" or not tile.source.strip() or tile.source.lower().startswith("demo"):
            raise _Rejected(_Reason.BREADTH_PROVENANCE, "Unverified TSX 60 observation")
        if not math.isfinite(tile.change_percent):
            raise _Rejected(_Reason.COMPONENTS, "Invalid TSX 60 change")
        if (tile.timestamp.tzinfo is None
                or tile.timestamp > quality.checked_at
                or tile.timestamp.astimezone(EASTERN).date() != day
                or market_observation(
                    tile.timestamp, checked, exchange="TSX", delayed=tile.delayed,
                    demo=False, fallback=False, currency="CAD",
                ).freshness not in {"fresh", "delayed"}):
            raise _Rejected(_Reason.BREADTH_SESSION, "Invalid TSX 60 observation")
    if quality.as_of != min(t.timestamp for t in tiles):
        raise _Rejected(_Reason.BREADTH_SESSION, "Inconsistent TSX 60 observation time")


def _check_components(cockpit: CockpitSnapshot) -> None:
    breadth = cockpit.breadth
    moving = breadth.advancers + breadth.decliners
    if (min(breadth.advancers, breadth.decliners, breadth.unchanged) < 0 or moving <= 0
            or moving + breadth.unchanged != len(cockpit.constituents)
            or breadth.advance_ratio != round(breadth.advancers / moving * 100, 2)
            or not cockpit.sectors
            or len(cockpit.sectors) != len({s.sector for s in cockpit.sectors})
            or any(not s.sector.strip() or s.carried or not math.isfinite(s.change_percent)
                   for s in cockpit.sectors)
            or {s.sector for s in cockpit.sectors} != {t.sector for t in cockpit.constituents}):
        raise _Rejected(_Reason.COMPONENTS, "Invalid TSX 60 breadth or sectors")


def _clamp(value: float) -> float:
    return max(0.0, min(100.0, value))


def _change(closes: list[float], sessions: int) -> float:
    return (closes[-1] / closes[-sessions - 1] - 1) * 100


def _label(score: float) -> str:
    if score < 20:
        return "Peur extrême"
    if score < 40:
        return "Peur"
    if score < 60:
        return "Neutre"
    if score < 80:
        return "Confiance"
    return "Confiance extrême"


class PsychologyService:
    """Psychologie de marché non bloquante avec last-good + single-flight."""

    cache_ttl_seconds = 45.0
    stale_ttl_seconds = 1_800.0
    cold_wait_seconds = 4.0

    def __init__(self) -> None:
        self._cached: PsychologySnapshot | None = None
        self._cached_at = 0.0
        self._cached_demo = market_data_service.demo_mode
        self._lock = asyncio.Lock()
        self._refresh_task: asyncio.Task[PsychologySnapshot] | None = None
        self._rejections: Counter[_Reason] = Counter()
        self._refresh_failed = False

    def _fresh(self, now: float) -> bool:
        snapshot = self._cached
        if not snapshot or not self._usable_stale(now) or now - self._cached_at >= self.cache_ttl_seconds:
            return False
        if snapshot.index_session is not None:
            # Even the short cache can overlap an open or close.
            try:
                end, day = _windows(datetime.now(UTC))
            except RuntimeError:
                return False
            return snapshot.index_session == end.date() and snapshot.breadth_session == day
        return True

    def _usable_stale(self, now: float) -> bool:
        return (
            self._cached is not None
            and self._cached_demo == market_data_service.demo_mode
            and 0 <= now - self._cached_at < self.stale_ttl_seconds
            and 0 <= (datetime.now(UTC) - self._cached.generated_at).total_seconds() < self.stale_ttl_seconds
        )

    def _observe_refresh(self, task: asyncio.Task[PsychologySnapshot]) -> None:
        try:
            task.result()
        except asyncio.CancelledError:
            return
        except Exception as error:  # noqa: BLE001
            self._refresh_failed = True
            # One first-failure reason per shared refresh, never per HTTP waiter.
            # The counters are process-local. No upstream payload or free-form text.
            reason = error.reason if isinstance(error, _Rejected) else _Reason.INTERNAL
            self._rejections[reason] += 1
            logger.warning("psychology_refresh_rejected reason=%s total=%d", reason, self._rejections[reason])
        else:
            self._refresh_failed = False

    def ensure_refresh(self) -> asyncio.Task[PsychologySnapshot]:
        task = self._refresh_task
        if task is None or task.done():
            task = asyncio.create_task(self._refresh())
            task.add_done_callback(self._observe_refresh)
            self._refresh_task = task
        return task

    async def _refresh(self) -> PsychologySnapshot:
        async with self._lock:
            now = monotonic()
            if self._fresh(now):
                assert self._cached is not None
                return self._cached

            demo = market_data_service.demo_mode
            cockpit, batch = await asyncio.gather(
                cockpit_service.get_tsx60(wait_for_refresh=True),
                market_data_service.get_history_many_strict(
                    [_INDEX], range_="1y", interval="1d", exact_symbols=True,
                ),
                return_exceptions=True,
            )
            if demo != market_data_service.demo_mode:
                raise _Rejected(_Reason.MODE, "Psychology mode changed")
            if isinstance(cockpit, BaseException):
                raise _Rejected(_Reason.BREADTH_INPUT, "TSX 60 input unavailable")
            if isinstance(batch, BaseException) or _INDEX not in batch:
                raise _Rejected(_Reason.INDEX_INPUT, "Composite input unavailable")
            checked = datetime.now(UTC)
            history = batch[_INDEX]
            index_day = breadth_day = None
            if demo:
                if (not cockpit.quality or cockpit.quality.provenance != "demo"
                        or any(t.source != "demo-explicit" for t in cockpit.constituents)):
                    raise _Rejected(_Reason.MODE, "Mixed demo and provider data")
                # Demo candles are synthetic calendar samples, not TSX sessions.
                history = [c for c in history if c.time <= checked.timestamp()]
                if len(history) < 51 or any(not math.isfinite(c.close) or c.close <= 0 for c in history):
                    raise _Rejected(_Reason.HISTORY_INVALID, "Invalid demo history")
            else:
                end, breadth_day = _windows(checked)
                index_day = end.date()
                history = _closed_bars(history, checked, end, breadth_day)
                _check_breadth(cockpit, checked, breadth_day)
            _check_components(cockpit)
            technicals = market_data_service.calculate_technicals(history)
            if technicals.trend not in _TREND:
                raise _Rejected(_Reason.COMPONENTS, "Unknown Composite trend")

            closes = [item.close for item in history]
            returns = [
                closes[index] / closes[index - 1] - 1
                for index in range(len(closes) - 20, len(closes))
            ]
            volatility_20d = pstdev(returns) * math.sqrt(252) * 100
            change_20d = _change(closes, 20)
            change_50d = _change(closes, 50)
            if not all(math.isfinite(v) for v in (volatility_20d, change_20d, change_50d)):
                raise _Rejected(_Reason.COMPONENTS, "Invalid Composite returns")

            breadth_score = _clamp(cockpit.breadth.advance_ratio)
            momentum_score = _clamp(
                50 + change_20d * 3.0 + change_50d * 1.25
            )
            volatility_score = _clamp(
                100 - max(volatility_20d - 8, 0) * 3.2
            )
            trend_score = _TREND[technicals.trend]
            sector_positive = sum(
                sector.change_percent > 0
                for sector in cockpit.sectors
            )
            leadership_score = _clamp(
                sector_positive / len(cockpit.sectors) * 100
            )

            score = round(
                breadth_score * 0.28
                + momentum_score * 0.28
                + volatility_score * 0.18
                + trend_score * 0.16
                + leadership_score * 0.10,
                1,
            )
            components = [
                PsychologyComponent(
                    key="breadth",
                    label="Largeur du marché",
                    score=round(breadth_score, 1),
                    description=(
                        f"{cockpit.breadth.advancers} hausses contre "
                        f"{cockpit.breadth.decliners} baisses dans le TSX 60."
                    ),
                ),
                PsychologyComponent(
                    key="momentum",
                    label="Momentum de l’indice",
                    score=round(momentum_score, 1),
                    description=(
                        f"Variation sur 20 séances : {change_20d:+.2f} %; "
                        f"sur 50 séances : {change_50d:+.2f} %."
                    ),
                ),
                PsychologyComponent(
                    key="volatility",
                    label="Volatilité",
                    score=round(volatility_score, 1),
                    description=(
                        "Volatilité annualisée sur 20 séances : "
                        f"{volatility_20d:.1f} %."
                    ),
                ),
                PsychologyComponent(
                    key="trend",
                    label="Tendance",
                    score=round(trend_score, 1),
                    description=(
                        "Lecture technique du S&P/TSX Composite : "
                        f"{technicals.trend.lower()}."
                    ),
                ),
                PsychologyComponent(
                    key="leadership",
                    label="Leadership sectoriel",
                    score=round(leadership_score, 1),
                    description=(
                        f"{sector_positive} secteurs sur "
                        f"{len(cockpit.sectors)} progressent."
                    ),
                ),
            ]
            snapshot = PsychologySnapshot(
                score=score,
                label=_label(score),
                change_20d=round(change_20d, 2),
                change_50d=round(change_50d, 2),
                volatility_20d=round(volatility_20d, 2),
                advance_ratio=round(cockpit.breadth.advance_ratio, 2),
                components=components,
                generated_at=checked,
                refresh_after_seconds=45,
                source="DEMO" if demo else "S&P/TSX Composite + largeur du TSX 60",
                index_session=index_day,
                breadth_session=breadth_day,
            )
            self._cached = snapshot
            self._cached_at = monotonic()
            self._cached_demo = demo
            return snapshot

    async def get_snapshot(self) -> PsychologySnapshot:
        now = monotonic()
        if self._fresh(now):
            assert self._cached is not None
            return self._cached

        task = self.ensure_refresh()

        # Une dernière donnée valide ne doit jamais bloquer Aujourd'hui.
        if self._usable_stale(now):
            assert self._cached is not None
            return self._cached.model_copy(update={
                "stale": True,
                "stale_reason": "unavailable" if self._refresh_failed else "refreshing",
            })

        try:
            return await asyncio.wait_for(
                asyncio.shield(task),
                timeout=self.cold_wait_seconds,
            )
        except TimeoutError as error:
            # Le refresh continue en arrière-plan grâce à shield().
            raise RuntimeError(
                "Psychologie du marché en cours de synchronisation."
            ) from error
        except Exception as error:
            raise RuntimeError("Psychology unavailable") from error


psychology_service = PsychologyService()
