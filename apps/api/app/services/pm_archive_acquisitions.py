"""Closed historical share transfers. No mutation of the existing transaction ledger."""
from __future__ import annotations

from contextlib import closing
import json
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services import pm_index as idx
from app.services.pm_archives import DATA, day, digest, unique


TRANSFERS = DATA / "pm_archive_acquisitions.json"
GRANTS = DATA / "pm_archive_acquisition_rights.json"
ORDER = "https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/"


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(gt=0)
    withdrawn_through: int = Field(ge=0)
    expires_on: str | None
    authority: Literal["SI/97-5"]
    use: Literal["unofficial_judgment_facts"]
    source: Literal["https://decisions.scc-csc.ca/scc-csc/scc-csc/en/14603/1/document.do#page=16"]
    accessed_on: str
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class Closing(BaseModel):
    # The first release is deliberately limited to the one reviewed transfer.
    # Another ruling or a date correction requires a new independent review.
    model_config = ConfigDict(extra="forbid", strict=True)
    item: Literal["ca-ma-ccs-complete-20110107"]
    revision: int = Field(gt=0)
    kind: Literal["share_acquisition"]
    status: Literal["closed"]
    buyer: Literal["CCS Corp."]
    target: Literal["Complete Environmental Inc."]
    included: Literal["Babkirk"]
    asset_province: Literal["BC"]
    effective_on: Literal["2011-01-07"]
    published_on: Literal["2015-01-22"]
    case: Literal["2015 SCC 3"]
    evidence_paragraph: Literal[7]
    discrepancy_paragraph: Literal[1]
    date_review: Literal["specific_closing_over_introductory_summary"]


def check_current_index(rows, today):
    """Reject an unverified index or a possible collision. Never match by name to enrich a company."""
    generation = idx.generation
    with closing(idx.connect()) as db:
        meta = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])
        if idx.blocked or idx.describe(meta, today) != "complete":
            raise ValueError("Unverified index")
        for row in rows:
            # This initial partition must precede all recorded deals, including checkpoint additions.
            if db.execute("SELECT 1 FROM events WHERE date<=? LIMIT 1", (row["effective_on"],)).fetchone():
                raise ValueError("Review overlapping periods")
            # A revised date, secondary mention or legacy ID may also refer to the transfer.
            if db.execute("""
                SELECT 1 FROM events e LEFT JOIN c ON c.id=e.company_id
                WHERE e.id=? OR lower(coalesce(c.name,'') || ' ' || coalesce(e.company_id,'') || ' ' || coalesce(e.info,''))
                LIKE '%complete%environ%' OR lower(e.info) LIKE '%babkirk%'
                OR lower(c.name) LIKE '%babkirk%' OR lower(e.company_id) LIKE '%babkirk%' OR lower(e.info) LIKE '%/14603/%'
                OR lower(e.info) LIKE '%2015 scc 3%' OR lower(e.info) LIKE '%2015 csc 3%'
                LIMIT 1
            """, (row["item"],)).fetchone():
                raise ValueError("Review possible prior record")
        if generation != idx.generation or idx.blocked or idx.today() != today:
            raise ValueError("Index changed during verification")


def read_transfers(today):
    raw = json.loads(TRANSFERS.read_bytes(), object_pairs_hook=unique)
    grants = json.loads(GRANTS.read_bytes(), object_pairs_hook=unique)
    if not isinstance(raw, list) or not isinstance(grants, dict):
        raise ValueError("Invalid historical register")
    latest, versions = {}, {}
    for record in raw:
        closing_record = Closing.model_validate(record)
        item = closing_record.item
        edition = (item, closing_record.revision)
        if versions.setdefault(edition, record) != record:
            raise ValueError("Conflicting transfer revision")
        if item not in latest or latest[item]["revision"] < closing_record.revision:
            latest[item] = record
    rows = []
    for key, record in latest.items():
        if key not in grants:
            continue
        grant = Grant.model_validate(grants[key])
        if grant.revision != record["revision"] or grant.withdrawn_through >= grant.revision:
            continue
        if grant.expires_on is not None and day(grant.expires_on) <= today:
            continue
        accessed = day(grant.accessed_on)
        if (grant.sha256 != digest(record) or
                not (1996 <= day(record["effective_on"]).year and
                     day(record["effective_on"]) < day("2016-12-20") and
                     day(record["effective_on"]) <= day(record["published_on"]) <= accessed)):
            raise ValueError("Unverified transfer")
        if accessed > today:
            continue
        rows.append(dict(record, source=grant.source, reviewed_on=grant.accessed_on,
                         price=None, currency=None, headquarters=None, listing_status=None,
                         funding=False, financing_amount=None, parties=[record["target"], record["included"]]))
    if rows:
        try:
            check_current_index(rows, today)
        except sqlite3.Error as exc:
            raise ValueError("Index unavailable") from exc
    return sorted(rows, key=lambda r: (r["effective_on"], r["item"]), reverse=True)
