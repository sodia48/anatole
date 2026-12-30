from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Query, Response

from app.schemas.canada_360 import (
    Canada360AssistantConversation,
    Canada360AssistantDocumentRequest,
    Canada360AssistantFeedbackRequest,
    Canada360AssistantRequest,
    Canada360AssistantResponse,
    Canada360Snapshot,
)
from app.schemas.province_series import ProvinceSeriesSnapshot
from app.services.canada_360 import canada_360_service
from app.services.canada_context import CanadaContext, project_context
from app.services.canada_360_assistant import canada_360_assistant_service
from app.services.canada_360_document import DocumentValidationError, extract_pdf_text
from app.services.province_series import province_series_service

router = APIRouter()


@router.get("/market-context", response_model=CanadaContext)
async def market_context(response: Response, lang: str = Query("fr", pattern="^(fr|en)$")) -> CanadaContext:
    response.headers["Cache-Control"] = "no-store"
    snapshot = canada_360_service.cached_national(lang)
    if snapshot is None:
        raise HTTPException(status_code=503, detail="Context unavailable", headers={"Cache-Control": "no-store"})
    return project_context(snapshot)


@router.post("/assistant/feedback", status_code=204)
async def canada_assistant_feedback(
    payload: Canada360AssistantFeedbackRequest,
) -> None:
    saved = await canada_360_assistant_service.rate_answer(
        conversation_id=payload.conversation_id,
        turn_index=payload.turn_index,
        rating=payload.rating,
        lang=payload.lang,
        jurisdiction=payload.jurisdiction,
    )
    if not saved:
        raise HTTPException(status_code=404, detail="Assistant turn not found")


@router.get(
    "/overview",
    response_model=Canada360Snapshot,
    summary="Vue Canada 360 — économie et marchés",
)
async def canada_overview(
    lang: str = Query("fr", pattern="^(fr|en)$"),
    refresh: bool = Query(False),
) -> Canada360Snapshot:
    return await canada_360_service.get_snapshot(lang=lang, force=refresh)


@router.post(
    "/assistant",
    response_model=Canada360AssistantResponse,
    summary="Assistant Canada 360 — statistiques et services publics",
)
async def canada_assistant(
    payload: Canada360AssistantRequest,
) -> Canada360AssistantResponse:
    return await canada_360_assistant_service.answer(
        question=payload.question,
        lang=payload.lang,
        jurisdiction=payload.jurisdiction,
        mode=payload.mode,
        conversation_id=payload.conversation_id,
    )


@router.post(
    "/assistant/document",
    response_model=Canada360AssistantResponse,
    summary="Expliquer un PDF gouvernemental fourni par l'utilisateur",
)
async def canada_assistant_document(
    payload: Canada360AssistantDocumentRequest,
) -> Canada360AssistantResponse:
    try:
        document_text = await asyncio.to_thread(
            extract_pdf_text, payload.document_base64,
        )
    except DocumentValidationError as exc:
        reason = str(exc)
        raise HTTPException(
            status_code=413 if reason == "pdf_too_large" else 422,
            detail=reason,
        ) from exc

    return await canada_360_assistant_service.answer(
        question=payload.question,
        lang=payload.lang,
        jurisdiction=payload.jurisdiction,
        conversation_id=payload.conversation_id,
        document_text=document_text,
    )


@router.get(
    "/assistant/conversations/{conversation_id}",
    response_model=Canada360AssistantConversation,
    summary="Conversation courante de Canada 360 Assistant",
)
async def canada_assistant_conversation(
    conversation_id: str,
    lang: str = Query("fr", pattern="^(fr|en)$"),
    jurisdiction: str = Query(
        "CA",
        pattern="^(CA|QC|ON|BC|AB|SK|MB|NB|NS|PE|NL|YT|NT|NU)$",
    ),
) -> Canada360AssistantConversation:
    return await canada_360_assistant_service.get_conversation(
        conversation_id=conversation_id,
        lang=lang,
        jurisdiction=jurisdiction,
    )


@router.get("/provinces/{region}/series/{metric_key}",response_model=ProvinceSeriesSnapshot,summary="Historique provincial 5 ans et projections")
async def canada_province_series(region:str,metric_key:str,lang:str=Query("fr",pattern="^(fr|en)$")) -> ProvinceSeriesSnapshot:
    try:
        return await province_series_service.get(region,metric_key,lang)
    except ValueError as exc:
        if str(exc) in {"unknown_province","unknown_metric"}: raise HTTPException(status_code=404,detail=str(exc)) from exc
        raise HTTPException(status_code=503,detail=str(exc)) from exc
