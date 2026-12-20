"""Private Markets opt-in subscriptions. Only the signed-in principal can read its state."""

from __future__ import annotations

from contextlib import closing
from hashlib import sha256
import json
import threading
from typing import Literal
from urllib.parse import parse_qsl, urlencode
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Column, MetaData, String, Table, Text, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.services import pm_index
from app.services.pm_queries import Filters

metadata = MetaData()
watch = Table(
    "private_market_watch",
    metadata,
    Column("user_id", String(36), primary_key=True),
    Column("payload", Text, nullable=False),
    Column("stamp", String(50)),
)
imports = Table(
    "private_market_batches",
    metadata,
    Column("source", String(40), primary_key=True),
    Column("stamp", String(50)),
    Column("payload", Text),
)
_lock = threading.RLock()
_ready = None
KINDS = {
    "funding": ["equity", "growth", "pe", "debt"],
    "acquisition": ["merger", "acquisition"],
    "support": [],
    "leadership": ["leadership"],
    "ipo": ["ipo_filing", "ipo_statement", "ipo_confirmed", "ipo_completed"],
}
EMPTY = '{"favorites":[],"alerts":[],"history":[],"searches":[]}'


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal[
        "favorite", "unfavorite", "save", "alert", "toggle_alert", "remove_alert", "remove_search"
    ]
    target_id: str = Field("", max_length=150, pattern="^[a-z0-9-]*$")
    kind: Literal["funding", "acquisition", "support", "leadership", "ipo"] | None = None
    name: str = Field("", max_length=60)
    query: str = Field("", max_length=1500)
    id: str = Field("", max_length=60, pattern="^[a-z0-9-]*$")


def prepare(engine):
    global _ready
    with _lock:
        if _ready is engine:
            return
        with engine.begin() as tx:
            if engine.dialect.name == "postgresql":
                tx.execute(text("SELECT pg_advisory_xact_lock(1933360872)"))
            metadata.create_all(tx)
        _ready = engine


def upsert(tx, target, key, data):
    insert = pg_insert if tx.dialect.name == "postgresql" else sqlite_insert
    tx.execute(
        insert(target).values(**key, **data).on_conflict_do_update(index_elements=list(key), set_=data)
    )


def _observations(db, rule):
    key = rule["target_id"]
    where = "e.company_id=?"
    names = KINDS[rule["kind"]]
    col = "e.kind" if names else "'support'"
    table = "events" if names else "support"
    if key.startswith("inv-"):
        where = (
            "e.id IN (SELECT event_id FROM participants WHERE investor_id=?)"
            if names
            else "e.company_id IN (SELECT company_id FROM participants WHERE investor_id=?)"
        )
    if names:
        where += (
            " AND e.status NOT IN ('cancelled','unconfirmed') AND e.kind IN ("
            + ",".join("?" for _ in names)
            + ")"
        )
    return [
        dict(r)
        for r in db.execute(
            "SELECT e.id,e.date,e.company_id,c.name,"
            + col
            + " category,e.cad FROM "
            + table
            + " e JOIN c ON c.id=e.company_id WHERE "
            + where
            + " ORDER BY e.date DESC,e.id DESC LIMIT 100",
            [key, *names],
        )
    ]


def _event_id(row):
    return sha256((row["id"] + "|" + str(row["cad"])).encode()).hexdigest()[:24]


def evaluate(data, db):
    seen = {x["event"] for x in data["history"]}
    new = []
    for rule in data["alerts"]:
        if not rule["active"]:
            continue
        rows = _observations(db, rule)
        old = set(rule.get("seen", []))
        for r in rows:
            token = _event_id(r)
            if token not in old and token not in seen:
                seen.add(token)
                new.append(
                    dict(
                        event=token,
                        date=r["date"],
                        company_id=r["company_id"],
                        title=r["name"],
                        kind=rule["kind"],
                        checked_at=pm_index.iso_now(),
                    )
                )
        rule["seen"] = [_event_id(r) for r in rows]
    data["history"] = (new + data["history"])[:150]


def change(data, op, db):
    name = op.action
    if name in ("favorite", "alert", "unfavorite"):
        ident = op.target_id
        investor = ident.startswith("inv-")
        target = "investors" if investor else "c"
        if name == "unfavorite":
            data["favorites"] = [x for x in data["favorites"] if x["id"] != ident]
            return
        row = db.execute("SELECT name FROM " + target + " WHERE id=?", (ident,)).fetchone()
        if not row:
            raise LookupError
        if name == "alert":
            if not op.kind:
                raise ValueError
            if any(x["target_id"] == ident and x["kind"] == op.kind for x in data["alerts"]):
                return
            rule = dict(
                id=uuid4().hex,
                target_id=ident,
                name=row[0],
                kind=op.kind,
                active=True,
                created_at=pm_index.iso_now(),
            )
            rule["seen"] = [_event_id(x) for x in _observations(db, rule)]
            data["alerts"].append(rule)
        elif not any(x["id"] == ident for x in data["favorites"]):
            data["favorites"].append(dict(id=ident, name=row[0], kind="investor" if investor else "company"))
    elif name == "save":
        pairs = dict(parse_qsl(op.query, max_num_fields=36))
        if not op.name or not set(pairs) <= set(Filters.model_fields):
            raise ValueError
        Filters.model_validate(pairs)
        key = urlencode(sorted(pairs.items()))
        data["searches"] = [s for s in data["searches"] if s["query"] != key]
        data["searches"].append(dict(id=uuid4().hex, name=op.name, query=key))
    elif name == "toggle_alert":
        record = next((x for x in data["alerts"] if x["id"] == op.id), None)
        if not record:
            raise LookupError
        record["active"] = not record["active"]
        if record["active"]:
            record["seen"] = [_event_id(x) for x in _observations(db, record)]
    else:
        area = "alerts" if name == "remove_alert" else "searches"
        data[area] = [s for s in data[area] if s["id"] != op.id]
    if any(len(data[k]) > n for k, n in (("alerts", 40), ("searches", 40), ("favorites", 200))):
        raise ValueError


def personal(engine, user, op=None, background=False):
    prepare(engine)
    with _lock, engine.begin() as tx:
        if engine.dialect.name == "postgresql" and (op or background):
            tx.execute(text("SELECT pg_advisory_xact_lock(hashtext(:user))"), {"user": "pm-" + user})
        payload = tx.scalar(select(watch.c.payload).where(watch.c.user_id == user))
        data = json.loads(payload or EMPTY)
        if background and not payload:
            return
        if op or (background and payload):
            with closing(pm_index.connect()) as db:
                if background:
                    evaluate(data, db)
                else:
                    change(data, op, db)
                stamp = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])["updated_at"]
            upsert(
                tx,
                watch,
                {"user_id": user},
                {"payload": pm_index.encode(data), "stamp": stamp if background else None},
            )
    for x in data["alerts"]:
        x.pop("seen", None)
    return data


def notify(engine):
    prepare(engine)
    with closing(pm_index.connect()) as db:
        stamp = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])["updated_at"]
    with engine.connect() as tx:
        owners = tx.scalars(
            select(watch.c.user_id).where((watch.c.stamp.is_(None)) | (watch.c.stamp != stamp)).limit(100)
        ).all()
    for owner in owners:
        personal(engine, owner, background=True)
    return len(owners)
