"""Read-only public macro series and public-domain map geometry."""
from datetime import UTC, datetime
from math import isfinite

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.services.economic_lab import DATA, business_cycle
from app.services.market_data import market_data_service

router = APIRouter(prefix="/canada")


@router.get("/boundaries")
def boundaries():
    return FileResponse(DATA / "canada_boundaries.json", media_type="application/json",
                        headers={"Cache-Control": "public, max-age=604800"})


@router.get("/economic-series")
async def economic_series():
    return await business_cycle()


@router.get("/macro-prices")
async def macro_prices(ticker: str = Query(pattern=r"^[A-Za-z0-9][A-Za-z0-9.-]{0,19}$")):
    """Do not regress a user's positions on simulated prices, even in demo mode."""
    symbol = ticker.upper()
    rows = {}
    if not market_data_service.demo_mode:
        rows = await market_data_service.get_history_many_strict(
            [symbol], range_="5y", exact_symbols=True, deadline_seconds=7
        )
    prices = {datetime.fromtimestamp(c.time, UTC).date().isoformat(): c.close
              for c in rows.get(symbol, []) if isfinite(c.close) and c.close > 0}
    return {"ticker": symbol, "history": sorted(prices.items()), "frequency": "daily",
            "source": "Yahoo Finance", "url": f"https://finance.yahoo.com/quote/{symbol}/history/"}
