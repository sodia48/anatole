"""Fiscal disclosures have no transaction day. Never turn them into dated rounds."""
from datetime import UTC, datetime
from decimal import Decimal
import json
from pathlib import Path
import re

import httpx

ROOT = "https://data.novascotia.ca"
META = ROOT + "/api/views/qbpb-7r4c.json"
FEED = ROOT + "/resource/qbpb-7r4c.json"
SEED = Path(__file__).resolve().parents[1] / "data/pm_nsff.json"
LICENSE = "Nova Scotia Open Government Licence"


def normalize(rows):
    years = {}
    if not rows or len(rows) >= 1000:
        raise ValueError("Empty or truncated portfolio")
    for row in rows:
        year = row["fiscal_year"]
        if not re.fullmatch(r"20\d\d-20\d\d", year) or int(year[:4]) + 1 != int(year[-4:]):
            raise ValueError("Invalid fiscal period")
        company = " ".join(row["company"].split())
        amount = Decimal(row["investment_amount"]) * 100
        if not company or len(company) > 180 or not amount.is_finite() or not 0 < amount < 10**14 or int(amount) != amount:
            raise ValueError("Invalid investment")
        entries = years.setdefault(year, {})
        if company.casefold() in {s.casefold() for s in entries}:
            raise ValueError("Ambiguous investment")
        entries[company] = int(amount)
    return years


def refresh(before, client):
    meta = client.get(META)
    meta.raise_for_status()
    info = meta.json()
    if info["license"]["name"] != LICENSE or info["id"] != "qbpb-7r4c":
        raise ValueError("Check dataset and licence")
    revision = info["rowsUpdatedAt"]
    if before.get("revision", 0) > revision:
        raise ValueError("Stale portfolio")
    headers = {"If-None-Match": before["etag"]} if before.get("etag") and before["revision"] == revision else {}
    response = client.get(FEED, params={"$limit": 1000}, headers=headers)
    if response.status_code == 304 and headers:
        return before
    response.raise_for_status()
    years = normalize(response.json())
    changes = list(before.get("changes", []))
    for year, entries in before.get("years", {}).items():
        if not entries.keys() <= years.get(year, {}).keys():
            raise ValueError("Incomplete portfolio")
        for name, previous in entries.items():
            if years[year][name] != previous:
                changes.append([year, name, previous, revision])
    return dict(years=years, changes=changes, revision=revision, etag=response.headers.get("etag"),
                retrieved=datetime.now(UTC).date().isoformat())


def collect(before):
    with httpx.Client(timeout=20, headers={"User-Agent": "Anatole/4.0 open data"}) as client:
        return refresh(before, client)


def snapshot(cache):
    return cache.get("nsff") or json.loads(SEED.read_text("utf8"))


def portfolio(doc):
    return dict(url=ROOT + "/datasets/qbpb-7r4c", license="https://novascotia.ca/opendata/licence.asp",
                retrieved=doc["retrieved"], years=[
                    dict(year=year, total=sum(entries.values()) / 100,
                         items=[[k, v / 100] for k, v in sorted(entries.items())])
                    for year, entries in sorted(doc["years"].items(), reverse=True)
                ])
