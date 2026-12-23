"""Loopback-only Funds API. Build synthetic observations at runtime, never in app data."""
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi import FastAPI

API = Path(__file__).resolve().parents[3] / "apps" / "api"
sys.path.insert(0, str(API))


def fixtures() -> list[dict]:
    rows = json.loads((API / "app/data/funds_directory.json").read_text(encoding="utf-8"))
    catalogue = {r["code"]: r for r in rows}
    result = []
    for i, code in enumerate(("RBF270", "RBF266", "RBF607", "TDB900"), 1):
        row = {
            **catalogue[code],
            "as_of": "2026-08-07",
            "conditions_fr": "Données fictives pour tests automatisés",
            "conditions_en": "Synthetic data for automated tests",
            "mer_pct": i + .11, "mer_date": "2026-08-03",
            "management_fee_pct": i - .22, "management_fee_date": "2026-08-04",
            "risk": ("low", "medium", "high", "medium_high")[i - 1],
            "risk_date": "2026-08-05",
            "returns": {"ytd": -i, "1y": 10 + i}, "returns_date": "2026-08-06",
            "nav": 100 * i + .1234, "nav_date": "2026-08-07",
        }
        # Series 4 deliberately has only a single valuation and published returns.
        if i < 4:
            row["nav_history"] = [{"date": "2026-08-03", "value": 100 * i}]
        result.append(row)
    result[0].update(
        calendar_returns={"2024": 10, "2025": -10},
        benchmark="Synthetic index", benchmark_currency="CAD", benchmark_calendar_returns={"2024": 5, "2025": 5},
        etf_code="XIC", etf_calendar_returns={"2024": 0, "2025": 0},
    )
    return result


if __name__ == "__main__":
    with TemporaryDirectory(prefix="test-synthetic-funds-") as folder:
        path = Path(folder) / "synthetic.json"
        path.write_text(json.dumps(fixtures()), encoding="utf-8")
        os.environ["FUNDS_APPROVED_FILE"] = str(path)
        os.environ["FUNDS_DATABASE_URL"] = ""
        os.environ["ACCOUNT_DATABASE_URL"] = "sqlite:///:memory:"
        # Use the production importer and router, with no account or startup services.
        from app.api.routes.funds import router
        sys.path.insert(0, str(API / "tests"))
        from funds_fixtures import approve
        approve(path)

        app = FastAPI()
        app.include_router(router, prefix="/api/v1/discovery/funds")
        uvicorn.run(app, host="127.0.0.1", port=8481)
