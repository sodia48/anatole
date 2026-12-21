"""Observed source-native daily bars for comparison and historical replay."""
from datetime import UTC, date, datetime
from math import isfinite
import re
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.services.market_data import market_data_service

Window = Literal["1mo", "3mo", "6mo", "ytd", "1y", "3y", "5y", "10y", "max"]
SYMBOL = re.compile(r"(?:(?:US:|INTL:)?[A-Z0-9][A-Z0-9.-]{0,18}|\^[A-Z0-9]{1,12}|[A-Z0-9]{1,9}=[FX])")


def positive(value):
    return type(value) in (int, float) and isfinite(value) and value > 0


def read_chart(symbol, ticker, chart):
    meta = chart.get("meta") or {}
    currency = meta.get("currency")
    if not currency or str(meta.get("symbol", "")).upper() != ticker:
        raise ValueError("Missing currency or unexpected listing")
    # Date in the listing's timezone. Midnight UTC is only a chart coordinate.
    try:
        zone = ZoneInfo(meta.get("exchangeTimezoneName") or "")
    except (ZoneInfoNotFoundError, ValueError):
        if meta.get("gmtoffset") != 0:
            raise ValueError("Unknown exchange timezone") from None
        zone = UTC

    def session(stamp):
        local = datetime.fromtimestamp(stamp, zone).date()
        return (local - date(1970, 1, 1)).days * 86400

    raw = ((chart.get("indicators") or {}).get("quote") or [{}])[0]
    observations = {}
    for i, stamp in enumerate(chart.get("timestamp") or []):
        try:
            prices = {k: raw[k][i] for k in ("open", "high", "low", "close")}
            if not all(positive(n) for n in prices.values()):
                continue
            if min(prices.values()) != prices["low"] or max(prices.values()) != prices["high"]:
                continue
            volume = raw.get("volume") or []
            v = volume[i] if i < len(volume) else None
            t = session(stamp)
            observations[t] = {"time": t, **prices, "volume": v if positive(v) or v == 0 else None}
        except (KeyError, TypeError, ValueError, IndexError, OverflowError, OSError):
            continue
    points = [observations[k] for k in sorted(observations)]
    if len(points) < 2:
        raise ValueError("Insufficient history")
    actions = []
    for key in ("splits", "dividends"):
        for e in ((chart.get("events") or {}).get(key) or {}).values():
            if not isinstance(e, dict) or not positive(e.get("date")):
                continue
            t = session(e["date"])
            if key == "splits" and positive(e.get("numerator")) and positive(e.get("denominator")):
                actions.append({"time": t, "kind": "split", "value": e["numerator"] / e["denominator"]})
            elif key == "dividends" and positive(e.get("amount")):
                actions.append({"time": t, "kind": "dividend", "value": e["amount"], "currency": e.get("currency") or currency})
    return {"symbol": symbol, "ticker": ticker, "currency": currency, "points": points,
            "unit": "points" if ticker.startswith("^") else currency,
            "source": "Yahoo Finance · Chart", "events": sorted(actions, key=lambda row: row["time"]),
            "as_of": datetime.fromtimestamp(points[-1]["time"], UTC).date().isoformat()}


async def native_history(symbol: str, period: Window):
    if not SYMBOL.fullmatch(symbol):
        raise ValueError("Invalid symbol")
    if market_data_service.demo_mode:
        raise RuntimeError("Native history unavailable in demo")
    ticker = market_data_service.normalize_ticker(symbol)
    # The existing chart cache coalesces in-flight requests and retains the last valid feed.
    chart = await market_data_service.yahoo.chart(
        ticker, "5y" if period == "3y" else period, "1d", normalize_symbol=False,
    )
    out = read_chart(symbol, ticker, chart)
    if period == "3y":
        end = date.fromisoformat(out["as_of"])
        try:
            start = end.replace(year=end.year - 3)
        except ValueError:
            start = end.replace(year=end.year - 3, day=28)
        since = (start - date(1970, 1, 1)).days * 86400
        for key in ("points", "events"):
            out[key] = [item for item in out[key] if item["time"] >= since]
    return out
