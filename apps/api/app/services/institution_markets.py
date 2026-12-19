"""Read-only security master. Never infer domicile from a 13F or an issuer name."""

import json
from pathlib import Path

from sqlalchemy import or_, select

DATA = Path(__file__).resolve().parents[1] / "data"
CANADA = json.loads((DATA / "institution_canada.json").read_text(encoding="utf-8"))
US = {
    "NVDA": ("NVIDIA", "technology"), "MSFT": ("Microsoft", "technology"),
    "AAPL": ("Apple", "technology"), "TSLA": ("Tesla", "consumer"),
    "AMZN": ("Amazon", "consumer"),
}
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


def aliases(item):
    ticker = item["ticker"]
    keys = {item["cusip"], item.get("isin"), ticker}
    if item["country"] == "CA":
        keys.add(LOCAL_TICKERS[item["cusip"]])
        if "TSXV" in item["exchanges"]:
            keys.discard(ticker)
    return keys


def canadian_id(query):
    # MGM alone can also identify MGM Resorts. Require .V or the identifier.
    return next((s["cusip"] for s in CANADA if query in aliases(s)), None)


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
    exact = {k for k, s in SECURITIES.items() if needle in aliases(s)}
    matching = exact or {k for k, s in SECURITIES.items() if needle in s["issuer"].upper()}
    h = store.holdings.c
    with store.engine.connect() as conn:
        # One MVCC snapshot for manager provenance and holdings during a cutover.
        if conn.dialect.name == "postgresql":
            conn = conn.execution_options(isolation_level="REPEATABLE READ")
        payload = conn.scalar(select(store.snapshots.c.payload).where(
            store.snapshots.c.period == period.isoformat()))
        managers = {m["cik"]: m for m in json.loads(payload)["institutions"]
                    if (not manager or manager == m["cik"])
                    and (not filed_at or m["filed_at"] == filed_at.isoformat())}
        query = select(store.holdings).where(h.period == period.isoformat())
        if manager or filed_at:
            query = query.where(h.cik.in_(managers))
        if any((market, country, exchange, sector)):
            query = query.where(h.cusip.in_(mapped))
        if needle:
            if exact:
                query = query.where(h.cusip.in_(matching))
            else:
                query = query.where(or_(h.cusip.in_(matching), h.cusip == needle,
                                        h.issuer.icontains(needle, autoescape=True)))
        if status:
            comparable = [cik for cik, m in managers.items() if m.get("comparison_available", True)]
            query = query.where(h.status == status, h.cik.in_(comparable))
        rows = conn.execute(query.order_by(
            h.value.desc(), h.cik, h.cusip, h.security_class, h.put_call
        ).offset(offset).limit(limit + 1)).mappings().all()

    results = []
    for row in rows[:limit]:
        summary = managers[row["cik"]]
        results.append(dict(**row, security=SECURITIES.get(row["cusip"]),
                            manager=summary["name"], source=summary["filing_url"],
                            filed_at=summary["filed_at"], comparable=summary.get("comparison_available", True)))
    disclosures = [
        dict(**record, security=SECURITIES[record["cusip"]]) for record in DISCLOSURES
        if not (manager or status or filed_at or offset) and record["cusip"] in mapped
        and (record["cusip"] in matching or needle == "XIC" and record["kind"] == "fund")
    ]
    return dict(period=period, periods=periods, results=results, more=len(rows) > limit,
                disclosures=disclosures)
