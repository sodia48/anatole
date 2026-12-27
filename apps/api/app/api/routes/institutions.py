from __future__ import annotations

from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.schemas.institutions import (
    InstitutionDetail,
    InstitutionFlow,
    SecurityLookup,
    InstitutionHistory,
    InstitutionPositionHistory,
    InstitutionSecuritySearch,
    InstitutionsSnapshot,
)
from app.services.institutions import (
    InstitutionsUnavailable,
    institution_service,
)


router = APIRouter()


@router.get(
    "/institutions",
    response_model=InstitutionsSnapshot,
    summary="Principaux gestionnaires institutionnels suivis via Form 13F",
)
async def institutions_directory(
    limit: int = Query(default=50, ge=1, le=100),
    refresh: bool = Query(default=False),
    period: date | None = Query(default=None),
) -> InstitutionsSnapshot:
    try:
        return await institution_service.institutions_snapshot(
            limit=limit,
            force_refresh=refresh,
            period=period,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/institutions/markets")
def institution_markets(
    period: date | None = None,
    market: Literal["CA", "US"] | None = None,
    country: Literal["CA", "US"] | None = None,
    exchange: Literal["TSX", "TSXV", "NYSE", "NASDAQ"] | None = None,
    sector: Literal["financials", "technology", "consumer", "materials", "energy", "funds"] | None = None,
    manager: str | None = Query(None, pattern=r"^\d{10}$"),
    q: str = Query("", max_length=80),
    status: Literal["new", "increased", "reduced", "closed", "unchanged"] | None = None,
    filed_at: date | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
):
    try:
        return institution_service.market_positions(
            period=period, market=market, country=country, exchange=exchange, sector=sector,
            manager=manager, q=q, status=status, filed_at=filed_at, offset=offset, limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(404, "Trimestre non publié") from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(503, "Index des positions indisponible") from exc


@router.get("/institutions/periods", response_model=list[date])
async def institution_periods() -> list[date]:
    try:
        return await institution_service.published_periods()
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/institutions/security/history", response_model=InstitutionPositionHistory)
async def institution_security_history(
    q: str = Query(min_length=1, max_length=80),
    scope: Literal["shares"] | None = None,
) -> InstitutionPositionHistory:
    try:
        return await institution_service.position_history(q, shares_only=scope == "shares")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/institutions/history/{cik}", response_model=InstitutionHistory)
async def institution_manager_history(cik: str) -> InstitutionHistory:
    try:
        return await institution_service.manager_history(cik)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/institutions/security/holdings",
    response_model=InstitutionSecuritySearch,
    summary="Positions 13F indexées par CUSIP ou symbole vérifié",
)
async def institution_security_holdings(
    q: str = Query(min_length=1, max_length=80),
    scope: Literal["shares"] | None = None,
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
) -> InstitutionSecuritySearch:
    try:
        return await institution_service.search_holdings(q, limit=limit, offset=offset, shares_only=scope == "shares")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/institutions/security/activity",
    response_model=InstitutionFlow | SecurityLookup,
    summary="Activité 13F agrégée pour un titre ou un CUSIP",
)
async def institution_security_activity(
    q: str = Query(min_length=1, max_length=80),
    scope: Literal["shares"] | None = None,
) -> InstitutionFlow | SecurityLookup:
    try:
        if scope == "shares":
            return await institution_service.lookup_shares(q)
        return await institution_service.ticker_institution_activity(q)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/institutions/{cik}",
    response_model=InstitutionDetail,
    summary="Positions détaillées d’un gestionnaire selon deux Form 13F",
)
async def institution_detail(
    cik: str,
    refresh: bool = Query(default=False),
    period: date | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    q: str = Query(default="", max_length=80),
    status: Literal["all", "new", "increased", "reduced", "closed", "unchanged"] = Query(default="all"),
    sort: Literal["weight", "value", "shares", "percent"] = Query(default="weight"),
) -> InstitutionDetail:
    try:
        return await institution_service.institution_detail(
            cik,
            force_refresh=refresh,
            period=period,
            limit=limit, offset=offset, query=q, status=status, sort=sort,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except InstitutionsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
