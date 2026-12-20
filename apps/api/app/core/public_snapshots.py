"""Last verified public batches. Never accept a user-dependent cache namespace."""
from __future__ import annotations

import asyncio
import json
import logging
import time
import zlib

from sqlalchemy import BigInteger, Column, LargeBinary, MetaData, String, Table, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.core.resilience import RemoteCacheEntry

log = logging.getLogger("anatole.public-snapshots")
NAMES = frozenset({
    "rate-series-v3", "boc-rate-decisions-v3", "fixed-income-register-v2",
    "public-finance-annual-v2", "macro-lab-observations", "bond-etf-approved-v1",
    "sovereign-curves-v1",
})
LIMIT = 8 * 1024 * 1024
metadata = MetaData()
snapshots = Table(
    "public_economic_snapshots", metadata,
    Column("source", String(64), primary_key=True),
    Column("batch", String(96), primary_key=True),
    Column("checked_ms", BigInteger, nullable=False),
    Column("content", LargeBinary, nullable=False),
)


def _key(key):
    return isinstance(key, str) and 0 < len(key) <= 96


def _pack(value):
    if not isinstance(value, dict) or not value:
        return None
    if "rows" in value and (not value["rows"] or value.get("stale")):
        return None
    data = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    if len(data) > LIMIT:
        raise ValueError("Oversize public batch")
    return zlib.compress(data, 3)


class DurablePublicBatches:
    warm_before_load = True

    def __init__(self, engine, namespace, secondary=None):
        if namespace not in NAMES:
            raise ValueError("Not a public source")
        self.engine, self.namespace, self.secondary = engine, namespace, secondary

    def _read(self, key):
        with self.engine.connect() as db:
            row = db.execute(select(snapshots.c.content, snapshots.c.checked_ms).where(
                snapshots.c.source == self.namespace, snapshots.c.batch == key,
            )).first()
        if not row:
            return None
        stream = zlib.decompressobj()
        data = stream.decompress(row.content, LIMIT + 1)
        if not stream.eof or len(data) > LIMIT:
            return None
        return RemoteCacheEntry(json.loads(data), max(0, time.time() - row.checked_ms / 1000))

    def _write(self, key, value, when):
        payload = _pack(value)
        if not payload:
            return
        insert = pg_insert if self.engine.dialect.name == "postgresql" else sqlite_insert
        stmt = insert(snapshots).values(source=self.namespace, batch=key, checked_ms=when, content=payload)
        stmt = stmt.on_conflict_do_update(
            index_elements=[snapshots.c.source, snapshots.c.batch],
            set_={"checked_ms": when, "content": payload},
            where=snapshots.c.checked_ms < when,
        )
        with self.engine.begin() as db:
            db.execute(stmt)

    async def read(self, key):
        if not _key(key):
            return None
        if self.secondary:
            try:
                result = await self.secondary.read(key)
                if result:
                    return result
            except Exception:
                pass
        return await asyncio.to_thread(self._read, key)

    async def write(self, key, value, *, ttl_seconds):
        if not _key(key):
            return
        try:
            await asyncio.to_thread(self._write, key, value, time.time_ns() // 1_000_000)
        except Exception as exc:
            log.warning("public_snapshot_write source=%s error=%s", self.namespace, type(exc).__name__)
        if self.secondary:
            await self.secondary.write(key, value, ttl_seconds=ttl_seconds)


async def install(engine, hub):
    # A failed additive migration must not prevent login or the existing caches.
    try:
        await asyncio.to_thread(metadata.create_all, engine)
    except Exception as exc:
        log.warning("public_snapshots_disabled error=%s", type(exc).__name__)
        return False
    hub.attach_public_store(engine)
    return True
