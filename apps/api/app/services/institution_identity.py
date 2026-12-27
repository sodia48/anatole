"""Exact, offline identifiers for institutional disclosures, reviewed 2026-12-26.

An exchange identifies a listing, not an issuer's domicile. A receipt and
its underlying never share a lookup key. No symbol is inferred from holdings.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from types import MappingProxyType
import re

from app.services.institution_directory import names_for, normal

REVIEW = date(2026, 12, 26)
TMX = "https://www.tsx.com/en/news/new-company-listings?id=2180"
MICRON = "https://www.sec.gov/Archives/edgar/data/723125/000072312526000044/mu-20261203.htm"
MICRON_13F = ("https://www.sec.gov/Archives/edgar/data/897378/000089737826000015/"
              "xslForm13F_X02/September2026.xml")
BMO = ("https://newsroom.bmo.com/2025-11-13-BMO-Launches-New-CDRs-With-Exposure-to-"
       "U-S-Stocks-Including-PayPal%2C-Micron%2C-McDonalds%2C-JPMorgan-and-Coinbase")
NANO = "https://www.sec.gov/Archives/edgar/data/1872302/000121390026042816/ea0282601-20f_nanolabs.htm"
EXCHANGES = {"TSX": ".TO", "TSXV": ".V", "CBOE": ".NE"}
REQUIRE_VENUE = frozenset(("MGM", "T", "H", "K", "L", "X", "SAP", "IAG"))
NEW_US = dict(ticker="MU", issuer="Micron Technology, Inc.", sector="technology",
              cusip="595112103", country="US", exchanges=["NASDAQ"], source=MICRON_13F,
              listing_source=MICRON, security_class="COM")


def valid_cusip(value: str) -> bool:
    if not re.fullmatch(r"[A-Z0-9]{8}[0-9]", value):
        return False
    digits = (int(c, 36) * (1 + i % 2) for i, c in enumerate(value))
    return sum(x // 10 + x % 10 for x in digits) % 10 == 0


def isin_cusip(value: str) -> str | None:
    if not re.fullmatch(r"(?:US|CA)[A-Z0-9]{9}[0-9]", value) or not valid_cusip(value[2:11]):
        return None
    digits = "".join(str(int(c, 36)) for c in value)
    doubled = (int(c) * (1 + i % 2) for i, c in enumerate(reversed(digits)))
    return value[2:11] if sum(x // 10 + x % 10 for x in doubled) % 10 == 0 else None


@dataclass(frozen=True)
class Listing:
    code: str
    venue: str
    issuer: str
    kind: str
    cusip: str | None
    source: str
    underlying: str | None = None
    since: str | None = None
    until: str | None = None

    @property
    def currency(self):
        return "CAD" if self.venue in EXCHANGES else "USD"

    @property
    def market(self):
        return "CA" if self.venue in EXCHANGES else "US"


# Listing notices establish dates and underlying, not a receipt CUSIP.
UNLINKED = (
    Listing("MU.TO", "TSX", "CIBC · Micron", "CDR", None, TMX, "US:MU", since="2025-12-19"),
    Listing("MU.NE", "CBOE", "CIBC · Micron", "CDR", None, TMX, "US:MU", until="2025-12-18"),
    Listing("ZMIC.NE", "CBOE", "BMO · Micron", "CDR", None, BMO, "US:MU", since="2025-11-13"),
    Listing("US:NA", "NASDAQ", "Nano Labs Ltd", "A", None, NANO),
)


@dataclass(frozen=True)
class Match:
    state: str
    listings: tuple[Listing, ...] = ()
    cusip: str | None = None


def build_index(rows):
    aliases = defaultdict(dict)
    names = defaultdict(dict)

    def register(item, ticker, text_keys):
        code = item.code
        for name in text_keys:
            names[name][code] = item
        suffix = EXCHANGES.get(item.venue, "")
        keys = {code, item.venue + ":" + ticker}
        if item.venue == "TSX":
            keys.add(item.venue + ":" + ticker.replace("-", "."))
        if not item.until:
            keys.update((ticker, item.market + ":" + ticker))
            if suffix:
                keys.add(ticker.replace("-", ".") + suffix)
                keys.add(item.market + ":" + code)
        for key in keys:
            aliases[key][code] = item

    for row in rows.values():
        cusip, ticker = row["cusip"], row["ticker"]
        if not valid_cusip(cusip):
            continue
        for venue in row["exchanges"]:
            code = ticker + EXCHANGES[venue] if venue in EXCHANGES else "US:" + ticker
            kind = {"BBD-A": "A", "BBD-B": "B", "GOOGL": "A"}.get(ticker, row.get("security_class", ""))
            item = Listing(code, venue, row["issuer"], kind, cusip, row["source"])
            register(item, ticker, names_for(row))
            aliases[cusip][code] = item
            isin = row.get("isin")
            if isin and isin_cusip(isin) == cusip:
                aliases[isin][code] = item
    for item in UNLINKED:
        ticker = item.code.split(":")[-1].split(".")[0]
        register(item, ticker, [] if item.until else [normal(item.issuer)])
    # Micron alone is not a listing. A full legal name is more specific.
    for row in (*aliases["MU"].values(), *aliases["ZMIC"].values()):
        names["MICRON"][row.code] = row
    countries = {k: v["country"] for k, v in rows.items() if not v.get("isin")}
    return (MappingProxyType({k: tuple(d.values()) for k, d in aliases.items()}),
            MappingProxyType({k: tuple(d.values()) for k, d in names.items()}),
            MappingProxyType(countries))


def resolve(query, index):
    key = query.strip().upper()
    codes, names, countries = index
    candidates = codes.get(key, ())
    if not candidates and ":" not in key and not re.search(r"\.(TO|NE|CN|V)$", key):
        candidates = names.get(normal(key), ())
    if candidates:
        cusips = {s.cusip for s in candidates}
        if key in REQUIRE_VENUE or len(cusips) != 1 or (None in cusips and len(candidates) > 1):
            return Match("choose", candidates)
        if None in cusips:
            return Match("unlinked", candidates)
        return Match("linked", candidates, candidates[0].cusip)
    if valid_cusip(key):
        return Match("identifier", (), key)
    cusip = isin_cusip(key)
    if cusip and cusip in codes and key[:2] == countries.get(cusip):
        return Match("linked", codes[cusip], cusip)
    return Match("unknown")
