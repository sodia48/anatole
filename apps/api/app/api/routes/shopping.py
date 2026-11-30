"""Public product facts for Anatole Smart Match."""

from fastapi import APIRouter

from app.services.mortgage_offers import MortgageOffersResponse, mortgage_offer_service

router = APIRouter()


@router.get("/mortgages", response_model=MortgageOffersResponse)
async def mortgage_offers() -> MortgageOffersResponse:
    return await mortgage_offer_service.offers()
