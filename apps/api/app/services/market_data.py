from __future__ import annotations

import asyncio
import logging
import math
import os
import random
from datetime import UTC, datetime, timedelta
from time import monotonic
from typing import Any

from app.core.config import settings
from app.core.data_hub import shared_data_hub
from app.core.resilience import AsyncStaleCache, shared_http_client
from app.schemas.stocks import (
    Candle,
    FocusSnapshot,
    Quote,
    StockProfile,
    Technicals,
)
from app.services.currency_conversion import currency_conversion_service
from app.services.indicators import calculate_technicals
from app.services.observations import ListingConflict, annotate, listing_conflict, usable_cad
from app.services.session_quotes import session_quote_service

logger = logging.getLogger(__name__)

_COMPOSITE_DAILY = ("^GSPTSE", "1y", "1d")


class NativeBars(list[Candle]):
    """Exact native bars keep the observed metadata, never a currency default."""
    __slots__ = ("meta", "retrieved_at", "market_time")

    def __init__(self, candles, meta, *, retrieved_at: float | None = None):
        super().__init__(candles)
        self.retrieved_at = retrieved_at
        self.market_time = meta.get("regularMarketTime")
        self.meta = {key: meta.get(key) for key in (
            "symbol", "currency", "instrumentType", "exchangeTimezoneName",
            "exchangeName", "dataGranularity",
        )}


class DemoProvider:
    def normalize_ticker(self, ticker: str) -> str:
        return session_quote_service.normalize_ticker(ticker)

    def _seed(self, ticker: str) -> int:
        return sum((index + 1) * ord(char) for index, char in enumerate(ticker))

    async def history(
        self,
        ticker: str,
        range_: str,
        interval: str,
    ) -> list[Candle]:
        symbol = self.normalize_ticker(ticker)
        randomizer = random.Random(self._seed(symbol))
        count = {
            "1d": 390,
            "5d": 390,
            "1mo": 30,
            "3mo": 90,
            "6mo": 130,
            "ytd": 180,
            "1y": 260,
            "2y": 520,
            "5y": 900,
            "10y": 1200,
            "max": 1600,
        }.get(range_, 260)
        intraday_minutes = {
            "1m": 1,
            "2m": 2,
            "5m": 5,
            "15m": 15,
            "30m": 30,
            "60m": 60,
            "90m": 90,
        }
        intraday = interval in intraday_minutes
        if interval == "1wk" and range_ in {"5y", "10y"}:
            count = 260 if range_ == "5y" else 520
        step = (
            timedelta(minutes=intraday_minutes[interval])
            if intraday
            else timedelta(weeks=1)
            if interval == "1wk"
            else timedelta(days=30)
            if interval == "1mo"
            else timedelta(days=1)
        )
        # Anchor demo candles to the interval boundary instead of using a
        # separate datetime.now() value for every symbol. Comparisons load
        # several demo histories concurrently; crossing a second boundary used
        # to shift otherwise identical time axes by one second and made the
        # compare endpoint nondeterministic.
        now = datetime.now(UTC)
        if intraday:
            bucket_seconds = intraday_minutes[interval] * 60
            anchor_timestamp = (
                int(now.timestamp()) // bucket_seconds
            ) * bucket_seconds
            anchor = datetime.fromtimestamp(anchor_timestamp, UTC)
        else:
            anchor = now.replace(
                hour=0,
                minute=0,
                second=0,
                microsecond=0,
            )
            if interval == "1wk" and anchor.weekday() >= 5:
                anchor -= timedelta(days=anchor.weekday() - 4)
        current = anchor - step * count
        price = 45 + self._seed(symbol) % 120
        output: list[Candle] = []

        while len(output) < count:
            current += step
            if not intraday and current.weekday() >= 5:
                continue
            drift = 0.00035 + 0.0018 * math.sin(len(output) / 31)
            shock = randomizer.gauss(0, 0.012)
            open_price = price * (1 + randomizer.gauss(0, 0.003))
            close = max(1, price * (1 + drift + shock))
            high = max(open_price, close) * (
                1 + abs(randomizer.gauss(0.006, 0.004))
            )
            low = min(open_price, close) * (
                1 - abs(randomizer.gauss(0.006, 0.004))
            )
            volume = int(700_000 + abs(randomizer.gauss(0, 450_000)))
            output.append(
                Candle(
                    time=int(current.timestamp()),
                    open=round(open_price, 4),
                    high=round(high, 4),
                    low=round(low, 4),
                    close=round(close, 4),
                    volume=volume,
                )
            )
            price = close
        # All demo ranges share one current price. Otherwise the quote (built
        # from 1mo candles) and a selected chart range show different prices.
        factor = (45 + self._seed(symbol) % 120) / output[-1].close
        for candle in output:
            candle.open = round(candle.open * factor, 4)
            candle.high = round(candle.high * factor, 4)
            candle.low = round(candle.low * factor, 4)
            candle.close = round(candle.close * factor, 4)
        return output

    async def quote(
        self,
        ticker: str,
        *,
        source: str = "demo-explicit",
    ) -> Quote:
        history = await self.history(ticker, "1mo", "1d")
        last, previous = history[-1], history[-2]
        normalized = self.normalize_ticker(ticker)
        change = last.close - previous.close
        return annotate(Quote(
            ticker=normalized,
            symbol=normalized.removesuffix(".TO"),
            name=f"{normalized.removesuffix('.TO')} — démonstration",
            exchange="TSX",
            currency="CAD",
            price=last.close,
            previous_close=previous.close,
            change=round(change, 4),
            change_percent=round(change / previous.close * 100, 4),
            day_high=last.high,
            day_low=last.low,
            volume=last.volume,
            timestamp=datetime.now(UTC),
            source=source,
            delayed=True,
        ))

    async def profile(self, ticker: str) -> StockProfile:
        normalized = self.normalize_ticker(ticker)
        return StockProfile(
            ticker=normalized,
            name=f"{normalized.removesuffix('.TO')} — démonstration",
            exchange="TSX",
            currency="CAD",
            sector="Marché canadien",
            industry="Titre coté",
            description="Données utilisées uniquement en mode demo explicite.",
        )


class YahooProvider:
    base_url = "https://query1.finance.yahoo.com/v8/finance/chart"

    def __init__(self) -> None:
        self._chart_cache: AsyncStaleCache[
            tuple[str, ...],
            dict[str, Any],
        ] = shared_data_hub.cache(
            "market-charts",
            max_entries=3000,
        )

    def normalize_ticker(self, ticker: str) -> str:
        return session_quote_service.normalize_ticker(ticker)

    @staticmethod
    def _cache_policy(
        range_: str,
        interval: str,
    ) -> tuple[float, float]:
        intraday = interval in {
            "1m", "2m", "5m", "15m", "30m", "60m", "90m"
        }
        if intraday or range_ in {"1d", "2d", "5d"}:
            return (
                float(os.getenv("HISTORY_INTRADAY_TTL_SECONDS", "30")),
                float(os.getenv("HISTORY_INTRADAY_STALE_SECONDS", "1800")),
            )
        return (
            float(os.getenv("HISTORY_DAILY_TTL_SECONDS", "300")),
            float(os.getenv("HISTORY_DAILY_STALE_SECONDS", "86400")),
        )

    async def _load_chart(
        self,
        symbol: str,
        range_: str,
        interval: str,
        attempts: int | None = None,
    ) -> dict[str, Any]:
        payload = await shared_http_client.get_json(
            f"{self.base_url}/{symbol}",
            attempts=attempts,
            params={
                "range": range_,
                "interval": interval,
                "includePrePost": "false",
                "events": "div,splits",
            },
        )
        results = payload.get("chart", {}).get("result") or []
        if not results:
            raise RuntimeError("Yahoo chart payload is empty")
        if symbol == "^GSPTSE" and interval == "1d":
            # Keep the original acquisition time across cache hits. A daily
            # bar's own timestamp can be the opening time, even at the close.
            return {**results[0], "_retrieved_at": datetime.now(UTC).timestamp()}
        return results[0]

    async def chart(
        self,
        ticker: str,
        range_: str,
        interval: str,
        attempts: int | None = None,
        *,
        normalize_symbol: bool = True,
    ) -> dict[str, Any]:
        symbol = (
            self.normalize_ticker(ticker)
            if normalize_symbol
            else ticker.strip().upper()
        )
        # Legacy entries lack the original retrieval time. Never infer it from
        # a cache read. Share the same version across normalized and exact readers.
        key: tuple[str, ...] = (symbol, range_, interval)
        if key == _COMPOSITE_DAILY:
            key = (*key, "evidence-v1")
        fresh, stale = self._cache_policy(range_, interval)
        return await self._chart_cache.get_or_load(
            key,
            lambda: self._load_chart(symbol, range_, interval, attempts),
            fresh_seconds=fresh,
            stale_seconds=stale,
            on_stale=lambda data: {**data, "_fallback": True},
        )

    async def quote(self, ticker: str) -> Quote:
        # Une seule implémentation des cotations : pas de double appel
        # 1d/1m + 5d/5m comme dans l'ancienne version.
        return await session_quote_service.get_quote(ticker)

    async def history(
        self,
        ticker: str,
        range_: str,
        interval: str,
        attempts: int | None = None,
        *,
        normalize_symbol: bool = True,
    ) -> list[Candle]:
        symbol = (
            self.normalize_ticker(ticker)
            if normalize_symbol
            else ticker.strip().upper()
        )
        if normalize_symbol:
            result = await self.chart(ticker, range_, interval, attempts)
        else:
            result = await self.chart(
                ticker,
                range_,
                interval,
                attempts,
                normalize_symbol=False,
            )
        timestamps = result.get("timestamp") or []
        raw_quote = (
            ((result.get("indicators") or {}).get("quote") or [{}])[0]
        )
        output: list[Candle] = []

        for index, timestamp in enumerate(timestamps):
            try:
                values = [
                    raw_quote.get(field, [None])[index]
                    for field in ("open", "high", "low", "close")
                ]
                if any(value is None for value in values):
                    continue
                output.append(
                    Candle(
                        time=int(timestamp),
                        open=float(values[0]),
                        high=float(values[1]),
                        low=float(values[2]),
                        close=float(values[3]),
                        # An incomplete OHLCV row cannot establish a zero-volume session.
                        volume=int(raw_quote.get("volume", [])[index]),
                    )
                )
            except (IndexError, TypeError, ValueError):
                continue

        if (not normalize_symbol and (symbol, range_, interval) == _COMPOSITE_DAILY
                and len(output) < len(timestamps)):
            logger.info("composite_daily_rows retained=%d dropped=%d", len(output), len(timestamps) - len(output))
        if len(output) < 2:
            raise RuntimeError("Yahoo history contains insufficient candles")
        meta = result.get("meta") or {}
        native_currency = str(meta.get("currency") or "").strip()
        if result.get("_fallback"):
            output[-1].fallback = True
        if listing_conflict(symbol, meta.get("exchangeName") or "", meta.get("symbol") or ""):
            raise ListingConflict("History listing conflict")
        if not normalize_symbol:
            # Exact-symbol callers compare source-native listing prices. Do not
            # convert a Nasdaq USD series to CAD before labeling its range USD.
            return NativeBars(output, meta, retrieved_at=result.get("_retrieved_at"))
        return await currency_conversion_service.candles_to_cad(
            symbol,
            native_currency,
            output,
        )

    @staticmethod
    def profile_from_quote(quote: Quote) -> StockProfile:
        return StockProfile(
            ticker=quote.ticker,
            name=quote.name,
            exchange=quote.exchange,
            currency=quote.currency,
            sector=("Marché canadien" if quote.exchange and quote.ticker.endswith((".TO", ".V", ".CN", ".NE")) else None),
            industry=None,
            description=(
                "Profil de base provenant du flux public. "
                "Les fondamentaux détaillés sont servis séparément."
            ),
        )


class MarketDataService:
    strict_history_timeout_seconds = 10.0
    bulk_history_deadline_seconds = 8.0

    def __init__(self) -> None:
        self.demo = DemoProvider()
        self.yahoo = YahooProvider()

    @property
    def demo_mode(self) -> bool:
        return settings.market_data_provider.lower() == "demo"

    def normalize_ticker(self, ticker: str) -> str:
        return self.yahoo.normalize_ticker(ticker)

    async def get_quote(self, ticker: str) -> Quote:
        if self.demo_mode:
            return await self.demo.quote(
                ticker,
                source="demo-explicit",
            )

        return await self.yahoo.quote(ticker)

    async def get_quotes(
        self,
        tickers: list[str],
        *,
        deadline_seconds: float | None = None,
    ) -> list[Quote]:
        unique: list[str] = []
        seen: set[str] = set()
        for ticker in tickers:
            clean = ticker.strip().upper()
            if clean and clean not in seen:
                seen.add(clean)
                unique.append(ticker)

        if self.demo_mode:
            return list(
                await asyncio.gather(
                    *(
                        self.demo.quote(
                            ticker,
                            source="demo-explicit",
                        )
                        for ticker in unique
                    )
                )
            )

        public_quotes = await session_quote_service.get_quotes(
            unique,
            deadline_seconds=deadline_seconds,
        )

        # session_quote_service strips the internal routing prefix:
        #   US:AAPL -> AAPL
        #   INTL:BMW.DE -> BMW.DE
        # The previous code looked the quote back up with the prefixed key,
        # so a valid foreign quote was fetched and then silently discarded.
        public_by_symbol = {
            quote.ticker.upper(): quote for quote in public_quotes
            if usable_cad(quote) or quote.currency in {"FX", "PTS"}
        }
        output: list[Quote] = []
        for ticker in unique:
            normalized = session_quote_service.normalize_ticker(ticker)
            quote = public_by_symbol.get(normalized)
            if quote is not None:
                output.append(quote)
        return output

    async def get_history(
        self,
        ticker: str,
        range_: str = "1y",
        interval: str = "1d",
    ) -> list[Candle]:
        if self.demo_mode:
            return await self.demo.history(ticker, range_, interval)
        return await self.yahoo.history(ticker, range_, interval)

    async def get_history_many(
        self,
        tickers: list[str],
        *,
        range_: str = "1y",
        interval: str = "1d",
        concurrency: int = 6,
        deadline_seconds: float | None = None,
    ) -> dict[str, list[Candle]]:
        unique = list(dict.fromkeys(ticker.strip().upper() for ticker in tickers if ticker.strip()))
        if not unique:
            return {}
        semaphore = asyncio.Semaphore(max(1, min(concurrency, 16)))
        deadline = self.bulk_history_deadline_seconds if deadline_seconds is None else max(0.01, deadline_seconds)
        started_at = monotonic()

        async def load(ticker: str) -> tuple[str, list[Candle] | None]:
            async with semaphore:
                try:
                    history_call = (
                        self.demo.history(ticker, range_, interval)
                        if self.demo_mode
                        else self.yahoo.history(ticker, range_, interval, attempts=1)
                    )
                    candles = await asyncio.wait_for(history_call, timeout=deadline)
                    return ticker, candles if len(candles) >= 2 else None
                except asyncio.CancelledError:
                    raise
                except Exception as error:  # noqa: BLE001
                    logger.warning(
                        "market_data_bulk_history_unavailable ticker=%s error=%s detail=%s",
                        ticker,
                        type(error).__name__,
                        error,
                    )
                    return ticker, None

        tasks = [asyncio.create_task(load(ticker)) for ticker in unique]
        try:
            done, pending = await asyncio.wait(tasks, timeout=deadline)
        except asyncio.CancelledError:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        pairs = [task.result() for task in done if not task.cancelled() and task.exception() is None]
        output = {ticker: candles for ticker, candles in pairs if candles is not None}
        logger.info(
            "market_data_bulk_history_complete requested=%s completed=%s timed_out=%s duration_ms=%s",
            len(unique),
            len(output),
            len(pending),
            round((monotonic() - started_at) * 1000),
        )
        return output

    async def get_history_many_strict(
        self,
        tickers: list[str],
        *,
        range_: str = "1y",
        interval: str = "1d",
        concurrency: int = 6,
        deadline_seconds: float | None = None,
        attempts: int = 1,
        exact_symbols: bool = False,
    ) -> dict[str, list[Candle]]:
        """Load real Yahoo histories without silently substituting demo data.

        Explicit demo mode remains deterministic for development and tests. In
        every other environment a failed symbol is omitted, so callers can
        expose real coverage and return N/D when it is insufficient.
        """
        unique = list(dict.fromkeys(ticker.strip().upper() for ticker in tickers if ticker.strip()))
        if not unique:
            return {}
        semaphore = asyncio.Semaphore(max(1, min(concurrency, 16)))
        deadline = self.bulk_history_deadline_seconds if deadline_seconds is None else max(0.01, deadline_seconds)
        request_attempts = max(1, min(attempts, 3))
        started_at = monotonic()

        async def load(ticker: str) -> tuple[str, list[Candle] | None]:
            async with semaphore:
                try:
                    if self.demo_mode:
                        history_call = self.demo.history(
                            ticker,
                            range_,
                            interval,
                        )
                    elif exact_symbols:
                        history_call = self.yahoo.history(
                            ticker,
                            range_,
                            interval,
                            attempts=request_attempts,
                            normalize_symbol=False,
                        )
                    else:
                        history_call = self.yahoo.history(
                            ticker,
                            range_,
                            interval,
                            attempts=request_attempts,
                        )
                    candles = await asyncio.wait_for(
                        history_call,
                        timeout=min(self.strict_history_timeout_seconds, deadline),
                    )
                    return ticker, candles if len(candles) >= 2 else None
                except asyncio.CancelledError:
                    raise
                except Exception as error:  # noqa: BLE001
                    if (ticker, range_, interval) == _COMPOSITE_DAILY:
                        # Strict batches omit the failed input. Retain this distinction
                        # without including arbitrary upstream exception text.
                        logger.warning(
                            "composite_daily_unavailable reason=%s",
                            "identity" if isinstance(error, ListingConflict) else "input",
                        )
                        return ticker, None
                    logger.warning(
                        "market_data_strict_history_unavailable ticker=%s error=%s detail=%s",
                        ticker,
                        type(error).__name__,
                        error,
                    )
                    return ticker, None

        tasks = [asyncio.create_task(load(ticker)) for ticker in unique]
        try:
            done, pending = await asyncio.wait(tasks, timeout=deadline)
        except asyncio.CancelledError:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        pairs = [task.result() for task in done if not task.cancelled() and task.exception() is None]
        output = {ticker: candles for ticker, candles in pairs if candles is not None}
        logger.info(
            "market_data_strict_bulk_history_complete requested=%s completed=%s timed_out=%s duration_ms=%s",
            len(unique),
            len(output),
            len(pending),
            round((monotonic() - started_at) * 1000),
        )
        return output

    async def get_profile(self, ticker: str) -> StockProfile:
        if self.demo_mode:
            return await self.demo.profile(ticker)

        quote = await self.get_quote(ticker)
        return self.yahoo.profile_from_quote(quote)

    def calculate_technicals(
        self,
        candles: list[Candle],
    ) -> Technicals:
        return calculate_technicals(candles)

    async def get_focus_snapshot(
        self,
        ticker: str,
        range_: str = "1y",
        interval: str = "1d",
    ) -> FocusSnapshot:
        quote, history = await asyncio.gather(
            self.get_quote(ticker),
            self.get_history(ticker, range_, interval),
            return_exceptions=True,
        )
        if isinstance(quote, BaseException):
            raise quote
        if isinstance(history, asyncio.CancelledError):
            raise history
        if isinstance(history, Exception) or quote.currency not in {"CAD", "PTS", "FX"}:
            history = []
        if not history and quote.quality and not quote.quality.reason:
            quote = quote.model_copy(update={"quality": quote.quality.model_copy(update={"reason": "history"})})
        profile = (
            await self.demo.profile(ticker)
            if self.demo_mode
            else self.yahoo.profile_from_quote(quote)
        )
        return FocusSnapshot(
            stale=bool(history and history[-1].fallback),
            quote=quote,
            history=history,
            technicals=self.calculate_technicals(history) if history else Technicals(),
            profile=profile,
            generated_at=datetime.now(UTC),
        )


market_data_service = MarketDataService()
