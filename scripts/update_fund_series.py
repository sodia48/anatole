"""Merge an authorized local Fundserv delta into a private API snapshot."""

from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.services.funds import DATA, SeriesStore, _read, merge_series  # noqa: E402

DIRECTORY = DATA / "funds_directory.json"


def _local(path: Path) -> Path:
    if str(path).startswith(("//", "\\\\")) or "://" in str(path):
        raise ValueError("Expected a local file")
    path = path.absolute()
    # Check each directory before consuming '..'. Passing the unshortened
    # worktree + relative path to lstat can exceed MAX_PATH on Windows.
    current = Path(path.anchor)
    for index, name in enumerate(path.parts[1:], start=1):
        if name == "..":
            current = current.parent
            continue
        current /= name
        last = index == len(path.parts) - 1
        try:
            info = current.lstat()
        except FileNotFoundError:
            if last:
                break
            raise
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Links and junctions are not supported")
        if not last and not stat.S_ISDIR(info.st_mode):
            raise ValueError("Expected a local directory")
    return current.resolve()


def update(source: Path, target: Path) -> int:
    source, target = _local(source), _local(target)
    if not source.is_file() or (target.exists() and not target.is_file()):
        raise ValueError("Expected regular files")
    if source == target or (target.exists() and source.samefile(target)):
        raise ValueError("Source and target must be different files")
    if not (target.name.startswith("funds.private") and target.name.endswith(".json")):
        raise ValueError("Expected a funds.private*.json target")
    if target.is_relative_to(DIRECTORY.parent) or target.is_relative_to(ROOT / "apps/web/public"):
        raise ValueError("Private files must stay outside public directories")

    # Private staging only. The reader independently verifies the completed
    # snapshot and its permissions. Do not auto-authorize the import here.
    previous = SeriesStore(DIRECTORY)
    merged = previous.base.copy()
    try:
        for path in ([target, source] if target.exists() else [source]):
            for code, item in _read(path).items():
                merged[code] = merge_series(merged[code], item)
    except KeyError as exc:
        raise ValueError("Unknown series") from exc
    records = [row.model_dump(mode="json", exclude_none=True)
               for code, row in merged.items() if row != previous.base[code]]
    if not records:
        raise ValueError("No observations to publish")

    stream = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False,
                                         prefix="funds.private.staging-", suffix=".json")
    temporary = Path(stream.name)
    try:
        with stream:
            json.dump(records, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return len(records)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--source", type=Path, help="Authorized local JSON delta")
    source.add_argument("--remote", action="store_true", help="Fetch contracted JSON from FUNDS_FEED_URL")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--target", type=Path, help="Private funds.private*.json file")
    target.add_argument("--postgres", action="store_true", help="Use FUNDS_WRITER_DATABASE_URL and per-series grants")
    args = parser.parse_args()
    if args.remote and not args.postgres:
        parser.error("A remote update requires --postgres")
    if args.postgres:
        from app.services.fund_storage import publish, refresh
        try:
            count = refresh() if args.remote else publish(
                os.environ["FUNDS_WRITER_DATABASE_URL"], _local(args.source).read_bytes())
        except Exception as exc:
            parser.error(f"funds_sync_failed error={type(exc).__name__}")
        print(f"Approved observations updated ({count} series).")
        return
    try:
        count = update(args.source, args.target)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Private snapshot updated ({count} series).")


if __name__ == "__main__":
    main()
