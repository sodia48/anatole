from fastapi import APIRouter

from app.schemas.public_finance import FinanceSeries, PublicFinance
from app.services.public_finance import finance_service

router = APIRouter(prefix="/canada", tags=["Canada 360"])


@router.get("/public-finance", response_model=PublicFinance)
async def public_finance(include_maturities: bool = False) -> PublicFinance:
    """Annual public finance and economic profiles. Debt schedules are opt-in."""
    return await finance_service().get(include_maturities)


@router.get("/public-finance/maturities", response_model=list[FinanceSeries])
async def maturities() -> list[FinanceSeries]:
    """Let the browser display the accounts without waiting for the bond registry."""
    data = await finance_service().get(include_maturities=True)
    return [row for row in data.series if row.phase == "schedule"]
