"""Single-flight registry of Canadian government and selected sustainable issues."""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime
from time import monotonic
from zoneinfo import ZoneInfo

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.services.bond_auctions import AUCTION_GROUPS, VALET, merge_calendar, parse_auction_csv
from app.services.bond_register_sources import (
    CANADA, NB, ONTARIO, ONTARIO_FORM, QUEBEC, canada_bonds, new_brunswick_bonds, ontario_bonds,
    quebec_archive, quebec_bonds,
)
from app.services.debt_profile_parsing import StalePage, official_html
from app.services.municipal_debt_sources import MUNICIPALITIES, TORONTO_INVESTOR_URL, TORONTO_ISSUES_URL, municipal_debt_service
from app.services.provincial_debt_sources import NL_URL, provincial_profile

_CACHE = shared_data_hub.cache("fixed-income-register-v1", max_entries=20)
_RETRY_AFTER: dict[str, float] = {}
TORONTO = ZoneInfo("America/Toronto")
REGISTRY = {
    "CA": CANADA, "QC": QUEBEC, "ON": ONTARIO, "NB": NB,
    "NL": NL_URL, "Toronto": TORONTO_ISSUES_URL, "Vancouver": MUNICIPALITIES["vancouver"][2],
}
# Classify only identifiers explicitly listed by the issuer, never the entire
# borrowing programme. Projects describe the reporting pool, not a per-bond split.
PROGRAMS = [
    ("CA", "135087N67 135087S96 135087R71", "green", "ca_green",
     "https://www.canada.ca/en/department-finance/programs/financial-sector-policy/securities/debt-program/green-bond-allocation-impact-report-2024-25.html"),
    ("ON", "68334ZAE6 68334ZAD8 68333ZBQ9 68333ZBH9 68333ZBJ5 68333ZBD8 68333ZAX5 68333ZAR8 68333ZAJ6",
     "green", "on_green", "https://www.ofina.on.ca/sustainablebonds/projects.htm"),
    ("Toronto", "891288EJ7 891288ED0 891288DZ2 891288DT6 891288DR0", "green", "to_green",
     "https://www.toronto.ca/wp-content/uploads/2026/07/90fe-2026-Green-Bond-NewsletterAODA.pdf"),
    ("Toronto", "891288EH1 891288EC2 891288DV1", "social", "to_social",
     "https://www.toronto.ca/wp-content/uploads/2026/06/8fbf-SocialBondNewsletter2026.pdf"),
]
IA = "https://ia.ca/-/media/files/ia/developpement-durable/pdf/2025/f82-148a_annualreport_sustainabilitybonduseofproceeds_2023-2024_acc.pdf"
TELUS = "https://www.telus.com/en/about/investor-relations/investor-services/bondholder-services"


def _corporate_issues():
    # Historical terms, not a representation of current balances or tradability.
    return [
        dict(issuer_level="corporate", issuer="iA Financial Corporation Inc.", bond_type="sustainable",
             issue_date="2022-02-25", maturity_date="2032-02-25", coupon_percent=3.187, coupon_kind="fixed_float",
             issue_amount=300_000_000, currency="CAD", cusip="45075EAC8", isin="CA45075EAC80",
             official_url=IA, report_url=IA, project="ia", observed_at="2022-02-25", stale=True),
        dict(issuer_level="corporate", issuer="TELUS", bond_type="linked", series="CAF",
             issue_year=2021, maturity_date="2031-11-13", coupon_percent=2.85, coupon_kind="step_up",
             issue_amount=750_000_000, currency="CAD", project="telus", report_url=TELUS,
             official_url="https://www.telus.com/en/about/news-and-events/media-releases/telus-announces-pricing-of-inaugural-sustainability-linked-bond-offering",
             observed_at="2021-06-22", stale=True),
    ]


async def _fetch(key, url, today):
    if key in ("Toronto", "Vancouver", "NL"):
        profile = await (provincial_profile("NL") if key == "NL" else municipal_debt_service.profile(key.lower()))
        latest = {}
        for issue in profile.recent_issues:
            row = issue.model_dump(mode="json", exclude_none=True)
            stamp = row.get("observed_at")
            row["observed_at"] = stamp[:10] if stamp else None
            row["bond_type"] = row.get("bond_type") or "fixed"
            if key == "Vancouver" and row.get("cusip") == "921577RM6":
                row.update(project="van_green", rating="Moody’s Aaa · S&P AAA", rating_date="2018-09-21")
            # A reopening is a new tranche, not a second outstanding principal.
            identity = issue.cusip or (issue.maturity_date, issue.coupon_percent)
            previous = latest.get(identity)
            current = row if previous is None or row["observed_at"] > previous["observed_at"] else previous
            if previous and previous.get("coupon_percent") != row.get("coupon_percent"):
                current.update(coupon_percent=None, coupon_conflict=True)
            latest[identity] = current
        return list(latest.values()), profile.quality.freshness == "stale"
    if key == "NB":
        page = await official_html(url)
        return new_brunswick_bonds(page, today) if page else [], isinstance(page, StalePage)
    if key == "ON":
        # OFA's public read-only "All Bonds" form. No user input or credentials.
        response = await shared_http_client.request("POST", ONTARIO_FORM, timeout=4, attempts=1,
            data={"BOND_TYPE": "9", "BOND_SORT_KEY": "2", **{f"USER_COLUMN{i}": "1" for i in (1,2,3,4,5,6,7,9)}})
    else:
        response = await shared_http_client.request("GET", url, timeout=4, attempts=1)
    response.raise_for_status()
    if key in AUCTION_GROUPS:
        return parse_auction_csv(response.text, key, today), False
    return {"CA": canada_bonds, "QC": quebec_bonds, "ON": ontario_bonds}[key](response.text, today), False


async def _source(key, url, today, ttl):
    async def load():
        async with asyncio.timeout(5):
            rows, stale = await _fetch(key, url, today)
        if stale or not rows:
            if stale and _CACHE.peek(key) is None and rows:
                return {"rows": rows, "checked": None, "stale": True}
            raise ValueError("No current verified records")
        return {"rows": rows, "checked": datetime.now(UTC).isoformat(), "stale": False}

    try:
        if _RETRY_AFTER.get(key, 0) > monotonic():
            batch = _CACHE.peek(key, max_age_seconds=7 * 86_400)
            if batch is None:
                raise ValueError("Source cooling down")
        else:
            batch = await _CACHE.get_or_load(key, load, fresh_seconds=ttl, stale_seconds=7 * 86_400)
        stale = batch["stale"] or _CACHE.peek(key, max_age_seconds=ttl) is None
        if stale:
            _RETRY_AFTER[key] = monotonic() + 60
    except Exception:
        if _RETRY_AFTER.get(key, 0) <= monotonic():
            _RETRY_AFTER[key] = monotonic() + 60
        batch = {"rows": quebec_archive() if key == "QC" else [], "checked": None}
        stale = True
    records = batch["rows"]
    stamp = max((r["observed_at"] for r in records if r.get("observed_at")), default=None)
    if stamp and key in ("CA", "NB", "QC"):
        stale = stale or (today - date.fromisoformat(stamp)).days > {"CA": 10, "NB": 60, "QC": 180}[key]
    info = {"key": key, "official_url": url, "count": len(records), "observed_at": stamp,
            "checked_at": batch["checked"],
            "status": "unavailable" if not records else "stale" if stale else "available"}
    return [dict(r, stale=stale) for r in records], info


async def get_auctions() -> dict:
    today = datetime.now(TORONTO).date()
    batches = await asyncio.gather(*(
        _source(group, f"{VALET}{group}/csv", today, 86_400 if group in ("AUC_BOND_U", "AUC_BOND_RR") else 900)
        for group in AUCTION_GROUPS
    ))
    rows = merge_calendar([item for batch, _ in batches for item in batch])
    return {"as_of": today.isoformat(), "auctions": rows, "total": len(rows),
            "sources": [info for _, info in batches]}


async def get_registry() -> dict:
    today = datetime.now(TORONTO).date()
    batches = await asyncio.gather(*(_source(k, url, today, 1800) for k, url in REGISTRY.items()))
    sources = [info for _, info in batches]
    issues = _corporate_issues()
    for row in issues:
        sources.append({"key": row["issuer"], "official_url": row["official_url"], "count": 1,
                        "observed_at": row["observed_at"], "checked_at": None, "status": "archive"})
    for batch, info in batches:
        for row in batch:
            row["checked_at"] = info["checked_at"]
            for source, cusips, kind, project, report in PROGRAMS:
                if source == info["key"] and row.get("cusip") in cusips.split():
                    row.update(bond_type=kind, project=project, report_url=report)
                    if source == "ON":
                        row["program_url"] = "https://www.ofina.on.ca/sustainablebonds/issues.htm"
                    elif source == "Toronto":
                        row["program_url"] = TORONTO_INVESTOR_URL + kind + "-debenture-program/"
            issues.append(row)
    for row in issues:
        if row.get("maturity_date"):
            row["maturity_year"] = int(row["maturity_date"][:4])
        if row.get("issue_date"):
            row["issue_year"] = int(row["issue_date"][:4])
    issues.sort(key=lambda row: (row["maturity_year"], row.get("maturity_date") or "", row["issuer"]))
    return {"as_of": today.isoformat(), "issues": issues, "total": len(issues), "sources": sources}
