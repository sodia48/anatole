"""Prepare a reviewable history snapshot. Never modify the live index or replace a file."""
import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from app.services.pm_history import LEDGER, records, validate  # noqa: E402
from app.services.pm_index import encode, norm  # noqa: E402


def merge(previous, candidates, correct=False):
    by_id = {r["id"]: r for r in validate(previous)}
    changes = []
    for r in validate(candidates):
        key = r["id"]
        old = by_id.get(key)
        if old == r:
            continue
        if old and (not correct or r["reviewed"] < old["reviewed"]):
            raise ValueError("Explicit correction and current evidence required for " + key)
        if old and (norm(old["company"]) != norm(r["company"]) or old.get("legacy_id") != r.get("legacy_id")):
            raise ValueError("Preserve the beneficiary and legacy ID")
        by_id[key] = r
        changes.append({"id": key, "before": old, "after": r})
    result = sorted(validate(by_id.values()), key=lambda r: (r["date"], r["id"]))
    return result, changes


def snapshot(rows):
    data = "".join(encode(x) + "\n" for x in rows).encode()
    return data, hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, nargs="?")
    parser.add_argument("--correct", action="store_true")
    parser.add_argument("--output", type=Path, help="Create a NEW local review directory")
    args = parser.parse_args()
    base = list(records())
    rows, changes = merge(base, records(args.input) if args.input else [], correct=args.correct)
    data, digest = snapshot(rows)
    print(encode(dict(before=len(base), after=len(rows), changes=len(changes), sha256=digest,
                      review=[x["id"] for x in changes])))
    if not args.output:
        return
    out = args.output
    out.mkdir(parents=True, exist_ok=False)
    (out / LEDGER.name).write_bytes(data)
    (out / "pm_history.sha256").write_text(digest + "\n", encoding="ascii")
    (out / "changes.json").write_text(json.dumps(changes, indent=2, ensure_ascii=False), "utf8")
    example = next(r for r in rows if "amount" in r and "issuer_id" not in r)
    (out / "example.json").write_text(json.dumps([example], ensure_ascii=False, indent=2), "utf8")
    with (out / "example.csv").open("x", encoding="utf8", newline="") as dst:
        writer = csv.DictWriter(dst, fieldnames=list(example))
        writer.writeheader()
        writer.writerow({k: v if isinstance(v, str) else encode(v) for k, v in example.items()})


if __name__ == "__main__":
    main()
