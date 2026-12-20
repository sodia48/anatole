"""Dated Canadian bond ETF disclosures. Rights are operator-controlled, never provider-controlled."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
import os
import re
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import quote, urlsplit
from zoneinfo import ZoneInfo

import httpx
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from app.core.data_hub import shared_data_hub

log = logging.getLogger(__name__)
CACHE = shared_data_hub.cache("bond-etf-approved-v1", max_entries=8)
REFRESH = 6 * 3600
MAX_BYTES = 1_000_000
TORONTO = ZoneInfo("America/Toronto")


def _bmo(symbol, name):
    return ("BMO", "https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20"
            + quote(name + " Bond Index ETF") + "_Factsheet_EN_" + symbol + ".pdf")


VANGUARD = "https://www.vanguard.ca/en/product/etf/fixed-income/"
FUNDS = {
    **{ticker: ("iShares", "https://www.blackrock.com/ca/investors/en/products/" + identifier + "/")
       for ticker, identifier in {"XBB": "239493", "XSB": "239491", "XLB": "239489",
                                  "XCB": "239485", "XGB": "239486"}.items()},
    "ZAG": _bmo("ZAG", "Aggregate"),
    "ZFL": _bmo("ZFL", "Long Federal"),
    "ZCS": _bmo("ZCS", "Short Corporate"),
    "VAB": ("Vanguard", VANGUARD + "9552/vanguard-canadian-aggregate-bond-index-etf"),
    "VSB": ("Vanguard", VANGUARD + "9553/vanguard-canadian-short-term-bond-index-etf"),
}
# Metric -> scope unit, maximum age in calendar days, lower and upper bounds.
FIELDS = {
    "nav": ("CAD", 5, 0.000001, 1e7), "price": ("CAD", 5, 0.000001, 1e7),
    "ytm": ("%", 62, -20, 100), "effective_duration": ("yr", 62, -100, 100),
    "duration": ("yr", 62, 0, 100), "maturity": ("yr", 62, 0, 150),
    "coupon": ("%", 62, 0, 100), "aum": ("CAD", 62, 0, 1e15),
    "mer": ("%", 460, 0, 100), "management_fee": ("%", 460, 0, 100),
    "distribution": ("%", 62, 0, 100), "holdings": ("#", 62, 1, 1e7),
    "quality": ("%", 62, 0, 100), "sectors": ("%", 62, 0, 100),
    "geography": ("%", 62, 0, 100), "distributions": ("CAD/unit", 62, 0, 1e6),
    "performance": ("%", 62, -100, 100000),
}
HOSTS = {"www.blackrock.com", "df.bmogam.com", "www.bmogam.com", "www.vanguard.ca",
         "www.fundata.com", "api.fundata.com"}


class Grant(BaseModel):
    """Private operator manifest independent of the incoming observations."""
    model_config = ConfigDict(extra="forbid")
    agreement_ref: str = Field(min_length=1, max_length=120)
    valid_from: date
    valid_until: date
    automated_collection: StrictBool
    public_redistribution: StrictBool
    durable_retention: StrictBool
    derived_analytics: StrictBool
    feed: str = Field(min_length=1, max_length=1024)
    scope: dict[str, list[str]] = Field(min_length=1, max_length=len(FUNDS))

    @model_validator(mode="after")
    def _valid(self):
        if not (self.automated_collection and self.public_redistribution and self.durable_retention
                and self.derived_analytics and self.agreement_ref.strip()):
            raise ValueError("Authorization incomplete")
        if any(symbol not in FUNDS or not keys or set(keys) - FIELDS.keys() or len(set(keys)) != len(keys)
               for symbol, keys in self.scope.items()):
            raise ValueError("Unsupported scope")
        return self

    def current(self, day):
        return self.valid_from <= day <= self.valid_until


def _read(path: str):
    p = Path(path)
    if not p.is_absolute() or path.startswith(("//", "\\\\")) or p.is_symlink() or not p.is_file():
        raise ValueError("Regular local file required")
    with p.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("Feed too large")
    return data


async def _fetch(source: str):
    if "://" not in source:
        return await asyncio.to_thread(_read, source)
    url = urlsplit(source)
    if (url.scheme != "https" or url.netloc not in HOSTS or url.query or url.fragment
            or not re.fullmatch(r"/[A-Za-z0-9_./-]+\.json", url.path) or ".." in url.path):
        raise ValueError("Unsupported source")
    async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=6) as client:
        async with client.stream("GET", source, headers={"Accept-Encoding": "identity"}) as response:
            if response.status_code != 200 or response.headers.get("content-encoding", "identity") != "identity":
                raise ValueError("Feed unavailable")
            data = bytearray()
            async for part in response.aiter_raw():
                data.extend(part)
                if len(data) > MAX_BYTES:
                    raise ValueError("Feed too large")
            return bytes(data)


def _day(s: str, ceiling: date):
    d = date.fromisoformat(s)
    if d.isoformat() != s or d > ceiling:
        raise ValueError("Invalid observation date")
    return d


def _number(v, lo, hi):
    return type(v) in (float, int) and math.isfinite(v) and lo <= v <= hi


def _validate_metric(name: str, item: dict, today: date):
    if set(item) != {"as_of", "unit", "value"}:
        raise ValueError("Unexpected disclosure fields")
    as_of = _day(item["as_of"], today)
    unit, _, low, high = FIELDS[name]
    value = item["value"]
    if item["unit"] != unit:
        raise ValueError("Unit mismatch")
    if name in ("quality", "sectors", "geography"):
        if (not isinstance(value, dict) or not 1 <= len(value) <= 100
                or not all(0 < len(k.strip()) <= 60 and _number(v, 0, 100) for k, v in value.items())
                or not 0 < sum(value.values()) <= 100.15):
            raise ValueError("Invalid weights")
    elif name == "performance":
        # Cumulative net total returns only. A price return is calculated separately.
        if (not isinstance(value, dict) or set(value) != {"basis", "periods"}
                or value["basis"] != "cumulative_net_total" or not isinstance(value["periods"], dict)
                or not value["periods"] or set(value["periods"]) - {"ytd", "3mo", "6mo", "1y", "3y", "5y", "10y"}
                or not all(_number(v, low, high) for v in value["periods"].values())):
            raise ValueError("Invalid performance basis")
    elif name == "distributions":
        if (not isinstance(value, dict) or set(value) != {"complete_from", "basis", "payments"}
                or value["basis"] != "cash_per_split_adjusted_unit"
                or not isinstance(value["payments"], list) or len(value["payments"]) > 600):
            raise ValueError("Missing complete cash series")
        first = _day(value["complete_from"], as_of)
        prev = None
        for p in value["payments"]:
            if set(p) != {"ex_date", "pay_date", "cash", "reinvest_price"}:
                raise ValueError("Invalid cash record")
            ex = _day(p["ex_date"], as_of)
            if (ex < first or (prev and ex <= prev) or _day(p["pay_date"], as_of) < ex
                    or not _number(p["cash"], low, high)
                    or (p["reinvest_price"] is not None and not _number(p["reinvest_price"], 1e-6, 1e7))):
                raise ValueError("Unverified or duplicate cash record")
            prev = ex
    elif not _number(value, low, high) or (name == "holdings" and type(value) is not int):
        raise ValueError("Invalid metric")


def _unique(items):
    result = {}
    for k, value in items:
        if k in result:
            raise ValueError("Duplicate field")
        result[k] = value
    return result


def _validate(rows, grant, today, previous=None):
    if not isinstance(rows, dict) or not rows or set(rows) - grant.scope.keys():
        raise ValueError("Unauthorized or empty series")
    for symbol, fund in rows.items():
        if (set(fund) != {"manager", "currency", "metrics"} or fund["currency"] != "CAD"
                or fund["manager"] != FUNDS[symbol][0] or not isinstance(fund["metrics"], dict)
                or not fund["metrics"] or set(fund["metrics"]) - set(grant.scope[symbol])):
            raise ValueError("Issuer, currency or scope mismatch")
        for name, item in fund["metrics"].items():
            _validate_metric(name, item, today)
    for symbol, old in (previous or {}).items():
        for key, item in old["metrics"].items():
            new = rows.get(symbol, {}).get("metrics", {}).get(key)
            if not new or new["as_of"] < item["as_of"]:
                raise ValueError("Regression in the complete disclosure batch")
            if key == "distributions" and new["value"]["complete_from"] > item["value"]["complete_from"]:
                raise ValueError("Distribution history truncated")
    return rows


def _snapshot(grant, batch, now, status):
    funds, dates = {}, []
    coverage = dict.fromkeys(FIELDS, 0)
    today = now.astimezone(TORONTO).date()
    for symbol, (manager, url) in FUNDS.items():
        metrics = {}
        data = batch.get("rows", {}).get(symbol, {}).get("metrics", {})
        for name, (unit, lag, *_) in FIELDS.items():
            item = data.get(name)
            if item:
                day = _day(item["as_of"], today)
                dates.append(day)
                live = status == "available" and (today - day).days <= lag
                state = "available" if live else "stale"
                coverage[name] += int(live)
            else:
                state = "unavailable" if grant and name in grant.scope.get(symbol, []) else "rights_required"
            metrics[name] = {"status": state, "value": item["value"] if item else None, "unit": unit,
                             "as_of": item["as_of"] if item else None, "source_url": url}
        funds[symbol] = {"manager": manager, "source_url": url, "metrics": metrics}
    covered = sum(any(v["status"] == "available" for v in f["metrics"].values()) for f in funds.values())
    if not covered and dates:
        status = "stale"
    return dict(status=status, checked_at=batch.get("checked_at", now.isoformat()),
                as_of=max(dates).isoformat() if dates else None, total=len(FUNDS),
                covered=covered, coverage=coverage, funds=funds)


async def verified_data() -> dict:
    path = os.getenv("BOND_ETF_APPROVAL_FILE")
    now = datetime.now(UTC)
    today = now.astimezone(TORONTO).date()
    if not path:
        return _snapshot(None, {}, now, "unconfigured")
    grant = None
    try:
        raw = await asyncio.to_thread(_read, path)
        policy = Grant.model_validate(json.loads(raw, object_pairs_hook=_unique))
        if not policy.current(today) or path == policy.feed:
            raise ValueError("Missing active, separate approval")
        grant = policy
        key = hashlib.sha256(raw).hexdigest()

        async def load():
            content = await asyncio.wait_for(_fetch(policy.feed), 9)
            rows = json.loads(content, object_pairs_hook=_unique)
            previous = CACHE.peek(key) or {}
            return {"rows": _validate(rows, policy, today, previous.get("rows")),
                    "checked_at": datetime.now(UTC).isoformat()}

        batch = await CACHE.get_or_load(key, load, fresh_seconds=REFRESH, stale_seconds=7 * 86400)
        # Never treat a cache hit as authority. Re-check scope and validity even after a restart.
        _validate(batch["rows"], policy, today)
        status = "available" if CACHE.peek(key, max_age_seconds=REFRESH) else "stale"
        return _snapshot(policy, batch, now, status)
    except Exception as exc:
        log.warning("bond_funds_unavailable error=%s", type(exc).__name__)
        return _snapshot(grant, {}, now, "unavailable")
