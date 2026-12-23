from fastapi import APIRouter, HTTPException, Query, Response

from app.schemas.market import CockpitSnapshot
from app.schemas.watchlist import WatchlistRequest, WatchlistSnapshot
from app.services.cockpit import cockpit_service
from app.services.watchlist import watchlist_service

router = APIRouter()


@router.get("/cockpit", response_model=CockpitSnapshot)
async def cockpit(response: Response, universe: str = Query("tsx60")) -> CockpitSnapshot:
    snapshot = await _cockpit(universe)
    if snapshot.quality and snapshot.quality.fallback:
        response.headers["X-Anatole-Stale"] = "true"
    return snapshot


async def _cockpit(universe: str) -> CockpitSnapshot:
    normalized = universe.strip().lower().replace("_", "-")

    if normalized in {"tsx60", "tsx-60", "60"}:
        return await cockpit_service.get_tsx60()

    if normalized in {
        "composite",
        "tsx-composite",
        "tsxcomposite",
    }:
        return await cockpit_service.get_composite()

    if normalized in {"tsxv", "venture", "tsx-venture"}:
        return await cockpit_service.get_venture()

    raise HTTPException(
        status_code=400,
        detail="universe doit etre 'tsx60', 'composite' ou 'tsxv'",
    )


@router.post("/watchlist", response_model=WatchlistSnapshot)
async def watchlist(request: WatchlistRequest) -> WatchlistSnapshot:
    snapshot = await watchlist_service.get_snapshot(request.tickers)
    if request.details:
        return await watchlist_service.with_details(snapshot)
    return snapshot
