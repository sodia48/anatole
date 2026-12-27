from __future__ import annotations

import asyncio
import logging
import math
import os
from collections import defaultdict
from contextvars import ContextVar
from datetime import UTC, date, datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core.data_hub import shared_data_hub
from app.core.resilience import AsyncStaleCache, shared_http_client
from app.data.etf_catalog import CBOE_CANADA_ETFS
from app.schemas.stocks import Quote
from app.services.currency_conversion import currency_conversion_service
from app.services.observations import ListingConflict, annotate, listing_conflict

logger = logging.getLogger(__name__)


def _listing_field(value: object, *, currency: bool = False) -> str:
    """Keep a supplied venue/unit, never coerce null markers or containers."""
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if not text or text.upper() in {
        "N/A", "N/D", "NA", "NULL", "NONE", "UNKNOWN", "UNDEFINED", "-", "—", "?", "XXX",
    } or not text.isprintable():
        return ""
    if currency and len(text) > 16:
        return ""
    return text


class QuoteTrace:
    """One batch only. Finishing a task does not imply a usable price."""

    def __init__(self):
        self.completed: int | None = None
        self.carried: set[str] = set()


quote_trace: ContextVar[QuoteTrace | None] = ContextVar("quote_trace", default=None)


def _env_float(name: str, default: float) -> float:
    try:
        return max(0.0, float(os.getenv(name, str(default))))
    except (TypeError, ValueError):
        return default


class SessionQuoteService:
    """Cotations de séance, bornées et mises en cache."""

    base_url = "https://query1.finance.yahoo.com/v8/finance/chart"
    default_exchange_timezone = "America/Toronto"

    def __init__(self) -> None:
        self._cache: AsyncStaleCache[str, Quote] = shared_data_hub.cache(
            # Legacy entries may contain fabricated CAD/Toronto defaults.
            # Isolate the new reader without deleting the previous generation.
            "session-quotes-v2",
            max_entries=3000,
        )

    @staticmethod
    def normalize_ticker(ticker: str) -> str:
        value = ticker.strip().upper()
        if not value:
            raise ValueError("Ticker cannot be empty")
        if value.startswith("US:"):
            raw = value[3:].strip()
            if not raw:
                raise ValueError("US ticker cannot be empty")
            if raw.endswith((".TO", ".V", ".NE", ".CN")):
                raise ValueError("US route conflicts with Canadian listing")
            return raw
        if value.startswith("INTL:"):
            raw = value[5:].strip()
            if not raw:
                raise ValueError("International ticker cannot be empty")
            return raw
        if value.startswith("^") or value.endswith(("=F", "=X")):
            return value
        if value in CBOE_CANADA_ETFS:
            return f"{value}.NE"
        if value.endswith((".TO", ".V", ".CN", ".NE")):
            return value
        return f"{value.replace('.', '-')}.TO"

    @staticmethod
    def _positive_float(value: Any) -> float | None:
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            return None
        return parsed if math.isfinite(parsed) and parsed > 0 else None

    @staticmethod
    def _safe_int(value: Any, fallback: int = 0) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return fallback

    def _timezone(self, meta: dict[str, Any]) -> ZoneInfo:
        name = str(
            meta.get("exchangeTimezoneName")
            or self.default_exchange_timezone
        )
        try:
            return ZoneInfo(name)
        except ZoneInfoNotFoundError:
            return ZoneInfo(self.default_exchange_timezone)

    def _valid_candles(
        self,
        result: dict[str, Any],
    ) -> list[tuple[int, float, float, float, int | None]]:
        timestamps = result.get("timestamp") or []
        raw_quote = (
            ((result.get("indicators") or {}).get("quote") or [{}])[0]
        )
        closes = raw_quote.get("close") or []
        highs = raw_quote.get("high") or []
        lows = raw_quote.get("low") or []
        volumes = raw_quote.get("volume") or []

        valid: list[tuple[int, float, float, float, int | None]] = []
        for index, raw_timestamp in enumerate(timestamps):
            try:
                close = closes[index]
                high = highs[index]
                low = lows[index]
                if close is None or high is None or low is None:
                    continue
                volume = int(volumes[index]) if index < len(volumes) and volumes[index] is not None else None
                if not all(math.isfinite(float(v)) for v in (close, high, low)) or float(close) < 0:
                    continue
                valid.append(
                    (
                        int(raw_timestamp),
                        float(close),
                        float(high),
                        float(low),
                        volume,
                    )
                )
            except (IndexError, TypeError, ValueError):
                continue

        if not valid:
            raise RuntimeError("Yahoo session quote payload is empty")
        return valid

    def _session_dates(
        self,
        valid: list[tuple[int, float, float, float, int | None]],
        timezone: ZoneInfo,
    ) -> dict[date, list[tuple[int, float, float, float, int | None]]]:
        sessions: dict[
            date,
            list[tuple[int, float, float, float, int | None]],
        ] = defaultdict(list)
        for candle in valid:
            local_date = datetime.fromtimestamp(
                candle[0],
                UTC,
            ).astimezone(timezone).date()
            sessions[local_date].append(candle)
        return dict(sessions)

    def _previous_session_close(
        self,
        meta: dict[str, Any],
        valid: list[tuple[int, float, float, float, int | None]],
    ) -> float:
        for key in ("regularMarketPreviousClose", "previousClose"):
            value = self._positive_float(meta.get(key))
            if value is not None:
                return value

        timezone = self._timezone(meta)
        market_time = self._safe_int(
            meta.get("regularMarketTime"),
            valid[-1][0],
        )
        current_date = datetime.fromtimestamp(
            market_time,
            UTC,
        ).astimezone(timezone).date()
        sessions = self._session_dates(valid, timezone)
        previous_dates = sorted(day for day in sessions if day < current_date)
        if previous_dates:
            return sessions[previous_dates[-1]][-1][1]

        fallback = self._positive_float(meta.get("chartPreviousClose"))
        if fallback is not None:
            return fallback
        raise RuntimeError("Previous session close is unavailable")

    def _current_session_values(
        self,
        meta: dict[str, Any],
        valid: list[tuple[int, float, float, float, int | None]],
    ) -> tuple[float, float, int | None]:
        timezone = self._timezone(meta)
        market_time = self._safe_int(
            meta.get("regularMarketTime"),
            valid[-1][0],
        )
        current_date = datetime.fromtimestamp(
            market_time,
            UTC,
        ).astimezone(timezone).date()
        sessions = self._session_dates(valid, timezone)
        current = sessions.get(current_date) or [valid[-1]]

        high = self._positive_float(meta.get("regularMarketDayHigh"))
        low = self._positive_float(meta.get("regularMarketDayLow"))
        volumes = [item[4] for item in current if item[4] is not None]
        volume = self._safe_int(meta.get("regularMarketVolume"), -1)
        if volume < 0:
            volume = sum(volumes) if len(volumes) == len(current) else None
        return (
            high if high is not None else max(item[2] for item in current),
            low if low is not None else min(item[3] for item in current),
            volume,
        )

    def _quote_from_result(
        self,
        ticker: str,
        result: dict[str, Any],
    ) -> Quote:
        meta = result.get("meta") or {}
        valid = self._valid_candles(result)
        last = valid[-1]
        exchange = _listing_field(meta.get("exchangeName"))
        normalized = self.normalize_ticker(ticker)
        if listing_conflict(normalized, exchange, str(meta.get("symbol") or "")):
            raise ListingConflict("Yahoo listing conflicts with requested market")
        timestamp = self._safe_int(meta.get("regularMarketTime"))
        raw = meta.get("regularMarketPrice")
        price = float(raw) if raw is not None else None
        if price is None or timestamp <= 0:
            price, timestamp = last[1], last[0]
            meta = {**meta, "regularMarketTime": timestamp}
        if not math.isfinite(price) or price < 0:
            raise RuntimeError("Invalid market price")
        previous_close = self._previous_session_close(meta, valid)
        if previous_close <= 0:
            raise RuntimeError("Previous close is not positive")
        change = price - previous_close
        high, low, volume = self._current_session_values(meta, valid)
        currency = _listing_field(meta.get("currency"), currency=True)

        return Quote(
            instrument_type=str(meta.get("instrumentType") or meta.get("quoteType") or "").upper() or None,
            ticker=normalized,
            symbol=normalized.removesuffix(".TO"),
            name=str(
                meta.get("longName")
                or meta.get("shortName")
                or normalized.removesuffix(".TO")
            ),
            exchange=exchange,
            currency=currency,
            native_currency=currency or None,
            native_price=price,
            price=price,
            previous_close=previous_close,
            change=round(change, 6),
            change_percent=round(change / previous_close * 100, 6),
            day_high=high,
            day_low=low,
            volume=volume,
            timestamp=datetime.fromtimestamp(timestamp, UTC),
            source="yahoo-public-session",
            delayed=True,
        )

    async def _load_quote(self, ticker: str) -> Quote:
        symbol = self.normalize_ticker(ticker)
        payload = await shared_http_client.get_json(
            f"{self.base_url}/{symbol}",
            params={
                "range": "2d",
                "interval": "5m",
                "includePrePost": "false",
                "events": "div,splits",
            },
        )
        results = payload.get("chart", {}).get("result") or []
        if not results:
            raise RuntimeError("Yahoo chart result is empty")
        native = self._quote_from_result(ticker, results[0])
        return await currency_conversion_service.quote_to_cad(native)

    async def get_quote(self, ticker: str) -> Quote:
        normalized = self.normalize_ticker(ticker)
        fresh = _env_float("QUOTE_CACHE_TTL_SECONDS", 25.0)
        quote = await self._cache.get_or_load(
            normalized,
            lambda: self._load_quote(ticker),
            fresh_seconds=fresh,
            stale_seconds=_env_float("QUOTE_STALE_TTL_SECONDS", 1800.0),
            on_stale=lambda value: annotate(value, fallback=True),
        )
        trace = quote_trace.get()
        if trace is not None and self._cache.peek(normalized, max_age_seconds=fresh) is not quote:
            # A late joiner can read an already-completed task before its
            # publication callback runs. Let that callback run, then check
            # this exact observation. Never reload or refresh the cache age.
            await asyncio.sleep(0)
            if self._cache.peek(normalized, max_age_seconds=fresh) is not quote:
                trace.carried.add(quote.symbol)
        # Recheck cached observations written before the venue guard.
        value = annotate(quote)
        if value.quality and value.quality.reason == "market_conflict":
            raise ListingConflict("Cached listing conflicts with requested market")
        return value

    async def get_quotes(
        self,
        tickers: list[str],
        *,
        deadline_seconds: float | None = None,
    ) -> list[Quote]:
        # Déduplication avant gather : la même action n'est jamais demandée
        # plusieurs fois dans un même snapshot.
        unique: dict[str, str] = {}
        for ticker in tickers:
            try:
                unique.setdefault(self.normalize_ticker(ticker), ticker)
            except ValueError:
                continue
        if not unique:
            return []

        if deadline_seconds is None:
            results = await asyncio.gather(
                *(self.get_quote(ticker) for ticker in unique.values()),
                return_exceptions=True,
            )
        else:
            tasks = [
                asyncio.create_task(self.get_quote(ticker))
                for ticker in unique.values()
            ]
            try:
                done, pending = await asyncio.wait(
                    tasks,
                    timeout=max(0.01, deadline_seconds),
                )
            except asyncio.CancelledError:
                for task in tasks:
                    task.add_done_callback(self._consume_background_quote)
                raise

            # Let incomplete loaders populate AsyncStaleCache. Cancelling them
            # here would interrupt the single-flight shared by other requests.
            for task in pending:
                task.add_done_callback(self._consume_background_quote)
            results = []
            for task in tasks:
                if task not in done or task.cancelled():
                    results.append(None)
                    continue
                error = task.exception()
                results.append(error if error is not None else task.result())
            logger.info(
                "session_quote_deadline_complete requested=%s completed=%s "
                "timed_out=%s deadline_seconds=%s",
                len(tasks),
                len(done),
                len(pending),
                deadline_seconds,
            )

        output: list[Quote] = []
        trace = quote_trace.get()
        if trace is not None:
            trace.completed = len(unique) if deadline_seconds is None else len(done)
        for normalized, result in zip(unique, results, strict=False):
            if isinstance(result, Quote):
                output.append(result)
                continue
            if result is None:
                continue
            logger.warning(
                "session_quote_unavailable ticker=%s error=%s detail=%s",
                normalized,
                type(result).__name__,
                result,
            )
        return output

    @staticmethod
    def _consume_background_quote(task: asyncio.Task[Quote]) -> None:
        try:
            task.result()
        except asyncio.CancelledError:
            return
        except Exception as error:  # noqa: BLE001
            logger.warning(
                "session_quote_background_unavailable error=%s detail=%s",
                type(error).__name__,
                error,
            )


session_quote_service = SessionQuoteService()
