"""Authorized fund imports. Only a dedicated DSN can enable this path."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
from urllib.parse import urlsplit

import httpx
import psycopg
from psycopg.types.json import Jsonb

from app.services.funds import DATES, IDENTITY, MAX_BYTES, METADATA, Series, decode, merge_series, parse_records, permitted_series, store

log = logging.getLogger(__name__)


def _connect(dsn: str):
    if not dsn or dsn == os.getenv("ACCOUNT_DATABASE_URL"):
        raise ValueError("Dedicated fund credentials required")
    return psycopg.connect(dsn, connect_timeout=4, application_name="anatole-funds",
                           options="-c statement_timeout=8000 -c lock_timeout=2000")


def load_publication(dsn: str):
    with _connect(dsn) as db:
        db.read_only = True
        # Cap the complete publication as well as each incoming batch. Check
        # the bytes in the same transaction snapshot before decoding JSON.
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        size, count = db.execute(
            "SELECT sum(octet_length(payload::text)), count(*) FROM funds_data.active"
        ).fetchone()
        if (size or 0) > MAX_BYTES or count > len(store.base):
            raise ValueError("Oversized publication")
        return db.execute("SELECT payload, valid_until, allowed_fields FROM funds_data.active").fetchall()


def _observations(row: Series):
    data = row.model_dump(mode="json", exclude_none=True)
    fields = set(data) - IDENTITY - METADATA
    return sorted(fields)


def publish(dsn: str, raw: bytes) -> int:
    """Merge one complete, approved delta in a single transaction, including its audit trail."""
    if len(raw) > MAX_BYTES:
        raise ValueError("Oversized batch")
    # Lists are explicit incremental imports. A complete replacement must
    # identify its scope, including series withdrawn in their entirety.
    batch = decode(raw)
    replace = isinstance(batch, dict)
    if replace:
        if set(batch) != {"replace", "records"} or not isinstance(batch["replace"], list):
            raise ValueError("Expected replacement scope")
        scope, records = set(batch["replace"]), batch["records"]
        if not scope or len(scope) != len(batch["replace"]):
            raise ValueError("Invalid scope")
    else:
        records = batch
    incoming = {} if replace and records == [] else parse_records(records)
    if not replace:
        scope = set(incoming)
    if not incoming.keys() <= scope or not scope <= store.base.keys():
        raise ValueError("Unknown series or scope")
    journal = {}
    with _connect(dsn) as db:
        db.execute("SELECT pg_advisory_xact_lock(21984, 114)")
        for code in sorted(scope):
            permission = db.execute(
                """SELECT agreement, allowed_fields FROM funds_data.permissions
                   WHERE code = %s AND valid_until >= (now() AT TIME ZONE 'UTC')::date""",
                (code,)).fetchone()
            if not permission:
                raise ValueError("Unapproved series")
            agreement, allowed = permission
            prior = db.execute(
                "SELECT payload, agreement, published_fields FROM funds_data.series WHERE code = %s",
                (code,)).fetchone()
            if prior and prior[1] != agreement and not replace:
                raise ValueError("Review prior observations before changing agreement")
            identity = store.base[code]
            item = incoming.get(code, identity)
            supplied = _observations(item)
            if item.source_url != identity.source_url or not set(supplied) <= set(allowed):
                raise ValueError("Unverified field or source")
            if not supplied and code in incoming:
                raise ValueError("No observations")
            if replace:
                merged = permitted_series(identity, item, allowed)
            else:
                old = (permitted_series(identity, Series.model_validate(prior[0]),
                                        sorted(set(prior[2]) & set(allowed))) if prior and prior[2] else identity)
                merged = permitted_series(identity, merge_series(old, item), allowed)
            fields = _observations(merged)
            payload = merged.model_dump(mode="json", exclude_none=True)
            if prior and prior[0] == payload and prior[1:] == (agreement, fields):
                continue
            db.execute(
                """INSERT INTO funds_data.series(code, agreement, published_fields, payload)
                   VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO UPDATE SET
                   agreement = EXCLUDED.agreement, published_fields = EXCLUDED.published_fields, payload = EXCLUDED.payload,
                   updated_at = clock_timestamp()""", (code, agreement, fields, Jsonb(payload)))
            journal[code] = {"source": item.source_url, "as_of": str(item.as_of),
                             "agreement": agreement, "fields": supplied, "replacement": replace,
                             "sources": item.field_sources or {},
                             "dates": {k: str(getattr(item, d)) for k, d in DATES.items() if getattr(item, d)}}
        if journal:
            size = db.execute("SELECT sum(octet_length(payload::text)) FROM funds_data.series").fetchone()[0]
            if (size or 0) > MAX_BYTES:
                raise ValueError("Oversized publication")
            db.execute("INSERT INTO funds_data.imports(digest, observations) VALUES (%s,%s)",
                       (hashlib.sha256(raw).hexdigest(), Jsonb(journal)))
    return len(journal)


def download(endpoint: str, token: str | None) -> bytes:
    """Only the operator-configured contracted JSON endpoint. Never follow an issuer link."""
    url = urlsplit(endpoint)
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.fragment or url.query or url.port not in (443, None)):
        raise ValueError("Expected a private feed over HTTPS")
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = bytearray()
    with httpx.stream("GET", endpoint, headers=headers, follow_redirects=False,
                      timeout=20, trust_env=False) as resp:
        resp.raise_for_status()
        if resp.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            raise ValueError("Unexpected content type")
        for chunk in resp.iter_bytes(chunk_size=65536):
            if len(data) + len(chunk) > MAX_BYTES:
                raise ValueError("Oversized batch")
            data.extend(chunk)
    return bytes(data)


def refresh():
    raw = download(os.environ["FUNDS_FEED_URL"], os.getenv("FUNDS_FEED_TOKEN"))
    count = publish(os.environ["FUNDS_WRITER_DATABASE_URL"], raw)
    log.info("funds_sync_ok changed=%d", count)
    return count


async def maintain():
    """Opt-in to the existing API lifecycle. Periodic pulls are independent of page visits."""
    while True:
        try:
            await asyncio.to_thread(refresh)
        except Exception as exc:
            # Do not include the connection URI, response, query or data in service logs.
            log.error("funds_sync_failed error=%s", type(exc).__name__)
        await asyncio.sleep(6 * 3600)
