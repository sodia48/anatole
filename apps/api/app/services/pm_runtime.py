"""Background publication and durable checkpoints. Never fetch sources on a page request."""

import asyncio
import base64
from contextlib import contextmanager
from datetime import datetime, UTC, timedelta
import hashlib
import json
import logging
import os
import time

from sqlalchemy import select, text

from app.services import pm_index as idx, pm_watch as state, private_deals, private_directory, pm_fx, pm_culture, pm_nsff

LOG = logging.getLogger(__name__)
KEY = "private-markets-v1"
LEASE = 1933360873
SOURCE = idx.ROOT / "forms.jsonl.gz"
RATES = idx.ROOT / "fx.json"


@contextmanager
def exclusive(engine):
    if engine.dialect.name != "postgresql":
        yield True
        return
    # Avoid holding a transaction while fetching remote data. Session-level
    # advisory locks must be released before returning the pooled connection.
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as tx:
        acquired = tx.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": LEASE})
        try:
            yield acquired
        finally:
            if acquired:
                try:
                    tx.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": LEASE})
                except Exception:
                    tx.invalidate()
                    raise


def read(engine):
    state.prepare(engine)
    with engine.connect() as tx:
        raw = tx.scalar(select(state.imports.c.payload).where(state.imports.c.source == KEY))
    return json.loads(raw or "{}")


def save(engine, cache):
    with engine.begin() as tx:
        state.upsert(
            tx, state.imports, {"source": KEY}, {"payload": idx.encode(cache), "stamp": idx.iso_now()}
        )


def unpack(item, default):
    if item and item.get("base") == hashlib.sha256(default.read_bytes()).hexdigest():
        binary = base64.b64decode(item["data"], validate=True)
        if hashlib.sha256(binary).hexdigest() != item["hash"]:
            raise ValueError("Invalid public checkpoint")
        return binary
    return default.read_bytes()


def pack(path, default):
    binary = path.read_bytes()
    return {
        "base": hashlib.sha256(default.read_bytes()).hexdigest(),
        "data": base64.b64encode(binary).decode("ascii"),
        "hash": hashlib.sha256(binary).hexdigest(),
    }


def publish(source, rates, initial=False, production=None):
    start = time.monotonic()
    counts = idx.build(
        idx.INDEX, directory=None if initial else private_directory, deals_path=source, fx_path=rates, production=production
    )
    if not counts:
        raise RuntimeError("Concurrent index build")
    LOG.info(
        "pm_ready initial=%s companies=%s deals=%s support=%s elapsed_s=%.2f size_mb=%s reusable=%s",
        initial,
        counts["companies"],
        counts["deals"],
        counts["support"],
        time.monotonic() - start,
        idx.INDEX.stat().st_size // 1048576,
        isinstance(idx._lease, int),
    )


def archive(cache):
    culture = cache.get("culture") or json.loads(pm_culture.SEED.read_text("utf8"))
    return {**culture, "nsff": pm_nsff.snapshot(cache)}


def check_portfolio(engine, ready=False):
    """Weekly, under the publication lock. An unavailable source cannot delay other feeds."""
    with exclusive(engine) as acquired:
        if not acquired:
            return
        cache = read(engine)
        now = datetime.now(UTC)
        if cache.get("portfolio_next") and now < datetime.fromisoformat(cache["portfolio_next"]):
            return
        note = {"at": idx.iso_now(), "feed": "nsff", "warnings": []}
        try:
            before = pm_nsff.snapshot(cache)
            current = pm_nsff.collect(before)
            note.update(status="ok", entries=sum(map(len, current["years"].values())),
                        revision=current["revision"], corrections=len(current["changes"]))
            if ready and before["years"] != current["years"]:
                publish(SOURCE, RATES, production={**archive(cache), "nsff": current})
            cache["nsff"] = current
        except Exception as exc:
            note.update(status="partial", warnings=["nsff-" + type(exc).__name__])
        cache["portfolio_next"] = (now + timedelta(hours=6 if note["warnings"] else 168)).isoformat()
        cache["runs"] = [note, *cache.get("runs", [])[:44]]
        save(engine, cache)
        LOG.info("pm_portfolio status=%s entries=%s", note["status"], note.get("entries"))


def audit_monthly(engine, cache, now):
    month = now.strftime("%Y-%m")
    if cache.get("audit") == month:
        return
    db = idx.connect(idx.INDEX)
    try:
        metrics = idx.audit(db)
        meta = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])
        if meta.get("initializing") or metrics != meta.get("non_production"):
            raise ValueError("Public counts mismatch")
    finally:
        db.close()
    cache["audit"] = month
    note = {"at": idx.iso_now(), "feed": "audit", "status": "ok", "warnings": [], **metrics}
    cache["runs"] = [note, *cache.get("runs", [])[:44]]
    save(engine, cache)
    LOG.info("pm_monthly_audit linked=%s priced=%s", metrics["linked"], metrics["priced"])


def bootstrap(engine):
    restored = idx.restore()
    if restored:
        LOG.info(
            "pm_restored companies=%s deals=%s support=%s",
            restored["companies"], restored["deals"], restored["support"],
        )
    cache = {}
    try:
        cache = read(engine)
        SOURCE.write_bytes(unpack(cache.get("sec"), private_deals.BUNDLE))
        RATES.write_bytes(unpack(cache.get("fx"), pm_fx.OUT))
        if not idx.INDEX.exists():
            publish(SOURCE, RATES, initial=True)
    except Exception as exc:
        LOG.warning("pm_checkpoint_unavailable reason=%s", type(exc).__name__)
        SOURCE.write_bytes(private_deals.BUNDLE.read_bytes())
        RATES.write_bytes(pm_fx.OUT.read_bytes())
        if not idx.INDEX.exists():
            publish(SOURCE, RATES, initial=True)
    publish(SOURCE, RATES, production=archive(cache))


def scheduled(engine, *, check_versions=False):
    with exclusive(engine) as acquired:
        if not acquired:
            return
        cache = read(engine)
        now = datetime.now(UTC)
        if check_versions:
            audit_monthly(engine, cache, now)
        if cache.get("next") and datetime.fromisoformat(cache["next"]) > now:
            return
        note = {"at": idx.iso_now(), "warnings": []}
        if check_versions:
            from app.services.pm_versions import versions

            note["directory"] = versions()
            LOG.info(
                "pm_directory review=%s unavailable=%s",
                sum(v == "review" for v in note["directory"].values()),
                sum(v in ("unknown", "unavailable") for v in note["directory"].values()),
            )
        candidate = idx.ROOT / "candidate.gz"
        fx = idx.ROOT / "candidate.json"
        candidate.write_bytes(SOURCE.read_bytes())
        fx.write_bytes(RATES.read_bytes())
        changed = False
        try:
            row = private_deals.update_bundle(candidate)
            note["warnings"].extend(row["warnings"])
            changed = row["changed"]
        except Exception as exc:
            candidate.write_bytes(SOURCE.read_bytes())
            note["warnings"].append("sec-" + type(exc).__name__)
        try:
            changed = pm_fx.refresh(fx) or changed
        except Exception as exc:
            fx.write_bytes(RATES.read_bytes())
            note["warnings"].append("fx-" + type(exc).__name__)
        previous = archive(cache)
        previous.pop("nsff")
        productions = previous
        if check_versions:
            try:
                productions = pm_culture.collect(previous)
                changed |= productions["sources"] != previous["sources"]
                note["culture"] = len(productions["sources"])
            except Exception as exc:
                note["warnings"].append("culture-" + type(exc).__name__)
        try:
            if changed:
                publish(candidate, fx, production={**productions, "nsff": pm_nsff.snapshot(cache)})
                os.replace(candidate, SOURCE)
                os.replace(fx, RATES)
            cache["culture"] = productions
            cache.update(sec=pack(SOURCE, private_deals.BUNDLE), fx=pack(RATES, pm_fx.OUT))
            note["status"] = "partial" if note["warnings"] else "ok"
        except Exception as exc:
            note.update(status="failed")
            note["warnings"].append("validation-" + type(exc).__name__)
        cache["runs"] = [note, *cache.get("runs", [])[:44]]
        cache["next"] = (now + timedelta(hours=6 if note["warnings"] else 24)).isoformat()
        save(engine, cache)
        LOG.log(
            logging.WARNING if note["warnings"] else logging.INFO,
            "pm_update status=%s warnings=%s",
            note["status"],
            len(note["warnings"]),
        )


def latest(engine):
    try:
        return read(engine).get("runs", [])[:5]
    except Exception:
        return []


async def worker(engine, production):
    ready = False
    tick = 0
    while True:
        try:
            if production and tick % 12 == 0:
                try:
                    await asyncio.to_thread(check_portfolio, engine, ready)
                except Exception as exc:
                    LOG.warning("pm_portfolio_unavailable reason=%s", type(exc).__name__)
            if not ready:
                await asyncio.to_thread(bootstrap, engine)
                ready = True
            if production and tick % 12 == 0:
                await asyncio.to_thread(scheduled, engine, check_versions=True)
            await asyncio.to_thread(state.notify, engine)
        except Exception as exc:
            LOG.warning("pm_worker_error reason=%s", type(exc).__name__)
        tick += 1
        await asyncio.sleep(300 if ready else 90)


def launch(engine, production):
    if not production and os.getenv("PRIVATE_MARKETS_ENABLED") != "1":
        return None
    return asyncio.create_task(worker(engine, production), name="anatole-private-markets")
