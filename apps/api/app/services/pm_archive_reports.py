"""Yukon public reports. The month describes the edition, never a legal closing date."""
from __future__ import annotations

from contextlib import closing
from functools import lru_cache
import json
import re
import sqlite3
from typing import Literal

from app.services import pm_index as idx
from app.services.pm_archive_acquisitions import snapshot_key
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


# An exact subject here is a mention in a specific government edition, never
# a legal issuer ID. Reject possible overlaps for review. Never infer a link.
SUBJECTS = {
    "ca-yt:minto-mine:pembridge:2019": (
        ("Minto mine", "Pembridge Resources", "Capstone Mining Corp.", "Minto mine"),
        (r"minto (?:copper )?mines?|mines? (?:de (?:cuivre de )?)?minto", "pembridge", "capstone"),
    ),
    "ca-yt:alexco:hecla:2022": (
        ("Alexco Resource Corporation", "Hecla Mining Company", None, "Keno Hill mine"),
        ("alexco", "hecla", "keno hill"),
    ),
}


class ReportRight(Right):
    approved_resources: dict[str, Literal["OGL-Yukon-2.0"]]
    license: Literal["OGL-Yukon-2.0"]


def month(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", value) or value < "1996-01":
        raise ValueError("Invalid report month")
    return value


# Read only the event ledger and its linked names. Never mix separate events,
# or public support and deal participants sharing a local event identifier.
REFERENCES = """
WITH aliases AS (SELECT id, json_group_array(external_id) AS ids FROM alias GROUP BY id)
SELECT e.kind, e.id, e.company_id, e.info, c.name, json_extract(c.info,'$.aliases'), a.ids,
       (SELECT json_group_array(i.name) FROM participants p
        JOIN investors i ON i.id=p.investor_id
        WHERE p.event_id=e.id AND p.company_id=e.company_id)
FROM events e LEFT JOIN c ON c.id=e.company_id LEFT JOIN aliases a ON a.id=e.company_id
"""


def _names(value):
    if isinstance(value, dict):
        value = value.values()
    elif isinstance(value, str):
        if value:
            yield idx.norm(value)
        return
    elif not isinstance(value, list):
        return
    for child in value:
        yield from _names(child)


def _events(db, sources):
    for kind, identity, issuer, raw, name, aliases, ids, participants in db.execute(REFERENCES):
        info = json.loads(raw or "{}")
        source = sources[info["source_key"]]["source_url"] if info.get("source_key") else None
        # Separators prevent two independent aliases from creating a new name.
        values = [identity, issuer, name, source, info, json.loads(aliases or "[]"),
                  json.loads(ids or "[]"), json.loads(participants or "[]")]
        yield kind, " | ".join(_names(values))


@lru_cache(maxsize=4)
def _check_edition(snapshot, now, subjects):
    # A cache hit proves only the collision check on one immutable snapshot.
    # Resource rights and the active generation are revalidated on every read.
    checks = []
    for key, refs in subjects:
        markers = [re.compile(r"\b(?:" + m + r")\b") for m in SUBJECTS[key][1]]
        checks.append((tuple(idx.norm(value) for value in refs), markers, key))
    with closing(idx.connect()) as db:
        meta = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])
        if idx.describe(meta, now) != "complete":
            raise ValueError("Unverified index")
        for kind, text in _events(db, meta.get("sources", {})):
            for refs, markers, key in checks:
                if any(ref in text for ref in refs):
                    raise ValueError("Review source already referenced")
                target, buyer, other = (bool(marker.search(text)) for marker in markers)
                # A bare Minto is ambiguous. It needs a matching counterparty.
                related = key == "ca-yt:minto-mine:pembridge:2019" and re.search(r"\bminto\b", text)
                if ((target and kind in ("merger", "acquisition", "property"))
                        or ((target or related) and (buyer or other)) or (buyer and other)):
                    raise ValueError("Review possible prior event")


def _resource_ids(row):
    return tuple(v["url"].split("/resource/")[1].split("/")[0] for v in row["resources"].values())


def check_current_index(rows, now):
    if not rows:
        return None
    token = snapshot_key()
    subjects = tuple(
        (r["keys"][0], (r["item"], r["keys"][0], r["catalogue"], *_resource_ids(r)))
        for r in rows
    )
    try:
        _check_edition(token, now, subjects)
    except sqlite3.Error as exc:
        raise ValueError("Index unavailable") from exc
    if snapshot_key() != token or idx.today() != now:
        raise ValueError("Index changed during verification")
    return token[-1]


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
        subject, buyer, seller, site = SUBJECTS[fact_key][0]
        if (row["parties"], row["buyer"], row["seller"], row["site"]) != ([subject], buyer, seller, site):
            raise ValueError("Unknown documentary identity")
        if set(grant.approved_resources) != set(_resource_ids(row)):
            continue  # Withhold both languages if any linked resource is not reviewed.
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
