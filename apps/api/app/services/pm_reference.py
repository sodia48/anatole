"""Offline reference registry, independent of transactions. No cumulative sums.

Review: CVCA https://www.cvca.ca/terms-conditions/ and Réseau Capital
(no redistribution grant established), BDC https://www.bdc.ca/fr/avis-legal.
OGL Canada does not license third-party material by default. Never infer a
licence from a government host. Each new series needs a reviewed grant.
"""
from datetime import date
from functools import lru_cache
import json
from pathlib import Path
from urllib.parse import urlsplit

from app.services.pm_index import DATA, today

SNAPSHOT = DATA / "pm_references.json"
KEY = "provider indicator area sector segment start end period unit".split()
# Approval is an editorial code change per dataset, never an upload field.
GRANTS: dict[tuple, str] = {}


def registry(rows, now):
    seen, latest, versions = set(), {}, set()
    for raw in rows:
        r = dict(raw)
        key = tuple(r[k] for k in KEY)
        edition = (*key, r["edition"])
        version = (*key, r["revision"])
        if edition in seen or version in versions:
            raise ValueError("Duplicate edition or revision")
        seen.add(edition)
        versions.add(version)
        start, end, checked = (date.fromisoformat(r[k]) for k in ("start", "end", "checked"))
        parsed = urlsplit(r["url"])
        if (not all(key) or not r["edition"] or type(r["revision"]) is not int or r["revision"] < 1
                or not start <= end <= checked <= now or start.year != end.year
                or parsed.scheme != "https" or not parsed.hostname or parsed.username
                or r["period"] not in {"year", "ytd", "quarter"}
                or (start.month, start.day) != (end.month-2 if r["period"] == "quarter" else 1, 1)
                or r["end"][5:] not in {"03-31", "06-30", "09-30", "12-31"}
                or (r["period"] == "year" and end.month != 12)
                or (r["period"] == "ytd" and end.month == 12)):
            raise ValueError("Invalid reference period, edition or provenance")
        if r["published"] and not end <= date.fromisoformat(r["published"]) <= checked:
            raise ValueError("Invalid publication date")
        if r["rights"] == "link-only":
            if not r["exclusion"] or r.keys() & {"amount", "count", "value"}:
                raise ValueError("Restricted observation")
        elif (not GRANTS.get(key[:5]) or r["rights"] != GRANTS[key[:5]]
              or not r["published"] or not r["precision"] or r["exclusion"]
              or any(type(r[k]) is not int or r[k] < 0 for k in ("amount", "count"))):
            raise ValueError("Unapproved dataset or incomplete observation")
        if r["revision"] > latest.get(key, {}).get("revision", 0):
            latest[key] = r
    for key, r in sorted(latest.items()):
        expired = (now - date.fromisoformat(r["checked"])).days > 365
        item = {k: r[k] for k in KEY + ["url", "edition", "published", "checked", "rights",
                                          "precision", "revision", "exclusion"]}
        if not expired and r["rights"] != "link-only":
            item.update(amount=r["amount"], count=r["count"])
        yield dict(item, expired=expired)


@lru_cache(maxsize=2)
def _load(stamp, day):
    return list(registry(json.loads(SNAPSHOT.read_text("utf8")), day))


def current():
    return _load(SNAPSHOT.stat().st_mtime_ns, today())


def prepare(candidate: Path, output: Path):
    """Generate a new version for Git review. Replaying a batch is a no-op."""
    previous = json.loads(SNAPSHOT.read_text("utf8"))
    incoming = json.loads(candidate.read_text("utf8"))
    list(registry(incoming, today()))
    merged = previous + [r for r in incoming if r not in previous]
    list(registry(merged, today()))
    if output.resolve() == SNAPSHOT.resolve():
        raise ValueError("Review in a separate file")
    output.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", "utf8")


if __name__ == "__main__":
    import sys
    prepare(*map(Path, sys.argv[1:]))
