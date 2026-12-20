"""Canadian business cycle inputs. Separate WDS rates from the public insolvency workbook."""
from __future__ import annotations

import asyncio
import io
import json
import math
import re
import zipfile
from datetime import UTC, date, datetime
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from openpyxl import load_workbook

from app.core.data_hub import shared_data_hub
from app.services.provincial_statistics import WDS_BASE, _scaled_value

# (product, stable vector, cadence, base unit). GDP and components are SAAR in chained 2017 CAD.
VECTORS = {
    "Employment": (14100287, 2062811, "monthly", "persons"),
    "Unemployment": (14100287, 2062815, "monthly", "%"),
    "Housing": (34100158, 52300157, "monthly", "units"),
    "Prices": (18100205, 111955442, "monthly", "index"),
    "Retail": (20100067, 1446870181, "monthly", "CAD2017"),
    "Consumption": (36100104, 62305724, "quarterly", "CAD2017"),
    "Investment": (36100104, 62305733, "quarterly", "CAD2017"),
    "RealGDP": (36100104, 62305752, "quarterly", "CAD2017"),
}
OSB_ID = "746709f1-c729-44a1-ba84-7be5eadd3664"
OSB_URL = f"https://open.canada.ca/data/en/dataset/{OSB_ID}"
DATA = Path(__file__).resolve().parents[1] / "data"
_cache = shared_data_hub.cache("macro-lab-observations", max_entries=4)


def _point_series(history: dict[str, float], unit: str, frequency: str, url: str,
                  published: str | None, source: str) -> dict:
    rows = sorted(history.items())
    return dict(history=rows, latest=rows[-1][1], date=rows[-1][0], unit=unit, frequency=frequency,
                url=url, source=source, published_at=published, freshness="delayed")


def parse_statcan(payload: list) -> dict:
    series = {}
    for response in payload:
        obj = response.get("object") or {}
        if response.get("status") != "SUCCESS" or not isinstance(obj, dict):
            continue
        key = next((key for key, (pid, vid, *_) in VECTORS.items()
                    if pid == obj.get("productId") and vid == obj.get("vectorId")), None)
        if not key:
            continue
        pid, vid, cadence, unit = VECTORS[key]
        history, releases = {}, []
        for row in obj.get("vectorDataPoint", []):
            if row.get("securityLevelCode") not in (0, None):
                continue
            try:
                day = date.fromisoformat(row["refPer"])
            except (KeyError, TypeError, ValueError):
                continue
            value = _scaled_value(row)
            if day > datetime.now(UTC).date() or value is None or not math.isfinite(value):
                continue
            if cadence == "quarterly" and day.month not in (1, 4, 7, 10):
                continue
            history[day.isoformat()] = value
            if row.get("releaseTime"):
                releases.append(row["releaseTime"][:10])
        if history:
            series[key] = _point_series(history, unit, cadence,
                f"https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid={pid}01",
                max(releases, default=None), f"StatCan · v{vid}")
    return series


_MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()


def _osb_month(value: object) -> str | None:
    """The official header mixes Excel dates and bilingual labels, e.g. Feb/fév  2025."""
    if isinstance(value, date):
        year, month = value.year, value.month
    elif isinstance(value, str):
        match = re.fullmatch(r"([A-Za-z]{3})(?:/\S+)?\s+(\d{4})", value.strip())
        if not match or match[1].lower() not in _MONTHS:
            return None
        year, month = int(match[2]), _MONTHS.index(match[1].lower()) + 1
    else:
        return None
    if year < 1987 or date(year, month, 1) > datetime.now(UTC).date():
        return None
    return f"{year:04d}-{month:02d}-01"


def parse_osb(content: bytes, published: str | None) -> dict:
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        if sum(info.file_size for info in z.infolist()) > 30_000_000:
            raise ValueError("oversize workbook")
    book = load_workbook(io.BytesIO(content), read_only=True, data_only=True, keep_links=False)
    try:
        rows = book.active.iter_rows(max_row=20, values_only=True)
        dates = next(rows)
        region = None
        for row in rows:
            region = row[0] or region
            if str(region).split("/")[0].strip() != "Canada" or not str(row[1]).strip().startswith("Business Insolvencies/"):
                continue
            history = {}
            for header, count in zip(dates[2:], row[2:]):
                month = _osb_month(header)
                if not month or type(count) not in (int, float) or count < 0 or not float(count).is_integer():
                    continue
                if month in history and history[month] != count:
                    raise ValueError("conflicting OSB counts")
                history[month] = int(count)
            if history:
                return {"Insolvencies": _point_series(history, "cases", "monthly", OSB_URL, published, "BSF · OSB")}
        raise ValueError("missing Canadian business insolvency series")
    finally:
        book.close()


async def _wds():
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(f"{WDS_BASE}/getDataFromVectorsAndLatestNPeriods", json=[
            {"vectorId": vid, "latestN": 88 if cadence == "quarterly" else 252}
            for _, vid, cadence, _ in VECTORS.values()
        ])
        r.raise_for_status()
        series = parse_statcan(r.json())
        if not series:
            raise ValueError("WDS unavailable")
        return series


async def _osb():
    async with httpx.AsyncClient(timeout=9) as client:
        r = await client.get("https://open.canada.ca/data/api/3/action/package_show", params={"id": OSB_ID})
        r.raise_for_status()
        meta = r.json()["result"]
        file = next(x for x in meta["resources"] if x["format"] == "XLSX")
        url = urlsplit(file["url"])
        if url.scheme != "https" or url.netloc != "ised-isde.canada.ca" or not url.path.endswith(".xlsx"):
            raise ValueError("unexpected workbook origin")
        data = bytearray()
        async with client.stream("GET", file["url"]) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 5_000_000:
                    raise ValueError("oversize workbook")
        # The portal's resource modification date can predate the workbook observations.
        return await asyncio.to_thread(parse_osb, bytes(data), None)


@lru_cache(maxsize=1)
def _seed():
    return json.loads((DATA / "economic_observations.json").read_text(encoding="utf-8"))


async def _refresh(name, loader):
    return await asyncio.wait_for(loader(), timeout=14)


async def business_cycle() -> dict:
    series = {key: dict(value, freshness="stale") for key, value in _seed().items()}
    for name in ("wds", "osb"):
        group = _cache.peek(name, max_age_seconds=7 * 86400)
        if group:
            for key, observation in group.items():
                prev = series.get(key)
                if prev and observation["date"] < prev["date"]:
                    continue
                history = dict(prev["history"]) if prev else {}
                history.update(observation["history"])
                stale = _cache.peek(name, max_age_seconds=21600) is None
                series[key] = dict(observation, history=sorted(history.items()),
                                   freshness="stale" if stale else "delayed")
        if _cache.peek(name, max_age_seconds=21600) is None and name not in _tasks:
            _tasks[name] = asyncio.create_task(_warm(name, _wds if name == "wds" else _osb))
    return {"series": series}


_tasks: dict[str, asyncio.Task] = {}


async def _warm(name, loader):
    try:
        await _cache.get_or_load(name, lambda: _refresh(name, loader), fresh_seconds=21600, stale_seconds=7 * 86400)
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, zipfile.BadZipFile, RuntimeError):
        # Continue serving the last verified observations. Avoid retrying on each page view.
        await asyncio.sleep(180)
    finally:
        _tasks.pop(name, None)
