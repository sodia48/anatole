"""Canadian security master and Bank of Canada auction calendar."""

from datetime import date

from fastapi import APIRouter, HTTPException, Query

from app.services.bond_registry import get_auction_history, get_auctions, get_registry
from app.services.publication_calendar import publication_calendar

router = APIRouter(prefix="/fixed-income", tags=["fixed-income"])


@router.get("/registry")
async def registry(history: bool = False, offset: int = Query(0, ge=0), limit: int | None = Query(None, ge=1, le=2500)) -> dict:
    return await get_registry(history=history, offset=offset, limit=limit)


@router.get("/security")
async def security(maturity_date: date, isin: str = Query(pattern=r"^CA[A-Z0-9]{9}[0-9]$")) -> dict:
    result = await get_auction_history(isin, maturity_date)
    if not result:
        raise HTTPException(404, "No matching auctions")
    return result


@router.get("/auctions")
async def auctions(history: bool = False) -> dict:
    return await get_auctions(history=history)


@router.get("/publications")
async def publications() -> dict:
    return await publication_calendar()
