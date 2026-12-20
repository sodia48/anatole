"""Canadian security master and Bank of Canada auction calendar."""

from fastapi import APIRouter

from app.services.bond_registry import get_auctions, get_registry
from app.services.publication_calendar import publication_calendar

router = APIRouter(prefix="/fixed-income", tags=["fixed-income"])


@router.get("/registry")
async def registry() -> dict:
    return await get_registry()


@router.get("/auctions")
async def auctions() -> dict:
    return await get_auctions()


@router.get("/publications")
async def publications() -> dict:
    return await publication_calendar()
