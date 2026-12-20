"""Aggregate already adopted economic and financial data contracts without account access."""
from __future__ import annotations

import asyncio
from collections import Counter
from datetime import UTC, datetime

from app.core.data_hub import shared_data_hub
from app.services.bond_registry import get_registry
from app.services.economic_lab import business_cycle
from app.services.economic_refresh import operations
from app.services.macro_alerts import macro_alert_service
from app.services.public_finance import finance_service, _maturities
from app.services.rates_series import canadian

_cache = shared_data_hub.cache("economic-quality-31", max_entries=1)
INDICATORS = {"gross_debt", "net_debt", "net_debt_per_capita", "net_debt_gdp", "balance", "revenue",
              "expenses", "interest", "interest_revenue", "financing_needs", "real_gdp_growth",
              "tax_gdp", "transfers", "infrastructure"}
REGIONS = "CA AB BC MB NB NL NS NT NU ON PE QC SK YT".split()


def quality_summary(registry, finance, economy, rates, etfs):
    registry = registry or {}
    rows = registry.get("issues", [])
    levels = Counter(row["issuer_level"] for row in rows)
    coverage = registry.get("coverage", {})
    required = ("issuer", "currency", "coupon_percent", "maturity_date", "outstanding_amount", "official_url")
    complete = sum(all(r.get(k) not in (None, "") for k in required)
                   and bool(r.get("isin") or r.get("cusip")) for r in rows)
    sources = [{"name": str(r["key"]), "status": r.get("status", "unavailable"),
                "date": r.get("observed_at"), "checked": r.get("checked_at")}
               for r in registry.get("sources", [])]
    econ = (economy or {}).get("series", {})
    for key, item in {**(rates or {}), **econ}.items():
        sources.append({"name": key, "status": item.get("freshness", "unavailable"),
                        "date": item.get("date"), "checked": item.get("checked_at")})
    series = list(finance.series) if finance else []
    if rows:
        series.extend(_maturities(registry))
    regions = {}
    for code in REGIONS:
        records = [r for r in series if r.region == code and r.observations]
        ids = {r.key for r in records}
        maturities = [r for r in records if r.basis == "maturity"]
        regions[code] = {
            "indicators": len(ids & INDICATORS) + int(bool(maturities)),
            "series": len(records), "observations": sum(len(r.observations) for r in records),
            "latest_year": max((r.observations[-1][0] for r in records if r.key in INDICATORS), default=None),
            "stale": sum(bool(r.stale or (r.basis != "maturity" and finance.stale)) for r in records),
            "schedules": [r.key for r in maturities],
            "dated_schedules": sum(not r.stale for r in maturities),
        }
    funds = etfs or {}
    catalog = {k: funds.get(k) for k in ("status", "total", "coverage", "covered", "as_of", "checked_at")}
    if not etfs:
        catalog["status"] = "unavailable"
    return {
        "checked_at": datetime.now(UTC).isoformat(), "registry": coverage or None,
        "unexpired": dict(levels), "complete": complete if rows else None,
        "old_issues": sum(bool(r.get("stale")) for r in rows) if rows else None,
        "regions": regions, "sources": sources, "funds": catalog,
        "finance_checked_at": finance.checked_at.isoformat() if finance else None,
        "annual": len([r for r in series if r.basis != "maturity"]),
        "annual_points": sum(len(r.observations) for r in series if r.basis != "maturity"),
        "economic": sum(bool(v.get("history")) for v in econ.values()),
        "territories": sorted({v.region for v in getattr(finance, "territorial_index", [])}),
        "schedules": sum(bool(v["schedules"]) for v in regions.values()),
        "with_outstanding_schedule": sum("maturities" in v["schedules"] for v in regions.values()),
    }


async def _load():
    from app.services.bond_fund_data import verified_data
    calls = [get_registry(), finance_service().get(), business_cycle(), canadian(), verified_data()]
    results = await asyncio.gather(*(asyncio.wait_for(f, timeout=15) for f in calls), return_exceptions=True)
    failures = [label for label, result in zip(("registry", "finance", "macro", "rates", "etf"), results)
                if isinstance(result, BaseException)]
    summary = quality_summary(*(None if isinstance(r, BaseException) else r for r in results))
    return {**summary, "unavailable": failures}


async def inspect_quality():
    snapshot = await _cache.get_or_load("coverage", _load, fresh_seconds=120, stale_seconds=600)
    return {**snapshot, "alerts": macro_alert_service.health(), "updates": dict(operations)}
