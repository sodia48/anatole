"""Official fixed-income observations. No interpolation or forward filling."""
from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Callable

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.services.bank_of_canada import CURVE_SERIES, VALET_URL, _history_start

logger = logging.getLogger(__name__)
_cache = shared_data_hub.cache("rate-series-v3", max_entries=24)
BOC = "Bank of Canada"
UST = "U.S. Treasury"
OECD = "OECD"
ZERO_CURVE = "https://www.bankofcanada.ca/rates/interest-rates/bond-yield-curves/"
ZERO_CSV = "https://www.bankofcanada.ca/stats/results/csv"
US_SOURCE = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"
US_ARCHIVE = "https://home.treasury.gov/system/files/276/yield-curve-rates-1990-2024.csv"
COUNTRIES = {
    "CAN": ("CA", "CAD"), "USA": ("US", "USD"), "GBR": ("GB", "GBP"),
    "FRA": ("FR", "EUR"), "DEU": ("DE", "EUR"), "JPN": ("JP", "JPY"),
    "AUS": ("AU", "AUD"), "CHE": ("CH", "CHF"),
}
OECD_DATA = (
    "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/"
    + "+".join(COUNTRIES) + ".M.IRLT.PA....."
)
BILLS = {"1M": "TB.CDN.30D.MID", "3M": "TB.CDN.90D.MID",
         "6M": "TB.CDN.180D.MID", "1Y": "TB.CDN.1Y.MID"}
BONDS = ("2Y", "3Y", "5Y", "7Y", "10Y", "Long")
CANADIAN = {
    **BILLS, **{key: CURVE_SERIES[key][0] for key in (*BONDS, "Real Long", "Policy")},
    "CPI": "STATIC_TOTALCPICHANGE", "InflationSpread": "STATIC_ATABLE_V122544_V122553",
    "CADUSD": "FXUSDCAD",
}
LENDING = {
    "Prime": "V80691311", "Mortgage5Y": "V80691335",
    "Mortgage": "V122667781", "MortgageInsured": "V122667775", "MortgageFixed5Plus": "V122667786",
    "Loans": "V122667804", "Consumer": "V122667803", "Business": "V122667816",
}
US_COLUMNS = {**{f"{m}M": f"{m} Mo" for m in (1, 3, 6)},
              **{f"{y}Y": f"{y} Yr" for y in (1, 2, 3, 5, 7, 10, 20, 30)}}


def today() -> date:
    return datetime.now(UTC).date()


def _start() -> str:
    # Buffer for holidays, the weekly zero-coupon file and the 10-year comparison.
    return (_history_start(today(), "10Y") - timedelta(days=56)).isoformat()


def _iso(value: str, end: date) -> str | None:
    try:
        day = date.fromisoformat(value)
    except (ValueError, TypeError):
        return None
    if day <= end and day.year >= 1900:
        return day.isoformat()
    return None


def _number(raw, *, scale: int = 1) -> float | None:
    if isinstance(raw, bool):
        return None
    try:
        value = float(raw) * scale
    except (ValueError, TypeError, OverflowError):
        return None
    if -10 <= value <= 100:
        return round(value, 6)
    return None


def _valet(data: bytes, codes: dict[str, str]) -> dict:
    payload = json.loads(data)
    by_key = {key: {} for key in codes}
    end = today()
    for row in payload["observations"]:
        if not isinstance(row, dict) or not (day := _iso(row.get("d"), end)):
            continue
        for key, code in codes.items():
            raw = row.get(code)
            if not isinstance(raw, dict) or (value := _number(raw.get("v"))) is None:
                continue
            if key == "CADUSD":
                # Valet reports CAD for one USD, our chart asks for USD per CAD.
                if value <= 0:
                    continue
                value = round(1 / value, 8)
            by_key[key][day] = value
    return by_key


def _csv(data: bytes):
    return csv.DictReader(io.StringIO(data.decode("utf-8-sig")), skipinitialspace=True)


def _zero(data: bytes) -> dict:
    end, result = today(), {}
    for row in _csv(data):
        day = _iso(row.get("Date"), end)
        value = _number(row.get("ZC3000YR"), scale=100)
        if day and value is not None:
            result[day] = value
    return {"30Y": result}


def _treasury(data: bytes) -> dict:
    end, start = today(), _start()
    by_key = {key: {} for key in US_COLUMNS}
    for row in _csv(data):
        try:
            m, d, y = (row.get("Date") or "").split("/")
            # The official 1990-2024 bulk file uses a two-digit year.
            year = int(y) + (1900 if int(y) >= 90 else 2000) if len(y) == 2 else int(y)
            day = date(year, int(m), int(d))
        except (ValueError, OverflowError):
            continue
        stamp = day.isoformat()
        if day > end or stamp < start:
            continue
        for key, column in US_COLUMNS.items():
            if (value := _number(row.get(column))) is not None:
                by_key[key][stamp] = value
    return by_key


def _monthly(data: bytes) -> dict:
    end, result = today(), {code: {} for code, _ in COUNTRIES.values()}
    for row in _csv(data):
        area = row.get("REF_AREA")
        if (area not in COUNTRIES or row.get("FREQ") != "M" or row.get("MEASURE") != "IRLT"
                or row.get("UNIT_MEASURE") != "PA" or row.get("UNIT_MULT") != "0"
                or row.get("METHODOLOGY") != "N" or row.get("OBS_STATUS") not in ("A", "P")):
            continue
        day = _iso((row.get("TIME_PERIOD") or "") + "-01", end)
        value = _number(row.get("OBS_VALUE"))
        if day and value is not None:
            result[COUNTRIES[area][0]][day] = value
    return result


async def _batch(name: str, url: str, params: dict, parser: Callable, ttl: int) -> dict:
    """Keep the last valid observation per series, including on a partial feed."""
    async def load():
        response = await shared_http_client.request(
            "GET", url, params=params, attempts=1, timeout=7, follow_redirects=False,
        )
        if response.status_code != 200 or not 0 < len(response.content) <= 6_500_000:
            raise ValueError("Unexpected rates payload")
        parsed = await asyncio.to_thread(parser, response.content)
        if not any(parsed.values()):
            raise ValueError("No valid observations")
        previous = _cache.peek(name) or {}
        checked = datetime.now(UTC).isoformat()
        current = {}
        for key, values in parsed.items():
            old = previous.get(key)
            if old and (not values or max(values) < old["history"][-1][0]):
                current[key] = {**old, "stale": True}
            elif values:
                # Keep older observations when the upstream publishes a rolling
                # window. Revisions replace the same observation, never append it.
                history = dict(old["history"]) if old else {}
                history.update(values)
                current[key] = {"history": sorted(history.items()), "checked_at": checked, "stale": False}
        return current

    try:
        rows = await _cache.get_or_load(name, load, fresh_seconds=ttl, stale_seconds=max(ttl, 7 * 86400))
    except Exception as exc:
        logger.warning("rates_unavailable source=%s error=%s", name, type(exc).__name__)
        return {}
    if _cache.peek(name, max_age_seconds=ttl) is None:
        return {key: {**entry, "stale": True} for key, entry in rows.items()}
    return rows


def series(entry: dict | None, code: str, source: str, url: str, frequency: str = "daily",
           unit: str = "%", lag: int | None = None) -> dict:
    row = entry or {}
    history = row.get("history", [])
    last, value = history[-1] if history else (None, None)
    tolerance = lag or {"daily": 5, "weekly": 13, "monthly": 85}[frequency]
    stale = row.get("stale") or (last and (today() - date.fromisoformat(last)).days > tolerance)
    return {
        "id": code, "source": source, "url": url, "frequency": frequency, "unit": unit,
        "latest": value, "date": last, "history": history, "checked_at": row.get("checked_at"),
        "freshness": "unavailable" if not history else "stale" if stale else "delayed",
    }


async def canadian(*, lending: bool = False) -> dict:
    codes = LENDING if lending else CANADIAN
    rows = await _batch(
        "lending" if lending else "canada", VALET_URL.format(series=",".join(codes.values())),
        {"start_date": _start()}, lambda data: _valet(data, codes), 21600 if lending else 1800,
    )
    result = {}
    for key, code in codes.items():
        frequency = ("weekly" if key in ("Mortgage5Y", "Prime") else
                     "monthly" if lending or key in ("CPI", "InflationSpread") else "daily")
        unit = {"CADUSD": "USD/CAD", "InflationSpread": "pp"}.get(key, "%")
        result[key] = series(rows.get(key), code, BOC, VALET_URL.format(series=code), frequency, unit)
    return result


async def zero_coupon() -> dict:
    rows = await _batch("zero", ZERO_CSV, {
        "lookupPage": "lookup_yield_curve.php", "startRange": "1986-01-01",
        "searchRange": "", "dFrom": _start(), "dTo": today().isoformat(),
    }, _zero, 86400)
    return series(rows.get("30Y"), "ZC3000YR", BOC, ZERO_CURVE, lag=28)


async def treasury() -> dict:
    year = today().year
    # One bulk file and annual CSVs since it ends; older files are shared for a week.
    requests = [_batch("us-archive", US_ARCHIVE, {}, _treasury, 7 * 86400)]
    for y in range(max(2025, year - 10), year + 1):
        url = f"{US_SOURCE}/daily-treasury-rates.csv/{y}/all"
        params = {"type": "daily_treasury_yield_curve", "field_tdr_date_value": y,
                  "page": "", "_format": "csv"}
        requests.append(_batch(f"us-{y}", url, params, _treasury, 3600 if year == y else 7 * 86400))
    parts = await asyncio.gather(*requests)
    output = {}
    for key, name in US_COLUMNS.items():
        rows = [part[key] for part in parts if key in part]
        result = {}
        for row in rows:
            result.update(row["history"])
        entry = {**rows[-1], "history": sorted(result.items())} if rows else None
        output[key] = series(entry, name, UST, US_SOURCE + "/daily-treasury-rates")
        output[key]["partial"] = len(rows) < len(parts)
    return output


async def oecd() -> dict:
    rows = await _batch("oecd", OECD_DATA, {"startPeriod": _start()[:7], "format": "csvfile"}, _monthly, 86400)
    return {country: {
        **series(rows.get(country), f"{area}.M.IRLT.PA", OECD, OECD_DATA + "?format=csvfile", "monthly"),
        "currency": currency,
    } for area, (country, currency) in COUNTRIES.items()}
