"""Authorized fund imports. Only a dedicated DSN can enable this path."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
from urllib.parse import urlsplit

import httpx
import psycopg
from psycopg.types.json import Jsonb

from app.services.funds import DATES, Series, merge_series, parse_records, store

log = logging.getLogger(__name__)
MAX_BYTES = 24 * 1024 * 1024
IDENTITY = {"manager", "name", "series", "code", "currency", "category", "source_url", "as_of",
            "field_sources", "alias", "assets_date", "holdings_date", *DATES.values()}


def _connect(dsn: str):
    if not dsn or dsn == os.getenv("ACCOUNT_DATABASE_URL"):
        raise ValueError("Dedicated fund credentials required")
    return psycopg.connect(dsn, connect_timeout=4, application_name="anatole-funds",
                           options="-c statement_timeout=8000 -c lock_timeout=2000")


def load_publication(dsn: str):
    with _connect(dsn) as db:
        db.read_only = True
        return db.execute("SELECT payload, valid_until, allowed_fields FROM funds_data.active").fetchall()


def _observations(row: Series):
    data = row.model_dump(mode="json", exclude_none=True)
    fields = set(data) - IDENTITY
    if "nav_history" in fields:
        fields.add("nav")
    return sorted(fields)


def publish(dsn: str, raw: bytes) -> int:
    """Merge one complete, approved delta in a single transaction, including its audit trail."""
    if len(raw) > MAX_BYTES:
        raise ValueError("Oversized batch")
    records = json.loads(raw.decode("utf-8-sig"))
    incoming = parse_records(records)
    for row in records:
        # The legacy local file used as_of for fees and risk. The contracted
        # feed must never silently use a later NAV date as a fee review date.
        for key, date_field in DATES.items():
            if row.get(key) is not None and not row.get(date_field):
                raise ValueError("Missing field date")
    journal = {}
    with _connect(dsn) as db:
        # Keep imports serial even when several workers finish downloading concurrently.
        db.execute("SELECT pg_advisory_xact_lock(21984, 114)")
        for code, item in sorted(incoming.items()):
            permission = db.execute(
                """SELECT agreement, allowed_fields FROM funds_data.permissions
                   WHERE code = %s AND valid_until >= (now() AT TIME ZONE 'UTC')::date""",
                (code,)).fetchone()
            if not permission or code not in store.base or not _observations(item):
                raise ValueError("Unknown, empty or unapproved series")
            if item.source_url != store.base[code].source_url:
                raise ValueError("Series document does not match catalogue")
            agreement, allowed = permission
            prior = db.execute("SELECT payload, agreement FROM funds_data.series WHERE code = %s",
                               (code,)).fetchone()
            if prior and prior[1] != agreement:
                raise ValueError("Review prior observations before changing agreement")
            identity = store.base[code]
            old = merge_series(identity, Series.model_validate(prior[0])) if prior else identity
            merged = merge_series(old, item)
            fields = _observations(merged)
            if not set(fields) <= set(allowed):
                raise ValueError("Unapproved field")
            payload = merged.model_dump(mode="json", exclude_none=True)
            if prior and prior[0] == payload:
                continue
            db.execute(
                """INSERT INTO funds_data.series(code, agreement, published_fields, payload)
                   VALUES (%s, %s, %s, %s) ON CONFLICT (code) DO UPDATE SET
                   published_fields = EXCLUDED.published_fields, payload = EXCLUDED.payload,
                   updated_at = clock_timestamp()""", (code, agreement, fields, Jsonb(payload)))
            journal[code] = {"source": item.source_url, "as_of": str(item.as_of),
                             "agreement": agreement, "fields": _observations(item),
                             "sources": item.field_sources or {},
                             "dates": {k: str(getattr(item, d)) for k, d in DATES.items() if getattr(item, d)}}
        if journal:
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
    store._next = 0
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
