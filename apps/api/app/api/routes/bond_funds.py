"""Only expose authorized disclosures. Never let downstream caches outlive a grant."""
from fastapi import APIRouter, Response

from app.services.bond_fund_data import verified_data

router = APIRouter(prefix="/fixed-income", tags=["Fixed income"])


@router.get("/bond-funds")
async def bond_funds(response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return await verified_data()
