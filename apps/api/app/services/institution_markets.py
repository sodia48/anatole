"""Read-only security master. Never infer domicile from a 13F or an issuer name."""

import json
import re
from datetime import date
from pathlib import Path

from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError

from app.services.institution_directory import BASE, identities, search
from app.services.institution_lookup import fund_matches
from app.services.institution_identity import NEW_US, build_index, resolve

DATA = Path(__file__).resolve().parents[1] / "data"
CANADA = json.loads((DATA / "institution_canada.json").read_text(encoding="utf-8"))
US = {
    "NVDA": ("NVIDIA", "technology"), "MSFT": ("Microsoft", "technology"),
    "AAPL": ("Apple", "technology"), "TSLA": ("Tesla", "consumer"),
    "AMZN": ("Amazon", "consumer"),
}
CANADA = list({x["cusip"]: x for x in [*identities(), *CANADA]}.values())
SECURITIES = {row["cusip"]: row for row in CANADA}
LOCAL_TICKERS = {
    row["cusip"]: row["ticker"] + (".V" if "TSXV" in row["exchanges"] else ".TO")
    for row in CANADA
}
for entry in json.loads((DATA / "institution_symbol_map.json").read_text(encoding="utf-8")):
    if entry["ticker"] in US:
        name, sector = US[entry["ticker"]]
        SECURITIES[entry["cusip"]] = dict(
            issuer=name, sector=sector, country="US", exchanges=["NASDAQ"],
            ticker=entry["ticker"], cusip=entry["cusip"], source=entry["source_url"],
        )

SECURITIES["02079K305"] = dict(ticker="GOOGL", issuer="Alphabet Inc. Class A", sector="technology",
    cusip="02079K305", isin="US02079K3059", country="US", exchanges=["NASDAQ"],
    source="https://www.sec.gov/Archives/edgar/data/867297/000094040026048265/primary_doc.xml")

# Dated excerpts from issuer publications. Not an estimate of the current fund
# portfolio, not a 13F, and never combined with EDGAR positions or their totals.
DISCLOSURES = [
    dict(kind="fund", manager="iShares XIC", observed="2026-11-30",
         cusip=cusip, weight=weight, source="https://www.blackrock.com/ca/investors/en/literature/fact-sheet/xic-ishares-core-s-p-tsx-capped-composite-index-etf-fund-fact-sheet-en-ca.pdf")
    for cusip, weight in (("780087102", 7.48), ("891160509", 5.47), ("82509L107", 4.76))
] + [
    dict(kind="ownership", manager="Agnico Eagle Mines", observed="2025-09-09",
         cusip="565127602", shares=8054045, change=586619, weight=15.38,
         source="https://www.agnicoeagle.com/English/news-and-media/news-releases/news-details/2025/AGNICO-EAGLE-ANNOUNCES-ADDITIONAL-INVESTMENT-IN-MAPLE-GOLD-MINES-LTD-/default.aspx"),
]


# Dated, manually checked excerpts. A rank is not a weight. CPP publishes
# market exposure (including derivatives), not a count of directly owned shares.
for _name, _date, _url, _positions in [
    ("BMO ZCN", "2026-10-31", "https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20S%26PTSX%20Capped%20Composite%20Index%20ETF_Factsheet_EN_ZCN.pdf#page=2",
     {"RY": {"weight": 7.77}, "TD": {"weight": 5.64}, "SHOP": {"weight": 5.25}}),
    ("Vanguard VCN", "2026-11-30", "https://www.vanguard.ca/en/product/etf/equity/9561/vanguard-ftse-canada-all-cap-index-etf",
     {"RY": {"weight": 7.64519, "shares": 5157264}, "TD": {"weight": 5.54536, "shares": 6066955},
      "SHOP": {"weight": 4.88337, "shares": 4516296}}),
    ("Global X HBNK", "2026-09-30", "https://www.globalx.ca/wp-content/uploads/2026/11/HBNK-SOI-Summary-2026_Q3.pdf#page=1",
     {"RY": {"weight": 16.44}, "TD": {"weight": 17.02}}),
    ("Fidelity FCCL", "2026-09-30", "https://www.fidelity.ca/content/dam/fidelity/en/documents/etf/fact-sheet-fccl-en.pdf#page=1",
     {"RY": {"rank": 1}, "TD": {"rank": 2}, "DOL": {"rank": 3}, "H": {"rank": 10}}),
    ("CPP Investments", "2025-03-31", "https://www.cppinvestments.com/wp-content/uploads/2025/05/Canadian-Public-Disclosure_ibfs-Q4F25.html",
     {"RY": {"cad_millions": 1027}, "TD": {"cad_millions": 791}, "SHOP": {"cad_millions": 779},
      "AEM": {"cad_millions": 366}, "DOL": {"cad_millions": 202}, "H": {"cad_millions": 72}}),
]:
    for _security in CANADA:
        if _security["ticker"] in _positions:
            DISCLOSURES.append(dict(kind="pension" if _name == "CPP Investments" else "fund",
                                    manager=_name, observed=_date, source=_url, cusip=_security["cusip"],
                                    **_positions[_security["ticker"]]))


SECURITIES[NEW_US["cusip"]] = NEW_US
INDEX = build_index(SECURITIES)


def identity(query):
    return resolve(query, INDEX)


def canadian_id(query):
    # Compatibility with existing verified listings and issuer names.
    match = identity(query)
    return match.cusip if match.state == "linked" else None


def _directory(needle, included, market, exchange, country, sector):
    match = identity(needle)
    if match.state == "unknown":
        suggestions, _, candidates = search(SECURITIES, needle, included)
        # A partial issuer name may produce suggestions, never certify a holding
        # from its spelling alone. A contradictory venue cannot become a name.
        if ":" in needle or (needle and needle.endswith((".TO", ".NE", ".V"))):
            return [s for s in suggestions if not s.get("cusip")], set(), set()
        return suggestions, set(), candidates
    suggestions = []
    for item in match.listings:
        security = SECURITIES.get(item.cusip)
        if security:
            if not included(security):
                continue
            if (
                (market and market != item.market) or (exchange and exchange != item.venue)
            ):
                continue
            row = dict(security, exchanges=[item.venue])
        else:
            if (market and market != item.market) or (exchange and exchange != item.venue) or country or sector:
                continue
            row = dict(issuer=item.issuer, ticker=item.code.split(":")[-1].split(".")[0],
                       exchanges=[item.venue], source=item.source)
        suggestions.append(dict(row, code=item.code, currency=item.currency, kind=item.kind))
    ids = {match.cusip} if match.cusip and (suggestions or not match.listings) else set()
    return suggestions, ids, ids


def market_positions(store, *, period, market, country, exchange, sector, manager,
                     q, status, filed_at, offset, limit):
    """Page unique holding keys, never joining one holding to multiple listings."""
    periods = store.published_periods()
    period = period or (periods[0] if periods else None)
    if not period or period not in periods:
        raise ValueError("Unknown published period")
    needle = q.strip().upper()

    def included(s):
        return ((not country or country == s["country"])
                and (not exchange or exchange in s["exchanges"])
                and (not sector or sector == s["sector"])
                and (not market or any(
                    market == ("CA" if venue in ("TSX", "TSXV") else "US")
                    for venue in s["exchanges"]
                )))

    mapped = {k for k, s in SECURITIES.items() if included(s)}
    match = identity(needle)
    suggestions, exact, matching = _directory(needle, included, market, exchange, country, sector)
    show_funds = bool(needle and not (offset or manager or status or filed_at))
    funds, series, report_count = [], len({d["series"] for d in BASE}), len(BASE)
    nport_state = "not_requested"
    # Only unqualified issuer text may match a filing by name. An unsupported
    # venue or an invalid identifier must never degrade to a substring lookup.
    text_search = bool(needle and match.state == "unknown" and ":" not in needle
                       and not re.search(r"\.(TO|CN|V|NE)$|^(?:[A-Z0-9]{8}\d|(?:US|CA)[A-Z0-9]{10})$", needle))
    if show_funds and (match.state in {"linked", "identifier"} or text_search):
        try:
            funds, series, report_count = fund_matches(
                store, needle, matching if len(suggestions) == 1 else exact,
                not (market or exchange or country or sector) and text_search and (not suggestions or bool(matching)),
            )
            nport_state = "available" if store.public_lookup.migrated else "bundle"
        except (SQLAlchemyError, ValueError, TypeError, KeyError):
            # Unavailable fund data must not be counted as zero or prevent
            # the separately published 13F results from being read.
            nport_state = "unavailable"
            series = report_count = None
    h = store.holdings.c
    with store.engine.connect() as conn:
        # One MVCC snapshot for manager provenance and holdings during a cutover.
        if conn.dialect.name == "postgresql":
            conn = conn.execution_options(isolation_level="REPEATABLE READ")
        payload, publication = conn.execute(select(
            store.snapshots.c.payload, store.snapshots.c.published_at,
        ).where(store.snapshots.c.period == period.isoformat())).one()
        managers = {m["cik"]: m for m in json.loads(payload)["institutions"]
                    if (not manager or manager == m["cik"])
                    and (not filed_at or m["filed_at"] == filed_at.isoformat())}
        query = select(store.holdings).where(h.period == period.isoformat())
        if manager or filed_at:
            query = query.where(h.cik.in_(managers))
        if any((market, country, exchange, sector)):
            query = query.where(h.cusip.in_(mapped))
        if needle:
            # Resolve verified listings by indexed identifier, independently
            # of text matches and filing descriptions. The separate issuer
            # search can return multiple CUSIPs. It never certifies a symbol.
            by_code = h.cusip.in_(matching)
            if text_search and (matching or not suggestions):
                by_code = or_(by_code, h.issuer.icontains(needle, autoescape=True))
            query = query.where(by_code)
            if match.state in {"linked", "identifier"}:
                query = query.where(h.put_call == "", h.amount_type == "SH")
        if status:
            comparable = [cik for cik, m in managers.items() if m.get("comparison_available", True)]
            query = query.where(h.status == status, h.cik.in_(comparable))
        order = h.value.desc()
        if text_search and len(needle) > 1 and not (manager or filed_at) and conn.dialect.name == "postgresql":
            order = order.nulls_last()
        page = query.order_by(order, h.cik, h.cusip, h.security_class, h.put_call).offset(offset).limit(limit + 1)
        if text_search:
            key = (period, publication, needle, market, country, exchange, sector, manager,
                   status, filed_at, offset, limit, tuple(sorted(matching)))
            rows = store.public_lookup.page(key, lambda: conn.execute(page).mappings().all())
        else:
            rows = conn.execute(page).mappings().all() if not needle or matching else ()

    results = []
    for row in rows[:limit]:
        summary = managers[row["cik"]]
        results.append(dict(**row, security=SECURITIES.get(row["cusip"]),
                            manager=summary["name"], source=summary["filing_url"],
                            filed_at=summary["filed_at"], comparable=summary.get("comparison_available", True)))
    disclosures = [
        dict(**record, security=SECURITIES[record["cusip"]]) for record in DISCLOSURES
        if not (manager or status or filed_at or offset) and record["cusip"] in mapped
        and (record["cusip"] in matching or needle == record["manager"].split()[-1].upper() and record["kind"] == "fund")
    ]
    for record in [*funds, *disclosures]:
        record["stale"] = (date.today() - date.fromisoformat(record["observed"])).days > 180
    newest = max((date.fromisoformat(r["observed"]) for r in funds), default=None)
    state = "unknown" if match.state == "identifier" and not rows else match.state
    return dict(identity_state=state if needle else None,
                stale=newest is not None and (date.today() - newest).days > 180,
                period=period, periods=periods, results=results, more=len(rows) > limit,
                disclosures=disclosures, funds=funds, suggestions=suggestions,
                series=series, reports=report_count, nport_state=nport_state,
                quarter_stale=(date.today() - period).days > 180)
