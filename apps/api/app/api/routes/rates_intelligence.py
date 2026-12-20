"""Dated rate intelligence, additive to the original Canadian curve endpoints."""
from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.services import rates_intelligence as analysis

router = APIRouter(prefix="/fixed-income", tags=["fixed-income"])


def _response(data: dict, *, history: bool = True) -> JSONResponse:
    if not history:
        data = {"series": {k: {field: v for field, v in s.items() if field != "history"}
                           for k, s in data["series"].items()}}
    return JSONResponse(data, headers={"Cache-Control": "public, max-age=60, stale-while-revalidate=120"})


@router.get("/rates")
async def rates(history: bool = True, zero_coupon: bool = False):
    return _response(await analysis.rates(include_zero=zero_coupon), history=history)


@router.get("/references")
async def references(history: bool = True):
    return _response(await analysis.references(), history=history)


@router.get("/rates/zero-coupon")
async def zero_coupon(history: bool = True):
    row = await analysis.zero_coupon()
    return _response({"series": {"30Y": {**row, "changes": analysis.movements(row["history"])}}},
                     history=history)


@router.get("/international")
async def international():
    return _response(await analysis.international())


@router.get("/spreads")
async def spreads(history: bool = True):
    return _response(await analysis.spreads(), history=history)


@router.get("/decisions")
async def decisions():
    return _response(await analysis.decisions())
