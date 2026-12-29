from fastapi import APIRouter, HTTPException, Query, Response

from app.services.research_comparison import Comparison, comparison, containing_funds
from app.services.native_history import SYMBOL, Window, native_history

from app.schemas.analysis import CompareRequest, ComparisonSnapshot, TerminalSnapshot
from app.services.analysis import TerminalUnavailable, analysis_service


router = APIRouter()


@router.post(
    "/compare",
    response_model=ComparisonSnapshot,
    summary="Compare two to five stocks or ETFs",
)
async def compare(request: CompareRequest) -> ComparisonSnapshot:
    return await analysis_service.compare(request)


@router.get(
    "/terminal",
    response_model=TerminalSnapshot,
    summary="TSX 60 professional market regime and opportunity radar",
)
async def terminal(response: Response) -> TerminalSnapshot:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await analysis_service.terminal()
    except TerminalUnavailable as error:
        raise HTTPException(
            status_code=503,
            detail="Terminal Pro temporairement indisponible.",
            headers={"Cache-Control": "no-store"},
        ) from error


@router.get("/native-history", summary="Source-native observations with exchange session dates")
async def history(symbol: str = Query(min_length=1, max_length=24), range: Window = "1y"):
    code = symbol.strip().upper()
    if not SYMBOL.fullmatch(code):
        raise HTTPException(422, "Invalid symbol")
    try:
        return await native_history(code, range)
    except Exception as exc:
        raise HTTPException(503, "Native history unavailable") from exc


@router.post("/cross-market")
async def cross_market(request: Comparison):
    if request.window == "custom" and (not request.start or not request.end or request.end <= request.start):
        raise HTTPException(422, "Choose a valid date range")
    return await comparison(request)


@router.get("/containing-funds")
async def containing(symbol: str = Query(min_length=1, max_length=24)):
    if not SYMBOL.fullmatch(symbol.upper()):
        raise HTTPException(422, "Invalid symbol")
    return await containing_funds(symbol.upper())
