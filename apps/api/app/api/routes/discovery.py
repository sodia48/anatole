from fastapi import APIRouter, HTTPException, Query, Response

from app.schemas.discovery import (
    CalendarSnapshot,
    EarningsCalendarSnapshot,
    EtfDirectorySnapshot,
    NewsBriefRequest,
    NewsBriefResponse,
    NewsSnapshot,
    PsychologySnapshot,
    ScreenerSnapshot,
)
from app.services.calendar import calendar_service
from app.services.earnings_calendar import earnings_calendar_service
from app.services.etf import etf_service
from app.services.news import news_service
from app.services.news_brief import news_brief_service
from app.services.participation import Disabled, Participation, participation
from app.services.psychology import psychology_service
from app.services.screener import screener_service

router = APIRouter()


@router.get("/screener", response_model=ScreenerSnapshot)
async def screener(
    universe: str = Query("composite"),
) -> ScreenerSnapshot:
    try:
        return await screener_service.get_snapshot(
            universe
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=(
                "Univers invalide. Utilise "
                "'composite', 'tsx60' ou 'tsxv'."
            ),
        ) from exc


@router.get("/news", response_model=NewsSnapshot)
async def news(
    lang: str = Query(
        "fr",
        pattern="^(fr|en)$",
    ),
) -> NewsSnapshot:
    return await news_service.get_snapshot(
        lang
    )


@router.post("/news/brief", response_model=NewsBriefResponse)
async def news_brief(
    request: NewsBriefRequest,
) -> NewsBriefResponse:
    return await news_brief_service.get_brief(request)


@router.get("/calendar", response_model=CalendarSnapshot)
async def calendar(
    lang: str = Query(
        "fr",
        pattern="^(fr|en)$",
    ),
) -> CalendarSnapshot:
    return await calendar_service.get_snapshot(
        lang
    )


@router.get(
    "/earnings-calendar",
    response_model=EarningsCalendarSnapshot,
)
async def earnings_calendar(
    universe: str = Query("canada"),
) -> EarningsCalendarSnapshot:
    try:
        return await earnings_calendar_service.get_snapshot(universe)
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=(
                "Univers invalide. Utilise 'canada', 'composite' ou 'tsx60'."
            ),
        ) from exc


@router.get("/etfs", response_model=EtfDirectorySnapshot)
async def etfs() -> EtfDirectorySnapshot:
    return await etf_service.get_directory()


@router.get("/psychology", response_model=PsychologySnapshot)
async def psychology(response: Response) -> PsychologySnapshot:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await psychology_service.get_snapshot()
    except RuntimeError as error:
        raise HTTPException(
            status_code=503,
            detail="Psychologie du marché temporairement indisponible.",
            headers={"Cache-Control": "no-store"},
        ) from error


@router.get("/psychology/participation")
async def basket_participation(response: Response) -> Participation | Disabled:
    response.headers["Cache-Control"] = "no-store"
    value = participation()
    if value is None:
        raise HTTPException(status_code=503, detail="Basket participation unavailable.",
                            headers={"Cache-Control": "no-store"})
    return value
