"""Historical observations are security evidence, never today's outstanding amount."""

from __future__ import annotations

import csv
import io
import re
from collections import defaultdict
from datetime import date

from app.services.bond_auctions import VALET, _date, _decimal

TRANSACTIONS = ("PBPP_TRANSACTION_DATA", "CBPP_TRANSACTION_DATA")
PROVINCES = {
    "British Columbia": "BC", "Alberta": "AB", "Saskatchewan": "SK", "Manitoba": "MB",
    "Ontario": "ON", "Quebec": "QC", "New Brunswick": "NB", "Nova Scotia": "NS",
    "Newfoundland and Labrador": "NL", "Prince Edward Island": "PE",
}
AGENCIES = {
    "Alberta Capital Finance Authority": ("AB", "municipal"),
    "Ontario Electricity Financial Corp.": ("ON", "provincial_agency"),
    "Newfoundland and Labrador Hydro": ("NL", "provincial_agency"),
    "Hydro-Quebec": ("QC", "provincial_agency"),
    "Northwest Territories Power Corp.": ("NT", "territorial_agency"),
}
SECTORS = {
    "telecom": r"Bell |TELUS",
    "real_estate": r"Real Estate|Realty|Ivanhoe|Choice Properties",
    "transport": r"Railway|Penske Truck",
    "finance": r"Finance|Financial|Credit Canada|Brookfield Asset|BMW Canada",
    "retail": r"Dollarama|Loblaw",
    "health": r"Living|Leisureworld",
    "industry": r"Magna ",
    "energy": r"Hydro|Pipeline|PipeLines|AltaGas|CU Inc\.|Energy|ENMAX|Enbridge|Gas Transmission|"
              r"Brookfield Renewable|Emera|AltaLink|Redwater|Power Corp\.|Electricity",
}


def sector(issuer: str) -> str | None:
    return next((s for s, pattern in SECTORS.items() if re.search(pattern, issuer)), None)


def transactions(content: str, group: str, today: date) -> list[dict]:
    """Bank of Canada PBPP / CBPP CAD trades, collapsed by security.

    The par value of a purchase is neither a new issue nor total principal.
    The historical price paid by the Bank is not a current market quote.
    """
    if group not in TRANSACTIONS or len(content) > 1_000_000:
        return []
    prefix = group.removesuffix("_DATA") + "_"
    rows = csv.reader(io.StringIO(content, newline=""))
    header = next((r for r in rows if prefix + "TRADE_DATE" in r and prefix + "ISIN" in r), [])
    cols = [field.removeprefix(prefix) for field in header]
    if not {"TRADE_DATE", "SECURITY_MATURITY_DATE", "ISSUER_NAME", "COUPON", "ISIN"} <= set(cols):
        return []
    result, conflicts = {}, set()
    for fields in rows:
        if len(fields) != len(cols):
            continue
        row = dict(zip(cols, fields))
        issuer, isin = row["ISSUER_NAME"], row["ISIN"]
        if not re.fullmatch(r"CA[A-Z0-9]{9}\d", isin) or not 2 <= len(issuer) <= 120:
            continue
        due, stamp = _date(row["SECURITY_MATURITY_DATE"]), _date(row["TRADE_DATE"])
        coupon = _decimal(row["COUPON"], maximum=30)
        if not stamp or not due or stamp >= due or stamp > today.isoformat() or coupon is None:
            continue
        if group == "CBPP_TRANSACTION_DATA":
            region, level = "CA", "corporate"
        elif issuer in AGENCIES:
            region, level = AGENCIES[issuer]
        else:
            region = PROVINCES.get(issuer.removeprefix("Province of "))
            if not region:
                continue
            level = "provincial"
        previous = result.get(isin)
        if previous:
            if (issuer, due, coupon) != (previous["issuer"], previous["maturity_date"], previous["coupon_percent"]):
                conflicts.add(isin)
            if previous["observed_at"] >= stamp:
                continue
        result[isin] = {
            "issuer": issuer, "issuer_level": level, "jurisdiction": region, "currency": "CAD",
            "sector": "government" if level == "provincial" else "pooled" if level == "municipal" else sector(issuer),
            "isin": isin, "cusip": isin[2:11], "maturity_date": due, "coupon_percent": coupon,
            "bond_type": "bond", "observed_at": stamp, "official_url": f"{VALET}{group}/csv",
            "evidence": group[:4], "pooled": level == "municipal",
        }
    return [r for key, r in result.items() if key not in conflicts]


def auction_history(rows: list[dict], as_of: str) -> dict[tuple[str, str], list[dict]]:
    """ISINs of short bills are recycled. Their maturities must agree too."""
    groups = defaultdict(dict)
    for row in rows:
        if (not row.get("isin") or row["status"] != "result" or row["settlement_date"] > as_of
                or row.get("awarded_amount") is None):
            continue
        key = row["isin"], row["maturity_date"]
        groups[key][row["auction_date"], row["settlement_date"], row["security_type"]] = row
    result = {}
    for key, sales in groups.items():
        coupons = {s["coupon_percent"] for s in sales.values() if s.get("coupon_percent") is not None}
        if len(coupons) > 1:
            continue
        result[key] = [sales[k] for k in sorted(sales)]
    return result


def attach_auction_history(issues: list[dict], sales: dict, checked: dict) -> None:
    current = {(r["isin"], r["maturity_date"]): r for r in issues
               if r.get("isin") and r["issuer_level"] == "federal"}
    for (isin, due), series in sales.items():
        first, last = series[0], series[-1]
        row = current.get((isin, due))
        bill = first["security_type"] in {"bill", "cash_bill"}
        if row is None:
            row = {
                "issuer": "Government of Canada", "issuer_level": "federal", "jurisdiction": "CA",
                "currency": "CAD", "isin": isin, "cusip": isin[2:11], "maturity_date": due,
                "bond_type": "bill" if bill else "fixed" if first["security_type"] == "bond" else first["security_type"],
                "coupon_percent": 0 if bill else first["coupon_percent"],
                "observed_at": last["settlement_date"], "official_url": last["official_url"],
                "checked_at": checked.get(last["official_url"]), "stale": True, "evidence": "auction",
            }
            issues.append(row)
        elif not bill and first.get("coupon_percent") is not None and row["coupon_percent"] != first["coupon_percent"]:
            continue
        row.update(auction_count=len(series), latest_auction=last["auction_date"],
                   reopenings=len(series) - 1 + int(bool(first.get("prior_amount"))))
        # Source history may start in the middle of an existing issue. A blank
        # prior balance is not zero. Never pass the first observed tap as initial.
        new_issue = (first.get("prior_amount") == 0 or (
            first.get("prior_amount") is None and first.get("after_amount") == first["awarded_amount"]))
        if new_issue and row.get("issue_date", first["settlement_date"]) == first["settlement_date"]:
            row.update(issue_date=first["settlement_date"], issue_amount=first["awarded_amount"],
                       yield_percent=first["average_yield"] if first["average_yield"] is not None else first["allotment_yield"],
                       yield_source=first["official_url"], yield_method="average" if first["average_yield"] is not None else "allotment",
                       auction_stale=first["stale"])


def attach_transactions(issues: list[dict], purchases: list[dict]) -> None:
    """Don't duplicate a government record whose issuing authority omits its ISIN."""
    by_id, by_terms = {}, defaultdict(list)
    for row in issues:
        if row.get("isin"):
            by_id[row["isin"]] = row
        if row.get("cusip"):
            by_id[row["cusip"]] = row
        if row["issuer_level"] == "provincial" and row.get("currency") == "CAD":
            due = row.get("maturity_date")
            by_terms[row["jurisdiction"], int(due[:4]) if due else row["maturity_year"], row.get("coupon_percent")].append(row)
    for item in purchases:
        target = by_id.get(item["isin"]) or by_id.get(item["cusip"])
        if target:
            if item["maturity_date"] == target.get("maturity_date") and item["coupon_percent"] == target.get("coupon_percent"):
                target.update(isin=item["isin"], purchase_url=item["official_url"], purchase_date=item["observed_at"])
            continue
        if item["issuer_level"] == "provincial":
            terms = (item["jurisdiction"], int(item["maturity_date"][:4]), item["coupon_percent"])
            if any(not row.get("maturity_date") or (not row.get("isin") and not row.get("cusip")
                   and row.get("maturity_date") == item["maturity_date"]) for row in by_terms[terms]):
                continue
            if item["jurisdiction"] == "QC":
                item["issuer"] = "Gouvernement du Québec"
        issues.append(dict(item, stale=True))
        by_id[item["isin"]] = item
