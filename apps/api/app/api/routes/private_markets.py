"""Public local projections and authenticated account-scoped subscriptions."""

from contextlib import closing, contextmanager
import csv
import io
from functools import lru_cache
import threading
from datetime import datetime, UTC
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.api.routes.macro_alerts import _owner
from app.services import pm_index as idx, pm_reference, pm_runtime, pm_watch
from app.services.accounts import account_service
from app.services.pm_queries import Filters, Markets
from app.services.pm_archives import archives

router = APIRouter(tags=["Private markets"])
router.add_api_route("/private-markets/archives", archives, methods=["GET"])
UNAVAILABLE = "Préparation du répertoire / Preparing the directory"
SAFE = {"OGL-Canada-2.0", "OGL-NS-1.1", "CC-BY-4.0", "sec-edgar"}


_readers = threading.BoundedSemaphore(3)
_exports = threading.BoundedSemaphore(1)


@contextmanager
def capacity(pool):
    if not pool.acquire(timeout=3):
        raise retry()
    try:
        yield
    finally:
        pool.release()


def retry():
    return HTTPException(503, UNAVAILABLE, headers={"Retry-After": "5", "Cache-Control": "no-store"})


def parameters(request, export=False):
    raw = {k: v for k, v in request.query_params.items() if v and k in Filters.model_fields}
    if export:
        raw.update(limit=50, page=1)
    try:
        return Filters.model_validate(raw)
    except ValidationError:
        raise HTTPException(422, "Filtres invalides / Invalid filters") from None


def cell(value):
    result = "" if value is None else str(value)
    if result.lstrip().startswith(("=", "+", "-", "@")) or result.startswith(("\t", "\r", "\n")):
        return "'" + result
    return result


@router.get("/private-markets/legal-events")
def legal_events(request: Request, response: Response):
    from app.services import pm_gleif

    headers = {"Cache-Control": "private, no-store, max-age=0"}
    response.headers.update(headers)
    if not pm_gleif.enabled():
        raise HTTPException(404, headers=headers)
    args = request.query_params
    lei, page, version = args.get("lei", ""), args.get("page", "1"), args.get("version", "")
    if (set(args) - {"lei", "page", "version"} or len(args.multi_items()) != len(args)
            or (lei and not pm_gleif.valid_lei(lei))
            or not page.isascii() or not page.isdigit() or not 1 <= len(page) <= 3 or page[0] == "0"
            or int(page) > 200 or len(version) > 64):
        raise HTTPException(422, "Invalid legal event filter", headers=headers)
    try:
        with capacity(_readers):
            return pm_gleif.public(account_service.engine, lei, int(page), version)
    except pm_gleif.EditionChanged:
        raise HTTPException(409, "Reopen legal events", headers=headers) from None
    except (SQLAlchemyError, OSError, ValueError, TypeError, KeyError):
        raise HTTPException(503, "Legal events unavailable", headers=headers) from None


@router.get("/private-markets/companies.csv")
def export(request: Request):
    f = parameters(request, True)
    try:
        with capacity(_exports), closing(idx.connect()) as db:
            markets = Markets(db, f)
            data = markets.companies(limit=5000)
    except (FileNotFoundError, sqlite3.Error):
        raise retry() from None
    output = io.StringIO()
    writer = csv.writer(output)
    cols = (
        "id",
        "name",
        "kind",
        "province",
        "city",
        "sector",
        "incorporated",
        "source_name",
        "source_url",
        "source_license",
        "retrieved_at",
        "license_url",
    )
    writer.writerow([*cols, "transformation"])
    for row in data["items"]:
        if row.get("source_license") in SAFE:
            if key := row.get("source_key"):
                row["license_url"] = markets.sources[key].get("license_url")
            writer.writerow(
                [
                    *(cell(row.get(k)) for k in cols),
                    "Anatole – sélection et normalisation / selection and normalization",
                ]
            )
    return Response(
        content=("\ufeff" + output.getvalue()).encode("utf-8"),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="anatole-companies.csv"',
            "Cache-Control": "no-store",
        },
    )


@lru_cache(maxsize=60)
def _aggregate(version, query, view, day, references=None):
    with closing(idx.connect()) as db:
        markets = Markets(db, Filters.model_validate_json(query), references=references)
        return idx.encode(markets.execute(view)).encode("utf-8")


def public_price(items):
    # Reuse a recent native snapshot from Focus only for confirmed TSX
    # mappings. A US listing symbol alone is not a Canadian market identity.
    from app.services.fundamentals import fundamentals_service

    for row in items:
        symbol = {"ca-shopify": "SHOP.TO", "ca-xanadu": "XNDU.TO"}.get(row["id"])
        hit = fundamentals_service._cache.get(symbol) if symbol else None
        if not hit or row.get("kind") != "listed":
            continue
        snapshot = hit[1]
        age = (datetime.now(UTC) - snapshot.generated_at).total_seconds()
        value = snapshot.metrics.market_cap
        if (
            snapshot.stale
            or snapshot.status == "unavailable"
            or snapshot.currency not in ("CAD", "USD")
            or not value
            or value <= 0
            or not 0 <= age < fundamentals_service.cache_ttl_seconds
            or "demo" in snapshot.source.lower()
        ):
            continue
        row.update(
            market_cap=value,
            market_currency=snapshot.currency,
            market_date=snapshot.generated_at.date().isoformat(),
            market_source=snapshot.source,
            market_observed_at=snapshot.generated_at.isoformat(),
        )


@router.get("/private-markets/{view}")
@router.get("/private-markets/{view}/{key}")
def public(view: str, request: Request, key: str | None = None):
    with capacity(_readers):
        return _serve(view, request, key)


def _serve(view, request, key):
    if key and (view not in ("companies", "investors") or not idx.SLUG.fullmatch(key)):
        raise HTTPException(404)
    f = parameters(request)
    try:
        if (
            not key
            and view in ("overview", "support", "map", "news", "deals", "radar", "network")
            and not (f.q or f.investor or f.city)
        ):
            version = (idx.INDEX.stat().st_mtime_ns, idx.generation)
            refs = pm_reference.visible() if view == "overview" else None
            body = _aggregate(version, f.model_dump_json(), view, idx.today(), refs)
        else:
            with closing(idx.connect()) as db:
                result = Markets(db, f).execute(view, key)
            if result is None:
                raise HTTPException(404)
            if view == "method":
                result["runs"] = pm_runtime.latest(account_service.engine)
                if result["runs"]:
                    last = result["runs"][0]
                    for src in result["sources"]:
                        check = last.get("directory", {}).get(src.get("key"))
                        if check is not None:
                            src["edition_check"] = check
                            if check != "unchanged":
                                src["status"] = "partial"
                    for src in result["sources"]:
                        if src["license"] not in ("SEC EDGAR", "Bank of Canada"):
                            continue
                        if (result["meta"]["index_state"] == "complete" and not last.get("feed")
                                and last["status"] == "ok"):
                            src["updated_at"] = last["at"]
                        else:
                            src["status"] = "partial"
            elif view == "compare":
                public_price(result["items"])
            body = idx.encode(result)
    except (sqlite3.Error, FileNotFoundError):
        raise retry() from None
    return Response(
        content=body, media_type="application/json", headers={"Cache-Control": "private, no-cache"}
    )


def preferences(user, payload=None):
    try:
        return pm_watch.personal(account_service.engine, user, payload)
    except LookupError:
        raise HTTPException(404, "Cible inconnue / Not found") from None
    except ValueError:
        raise HTTPException(422, "Choix ou limite invalide / Invalid choice or limit") from None
    except (SQLAlchemyError, FileNotFoundError, sqlite3.Error):
        raise retry() from None


@router.get("/notifications/private-markets")
def get_watch(user: str = Depends(_owner)):
    return preferences(user)


@router.post("/notifications/private-markets")
def set_watch(payload: pm_watch.Change, user: str = Depends(_owner)):
    return preferences(user, payload)
