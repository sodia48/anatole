"""Refresh the public SEC exempt offering bundle outside of page requests."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from app.services.private_deals import BUNDLE, update_bundle


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=BUNDLE)
    parser.add_argument("--refresh", action="store_true", help="Rebuild all quarterly extracts since 2019")
    parser.add_argument("--no-live", action="store_true", help="Skip provisional filings")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    result = update_bundle(args.output, refresh=args.refresh, live=not args.no_live, limit=200)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
