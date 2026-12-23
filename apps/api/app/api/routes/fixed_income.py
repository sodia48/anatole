"""Official Canadian fixed-income data with explicit market-data gaps."""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Literal
from unicodedata import combining, normalize

from fastapi import APIRouter, HTTPException, Query

from app.schemas.fixed_income import (
    CanadaYieldCurveSnapshot, CanadaYieldHistory, FixedIncomeDataQuality,
    FixedIncomeIssuesResponse, GovernmentBondIssue, MunicipalDebtProfile, ProvincialDebtProfile,
)
from app.services.bank_of_canada import bank_of_canada_valet_service
from app.services.municipal_debt_sources import MUNICIPALITIES, municipal_debt_service
from app.services.provincial_debt_sources import PROVINCES, provincial_profile


router = APIRouter()


@router.get("/canada/curve", response_model=CanadaYieldCurveSnapshot)
async def canada_curve() -> CanadaYieldCurveSnapshot:
    return await bank_of_canada_valet_service.curve()


@router.get("/canada/history", response_model=CanadaYieldHistory)
async def canada_history(period: Literal["1D", "1W", "1M", "3M", "1Y", "5Y", "10Y"] = "1M") -> CanadaYieldHistory:
    return await bank_of_canada_valet_service.history(period)


@router.get("/provinces", response_model=list[ProvincialDebtProfile])
async def provinces() -> list[ProvincialDebtProfile]:
    return [row for row in await asyncio.gather(*(provincial_profile(code) for code in PROVINCES)) if row]


@router.get("/provinces/{code}", response_model=ProvincialDebtProfile)
async def province(code: str) -> ProvincialDebtProfile:
    result = await provincial_profile(code)
    if result is None:
        raise HTTPException(404, "Unknown province or territory")
    return result


@router.get("/municipalities", response_model=list[MunicipalDebtProfile])
async def municipalities() -> list[MunicipalDebtProfile]:
    return [row for row in await asyncio.gather(*(municipal_debt_service.profile(slug) for slug in MUNICIPALITIES)) if row]


@router.get("/municipalities/{slug}", response_model=MunicipalDebtProfile)
async def municipality(slug: str) -> MunicipalDebtProfile:
    result = await municipal_debt_service.profile(slug.lower())
    if result is None:
        raise HTTPException(404, "Unknown municipality")
    return result


def _issue_terms(text: str) -> str:
    text = normalize("NFKD", text.casefold()).replace("-", " ")
    return "".join(char for char in text if not combining(char))


@router.get("/issues", response_model=FixedIncomeIssuesResponse)
async def issues(
    province: str | None = Query(default=None, max_length=2),
    city: str | None = Query(default=None, max_length=40),
    maturity_year: int | None = Query(default=None, ge=1900, le=2200),
    currency: str | None = Query(default=None, max_length=3),
    bond_type: str | None = Query(default=None, max_length=30, alias="type"),
    query: str | None = Query(default=None, max_length=80),
    offset: int = Query(default=0, ge=0),
    limit: int | None = Query(default=None, ge=1, le=500),
) -> FixedIncomeIssuesResponse:
    # Only issuers with structured issue disclosures. Keep the other sources
    # usable when one site fails, and stay within the web request timeout.
    sources = {"ON": "toronto", "BC": "vancouver", "NB": None, "NL": None}
    city = (city or "").strip()
    selected = [(code, slug) for code, slug in sources.items()
                if (not province or code == province.upper()) and (not city or slug and city.casefold() in slug)]
    profiles = await asyncio.gather(*(
        asyncio.wait_for(municipal_debt_service.profile(slug) if slug else provincial_profile(code), 6)
        for code, slug in selected
    ), return_exceptions=True)
    rows = [
        row for (code, _), profile in zip(selected, profiles)
        if isinstance(profile, (MunicipalDebtProfile, ProvincialDebtProfile))
        for row in profile.recent_issues if row.jurisdiction == code
    ]
    rows.sort(key=lambda row: row.settlement_date or row.issue_date or date.min, reverse=True)
    represented = {row.jurisdiction for row in rows}
    stale_sources = {code for (code, _), profile in zip(selected, profiles)
                     if isinstance(profile, (MunicipalDebtProfile, ProvincialDebtProfile))
                     and profile.quality.freshness == "stale"}
    unavailable = [code for code, _ in selected if code not in represented]
    coverage = f"{len(represented)}/{len(selected)} issuers supplied issues; {len(rows)} published"
    if unavailable:
        coverage += "; no issue data for " + ", ".join(unavailable)
    terms = _issue_terms(query or "").split()
    aliases = {"NL": "Terre-Neuve-et-Labrador", "NB": "Nouveau-Brunswick", "BC": "Colombie-Britannique"}

    def matches(row: GovernmentBondIssue) -> bool:
        province_name = PROVINCES[row.jurisdiction][0] if row.jurisdiction in PROVINCES else None
        fields = [row.issuer, row.city, row.jurisdiction, province_name, row.currency, row.isin, row.cusip,
                  str(row.maturity_date or ""), aliases.get(row.jurisdiction or "")]
        searchable = _issue_terms(" ".join(filter(None, fields)))
        return (all(term in searchable for term in terms)
                and (not province or row.jurisdiction == province.upper())
                and (not city or row.city is not None and city.casefold() in row.city.casefold())
                and (not maturity_year or row.maturity_date and row.maturity_date.year == maturity_year)
                and (not currency or row.currency == currency.upper())
                and (not bond_type or (row.bond_type or "").casefold() == bond_type.casefold()))

    matched = [row for row in rows if matches(row)]
    page = matched[offset:offset + limit if limit is not None else None]
    observed = max((row.observed_at for row in matched if row.observed_at), default=None)
    stale = any(row.jurisdiction in stale_sources for row in matched)
    urls = {row.official_url for row in matched}
    return FixedIncomeIssuesResponse(
        issues=page, total=len(matched),
        quality=FixedIncomeDataQuality(
            scope="official_issues", status="partial" if rows else "limited" if not selected else "unavailable",
            source=next(iter(urls)) if len(urls) == 1 else None,
            observed_at=observed, freshness="stale" if stale else "delayed" if observed else "unavailable",
            coverage=f"{len(matched)} matched; {coverage}; no secondary market prices",
        ),
    )
