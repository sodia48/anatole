"""Private API for server-checked macro alerts; all operations bind to the current account."""
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from sqlalchemy.exc import SQLAlchemyError

from app.api.routes.accounts import current_user
from app.schemas.accounts import AccountUser
from app.schemas.macro_alerts import MacroPreferences, PushEndpoint, PushOptIn, RuleBatch, RuleSwitch
from app.services.macro_alerts import MacroConflict, macro_alert_service

router = APIRouter(prefix="/notifications/macro", tags=["Macro alerts"])


async def _owner(response: Response, user: AccountUser = Depends(current_user),
                 account: UUID = Header(alias="X-Anatole-Account")) -> str:
    if str(account) != user.id:
        raise HTTPException(409, "Le compte actif a changé.")
    response.headers["Cache-Control"] = "private, no-store"
    return user.id


async def _apply(user, op, value=None):
    try:
        if op == "list":
            return await macro_alert_service.snapshot(user, value)
        return await macro_alert_service.change(user, op, value)
    except MacroConflict:
        raise HTTPException(409, "Limite atteinte ou abonnement déjà utilisé.") from None
    except LookupError:
        raise HTTPException(404, "Règle introuvable.") from None
    except ValueError:
        raise HTTPException(422, "Abonnement non pris en charge ou non autorisé.") from None
    except SQLAlchemyError:
        raise HTTPException(503, "Alertes momentanément indisponibles.") from None


@router.get("")
async def list_alerts(user: str = Depends(_owner), offset: int = Query(0, ge=0, le=1_000_000)):
    return await _apply(user, "list", offset)


@router.post("/rules")
async def add_rules(payload: RuleBatch, user: str = Depends(_owner)):
    return await _apply(user, "add", payload)


@router.patch("/rules/{rule_id}")
async def set_active(rule_id: UUID, payload: RuleSwitch, user: str = Depends(_owner)):
    return await _apply(user, "switch", (str(rule_id), payload.active))


@router.delete("/rules/{rule_id}")
async def remove_rule(rule_id: UUID, user: str = Depends(_owner)):
    return await _apply(user, "delete", str(rule_id))


@router.put("/preferences")
async def set_preferences(payload: MacroPreferences, user: str = Depends(_owner)):
    return await _apply(user, "preferences", payload)


@router.post("/read-all")
async def mark_all_read(user: str = Depends(_owner)):
    return await _apply(user, "read")


@router.put("/push")
async def enable_push(payload: PushOptIn, user: str = Depends(_owner)):
    return await _apply(user, "subscribe", payload)


@router.delete("/push")
async def disable_push(payload: PushEndpoint, user: str = Depends(_owner)):
    return await _apply(user, "unsubscribe", payload)
