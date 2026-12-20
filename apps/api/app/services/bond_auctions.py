"""Bank of Canada auction results and indicative quarterly calendar."""

from __future__ import annotations

import csv
import io
import re
from datetime import date, timedelta

VALET = "https://www.bankofcanada.ca/valet/observations/group/"
AUCTION_GROUPS = {
    "AUC_BOND": "bond",
    "AUC_TBILL": "bill",
    "AUC_TBILL_C": "cash_bill",
    "AUC_BOND_RR": "real_return",
    "AUC_BOND_U": "ultra_long",
    "AUC_SCHED": "schedule",
}


def _date(text: str) -> str | None:
    try:
        return date.fromisoformat(text).isoformat()
    except (ValueError, TypeError):
        return None


def _decimal(value: str | None, *, minimum: float = 0, maximum: float = 1_000_000) -> float | None:
    if not value or not re.fullmatch(r"-?\d{1,12}(?:\.\d{1,10})?", value):
        return None
    result = float(value)
    return result if minimum <= result <= maximum else None


def parse_auction_csv(content: str, group: str, today: date, *, history: bool = False) -> list[dict]:
    """Read Valet once for both recent tenders and historical securities.

    These non-time-series groups currently ignore recent/start_date. The CSV is
    considerably smaller than JSON. Reject unrecognised schemas instead of guessing.
    """
    if len(content) > 1_500_000:
        return []
    prefix = group + "_"
    rows = csv.reader(io.StringIO(content, newline=""))
    header = next((r for r in rows if prefix + "AUCTION_DATE" in r and prefix + "MATURITY_DATE" in r), [])
    if not header:
        return []
    cols = [field.removeprefix(prefix) for field in header]
    schedule = group == "AUC_SCHED"
    result = []
    # Real return and ultra-long issuance has ceased. Keep its sparse history.
    earliest = date(1998 if history or group in {"AUC_BOND_RR", "AUC_BOND_U"} else today.year - 1, 1, 1).isoformat()
    latest = (today + timedelta(days=200)).isoformat()
    for values in rows:
        if len(values) != len(cols):
            continue
        record = dict(zip(cols, values))
        auction = _date(record["AUCTION_DATE"])
        if not auction or not earliest <= auction <= latest:
            continue
        maturity = _date(record["MATURITY_DATE"])
        settlement = _date(record.get("DELIVERED" if schedule else "ISSUE_DATE", ""))
        if not maturity or not settlement or not auction <= settlement < maturity:
            continue
        kind = AUCTION_GROUPS[group]
        if schedule:
            kind = {"Bond - Nominal": "bond", "Bond - Real Return": "real_return",
                    "Bond - Ultra Long": "ultra_long"}.get(record.get("AUCTION_TYPE"))
            if not kind:
                continue
        status = record.get("STATUS") or ""
        if "cancel" in status.lower():
            continue
        avg = _decimal(record.get("AVG_YIELD"), minimum=-15, maximum=100)
        allocation = _decimal(record.get("ALLOTMENT_YIELD"), minimum=-15, maximum=100)
        announced = _date(record.get("FURTHER_DETAILS", ""))
        if announced and announced > auction:
            announced = None
        is_result = not schedule and (status == "Results" or (not status and (avg is not None or allocation is not None)))
        if is_result and auction > today.isoformat():
            continue
        amount = _decimal(record.get("AMOUNT"), minimum=0.001)
        nominal = round(amount * 1_000_000) if amount is not None else None
        prior = _decimal(record.get("OUTSTANDING_PRIOR")) if is_result else None
        after = _decimal(record.get("OUTSTANDING_AFTER")) if is_result else None
        deadline = record.get("BID_DEADLINE", "")
        isin = record.get("ISIN", "")
        years = _decimal(record.get("TERM_YEARS"), maximum=100)
        days = _decimal(record.get("TERM_DAYS"), maximum=500)
        term = f"{years:g}Y" if years else f"{days:g}D" if days else None
        # AMOUNT_MATURING is never an issuance amount. Never mirror a result into
        # the call for tenders, nor infer an award from bids or the coverage ratio.
        result.append({
            "auction_date": auction, "announcement_date": announced,
            "auction_time": deadline if re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", deadline) else None,
            "settlement_date": settlement, "maturity_date": maturity,
            "security_type": kind, "term": term, "currency": "CAD",
            "isin": isin if re.fullmatch(r"CA[A-Z0-9]{9}\d", isin) else None,
            "coupon_percent": _decimal(record.get("COUPON_RATE"), maximum=100),
            "offered_amount": nominal if not is_result and not schedule else None,
            "awarded_amount": nominal if is_result else None,
            "prior_amount": round(prior * 1_000_000) if prior is not None else None,
            "after_amount": round(after * 1_000_000) if after is not None else None,
            "average_yield": avg if is_result else None,
            "allotment_yield": allocation if is_result else None,
            "coverage_ratio": _decimal(record.get("COVERAGE"), maximum=1000) if is_result else None,
            "status": ("result" if is_result else "pending" if auction < today.isoformat()
                       else "tentative" if schedule or status.startswith("Prelim") else "upcoming"),
            "official_url": f"{VALET}{group}/csv", "stale": False,
        })
    return result


def merge_calendar(rows: list[dict]) -> list[dict]:
    """Use actual tender records over matching indicative dates, retain separate tenors."""
    index = {}
    for row in rows:
        key = (row["auction_date"], row["security_type"], row["maturity_date"], row["term"])
        is_schedule = row["official_url"].endswith("/AUC_SCHED/csv")
        if key not in index:
            index[key] = row
            continue
        previous = index[key]
        if is_schedule or previous["official_url"].endswith("/AUC_SCHED/csv"):
            regular, schedule = (previous, row) if is_schedule else (row, previous)
            index[key] = {**regular, "announcement_date": schedule["announcement_date"],
                          "schedule_url": schedule["official_url"]}
        elif row["isin"] != previous["isin"]:
            index[(*key, row["isin"])] = row
        elif row["status"] == "result" or previous["status"] == "result":
            final, tender = (row, previous) if row["status"] == "result" else (previous, row)
            index[key] = {**final, "offered_amount": tender["offered_amount"]}
    return sorted(index.values(), key=lambda x: (x["auction_date"], x["maturity_date"]))
