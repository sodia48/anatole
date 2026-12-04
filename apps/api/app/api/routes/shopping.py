"""Public product facts for Anatole Smart Match."""

from fastapi import APIRouter

from app.services.mortgage_offers import MortgageOffersResponse, mortgage_offer_service
from app.services.bank_products import BankProductsResponse, bank_product_service
from app.services.published_products import ProductCategory, PublishedProductsResponse, published_product_services

router = APIRouter()


@router.get("/mortgages", response_model=MortgageOffersResponse)
async def mortgage_offers() -> MortgageOffersResponse:
    return await mortgage_offer_service.offers()


@router.get("/bank-products", response_model=BankProductsResponse)
async def bank_products() -> BankProductsResponse:
    return await bank_product_service.offers()


@router.get("/products/{category}", response_model=PublishedProductsResponse)
async def published_products(category: ProductCategory) -> PublishedProductsResponse:
    return await published_product_services[category].offers()
