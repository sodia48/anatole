"""Yukon public reports. The month describes the edition, never a legal closing date."""
from __future__ import annotations

import json
import re
from typing import Literal

from app.services.pm_archives import DATA, Right, day, digest, unique


REPORTS = DATA / "pm_archive_reports.json"
RIGHTS = DATA / "pm_archive_report_rights.json"
LICENSE = "https://yukon.ca/en/your-government/open-government/open-government-licence-yukon"
CREDIT = "Contains information licensed under the Open Government Licence – Yukon."
# Each reviewed edition pins the exact institutional fields, PDF(s), pages and
# catalogue. A change to the adjacent rights file cannot admit new material.
REVIEWED = {
    ("17cb4522-5b4e-4960-8133-3c0d6b11ee25", 1): (
        "ca-yt:minto-mine:pembridge:2019",
        "5289c73b37eaffb76be9096c2147cb515554982dda09afce1d79a0cd297f5138",
    ),
    ("5e2fd439-a77e-4985-a9ee-73e8a0f8dab8", 1): (
        "ca-yt:alexco:hecla:2022",
        "7adefc84a85584daa76dc39694156d8a882bae5aff9e55f184cec37f73b5697a",
    ),
}


class ReportRight(Right):
    license: Literal["OGL-Yukon-2.0"]


def month(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", value) or value < "1996-01":
        raise ValueError("Invalid report month")
    return value


def read_reports(now):
    rows = json.loads(REPORTS.read_bytes(), object_pairs_hook=unique)
    rights = json.loads(RIGHTS.read_bytes(), object_pairs_hook=unique)
    if not isinstance(rows, list) or not isinstance(rights, dict):
        raise ValueError("Invalid report file")
    latest = {}
    seen = {}
    for row in rows:
        key, revision = row["item"], row["revision"]
        if not isinstance(key, str) or type(revision) is not int or revision < 1:
            raise ValueError("Invalid report edition")
        signature = digest(row)
        if seen.setdefault((key, revision), signature) != signature:
            raise ValueError("Conflicting report editions")
        if key not in latest or latest[key]["revision"] < revision:
            latest[key] = row

    result = []
    for key, row in latest.items():
        if key not in rights:
            continue
        grant = ReportRight.model_validate(rights[key])
        if (row["revision"] != grant.revision or grant.withdrawn_through >= grant.revision
                or (grant.expires_on is not None and day(grant.expires_on) <= now)):
            continue
        fact_key, expected = REVIEWED[(key, grant.revision)]
        if (grant.accessed_on != "2026-12-28" or grant.source != row["catalogue"]
                or grant.sha256 != expected or digest(row) != expected or row["keys"] != [fact_key]
                or row["published_on"] is not None or row["effective_on"] is not None):
            raise ValueError("Unverified report")
        reviewed = day(grant.accessed_on)
        edition = month(row["edition_month"])
        announced = month(row["announced_month"])
        effective = row["effective_month"]
        if (edition > reviewed.isoformat()[:7] or announced > edition
                or (effective is not None and not announced <= month(effective) <= edition)):
            raise ValueError("Inconsistent dates")
        if reviewed <= now:
            result.append(dict(row, reviewed_on=grant.accessed_on))
    return sorted(result, key=lambda r: (r["edition_month"], r["item"]), reverse=True)
