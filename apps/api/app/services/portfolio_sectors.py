"""Direct classifications only. ETF mandates are not economic sectors."""
from functools import cache
import json
from pathlib import Path

from app.data.etf_catalog import ETF_CATALOG, US_ETF_LISTINGS
from app.services.tsx60 import TSX60

UNCLASSIFIED = "Non classé"
FUND = "FNB non ventilé"
EXCLUDED = frozenset({
    FUND.casefold(), UNCLASSIFIED.casefold(), "non classe", "autres", "other",
    "unknown", "n/a", "indisponible",
})
_EQUITIES = {item.symbol: (item.name, item.sector) for item in TSX60}
_FUNDS = {item["ticker"]: item["name"] for item in ETF_CATALOG}


@cache
def _venture():
    path = Path(__file__).parents[1] / "data/tsx_venture_fallback.json"
    return {row["symbol"]: (row.get("longName"), row["sector"])
            for row in json.loads(path.read_text(encoding="utf8"))["rows"]
            if row.get("sector") and row["sector"].casefold() not in EXCLUDED}


def direct_metadata(symbol: str, market: str, name: str) -> tuple[str, str]:
    ticker = symbol.strip().upper().removeprefix(f"{market}:")
    if market == "CA":
        ticker = ticker.removesuffix(".TO")
        if ticker in _EQUITIES:
            return _EQUITIES[ticker]
        if ticker in _FUNDS:
            return _FUNDS[ticker], FUND
        from app.services.tsx_composite_universe import tsx_composite_universe_service
        from app.services.tsx_venture_universe import tsx_venture_universe_service

        # Never block fast valuation on a directory crawl. .V is a different listing.
        venture = ticker.endswith(".V")
        directory = tsx_venture_universe_service if venture else tsx_composite_universe_service
        for row in directory._cache[1] if directory._cache else ():
            if row.ticker.removesuffix(".TO") == ticker and row.sector and row.sector.casefold() not in EXCLUDED:
                return row.name, row.sector
        if venture and ticker in _venture():
            return _venture()[ticker]
    if market == "US":
        if ticker in US_ETF_LISTINGS:
            return name or ticker, FUND
        from app.services.company_network import US_COMPANIES

        for key, issuer, sector in US_COMPANIES:
            if key == ticker:
                return issuer, sector
    return name or symbol, UNCLASSIFIED
