"""Bounded GLEIF legal-event monitor. This projection never writes PM events or KPIs."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.services import pm_watch

LOG = logging.getLogger(__name__)
KEY = "gleif-legal-ca-v1"
SEED = Path(__file__).resolve().parents[1] / "data" / "pm_gleif_ca.json"
SEED_HASH = "23426f2ac63110a59b4322e6f387595e975fc3829342d00259dd730c4ae31907"
KINDS = {"DISSOLUTION", "CHANGE_LEGAL_ADDRESS", "CHANGE_HQ_ADDRESS"}
# GENERAL alone does not establish institutional identity. Admission is
# independent of whether a display label was reviewed or is still attested.
GENERAL_ALLOWED = frozenset({"549300U6PU98BPOEO175", "549300FWR9RD1DO00T95"})
# Only reviewed corporate labels, and only when the response still attests them.
LABELS = {
    "549300U6PU98BPOEO175": "MCGREGOR & THOMPSON HARDWARE LTD.",
    "549300FWR9RD1DO00T95": "INDEPENDENT ELECTRIC SUPPLY INC.",
}
URL = "https://api.gleif.org/api/v1/lei-records?" + urlencode([
    ("filter[entity.legalAddress.country]", "CA"),
    ("filter[registration.status]", "RETIRED"),
    ("page[size]", 5),
    ("sort", "-registration.lastUpdateDate"),
])
TERMS = "https://www.gleif.org/en/meta/lei-data-terms-of-use"
MEDIA = "application/vnd.api+json"
LIMIT = 256_000


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def unique(pairs):
    value = dict(pairs)
    if len(pairs) != len(value):
        raise ValueError("duplicate JSON key")
    return value


def eligible(lei, category):
    if category == "GENERAL":
        return lei in GENERAL_ALLOWED
    return category == "FUND" and lei not in GENERAL_ALLOWED


def acquire():
    """One five-record page. No other path, pagination or retry."""
    if not enabled():
        raise PermissionError("legal feed disabled")
    req = Request(URL, headers={"Accept": MEDIA, "Accept-Encoding": "identity", "User-Agent": "Anatole-Open-Data/1.0"})
    with build_opener(NoRedirect).open(req, timeout=10) as response:
        if 300 <= response.status < 500:
            raise HTTPError(URL, response.status, "collection blocked", {}, None)
        if (response.status != 200 or response.geturl() != URL or response.headers.get_content_type() != MEDIA
                or response.headers.get("Content-Encoding", "identity") != "identity"):
            raise ValueError("unexpected response")
        raw = response.read(LIMIT + 1)
        if not 0 < len(raw) <= LIMIT or response.length not in (0, None):
            raise ValueError("invalid response size")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique), {
        "source": URL, "license": "CC0-1.0", "terms": TERMS, "received_at": datetime.now(UTC).isoformat(),
        "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
    }


def enabled():
    return os.environ.get("PM_GLEIF_LEGAL", "1") == "1"


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def instant(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)", value):
        raise ValueError("invalid UTC date")
    return datetime.fromisoformat(value)


def valid_lei(lei):
    if not isinstance(lei, str) or not re.fullmatch("[A-Z0-9]{18}[0-9]{2}", lei):
        return False
    return int("".join(str(int(c, 36)) for c in lei)) % 97 == 1


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Receipt(Strict):
    source: Literal[URL]
    license: Literal["CC0-1.0"]
    terms: Literal[TERMS]
    received_at: str
    sha256: str = Field(pattern="^[a-f0-9]{64}$")
    bytes: int = Field(gt=0, le=LIMIT)
    golden_copy: str
    population: int = Field(ge=5)


class Event(Strict):
    lei: str
    jurisdiction: str = Field(pattern=r"^CA(?:-(?:AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT))?$")
    organization: str | None
    category: Literal["GENERAL", "FUND"]
    registration: Literal["RETIRED"]
    entity: Literal["INACTIVE"]
    updated: str
    kind: Literal["DISSOLUTION", "CHANGE_LEGAL_ADDRESS", "CHANGE_HQ_ADDRESS"]
    status: Literal["COMPLETED", "WITHDRAWN_CANCELLED"]
    recorded: str
    effective: str
    validation: Literal["SUPPORTING_DOCUMENTS", "CONTRACTS", "OTHER_OFFICIAL_DOCUMENTS", "ACCOUNTS_FILING", "REGULATORY_FILING", "PUBLIC_DOCUMENTS"] | None

    def key(self):
        # This is our observation key. GLEIF supplies no unique event id in this response.
        return fingerprint([KEY, self.lei, self.kind, instant(self.effective).isoformat()])

    def check(self, receipt):
        if (not valid_lei(self.lei) or not eligible(self.lei, self.category)
                or self.organization is not None and (self.category != "GENERAL" or self.organization != LABELS.get(self.lei))):
            raise ValueError("unreviewed identity")
        if not (instant(self.effective).year >= 1996 and instant(self.effective) <= instant(receipt.golden_copy)
                and instant(self.recorded) <= instant(self.updated) <= instant(receipt.golden_copy)
                <= instant(receipt.received_at)):
            raise ValueError("inconsistent event times")


def project(payload, receipt):
    """Positive projection from one complete page. Discard raw content immediately."""
    meta, data = payload["meta"], payload["data"]
    page = meta["pagination"]
    if page["currentPage"] != 1 or page["perPage"] != 5 or not isinstance(data, list) or len(data) != 5:
        raise ValueError("partial page")
    edition = Receipt(**receipt, golden_copy=meta["goldenCopy"]["publishDate"], population=page["total"])
    seen, rows = set(), {}
    previous = instant(edition.golden_copy)
    for row in data:
        attrs = row["attributes"]
        ent, reg, lei = attrs["entity"], attrs["registration"], attrs["lei"]
        stamp = instant(reg["lastUpdateDate"])
        if (not valid_lei(lei) or lei in seen or row["id"] != lei or ent["legalAddress"]["country"] != "CA"
                or reg["status"] != "RETIRED" or stamp > previous):
            raise ValueError("wrong entity scope or order")
        seen.add(lei)
        previous = stamp
        if not eligible(lei, ent["category"]):
            continue
        name = LABELS.get(lei) if ent["category"] == "GENERAL" else None
        if name != ent.get("legalName", {}).get("name"):
            name = None
        for group in ent["eventGroups"]:
            for e in group["events"]:
                if e["type"] not in KINDS:
                    continue
                event = Event(lei=lei, jurisdiction=ent["jurisdiction"], organization=name, category=ent["category"],
                              registration=reg["status"], entity=ent["status"], updated=reg["lastUpdateDate"],
                              kind=e["type"], status=e["status"], effective=e["effectiveDate"],
                              recorded=e["recordedDate"], validation=e.get("validationDocuments"))
                event.check(edition)
                if rows.setdefault(event.key(), event) != event:
                    raise ValueError("ambiguous legal event")
    if not rows:
        raise ValueError("no eligible observations")
    return edition, rows


class Revision(Strict):
    event: Event
    edition: Receipt
    version: int = Field(ge=1)
    previous: str | None = Field(pattern="^[0-9a-f]{64}$")
    digest: str = Field(pattern="^[0-9a-f]{64}$")


class Ledger(Strict):
    schema_version: Literal[1]
    edition: Receipt
    entries: dict[str, Revision] = Field(min_length=1, max_length=2000)
    status: Literal["published", "unchanged", "unavailable", "blocked", "review", "inflight"]
    watermark: str
    checked: str


def unpack(raw):
    data = json.loads(raw, object_pairs_hook=unique)
    ledger = Ledger.model_validate(data["ledger"])
    if set(data) != {"ledger", "sha256"} or fingerprint(data["ledger"]) != data["sha256"]:
        raise ValueError("damaged checkpoint")
    if not instant(ledger.watermark) <= instant(ledger.edition.golden_copy) <= instant(ledger.edition.received_at) <= instant(ledger.checked):
        raise ValueError("invalid watermark")
    for key, row in ledger.entries.items():
        row.event.check(row.edition)
        if (row.event.key() != key or fingerprint(row.event.model_dump()) != row.digest
                or instant(row.edition.golden_copy) > instant(ledger.edition.golden_copy)
                or instant(row.event.updated) > instant(ledger.watermark)):
            raise ValueError("bad stored event")
    return ledger


def pack(ledger):
    payload = ledger.model_dump()
    return json.dumps({"ledger": payload, "sha256": fingerprint(payload)}, separators=(",", ":"), allow_nan=False)


def stage(previous, edition, rows):
    """Atomic merge: no inference from absence on a rolling page. Never advance on conflict."""
    if previous and (instant(edition.golden_copy) < instant(previous.edition.golden_copy)
                     or instant(edition.received_at) < instant(previous.edition.received_at)):
        raise ValueError("obsolete snapshot")
    entries = dict(previous.entries) if previous else {}
    if not rows:
        raise ValueError("no eligible observations")
    latest = {}
    for revision in entries.values():
        old_event = revision.event
        latest[old_event.lei] = max(instant(old_event.updated), latest.get(old_event.lei, instant(old_event.updated)))
    changed = 0
    for key, event in rows.items():
        if event.lei in latest and instant(event.updated) < latest[event.lei]:
            raise ValueError("older entity version")
        event.check(edition)
        digest = fingerprint(event.model_dump())
        old = entries.get(key)
        if old and old.digest == digest:
            continue
        if previous and instant(edition.golden_copy) == instant(previous.edition.golden_copy):
            raise ValueError("divergent snapshot")
        if old:
            if (instant(event.updated) <= instant(old.event.updated) or instant(event.recorded) < instant(old.event.recorded)
                    or old.event.status == "WITHDRAWN_CANCELLED"):
                raise ValueError("obsolete or conflicting revision")
        elif any(r.event.lei == event.lei and r.event.kind == event.kind and k not in rows
                 and r.event.status != "WITHDRAWN_CANCELLED" for k, r in entries.items()):
            # A date correction cannot be linked to a prior event by guessing.
            raise ValueError("ambiguous lineage")
        entries[key] = Revision(event=event, edition=edition, version=old.version + 1 if old else 1,
                                previous=old.digest if old else None, digest=digest)
        changed += 1
    watermark = max((x.event.updated for x in entries.values()), key=instant)
    ledger = Ledger(schema_version=1, entries=entries, edition=edition, checked=edition.received_at,
                    status="published" if changed else "unchanged", watermark=watermark)
    return unpack(pack(ledger)), changed


def _read(engine):
    table = pm_watch.imports
    with engine.connect() as tx:
        row = tx.execute(select(table.c.payload).where(table.c.source == KEY)).first()
    if row is not None:
        return unpack(row[0]), row[0]
    raw = SEED.read_bytes()
    if fingerprint(json.loads(raw, object_pairs_hook=unique)) != SEED_HASH:
        raise ValueError("invalid reviewed seed")
    return unpack(raw), None


def current(engine):
    return _read(engine)[0]


def _reserve(engine):
    """Commit before any IO with GLEIF. No lease expiry or automatic replay."""
    prior, raw = _read(engine)
    if prior.status in {"blocked", "inflight"}:
        return None
    pending = pack(prior.model_copy(update={"status": "inflight"}))
    unpack(pending)
    attempt = uuid4().hex
    table = pm_watch.imports
    with engine.begin() as tx:
        if raw is None:
            # Initial seed. A concurrent first writer wins by primary key.
            tx.execute(table.insert().values(source=KEY, payload=pending, stamp=attempt))
        else:
            changed = tx.execute(table.update().where(table.c.source == KEY, table.c.payload == raw)
                                 .values(payload=pending, stamp=attempt))
            if changed.rowcount != 1:
                raise ValueError("concurrent GLEIF reservation")
    return prior, pending, attempt


def scheduled(engine):
    """Called under pm_runtime.exclusive, once per due production cycle. Separate from V1."""
    if not enabled():
        return
    reservation = _reserve(engine)
    if reservation is None:
        return
    prior, pending, attempt = reservation
    count = 0
    try:
        result, count = stage(prior, *project(*acquire()))
    except HTTPError as exc:
        exc.close()
        result = prior.model_copy(update={"status": "blocked" if 300 <= exc.code < 500 else "unavailable"})
    except OSError:
        result = prior.model_copy(update={"status": "unavailable"})
    except (ValueError, KeyError, TypeError, IndexError, AttributeError):
        result = prior.model_copy(update={"status": "review"})
    if not enabled():
        return
    result.checked = datetime.now(UTC).isoformat()
    encoded = pack(result)
    unpack(encoded)
    # On a crash or failed commit the durable pending state keeps the last
    # valid observations readable, but prevents all further scheduled calls.
    table = pm_watch.imports
    with engine.begin() as tx:
        changed = tx.execute(table.update().where(table.c.source == KEY, table.c.payload == pending,
                                                  table.c.stamp == attempt)
                             .values(payload=encoded, stamp=result.checked))
        if changed.rowcount != 1:
            raise ValueError("concurrent GLEIF revision")
    LOG.info("pm_gleif status=%s changed=%d active=%d", result.status, count,
             sum(row.event.status == "COMPLETED" for row in result.entries.values()))


class EditionChanged(ValueError):
    pass


def public(engine, lei, page, version):
    if not enabled():
        raise PermissionError("legal feed disabled")
    ledger = current(engine)
    entries = [(k, r) for k, r in ledger.entries.items() if r.event.status == "COMPLETED"
               and (not lei or r.event.lei == lei)]
    entries.sort(key=lambda pair: (instant(pair[1].event.recorded), pair[0]), reverse=True)
    token = fingerprint([lei, ledger.edition.golden_copy, [(k, r.digest) for k, r in entries]])
    if (version or page > 1) and token != version:
        raise EditionChanged("page changed")
    offset = 10 * (page - 1)
    if offset and offset >= len(entries):
        raise EditionChanged("invalid page")
    return dict(items=[dict(**row.event.model_dump(), id=k, version=row.version,
                            fingerprint=row.digest, evidence=row.edition.model_dump(),
                            economic_transaction=False, funding=False, amount=None, currency=None)
                       for k, row in entries[offset:offset+10]],
                total=len(entries), more=len(entries)>offset+10, version=token, page=page,
                source=ledger.edition.model_dump(), checked=ledger.checked,
                status=ledger.status, watermark=ledger.watermark)
