"""Loopback-only synthetic upstreams for the actual FastAPI rates router and Next SSR."""

import sys
from pathlib import Path
from unittest.mock import patch

import uvicorn
from fastapi import FastAPI

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "apps" / "api"))

from app.api.routes import fixed_income
from app.schemas.fixed_income import FixedIncomeDataQuality, GovernmentBondIssue, MunicipalDebtProfile
from app.services.bank_of_canada import CURVE_SERIES, shared_http_client


async def valet(*_args, **_kwargs):
    # First date outside 1W. Missing 2Y observation must not produce a synthetic spread.
    keys = ("2Y", "3Y", "5Y", "7Y", "10Y", "Long", "Policy")
    rows = [
        ("2024-03-04", 2.9, 3.1, 3.3, 3.4, 3.7, 3.8, 4.5),
        ("2024-03-11", 3, 3.2, 3.4, 3.5, 3.8, 3.9, 4.5),
        ("2024-03-12", 3.1, 3.2, 3.45, 3.6, 3.85, 4, 4.5),
        ("2024-03-13", None, 3.2, 3.5, 3.6, 3.9, 4, 4.5),
        ("2024-03-14", 3.15, 3.3, 3.55, 3.7, 4, 4.1, 4.5),
    ]
    return {"observations": [
        {"d": day, **{CURVE_SERIES[k][0]: {"v": str(v)}
                      for k, v in zip(keys, values, strict=True) if v is not None}}
        for day, *values in rows
    ]}


async def city(slug: str):
    if slug != "toronto":
        return None
    source = "https://www.toronto.ca/"
    return MunicipalDebtProfile(
        slug=slug, city="Toronto", province="ON", official_url=source,
        quality=FixedIncomeDataQuality(scope="municipal_issues", status="partial", coverage="Synthetic"),
        recent_issues=[
            GovernmentBondIssue(
                issuer_level="municipal", issuer="Synthetic issuer", jurisdiction="ON", city="Toronto",
                cusip=code, maturity_date="2036-06-02", settlement_date="2024-03-14", bond_type="green",
                official_url=source, coupon_percent=3.5, currency="CAD", yield_percent=3.862,
                yield_source=citation,
            )
            for code, citation in (("FIX000101", source), ("FIX000102", None))
        ],
    )


async def no_province(_code: str):
    return None


if __name__ == "__main__":
    app = FastAPI()
    app.include_router(fixed_income.router, prefix="/api/v1/fixed-income")
    with (
        patch.object(shared_http_client, "get_json", valet),
        patch.object(fixed_income.municipal_debt_service, "profile", city),
        patch.object(fixed_income, "provincial_profile", no_province),
    ):
        uvicorn.run(app, host="127.0.0.1", port=8482)
