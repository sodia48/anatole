from __future__ import annotations

import asyncio
import logging
from math import fsum, isfinite
from zoneinfo import ZoneInfo
from dataclasses import dataclass
from datetime import UTC, datetime
from time import monotonic

from app.schemas.market import (
    BasketCoverage,
    CockpitSnapshot,
    MarketBreadth,
    MarketTile,
    SectorSnapshot,
)
from app.services.market_data import market_data_service
from app.services.session_quotes import QuoteTrace, quote_trace
from app.services.observations import market_observation, usable_cad
from app.services.tsx60 import (
    TSX60,
    TSX60_AS_OF,
    TSX60_SOURCE,
)
from app.services.tsx_composite_universe import (
    XIC_UNIVERSE_SOURCE,
    tsx_composite_universe_service,
)
from app.services.tsx_venture_universe import (
    TSXV_UNIVERSE_SOURCE,
    tsx_venture_universe_service,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CockpitConstituent:
    symbol: str
    name: str
    sector: str
    weight: float | None


def _canonical_symbol(value: str) -> str:
    return (
        value.strip()
        .upper()
        .removesuffix(".TO")
        .replace("-", ".")
    )


def _fallback(snapshot: CockpitSnapshot) -> CockpitSnapshot:
    if not snapshot.quality:
        return snapshot
    quality = snapshot.quality.model_copy(update={"fallback": True, "reason": "cache_fallback"})
    return snapshot.model_copy(update={"quality": quality})


class CockpitService:
    cache_ttl_seconds = 15.0
    composite_cache_ttl_seconds = 90.0
    tsx60_quote_deadline_seconds = 6.0
    composite_quote_deadline_seconds = 10.0
    venture_cache_ttl_seconds = 180.0
    venture_quote_deadline_seconds = 12.0

    def __init__(self) -> None:
        # Ces deux attributs restent les caches TSX 60 historiques afin de
        # préserver la compatibilité avec Qualité des données et les tests.
        self._cached: CockpitSnapshot | None = None
        self._cached_at = 0.0
        self._lock = asyncio.Lock()
        self._tsx60_refresh_task: asyncio.Task[CockpitSnapshot] | None = None

        self._composite_cached: CockpitSnapshot | None = None
        self._composite_cached_at = 0.0
        self._composite_lock = asyncio.Lock()
        self._composite_refresh_task: asyncio.Task[CockpitSnapshot] | None = (
            None
        )

        self._venture_cached: CockpitSnapshot | None = None
        self._venture_cached_at = 0.0
        self._venture_lock = asyncio.Lock()
        self._venture_refresh_task: asyncio.Task[CockpitSnapshot] | None = None

    @staticmethod
    def _tsx60_constituents() -> list[CockpitConstituent]:
        return [
            CockpitConstituent(
                symbol=item.symbol,
                name=item.name,
                sector=item.sector,
                weight=item.weight,
            )
            for item in TSX60
        ]

    async def _composite_constituents(self) -> list[CockpitConstituent]:
        entries = await tsx_composite_universe_service.get_constituents()

        return [
            CockpitConstituent(
                symbol=entry.ticker,
                name=entry.name,
                sector=entry.sector or "Other",
                weight=entry.weight,
            )
            for entry in entries
        ]

    async def _venture_constituents(self) -> list[CockpitConstituent]:
        entries = await tsx_venture_universe_service.get_constituents()
        return [
            CockpitConstituent(
                symbol=entry.ticker,
                name=entry.name,
                sector=entry.sector or "Other",
                weight=entry.weight,
            )
            for entry in entries
        ]

    @staticmethod
    def _previous_tiles(
        snapshot: CockpitSnapshot | None,
    ) -> dict[str, MarketTile]:
        if snapshot is None:
            return {}
        return {
            _canonical_symbol(tile.symbol): tile
            for tile in snapshot.constituents
        }

    async def _build_snapshot(
        self,
        *,
        constituents: list[CockpitConstituent],
        universe: str,
        universe_as_of: str,
        universe_source: str,
        previous: CockpitSnapshot | None,
        refresh_after_seconds: int,
        quote_deadline_seconds: float,
    ) -> CockpitSnapshot:
        generated_at = datetime.now(UTC)
        unique: dict[str, CockpitConstituent] = {}
        for item in constituents:
            unique.setdefault(_canonical_symbol(item.symbol), item)

        trace = QuoteTrace()
        token = quote_trace.set(trace)
        try:
            quotes = await market_data_service.get_quotes(
                [i.symbol for i in unique.values()],
                deadline_seconds=quote_deadline_seconds,
            )
        finally:
            quote_trace.reset(token)
        quote_by_symbol = {
            _canonical_symbol(q.symbol): q for q in quotes
            if all(v is not None and isfinite(v) for v in (q.price, q.change, q.change_percent))
            and q.price > 0 and q.timestamp is not None and usable_cad(q)
        }
        def basis(weight: float | None):
            if weight is None or not isfinite(weight) or weight < 0:
                return 0.0, "unknown"
            return weight, "zero" if weight == 0 else "reported"

        previous_tiles = self._previous_tiles(previous)
        tiles: list[MarketTile] = []

        for key, item in unique.items():
            weight, status = basis(item.weight)
            quote = quote_by_symbol.get(key)

            if quote is not None:
                carried_quote = quote.symbol in trace.carried or bool(quote.quality and quote.quality.fallback)
                tiles.append(
                    MarketTile(
                        ticker=quote.ticker,
                        symbol=item.symbol,
                        name=item.name,
                        sector=item.sector,
                        weight=weight, weight_status=status,
                        carried=carried_quote,
                        price=quote.price,
                        currency=quote.currency,
                        change=quote.change,
                        change_percent=quote.change_percent,
                        volume=quote.volume,
                        timestamp=quote.timestamp,
                        source=quote.source,
                        delayed=quote.delayed,
                        fallback=carried_quote,
                    )
                )
                continue

            previous_tile = previous_tiles.get(key)
            if previous_tile is not None:
                tiles.append(
                    previous_tile.model_copy(
                        update={
                            "fallback": True,
                            "name": item.name,
                            "sector": item.sector,
                            "weight": weight, "weight_status": status, "carried": True,
                        }
                    )
                )
                continue

        if not tiles:
            raise RuntimeError("No market quotes completed before deadline")

        # Only a positive, published weight participates. Preserve the legacy
        # numeric field for an entirely unweighted universe, mark it explicitly
        # as a simple mean and withhold all weighted contributions in that case.
        priced_tiles = tiles
        total_weight = fsum(t.weight for t in tiles)
        zone = ZoneInfo("America/Toronto")

        def session(tile):
            return tile.timestamp.astimezone(zone).date().isoformat()

        first, last = min(map(session, tiles)), max(map(session, tiles))
        latest = [t for t in tiles if session(t) == last]
        latest_weight = fsum(t.weight for t in latest)
        carried = sum(t.carried for t in tiles)
        weights = [basis(i.weight) for i in unique.values()]
        coverage = BasketCoverage(
            requested=len(unique), completed=trace.completed,
            valid=len(tiles) - carried, carried=carried, missing=len(unique) - len(tiles),
            zero_weights=sum(kind == "zero" for _, kind in weights),
            unknown_weights=sum(kind == "unknown" for _, kind in weights),
            known_weight=fsum(w for w, _ in weights), used_weight=total_weight,
            first_session=first, last_session=last, latest_weight=latest_weight,
            latest_change_percent=(fsum(t.weight * t.change_percent for t in latest)
                                   / latest_weight if latest_weight else None),
            method="reported" if total_weight else "unweighted",
        )

        advancers = sum(
            tile.change_percent > 0.001 for tile in priced_tiles
        )
        decliners = sum(
            tile.change_percent < -0.001 for tile in priced_tiles
        )
        unchanged = sum(
            abs(tile.change_percent) <= 0.001 for tile in priced_tiles
        )

        breadth = MarketBreadth(
            advancers=advancers,
            decliners=decliners,
            unchanged=unchanged,
            advance_ratio=round(
                advancers / max(advancers + decliners, 1) * 100,
                2,
            ),
        )

        sectors: list[SectorSnapshot] = []
        for sector in sorted({tile.sector for tile in tiles}):
            members = [tile for tile in tiles if tile.sector == sector]
            priced_members = members
            sector_weight = fsum(tile.weight for tile in members)
            numerator = fsum(t.weight * t.change_percent for t in members)
            sectors.append(
                SectorSnapshot(
                    sector=sector,
                    weight=sector_weight,
                    carried=sum(t.carried for t in members),
                    contribution_pp=numerator / total_weight if sector_weight else None,
                    change_percent=(numerator / sector_weight if sector_weight
                                    else fsum(t.change_percent for t in members) / len(members)),
                    advancers=sum(
                        tile.change_percent > 0.001
                        for tile in priced_members
                    ),
                    decliners=sum(
                        tile.change_percent < -0.001
                        for tile in priced_members
                    ),
                    unchanged=sum(
                        abs(tile.change_percent) <= 0.001
                        for tile in priced_members
                    ),
                )
            )

        sectors.sort(key=lambda item: item.weight, reverse=True)
        ranked_tiles = priced_tiles

        return CockpitSnapshot(
            quality=market_observation(
                min(tile.timestamp for tile in tiles), datetime.now(UTC), currency="CAD",
                delayed=any(tile.delayed for tile in tiles), exchange="TSX",
                demo=any(tile.source.startswith("demo") for tile in tiles),
                fallback=any(tile.fallback for tile in tiles) or "repli" in universe,
            ),
            universe=universe,
            universe_as_of=universe_as_of,
            universe_source=universe_source,
            coverage=coverage,
            weighted_change_percent=(
                fsum(s.contribution_pp for s in sectors if s.contribution_pp is not None)
                if total_weight else fsum(t.change_percent for t in tiles) / len(tiles)
            ),
            breadth=breadth,
            sectors=sectors,
            constituents=sorted(
                tiles,
                key=lambda tile: tile.weight,
                reverse=True,
            ),
            top_gainers=sorted(
                ranked_tiles,
                key=lambda tile: tile.change_percent,
                reverse=True,
            )[:5],
            top_losers=sorted(
                ranked_tiles,
                key=lambda tile: tile.change_percent,
            )[:5],
            generated_at=generated_at,
            refresh_after_seconds=refresh_after_seconds,
        )

    @staticmethod
    def _observe_background_refresh(
        task: asyncio.Task[CockpitSnapshot],
        universe: str,
    ) -> None:
        try:
            task.result()
        except asyncio.CancelledError:
            return
        except Exception as error:  # noqa: BLE001
            if universe == "tsx60":
                logger.warning("cockpit_background_refresh_failed universe=tsx60")
                return
            logger.warning(
                "cockpit_background_refresh_failed universe=%s error=%s "
                "detail=%s",
                universe,
                type(error).__name__,
                error,
            )

    def _schedule_tsx60_refresh(self) -> asyncio.Task[CockpitSnapshot]:
        if (
            self._tsx60_refresh_task is None
            or self._tsx60_refresh_task.done()
        ):
            self._tsx60_refresh_task = asyncio.create_task(
                self._refresh_tsx60()
            )
            self._tsx60_refresh_task.add_done_callback(
                lambda task: self._observe_background_refresh(task, "tsx60")
            )
        return self._tsx60_refresh_task

    async def _refresh_tsx60(self) -> CockpitSnapshot:
        async with self._lock:
            now = monotonic()
            if (
                self._cached is not None
                and now - self._cached_at < self.cache_ttl_seconds
            ):
                return self._cached

            snapshot = await self._build_snapshot(
                constituents=self._tsx60_constituents(),
                universe="S&P/TSX 60",
                universe_as_of=TSX60_AS_OF,
                universe_source=TSX60_SOURCE,
                previous=self._cached,
                refresh_after_seconds=15,
                quote_deadline_seconds=self.tsx60_quote_deadline_seconds,
            )
            self._cached = snapshot
            self._cached_at = monotonic()
            return snapshot

    async def get_tsx60(self, *, wait_for_refresh: bool = False) -> CockpitSnapshot:
        now = monotonic()
        if (
            self._cached is not None
            and now - self._cached_at < self.cache_ttl_seconds
        ):
            return self._cached
        if wait_for_refresh:
            # Psychology cannot calculate from the stale-while-revalidate copy.
            return await asyncio.shield(self._schedule_tsx60_refresh())
        if self._cached is not None:
            self._schedule_tsx60_refresh()
            return _fallback(self._cached)
        return await self._refresh_tsx60()

    def _schedule_composite_refresh(self) -> None:
        if (
            self._composite_refresh_task is None
            or self._composite_refresh_task.done()
        ):
            self._composite_refresh_task = asyncio.create_task(
                self._refresh_composite()
            )
            self._composite_refresh_task.add_done_callback(
                lambda task: self._observe_background_refresh(
                    task,
                    "composite",
                )
            )

    async def _refresh_composite(self) -> CockpitSnapshot:
        async with self._composite_lock:
            now = monotonic()
            if (
                self._composite_cached is not None
                and now - self._composite_cached_at
                < self.composite_cache_ttl_seconds
            ):
                return self._composite_cached

            try:
                constituents = await self._composite_constituents()
                snapshot = await self._build_snapshot(
                    constituents=constituents,
                    universe="S&P/TSX Composite",
                    universe_as_of=(
                        tsx_composite_universe_service.as_of
                        or datetime.now(UTC).date().isoformat()
                    ),
                    universe_source=XIC_UNIVERSE_SOURCE,
                    previous=self._composite_cached,
                    refresh_after_seconds=90,
                    quote_deadline_seconds=(
                        self.composite_quote_deadline_seconds
                    ),
                )
            except Exception as error:  # noqa: BLE001
                if self._composite_cached is not None:
                    logger.warning(
                        "composite_cockpit_stale_fallback error=%s detail=%s",
                        type(error).__name__,
                        error,
                    )
                    return _fallback(self._composite_cached)
                logger.warning(
                    "composite_cockpit_tsx60_fallback error=%s detail=%s",
                    type(error).__name__,
                    error,
                )
                snapshot = await self._build_snapshot(
                    constituents=self._tsx60_constituents(),
                    universe="S&P/TSX Composite — repli TSX 60",
                    universe_as_of=TSX60_AS_OF,
                    universe_source=(
                        f"{TSX60_SOURCE} — repli temporaire; "
                        f"{XIC_UNIVERSE_SOURCE} indisponible"
                    ),
                    previous=None,
                    refresh_after_seconds=90,
                    quote_deadline_seconds=(
                        self.tsx60_quote_deadline_seconds
                    ),
                )

            self._composite_cached = snapshot
            self._composite_cached_at = monotonic()
            return snapshot

    def peek_composite(self) -> tuple[CockpitSnapshot, float] | None:
        """Current in-process snapshot and remaining TTL. Never schedule a refresh."""
        age = monotonic() - self._composite_cached_at
        if self._composite_cached is not None and 0 <= age < self.composite_cache_ttl_seconds:
            return self._composite_cached, self.composite_cache_ttl_seconds - age
        return None

    async def get_composite(self) -> CockpitSnapshot:
        now = monotonic()
        if (
            self._composite_cached is not None
            and now - self._composite_cached_at
            < self.composite_cache_ttl_seconds
        ):
            return self._composite_cached
        if self._composite_cached is not None:
            self._schedule_composite_refresh()
            return _fallback(self._composite_cached)
        return await self._refresh_composite()

    def _schedule_venture_refresh(self) -> None:
        if self._venture_refresh_task is None or self._venture_refresh_task.done():
            self._venture_refresh_task = asyncio.create_task(self._refresh_venture())
            self._venture_refresh_task.add_done_callback(
                lambda task: self._observe_background_refresh(task, "tsxv")
            )

    async def _refresh_venture(self) -> CockpitSnapshot:
        async with self._venture_lock:
            now = monotonic()
            if (
                self._venture_cached is not None
                and now - self._venture_cached_at < self.venture_cache_ttl_seconds
            ):
                return self._venture_cached

            try:
                snapshot = await self._build_snapshot(
                    constituents=await self._venture_constituents(),
                    universe="TSX Venture - 300 largest market caps",
                    universe_as_of=(
                        tsx_venture_universe_service.as_of
                        or datetime.now(UTC).date().isoformat()
                    ),
                    universe_source=TSXV_UNIVERSE_SOURCE,
                    previous=self._venture_cached,
                    refresh_after_seconds=180,
                    quote_deadline_seconds=self.venture_quote_deadline_seconds,
                )
            except Exception as error:  # noqa: BLE001
                if self._venture_cached is not None:
                    logger.warning(
                        "venture_cockpit_stale_fallback error=%s detail=%s",
                        type(error).__name__,
                        error,
                    )
                    return _fallback(self._venture_cached)
                raise

            self._venture_cached = snapshot
            self._venture_cached_at = monotonic()
            return snapshot

    async def get_venture(self) -> CockpitSnapshot:
        now = monotonic()
        if (
            self._venture_cached is not None
            and now - self._venture_cached_at < self.venture_cache_ttl_seconds
        ):
            return self._venture_cached
        if self._venture_cached is not None:
            self._schedule_venture_refresh()
            return _fallback(self._venture_cached)
        return await self._refresh_venture()


cockpit_service = CockpitService()
