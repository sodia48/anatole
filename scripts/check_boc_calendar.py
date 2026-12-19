"""Read-only calendar smoke check. Accept a public API base or a local Next proxy."""

import argparse
import json
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

import httpx


class CalendarCheckError(ValueError):
    """Only fixed diagnostics suitable for terminal output."""


def verify(snapshot, language, now):
    events = snapshot["events"]
    bank = [event for event in events if event["source"] == "Banque du Canada"]
    stats = sum(event["source"] == "Statistique Canada" for event in events)
    source = next((s for s in snapshot["source_statuses"] if "Banque du Canada" in s["source"]), {})
    if not bank or source.get("status") != "ok" or not source.get("last_success_at"):
        raise CalendarCheckError("missing, stale or fallback-only Bank of Canada feed")
    checked = datetime.fromisoformat(source["last_success_at"])
    if not timedelta(minutes=-2) <= now - checked <= timedelta(hours=1):
        raise CalendarCheckError("last successful verification outside the one-hour window")
    host = "www.banqueducanada.ca" if language == "fr" else "www.bankofcanada.ca"
    if not all((event.get("url") or "").startswith(f"https://{host}/") for event in bank):
        raise CalendarCheckError("missing or unofficial event link")
    if len({event["id"] for event in bank}) != len(bank) or not stats:
        raise CalendarCheckError("duplicate Bank event or missing Statistics Canada events")
    return {"bank": len(bank), "statcan": stats, "verified_at": checked.isoformat()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", help="Public HTTPS base without credentials or loopback URL")
    base = parser.parse_args().base.rstrip("/")
    uri = urlsplit(base)
    local = uri.hostname in ("127.0.0.1", "localhost", "::1")
    if (not uri.hostname or uri.username is not None or uri.password is not None or uri.query
            or uri.fragment or not (uri.scheme == "https" or (local and uri.scheme == "http"))):
        parser.error("invalid base URL")
    failed = False
    with httpx.Client(timeout=30, follow_redirects=False, trust_env=False) as client:
        for lang in ("fr", "en"):
            status = None
            try:
                result = client.get(base + "/api/v1/discovery/calendar", params={"lang": lang})
                status = result.status_code
                result.raise_for_status()
                evidence = verify(result.json(), lang, datetime.now(UTC))
                print(json.dumps({"lang": lang, "http": result.status_code, **evidence}))
            except (httpx.HTTPError, KeyError, ValueError, TypeError, AttributeError) as exc:
                reason = str(exc) if isinstance(exc, CalendarCheckError) else type(exc).__name__
                print(json.dumps({"lang": lang, "http": status, "verified": False, "error": reason}))
                failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
