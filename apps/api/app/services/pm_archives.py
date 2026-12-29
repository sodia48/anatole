"""Separate archives. Index checks are read-only and never publish into the ledger."""
from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.services.pm_index import norm, today

DATA = Path(__file__).resolve().parents[1] / "data"
NOTICES = DATA / "pm_archive_notices.json"
RIGHTS = DATA / "pm_archive_rights.json"
LICENSE = "https://www.gov.mb.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf"
CREDIT = ("Contains information from the Government of Manitoba, licensed under the "
          "OpenMB Information and Data Use License (Manitoba.ca/OpenMB)")
HEADERS = {"Cache-Control": "private, no-store, max-age=0"}
PAGE_SIZE = 2
# The reviewed projection is narrower than either licence. A rights record can
# withdraw it, but changing data and its adjacent hash cannot admit new facts.
APPROVED = {
    ("23442", 1): "77c63b54581886627bb2dee7cecd2c832eb2361d17e8960605acc85c0ed8ca9a",
    ("24159", 1): "b763192e61f22b947625e5ffe9572ff8d1c431a161514754ed454246b2481e9d",
    ("1238", 1): "54288909b8255b723425d4e117acd756267864240d50c546d49389514c1f6ef9",
    ("27654", 1): "411e2d69c231e4b9921acd26a83d46f07ded03bbaa147eb554a9dfae7d2048d7",
    ("26164", 1): "11f90fb6e057d12ac5ebe650454d9e54c40b23e092b6916b7a8258890fd3c32c",
    ("24642", 1): "30737d4ce6afa24cab1132246b27522e8e2e0042e7dc253862bdb678d5353f70",
    ("ca-ma-ccs-complete-20110107", 1): "a7d0533d9e15c316b905e045b20512040bdee9aebef86e1b6be6951d986cfa1a",
}


def certified(record, right):
    return (right.accessed_on == "2026-12-28"
            and APPROVED.get((record["item"], right.revision)) == right.sha256 == digest(record))


class Query(BaseModel):
    model_config = ConfigDict(extra="forbid")
    collection: Literal["documents", "acquisitions", "reports"] = "documents"
    year: str = Field("", pattern=r"^(|[0-9]{4})$")
    kind: Literal["", "asset_agreement", "investment_links", "bond_offer", "reported_transfer"] = ""
    q: str = Field("", max_length=80)
    page: str = Field("1", pattern=r"^[1-9][0-9]{0,4}$")
    version: str = Field("", pattern=r"^(|[0-9a-f]{64})$")


class Right(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(gt=0)
    source: str
    accessed_on: str
    license: Literal["OpenMB-1.0"]
    use: Literal["organizational_facts"]
    withdrawn_through: int = Field(ge=0)
    expires_on: str | None = None
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate archive key")
    return obj


def day(value):
    parsed = date.fromisoformat(value)
    if parsed.isoformat() != value:
        raise ValueError("Expected a civil date")
    return parsed


def checked(record, right, now):
    # Expired or withdrawn editions never fall back to an earlier version.
    if right.withdrawn_through >= right.revision or (right.expires_on is not None and day(right.expires_on) <= now):
        return None
    published = day(record["published_on"])
    accessed = day(right.accessed_on)
    item = record["item"]
    path = {"26164": "print,index.html", "1238": "index.fr.html"}.get(item, "index.html")
    url = f"https://news.gov.mb.ca/news/{path}?item={item}&posted={published}"
    if (not re.fullmatch(r"[0-9]+", item) or right.source != url or not certified(record, right)
            or published.year < 1996 or accessed < published or record["province"] != "MB"
            or record["effective_on"] is not None):
        raise ValueError("Unreviewed notice")
    if accessed > now:
        return None
    allowed = {"item", "revision", "published_on", "effective_on", "kind", "province", "parties", "keys"}
    kind = record["kind"]
    if kind == "asset_agreement":
        allowed.update(("buyer", "facilities", "scope"))
        if (type(record["facilities"]) is not int or type(record["scope"]) is not int
                or not 0 < record["facilities"] <= record["scope"]):
            raise ValueError("Invalid asset scope")
    elif kind == "investment_links":
        allowed.add("fund")
    elif kind == "reported_transfer":
        # One documentary fact per source, with no inferred transaction date or ISO currency.
        fields = {"23442": {"stake_percent", "price_units", "symbol"},
                  "24159": {"buyer", "event_year"}, "1238": {"buyer", "seller"}}
        allowed.update(fields[item])
        if item == "23442":
            if (type(record["stake_percent"]) is not int or not 0 < record["stake_percent"] <= 100
                    or type(record["price_units"]) is not int or record["price_units"] <= 0
                    or record["symbol"] != "$"):
                raise ValueError("Invalid minority transfer")
        if item == "24159" and (type(record["event_year"]) is not int
                                or not 1996 <= record["event_year"] <= published.year):
            raise ValueError("Invalid year-only evidence")
    elif kind == "bond_offer":
        allowed.update(("city", "nominal", "symbol"))
        if type(record["nominal"]) is not int or record["nominal"] <= 0 or record["symbol"] != "$":
            raise ValueError("Invalid offer")
    else:
        raise ValueError("Unsupported notice")
    keys, parties = record["keys"], record["parties"]
    if (set(record) != allowed or not isinstance(keys, list) or not isinstance(parties, list)
            or not keys or len(set(keys)) != len(keys) or len(parties) != len(keys)
            or any(not re.fullmatch(f"source:openmb:{item}:[a-z0-9-]+", k) for k in keys)
            or any(not isinstance(n, str) or not norm(n) for n in parties)
            or any(not isinstance(record[k], str) or not norm(record[k])
                   for k in ("buyer", "seller", "fund", "city") if k in allowed)
            or len(set(map(norm, parties))) != len(parties)
            or (kind != "investment_links" and len(keys) != 1)):
        raise ValueError("Invalid fact identity")
    return dict(record, source=url, reviewed_on=right.accessed_on)


def read_notices(now):
    # Read the current approval file on every request. This is a local file gate, not a shared authority.
    raw = json.loads(NOTICES.read_bytes(), object_pairs_hook=unique)
    policy = json.loads(RIGHTS.read_bytes(), object_pairs_hook=unique)
    if not isinstance(raw, list) or not isinstance(policy, dict):
        raise ValueError("Bad archive")
    latest = {}
    seen = {}
    for record in raw:
        item, rev = record["item"], record["revision"]
        if type(rev) is not int or rev < 1 or not isinstance(item, str):
            raise ValueError("Invalid edition")
        stamp = digest(record)
        if seen.setdefault((item, rev), stamp) != stamp:
            raise ValueError("Conflicting versions")
        if item not in latest or latest[item]["revision"] < rev:
            latest[item] = record

    rows = []
    for item, record in latest.items():
        if item not in policy:
            continue
        right = Right.model_validate(policy[item])
        if record["revision"] != right.revision:
            continue
        row = checked(record, right, now)
        if row:
            rows.append(row)
    return sorted(rows, key=lambda r: (r["published_on"], r["item"]), reverse=True)


def archives(request: Request, response: Response):
    response.headers.update(HEADERS)
    if os.environ.get("PM_DOCUMENTED_ARCHIVES", "1") != "1":
        raise HTTPException(404, "Not found", headers=HEADERS)
    now = today()
    params = request.query_params
    try:
        if len(params.multi_items()) != len(params):
            raise ValueError("Ambiguous query")
        f = Query.model_validate(dict(params))
        transfers = f.collection == "acquisitions"
        reports = f.collection == "reports"
        if transfers and os.environ.get("PM_HISTORICAL_TRANSFERS", "1") != "1":
            raise HTTPException(404, "Not found", headers=HEADERS)
        latest_year = 2016 if transfers else now.year
        if (f.year and not 1996 <= int(f.year) <= latest_year) or (f.q and not norm(f.q)) or (f.collection != "documents" and f.kind):
            raise ValueError("Invalid filter")
    except ValueError:
        raise HTTPException(422, "Invalid archive query", headers=HEADERS) from None
    try:
        if transfers:
            from app.services.pm_archive_acquisitions import ORDER, read_transfers

            rows, edition = read_transfers(now)
            credit, authority = "2015 SCC 3 · [2015] 1 RCS / SCR 161 · § 7", ORDER
        elif reports:
            from app.services import pm_archive_reports

            rows = pm_archive_reports.read_reports(now)
            edition = pm_archive_reports.check_current_index(rows, now)
            credit, authority = pm_archive_reports.CREDIT, pm_archive_reports.LICENSE
        else:
            rows = read_notices(now)
            edition = None
            credit, authority = CREDIT, LICENSE
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError):
        raise HTTPException(503, "Archive unavailable", headers=HEADERS) from None
    date_field = {"acquisitions": "effective_on", "reports": "edition_month", "documents": "published_on"}[f.collection]
    selected = [
        row for row in rows if (not f.year or row[date_field][:4] == f.year)
        and (not f.kind or row["kind"] == f.kind)
        and (not f.q or any(norm(f.q) in norm(name) for name in
                            [*row["parties"], row.get("buyer"), row.get("seller"), row.get("fund"), row.get("city"), row.get("site")]))
    ]
    page = int(f.page)
    version = digest([f.collection, f.year, f.kind, f.q, edition, selected])
    if (f.version or page > 1) and f.version != version:
        raise HTTPException(409, "Reopen archive", headers=HEADERS)
    start = (page - 1) * PAGE_SIZE
    if page > 1 and start >= len(selected):
        raise HTTPException(404, "Page unavailable", headers=HEADERS)
    return dict(items=selected[start:start + PAGE_SIZE], total=len(selected), page=page,
                more=len(selected) > start + PAGE_SIZE, version=version, latest_year=latest_year, collection=f.collection,
                attribution=credit, license_url=authority)
