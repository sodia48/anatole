"""Single-flight registry of Canadian government and selected sustainable issues."""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime
from time import monotonic
from zoneinfo import ZoneInfo

from app.core.data_hub import shared_data_hub
from app.core.resilience import shared_http_client
from app.services.bond_auctions import AUCTION_GROUPS, VALET, merge_calendar, parse_auction_csv
from app.services.bond_expansion import (
    ALBERTA, BENCHMARK, MFA, OTTAWA, alberta_pdf, archive, benchmarks, municipal_finance_bc, ottawa_bonds, published_terms,
)
from app.services.bond_history import (
    TRANSACTIONS, attach_auction_history, attach_transactions, auction_history, transactions,
)
from app.services.bond_register_sources import (
    CANADA, NB, ONTARIO, ONTARIO_FORM, QUEBEC, canada_bonds, new_brunswick_bonds, ontario_bonds,
    quebec_archive, quebec_bonds,
)
from app.services.debt_profile_parsing import StalePage, official_html
from app.services.municipal_debt_sources import MUNICIPALITIES, TORONTO_INVESTOR_URL, TORONTO_ISSUES_URL, municipal_debt_service
from app.services.provincial_debt_sources import NL_URL, provincial_profile

_CACHE = shared_data_hub.cache("fixed-income-register-v2", max_entries=32)
_RETRY_AFTER: dict[str, float] = {}
TORONTO = ZoneInfo("America/Toronto")
REGISTRY = {
    "CA": CANADA, "QC": QUEBEC, "ON": ONTARIO, "NB": NB,
    "NL": NL_URL, "Toronto": TORONTO_ISSUES_URL, "Vancouver": MUNICIPALITIES["vancouver"][2],
    "AB": ALBERTA, "MFA": MFA, "Ottawa": OTTAWA, "Benchmarks": BENCHMARK,
    **{group: f"{VALET}{group}/csv" for group in TRANSACTIONS},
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
                row.update(project="van_green")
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
        return await asyncio.to_thread(parse_auction_csv, response.text, key, today, history=True), False
    if key in TRANSACTIONS:
        return transactions(response.text, key, today), False
    if key == "AB":
        return await asyncio.to_thread(alberta_pdf, response.content, today), False
    if key in {"MFA", "Ottawa", "Benchmarks"}:
        return {"MFA": municipal_finance_bc, "Ottawa": ottawa_bonds, "Benchmarks": benchmarks}[key](response.text, today), False
    return {"CA": canada_bonds, "QC": quebec_bonds, "ON": ontario_bonds}[key](response.text, today), False


def _record_changes(key, rows, previous, stamp):
    if not previous:
        return
    old = previous["rows"]
    if len(old) >= 20 and len(rows) < len(old) * 0.65:
        raise ValueError("Truncated register")
    if key in AUCTION_GROUPS or key in TRANSACTIONS or key == "Benchmarks":
        return

    def identity(row):
        return (row.get("isin") or row.get("cusip") or row.get("series") or (
            row.get("issue_year"), row.get("issue_date"), row.get("coupon_percent")),
            row.get("maturity_date") or row.get("maturity_month") or row.get("maturity_year"), row.get("currency"))

    index = {identity(r): r for r in old}
    for row in rows:
        current, value = index.get(identity(row)), row.get("outstanding_amount")
        if current is None:
            row["first_seen_at"] = stamp
            continue
        if current.get("observed_at") and row.get("observed_at") and row["observed_at"] < current["observed_at"]:
            raise ValueError("Earlier snapshot than cached register")
        if current.get("first_seen_at"):
            row["first_seen_at"] = current["first_seen_at"]
        prior = current.get("outstanding_amount")
        if prior and value and value != prior:
            row["balance_change"] = {"date": stamp, "before": prior, "after": value, "delta": value - prior,
                                     "prior_date": current.get("observed_at") or (previous.get("checked") or "")[:10]}
        elif prior and prior == value and current.get("balance_change"):
            row["balance_change"] = current["balance_change"]


async def _source(key, url, today, ttl):
    async def load():
        async with asyncio.timeout(5):
            rows, stale = await _fetch(key, url, today)
        if stale or not rows:
            if stale and _CACHE.peek(key) is None and rows:
                return {"rows": rows, "checked": None, "stale": True}
            raise ValueError("No current verified records")
        _record_changes(key, rows, _CACHE.peek(key), today.isoformat())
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
        batch = {"rows": quebec_archive() if key == "QC" else archive(key), "checked": None}
        stale = True
    records = batch["rows"]
    stamp = max((r["observed_at"] for r in records if r.get("observed_at")), default=None)
    if stamp and key in ("CA", "NB", "QC", "AB"):
        stale = stale or (today - date.fromisoformat(stamp)).days > {"CA": 10, "NB": 60, "QC": 180, "AB": 90}[key]
    info = {"key": key, "official_url": url, "count": len(records), "observed_at": stamp,
            "checked_at": batch["checked"],
            "status": "unavailable" if not records else "stale" if stale else "available"}
    if records and key in (*TRANSACTIONS, "Ottawa"):
        info.update(status="archive")
        stale = True
    return [dict(r, stale=stale or bool(r.get("balance_archive"))) for r in records], info


async def _auction_batches(today: date, *, schedule: bool):
    return await asyncio.gather(*(
        _source(group, f"{VALET}{group}/csv", today, 86_400 if group in ("AUC_BOND_U", "AUC_BOND_RR") else 900)
        for group in AUCTION_GROUPS if schedule or group != "AUC_SCHED"
    ))


async def get_auctions(*, history: bool = False) -> dict:
    today = datetime.now(TORONTO).date()
    batches = await _auction_batches(today, schedule=True)
    from_date = f"{today.year - 1}-01-01"
    rows = merge_calendar([item for batch, _ in batches for item in batch if history
                           or item["auction_date"] >= from_date or item["security_type"] in ("real_return", "ultra_long")])
    return {"as_of": today.isoformat(), "auctions": rows, "total": len(rows),
            "sources": [info for _, info in batches]}


def _matured(row, day):
    if row.get("maturity_date"):
        return row["maturity_date"] <= day
    if row.get("maturity_month"):
        return row["maturity_month"] < day[:7]
    return row["maturity_year"] < int(day[:4])


def _classify(row, references):
    if row.get("maturity_date"):
        row["maturity_year"] = int(row["maturity_date"][:4])
    if row.get("issue_date"):
        row["issue_year"] = int(row["issue_date"][:4])
    level = row["issuer_level"]
    if level == "federal":
        for reference in references:
            if (row.get("maturity_date") == reference["maturity_date"]
                    and row.get("coupon_percent") == reference["coupon_percent"]
                    and (row.get("bond_type") == "real_return") == (reference["benchmark"] == "RRB")):
                row.update(benchmark=reference["benchmark"], benchmark_date=reference["observed_at"],
                           benchmark_url=BENCHMARK, benchmark_stale=reference["stale"])
        if row["bond_type"] != "bill":
            row["frequency"] = 2
            row["call_type"] = "noncallable"
            row["terms_url"] = ("https://www.canada.ca/en/department-finance/programs/financial-sector-policy/"
                                "securities/securities-technical-guide/market-debt-instruments.html")
    if row.get("coupon_percent") is not None and not row.get("coupon_kind"):
        row["coupon_kind"] = {"bill": "discount", "real_return": "inflation"}.get(row["bond_type"], "fixed")
    if level in {"provincial", "federal", "municipal"}:
        row.setdefault("sector", "government")
    elif row.get("project") in {"ia", "telus"}:
        row.setdefault("jurisdiction", "CA")
        row["sector"] = "finance" if row["project"] == "ia" else "telecom"
    for source, cusips, kind, project, report in PROGRAMS:
        if (row.get("city") or row.get("jurisdiction")) == source and row.get("cusip") in cusips.split():
            row.update(bond_type=kind, project=project, report_url=report)
            if source == "ON":
                row["program_url"] = "https://www.ofina.on.ca/sustainablebonds/issues.htm"
            elif source == "Toronto":
                row["program_url"] = TORONTO_INVESTOR_URL + kind + "-debenture-program/"


def _registry_snapshot(today, batches, auctions) -> dict:
    day = today.isoformat()
    sources = [info for _, info in (*batches, *auctions)]
    issues = _corporate_issues() + published_terms()
    for row in issues:
        previous = next((s for s in sources if s["official_url"] == row["official_url"]), None)
        if previous:
            previous["count"] += 1
            continue
        sources.append({"key": row["issuer"], "official_url": row["official_url"], "count": 1,
                        "observed_at": row["observed_at"], "checked_at": None, "checked_on": row.get("checked_on"),
                        "status": "archive"})
    purchases, references = [], []
    for batch, info in batches:
        dest = purchases if info["key"] in TRANSACTIONS else references if info["key"] == "Benchmarks" else issues
        dest.extend(dict(row, checked_at=info["checked_at"]) for row in batch)
    sales = auction_history([row for batch, _ in auctions for row in batch], day)
    attach_auction_history(issues, sales, {info["official_url"]: info["checked_at"] for _, info in auctions})
    attach_transactions(issues, purchases)
    for row in issues:
        _classify(row, references)
    issues.sort(key=lambda row: (row["maturity_year"], row.get("maturity_date") or "", row["issuer"]))
    expired = [r for r in issues if _matured(r, day)]
    active = [r for r in issues if not _matured(r, day)]
    for row in active:
        if not row.get("maturity_date") and row["maturity_year"] == today.year and (row.get("maturity_month") or day[:7]) == day[:7]:
            row["uncertain_maturity"] = True
    coverage = {
        "active_count": len(active), "history_count": len(expired), "unique_count": len(issues),
        "uncertain_maturities": sum(bool(r.get("uncertain_maturity")) for r in active),
        "active_issuers": len({r["issuer"] for r in active}), "history_issuers": len({r["issuer"] for r in expired}),
        "issuers": len({r["issuer"] for r in issues}), "distinct_isins": len({r["isin"] for r in issues if r.get("isin")}),
        "with_outstanding": sum(bool(r.get("outstanding_amount")) for r in active),
        "balance_issuers": len({r["issuer"] for r in active if r.get("outstanding_amount")}),
        "reopenings": sum(r.get("reopenings", 0) for r in issues),
        "changed_balances": sum(bool(r.get("balance_change")) for r in active),
        "auction_observations": sum(len(group) for group in sales.values()),
    }
    return {"as_of": day, "issues": active, "history": expired[::-1], "sales": sales, "coverage": coverage, "sources": sources}


async def _snapshot():
    today = datetime.now(TORONTO).date()
    batches, auctions = await asyncio.gather(asyncio.gather(*(
        _source(k, url, today, 86_400 if k in (*TRANSACTIONS, "AB", "MFA", "Ottawa") else 1800)
        for k, url in REGISTRY.items()
    )), _auction_batches(today, schedule=False))
    return await asyncio.to_thread(_registry_snapshot, today, batches, auctions)


async def get_registry(*, history: bool = False, offset: int = 0, limit: int | None = None) -> dict:
    snapshot = await _snapshot()
    rows = snapshot["history" if history else "issues"]
    return {"as_of": snapshot["as_of"], "issues": rows[offset:offset + limit if limit else None],
            "total": len(rows), "scope": "matured" if history else "unexpired", "offset": offset,
            "coverage": snapshot["coverage"], "sources": snapshot["sources"]}


async def get_auction_history(isin: str, maturity_date: date) -> dict | None:
    today = datetime.now(TORONTO).date()
    batches = await _auction_batches(today, schedule=False)
    sales = auction_history([r for batch, _ in batches for r in batch if r.get("isin") == isin], today.isoformat())
    rows = sales.get((isin, maturity_date.isoformat()))
    if not rows:
        return None
    return {"as_of": today.isoformat(), "isin": isin, "maturity_date": maturity_date.isoformat(),
            "auctions": rows, "total": len(rows)}
