"""Measure the deployed Funds API and fail closed on missing/inconsistent data."""
from __future__ import annotations

import argparse
import json
from urllib.parse import urlsplit

import httpx

FIELDS = ("nav", "mer_pct", "management_fee_pct", "risk", "returns")
CODES = ("RBF270", "RBF266", "RBF607", "TDB900")


def measure(client):
    def read(path):
        base = str(client.base_url).rstrip("/")
        response = client.get(base + ("" if path.startswith("?") else "/") + path)
        response.raise_for_status()
        return response.json()

    def catalogue(kind):
        page = read(f"?kind={kind}&limit=100&sort=code")
        rows = page["items"][:]
        for offset in range(100, page["total"], 100):
            rows += read(f"?kind={kind}&limit=100&sort=code&offset={offset}")["items"]
        if len(rows) != page["total"] or len({r["code"] for r in rows}) != len(rows):
            raise ValueError("Duplicate or missing pages")
        return {r["code"]: r for r in rows}

    records, etfs = catalogue("mutual"), catalogue("etf")
    compared = read("compare?selected=" + ",".join(CODES))
    if [r["code"] for r in compared["items"]] != list(CODES):
        raise ValueError("Incorrect comparator series")
    consistent = True
    for match in compared["items"]:
        code = match["code"]
        analysis = read(code + "/analysis")["fund"]
        # A complete row must match across the directory, analysis and comparator.
        for key in ("code", "series", "currency", "coverage", *FIELDS):
            if not records[code].get(key) == analysis.get(key) == match.get(key):
                consistent = False
    populated = {k: sum(row.get(k) is not None for row in records.values()) for k in FIELDS}
    current = {k: sum(row.get(k) is not None and
                      row.get("coverage", {}).get(k, {}).get("status") == "available" and
                      bool(row["coverage"][k].get("as_of")) for row in records.values()) for k in FIELDS}
    complete = (len(records) >= 122 and len(etfs) >= 175 and not compared["stale"] and consistent
                and all(total == len(records) for total in current.values()))
    return dict(series=len(records), etfs=len(etfs), populated=populated, current=current,
                consistent=consistent, complete=complete)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="Full /api/v1/discovery/funds URL")
    args = parser.parse_args()
    url = urlsplit(args.url)
    if (not url.hostname or url.username or url.password or url.query or url.fragment
            or not (url.scheme == "https" or (url.scheme == "http" and url.hostname == "127.0.0.1"))):
        parser.error("HTTPS or loopback required")
    with httpx.Client(base_url=args.url.rstrip("/") + "/", follow_redirects=False, timeout=20, trust_env=False) as client:
        result = measure(client)
    print(json.dumps(result))
    if not result["complete"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
