import asyncio
import math
import re
import time
from datetime import UTC, datetime

from fastapi import HTTPException

from app.schemas.watchlist import WatchlistDetail, WatchlistSnapshot, WatchlistSummary
from app.services.market_data import market_data_service
from app.services.tsx60 import TSX60
from app.services.tsx_composite_universe import tsx_composite_universe_service


_ALLOWED_TICKER = re.compile(r"^[A-Z0-9.-]{1,15}$")


def _key(value: str) -> str:
    return value.upper().removesuffix(".TO").replace("-", ".")


class WatchlistService:
    def __init__(self) -> None:
        self._cache: dict[tuple[str, ...], tuple[float, WatchlistSnapshot]] = {}
        self.cache_seconds = 10

    async def with_details(self, snapshot: WatchlistSnapshot) -> WatchlistSnapshot:
        """Opt-in only. A regular quote refresh never needs to reload the chart series."""
        symbols = [item.ticker for item in snapshot.items]
        sectors = {_key(item.symbol): item.sector for item in TSX60}

        async def composite():
            if all(_key(ticker) in sectors for ticker in symbols):
                return []
            return await asyncio.wait_for(tsx_composite_universe_service.get_constituents(), timeout=4)

        history, constituents = await asyncio.gather(
            market_data_service.get_history_many_strict(
                symbols, range_="1mo", interval="1d", concurrency=4, exact_symbols=True
            ),
            composite(), return_exceptions=True,
        )
        if isinstance(constituents, list):
            for item in constituents:
                sectors.setdefault(_key(item.ticker), item.sector)
        details = {}
        for symbol in symbols:
            candles = history.get(symbol, []) if isinstance(history, dict) else []
            details[symbol] = WatchlistDetail(
                sector=sectors.get(_key(symbol)),
                closes=[(c.time, c.close) for c in candles[-21:] if math.isfinite(c.close) and c.close > 0],
            )
        return snapshot.model_copy(update={"details": details})

    def _clean_tickers(self, tickers: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in tickers:
            value = raw.strip().upper()
            if value.endswith(".TO"):
                value = value[:-3]
            if not value or not _ALLOWED_TICKER.fullmatch(value):
                raise HTTPException(status_code=422, detail=f"Ticker invalide: {raw}")
            normalized = market_data_service.normalize_ticker(value)
            if normalized in seen:
                continue
            seen.add(normalized)
            cleaned.append(value)
        if not cleaned:
            raise HTTPException(status_code=422, detail="La watchlist doit contenir au moins un ticker")
        return cleaned[:30]

    async def get_snapshot(self, tickers: list[str]) -> WatchlistSnapshot:
        cleaned = self._clean_tickers(tickers)
        cache_key = tuple(cleaned)
        cached = self._cache.get(cache_key)
        now = time.monotonic()
        if cached and now - cached[0] < self.cache_seconds:
            return cached[1]

        quotes = await market_data_service.get_quotes(cleaned)
        advancers = sum(1 for quote in quotes if quote.change_percent > 0.005)
        decliners = sum(1 for quote in quotes if quote.change_percent < -0.005)
        unchanged = len(quotes) - advancers - decliners
        average = sum(quote.change_percent for quote in quotes) / len(quotes) if quotes else 0.0
        snapshot = WatchlistSnapshot(
            tickers=[quote.ticker for quote in quotes],
            items=quotes,
            summary=WatchlistSummary(
                advancers=advancers,
                decliners=decliners,
                unchanged=unchanged,
                average_change_percent=round(average, 4),
            ),
            generated_at=datetime.now(UTC),
            refresh_after_seconds=20,
        )
        self._cache[cache_key] = (now, snapshot)
        if len(self._cache) > 128:
            oldest_key = min(self._cache, key=lambda key: self._cache[key][0])
            self._cache.pop(oldest_key, None)
        return snapshot


watchlist_service = WatchlistService()
