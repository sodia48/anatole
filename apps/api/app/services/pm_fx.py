"""Build the Bank of Canada exchange-rate input. No network at query time."""

import json
import os
from datetime import date, datetime, UTC, timedelta
from pathlib import Path

import httpx

URL = "https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json"
OUT = Path(__file__).resolve().parents[1] / "data/pm_fx.json"


def refresh(path=OUT):
    prev = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"rates": {}}
    start = date.fromisoformat(max(prev["rates"])) - timedelta(days=30) if prev["rates"] else date(2017, 1, 1)
    response = httpx.get(URL, params={"start_date": start.isoformat()}, timeout=25)
    response.raise_for_status()
    values = {
        date.fromisoformat(r["d"]).isoformat(): float(r["FXUSDCAD"]["v"])
        for r in response.json()["observations"]
        if r.get("FXUSDCAD", {}).get("v")
    }
    if not values or not all(0.1 < x < 10 for x in values.values()):
        raise ValueError("FX series missing or invalid")
    changed = any(prev["rates"].get(k) != v for k, v in values.items())
    prev["rates"].update(values)
    prev.update(source_url=URL, source_name="Bank of Canada", retrieved_at=datetime.now(UTC).isoformat())
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(prev, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    os.replace(temp, path)
    return changed
