"""Background publication and durable checkpoints. Never fetch sources on a page request."""

import asyncio
import base64
from contextlib import closing, contextmanager
from datetime import datetime, UTC, timedelta
import hashlib
import json
import logging
import os
import re
import time

from sqlalchemy import select, text

from app.services import pm_index as idx, pm_watch as state, private_deals, private_directory, pm_fx, pm_culture, pm_nsff
from app.services import pm_manifest, pm_reference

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
    return json.loads(raw) if raw is not None else {}


def save(engine, cache):
    with engine.begin() as tx:
        state.upsert(
            tx, state.imports, {"source": KEY}, {"payload": idx.encode(cache), "stamp": idx.iso_now()}
        )


def _payload(item):
    binary = base64.b64decode(item["data"], validate=True)
    if hashlib.sha256(binary).hexdigest() != item["hash"]:
        raise ValueError("Invalid public checkpoint")
    return binary


def unpack(item, default):
    if item and item.get("base") == pm_manifest.file_digest(default):
        return _payload(item)
    return default.read_bytes()


def pack(path, default):
    binary = path.read_bytes()
    return {
        "base": pm_manifest.file_digest(default),
        "data": base64.b64encode(binary).decode("ascii"),
        "hash": hashlib.sha256(binary).hexdigest(),
    }


def publish(source, rates, initial=False, production=None, *, manifest=None, trusted=True):
    start = time.monotonic()
    if not initial:
        production = production or archive({})
        manifest = manifest or pm_manifest.create(source, rates, production)
    counts = idx.build(
        idx.INDEX, directory=None if initial else private_directory, deals_path=source, fx_path=rates,
        production=production, manifest=manifest,
    )
    if not counts:
        raise RuntimeError("Concurrent index build")
    idx.acknowledge(manifest if trusted else None)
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


# Only a reviewed code change can authorize replacing a previously published
# overlay with a different seed. Never accept approvals from the checkpoint.
# (feed, previous seed SHA256, verified overlay SHA256, replacement seed SHA256)
REVIEWED_EDITIONS: frozenset[tuple[str, str, str, str]] = frozenset()
# Reconciled overlays bind the same four fields AND the exact replacement bytes.
REVIEWED_REBASES: frozenset[tuple[str, str, str, str, str]] = frozenset()


class EditionReview(ValueError):
    """Keep serving the dated index while the publisher reconciles editions."""


def _edition(key, item, path, published):
    if not item:
        return path.read_bytes()
    current = pm_manifest.file_digest(path)
    prior = None
    if published is not None:
        prior = published.get("bundle", {}).get(key), published.get("inputs", {}).get(key)
        if not all(isinstance(v, str) and re.fullmatch("[0-9a-f]{64}", v) for v in prior):
            raise EditionReview(key)
    if item["base"] == current and (prior is None or item.get("hash") != current):
        # A digest checks integrity, not preservation across a change of seed.
        # Keep normal same-edition updates. Otherwise require the published
        # bytes or an explicit review bound to both editions and both overlays.
        if prior and prior[0] != current and item.get("hash") != prior[1]:
            if (key, *prior, current, item.get("hash")) not in REVIEWED_REBASES:
                raise EditionReview(key)
        return _payload(item)
    try:
        _payload(item)  # Validate even if the bytes will be superseded.
    except (KeyError, TypeError, ValueError) as exc:
        raise EditionReview(key) from exc
    origin, effective = item["base"], item["hash"]
    if prior:
        if origin != current and prior != (origin, effective):
            raise EditionReview(key)
        # Repacking the seed as a checkpoint cannot authorize dropping an overlay.
        origin, effective = prior
    if (effective not in (origin, current)
            and (key, origin, effective, current) not in REVIEWED_EDITIONS):
        raise EditionReview(key)
    replacement = path.read_bytes()
    if hashlib.sha256(replacement).hexdigest() != current:
        raise EditionReview(key)
    LOG.info("pm_checkpoint_revalidated source=%s identical=%s", key, effective == current)
    return replacement


def _checkpoint(cache, prior, published=None):
    if not isinstance(cache, dict) or ("sec" in cache) != ("fx" in cache):
        raise ValueError("Incomplete private market checkpoint")
    for key in ("sec", "fx", "culture", "nsff"):
        if key in cache and (not isinstance(cache[key], dict) or not cache[key]):
            raise ValueError("Invalid private market checkpoint")
    if "culture" in cache and not cache["culture"].get("sources"):
        raise ValueError("Missing SODEC sources")
    if "nsff" in cache and not cache["nsff"].get("years"):
        raise ValueError("Missing NSFF records")
    if not set(prior).issubset(cache):
        raise ValueError("Missing previously published source")
    if published is None:
        published = {}
    for key in ("sec", "fx"):
        if key in cache and not re.fullmatch("[0-9a-f]{64}", str(cache[key].get("base"))):
            raise ValueError("Invalid checkpoint base")
    return (
        _edition("sec", cache.get("sec"), private_deals.BUNDLE, published if "sec" in prior else None),
        _edition("fx", cache.get("fx"), pm_fx.OUT, published if "fx" in prior else None),
        archive(cache),
    )


def bootstrap(engine):
    idx.acknowledge(None)
    previous = idx.restore()
    if previous:
        LOG.info(
            "pm_restored companies=%s deals=%s support=%s",
            previous["companies"], previous["deals"], previous["support"],
        )
    elif idx.INDEX.exists():
        # Retrying after an outage. connect() still refuses unvalidated files.
        try:
            with closing(idx.connect()) as db:
                previous = json.loads(db.execute("SELECT value FROM meta").fetchone()[0])
        except FileNotFoundError:
            pass
    old = (previous or {}).get("manifest")
    external = old.get("external") if isinstance(old, dict) else None
    if not isinstance(external, list) or not all(k in ("sec", "fx", "culture", "nsff") for k in external):
        external = []
    try:
        sec, rates, production = _checkpoint(read(engine), external, old)
    except Exception as exc:
        review = exc.args[0] if isinstance(exc, EditionReview) else None
        if review:
            idx.acknowledge(None, review=review)
            LOG.warning("pm_checkpoint_blocked source=%s reason=edition_change", review)
        else:
            LOG.warning("pm_checkpoint_unavailable reason=%s", type(exc).__name__)
        if previous and not previous.get("initializing"):
            return False
        # A brand new instance may still expose the labelled, dated bundle.
        # It remains unverified and is never used to update the checkpoint.
        SOURCE.write_bytes(private_deals.BUNDLE.read_bytes())
        RATES.write_bytes(pm_fx.OUT.read_bytes())
        if not idx.INDEX.exists():
            publish(SOURCE, RATES, initial=True)
        publish(SOURCE, RATES, production=archive({}), trusted=False)
        if review:
            idx.acknowledge(None, review=review)
        return False
    SOURCE.write_bytes(sec)
    RATES.write_bytes(rates)
    del sec, rates  # The builds and manifest now use the staged files.
    if not idx.INDEX.exists():
        publish(SOURCE, RATES, initial=True)
    manifest = pm_manifest.create(SOURCE, RATES, production)
    if (previous and not previous["initializing"] and pm_manifest.matches(previous, manifest)):
        pm_reference.current()
        idx.acknowledge(manifest)
        LOG.info("pm_reused updated_at=%s day=%s", previous["updated_at"], manifest["day"])
    else:
        publish(SOURCE, RATES, production=production, manifest=manifest)
    return True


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
        # A separate checkpoint under the existing writer lock. Never signal
        # a V1 rebuild or change the SEC/FX schedule for registry activity.
        if check_versions:
            from app.services import pm_gleif

            try:
                pm_gleif.scheduled(engine)
            except Exception as exc:
                LOG.warning("pm_gleif publication_failed reason=%s", type(exc).__name__)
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
            if ready and idx.verified and idx.verified["day"] != idx.today().isoformat():
                ready = False
            if not ready:
                ready = await asyncio.to_thread(bootstrap, engine)
            if ready and production and tick % 12 == 0:
                try:
                    await asyncio.to_thread(check_portfolio, engine, True)
                except Exception as exc:
                    LOG.warning("pm_portfolio_unavailable reason=%s", type(exc).__name__)
                await asyncio.to_thread(scheduled, engine, check_versions=True)
            if ready:
                await asyncio.to_thread(state.notify, engine)
        except Exception as exc:
            LOG.warning("pm_worker_error reason=%s", type(exc).__name__)
        if ready:
            tick += 1
        await asyncio.sleep(300 if ready else 90)


def launch(engine, production):
    if not production and os.getenv("PRIVATE_MARKETS_ENABLED") != "1":
        return None
    return asyncio.create_task(worker(engine, production), name="anatole-private-markets")
