"""Listing recognition is distinct from a verified SEC identity."""
import json
import re
import unicodedata

from app.services.institution_funds import BUNDLE
from app.services.tsx60 import TSX60

BASE = json.loads(BUNDLE.read_text("utf8"))
VENTURE = json.loads(BUNDLE.with_name("tsx_venture_fallback.json").read_text("utf8"))["rows"]


def normal(value):
    value = unicodedata.normalize("NFKD", value.upper().replace("+", " PLUS "))
    return re.sub("[^A-Z0-9]", "", value)


def symbol(value):
    return value.upper().replace("/", "-").replace(".", "-")


# Reviewed Canadian listings keyed by the identifier in the filing.
# Foreign trading symbols in a fund report are not necessarily TSX symbols.
LISTINGS = {
    "89072T102": ("TOI", "TSXV"), "020936100": ("ALS", "TSX"),
    "02215R107": ("AIF", "TSX"), "134801109": ("CF", "TSX"),
    "205249105": ("CMG", "TSX"), "408549103": ("HPS-A", "TSX"),
    "560909103": ("MDI", "TSX"), "852066208": ("SII", "TSX"),
}


def identities():
    # Only TSX constituents in the Canadian equity filing and verified additional listings.
    for doc in BASE:
        for x in doc["rows"]:
            if x["cusip"] in LISTINGS:
                ticker, venue = LISTINGS[x["cusip"]]
                yield dict(issuer=x["issuer"], cusip=x["cusip"], isin=x["isin"], ticker=ticker,
                           country="CA", exchanges=[venue], sector=None, source=doc["source"])
                continue
            ticker = symbol(x["ticker"])
            if x["isin"].startswith("CA") and re.fullmatch("[A-Z]{1,5}(-[A-Z])?", ticker) and (
                doc["series"] == "S000059509" or ticker in {"VNP", "MDA", "NEO"}
            ):
                yield dict(issuer=x["issuer"], cusip=x["cusip"], isin=x["isin"], ticker=ticker, country="CA", exchanges=["TSX"], sector=None, source=doc["source"])


def listing(ticker, name, market):
    return dict(ticker=ticker, issuer=name, exchanges=[market], country=None, sector=None)


def directory():
    from app.services.canadian_equity_directory import canadian_equity_directory_service as canada
    from app.services.tsx_composite_universe import tsx_composite_universe_service as composite
    for item in TSX60:
        yield listing(symbol(item.symbol), item.name, "TSX")
    if composite._cache:
        for item in composite._cache[1]:
            yield listing(symbol(item.ticker.removesuffix(".TO")), item.name, "TSX")
    live = canada.peek()
    for item in VENTURE + (live.rows if live else []):
        key, _, suffix = item["symbol"].rpartition(".")
        if suffix in {"TO", "V"} and key:
            yield listing(symbol(key), item.get("longName") or item.get("shortName") or key,
                          "TSXV" if suffix == "V" else "TSX")


def label(x):
    return x["ticker"] + (".V" if "TSXV" in x["exchanges"] else ".TO" if "TSX" in x["exchanges"] else "")


def names_for(row):
    name = normal(row["issuer"])
    names = {name, name.removesuffix("INC")}
    if row["ticker"] == "RY":
        names.update(["BANQUEROYALE", "BANQUEROYALEDUCANADA"])
    if row["ticker"] == "TD":
        names.add("BANQUETD")
    if row.get("cusip") == "89072T102":
        names.add("TOPICUS")
    return names - {""}


def search(rows, text, included):
    if not text:
        return [], set(), set(rows)
    key = normal(text)
    if not key:
        return [], set(), set()
    exact, partial, listed = [], [], set()
    for row in [*rows.values(), *directory()]:
        listing_id = label(row)
        if listing_id in listed:
            continue
        listed.add(listing_id)
        if not included(row):
            continue
        names = names_for(row)
        ids = {listing_id, row.get("cusip"), row.get("isin")}
        if ("TSXV" not in row["exchanges"] or row["ticker"] == "TOI") and row["ticker"] not in {"T", "H", "K", "L", "X", "SAP", "IAG", "MGM"}:
            ids.add(row["ticker"])
        if text.endswith(".TO") and "TSX" in row["exchanges"]:
            ids.add(row["ticker"].replace("-", ".") + ".TO")
        if text in ids or key in names:
            exact.append(row)
        elif any(key in name for name in names) or row["ticker"].startswith(text):
            partial.append(row)
    def codes(items):
        return {x["cusip"] for x in items if x.get("cusip")}
    return (exact or partial)[:8], codes(exact), codes(exact or partial)
