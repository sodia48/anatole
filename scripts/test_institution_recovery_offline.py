"""Run synthetic Institutions tests without credentials or external networking."""
from __future__ import annotations

import ipaddress
import os
from pathlib import Path
import socket
import sys


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    if (root / ".env").exists():
        raise RuntimeError("Use a clean checkout without a .env file")
    os.chdir(root)
    keep = {key: value for key, value in os.environ.items() if key.upper() in {
        "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
    }}
    os.environ.clear()
    os.environ.update(keep)
    os.environ.update(ACCOUNT_DATABASE_URL="sqlite:///:memory:", APP_ENV="test", MARKET_DATA_PROVIDER="demo")
    sys.path[:0] = [str(root / "apps/api"), str(root / "apps/api/tests"), str(root)]
    original = socket.socket.connect

    def local_only(sock, address):
        # Windows asyncio uses a loopback socket pair. No external DNS or host
        # is allowed, and the test process has no inherited database credentials.
        try:
            allowed = ipaddress.ip_address(address[0]).is_loopback
        except (ValueError, TypeError, IndexError):
            allowed = False
        if not allowed:
            raise AssertionError("Offline Institutions validation forbids external sockets")
        return original(sock, address)

    socket.socket.connect = local_only
    import pytest
    paths = sys.argv[1:] or [
        "apps/api/tests/test_institution_recovery.py",
        "apps/api/tests/test_institution_auto_sync.py",
        "apps/api/tests/test_institution_store.py",
        "apps/api/tests/test_institutions_service.py",
    ]
    return pytest.main([*paths, "-q", "--tb=short", "-p", "no:cacheprovider"])


if __name__ == "__main__":
    raise SystemExit(main())
