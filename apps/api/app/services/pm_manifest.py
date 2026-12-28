"""Versioned private-market build inputs. No clock time, run log or credentials."""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime

from app.services import pm_culture, pm_fx, pm_index as idx, pm_nsff, pm_reference, private_deals, private_directory

FORMAT = 1


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def file_digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def matches(previous, current):
    old = previous.get("manifest")
    if not current["revision"] or old != current:
        return False
    try:
        stamp = datetime.fromisoformat(previous["updated_at"])
        return (stamp.tzinfo is not None and stamp.astimezone(idx.TORONTO).date().isoformat() == current["day"]
                and digest(old) == digest(current))
    except (KeyError, ValueError, TypeError):
        return False


def create(sec, fx, production):
    """Hash the actual candidate, never just its checkpoint label or mtime."""
    culture = {k: v for k, v in production.items() if k != "nsff"}
    files = {
        "directory": private_directory.BUNDLE,
        "references": pm_reference.SNAPSHOT,
        "sec": private_deals.BUNDLE,
        "fx": pm_fx.OUT,
        "culture": pm_culture.SEED,
        "nsff": pm_nsff.SEED,
    }
    for name in ("editorial.json", "evidence.json", "cross_fx.json", "rounds.json", "origins.json",
                 "families.json", "history.jsonl", "history.sha256", "projects.json", "americas.json",
                 "sectors.json"):
        files[name] = idx.DATA / ("pm_" + name)
    inputs = dict(sec=file_digest(sec), fx=file_digest(fx), culture=digest(culture),
                  nsff=digest(production["nsff"]))
    defaults = dict(sec=file_digest(files["sec"]), fx=file_digest(files["fx"]),
                    culture=digest(json.loads(files["culture"].read_text("utf8"))),
                    nsff=digest(json.loads(files["nsff"].read_text("utf8"))))
    return {
        "version": FORMAT,
        "revision": os.getenv("RENDER_GIT_COMMIT"),
        "schema": digest([idx.SCHEMA, idx.INDEXES, private_directory.SCHEMA]),
        "day": idx.today().isoformat(),
        "bundle": {key: file_digest(path) for key, path in files.items()},
        "inputs": inputs,
        "external": sorted(k for k in inputs if inputs[k] != defaults[k]),
    }
