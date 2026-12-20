"""Public aggregates only. Never expose accounts, infrastructure or subscription details."""
from fastapi import APIRouter

router = APIRouter(prefix="/canada", tags=["Canada 360"])


@router.get("/economic-quality")
async def quality():
    from app.services.economic_quality import inspect_quality
    return await inspect_quality()
