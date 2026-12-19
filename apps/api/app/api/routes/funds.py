from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response

from app.services import funds
from app.services.fund_performance import Window

router = APIRouter()


def _cache(response: Response, seconds: int):
    response.headers["Cache-Control"] = ("private, no-store" if funds.store.database
                                         else f"public, max-age={seconds}, stale-if-error=3600")


def _known(code: str):
    if code not in funds.ETF and code not in funds.store.base:
        raise HTTPException(status_code=404, detail="Unknown fund")


@router.get("")
def directory(
    response: Response,
    kind: Literal["all", "etf", "mutual"] = "all",
    q: str = Query("", max_length=90),
    manager: str = Query("", max_length=100),
    category: str = Query("", max_length=100),
    currency: str = Query("", pattern=r"^([A-Z]{3})?$"),
    max_mer: float | None = Query(None, ge=0, le=100),
    risk: str = Query("", max_length=20),
    selected: str = Query("", max_length=90),
    offset: int = Query(0, ge=0, le=100000),
    limit: int = Query(12, ge=1, le=100),
    sort: Literal["code", "name", "mer"] = "name",
):
    codes = list(dict.fromkeys(c.strip().upper() for c in selected.split(",") if c.strip()))
    if len(codes) > 5:
        raise HTTPException(422, "Maximum five series")
    for code in codes:
        _known(code)
    _cache(response, 60)
    return funds.directory(kind=kind, q=q, manager=manager, category=category, currency=currency,
                           max_mer=max_mer, risk=risk, selected=codes, offset=offset, limit=limit, sort=sort)


@router.get("/coverage")
def coverage(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return funds.coverage_summary()


@router.get("/managed")
def managed(response: Response):
    response.headers["Cache-Control"] = "public, max-age=3600"
    return {"items": funds.MANAGED}


@router.get("/{code}/analysis")
async def analysis(
    code: str,
    response: Response,
    window: Window = "1y",
    other: str | None = None,
    rate: float | None = Query(None, ge=-10, le=100),
):
    code = code.strip().upper()
    _known(code)
    if other:
        other = other.strip().upper()
        _known(other)
    _cache(response, 120)
    return await funds.analyse(code, window, other, rate)


@router.get("/compare")
async def compare(response: Response, selected: str = Query(max_length=90), window: Window = "1y"):
    codes = list(dict.fromkeys(c.strip().upper() for c in selected.split(",") if c.strip()))
    if not 1 <= len(codes) <= 5:
        raise HTTPException(422, "Choose between one and five series")
    for code in codes:
        _known(code)
    _cache(response, 120)
    return await funds.comparison(codes, window)
