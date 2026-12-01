from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import httpx
from fastapi.testclient import TestClient

from app.main import app
from app.services import mortgage_offers as module


RBC_HTML = '''<table class="mortgage-rates-popular-table"><tbody>
<tr><th>3 Year Fixed Closed</th><td><span>4.80</span>%</td><td>4.85%</td></tr>
<tr><th>5 Year Variable Closed</th><td>Prime -0.50% (4.10%)</td><td>4.15%</td></tr>
<tr><th>5 Year Fixed High Ratio Closed</th><td>4.45%</td><td>4.50%</td></tr>
</tbody></table>'''
DESJARDINS_HTML = '''<span data-token="x/taux-hypothecaires-promotionnels/6000_5A.rate | taux | 2">4,65&nbsp;%</span>
<span data-token="x/taux-hypothecaires/6000_5A.rate | taux | 2">6,99&nbsp;%</span>'''


def test_only_named_published_products_are_parsed() -> None:
    now = datetime.now(UTC)
    rows = module.parse_rbc(RBC_HTML, now)
    assert [(row.id, row.nominal_rate, row.apr) for row in rows] == [
        ("rbc-36-fixed-standard", 4.80, 4.85),
        ("rbc-60-variable-standard", 4.10, 4.15),
        ("rbc-60-fixed-insured", 4.45, 4.50),
    ]
    assert module.parse_desjardins(DESJARDINS_HTML, now)[0].nominal_rate == 4.65
    assert rows[-1].max_property_value == 1_000_000
    assert module.parse_rbc(RBC_HTML.replace("4.80", "—"), now)[0].id != "rbc-36-fixed-standard"
    assert module.parse_desjardins(DESJARDINS_HTML.replace("4,65", "N/D"), now) == []


async def test_source_failure_marks_last_good_stale_without_inventing_rate(monkeypatch) -> None:
    service = module.MortgageOfferService()
    response = httpx.Response(200, text=RBC_HTML, request=httpx.Request("GET", module.RBC_URL))
    fetch = AsyncMock(side_effect=[response, RuntimeError("upstream failed")])
    monkeypatch.setattr(module.shared_http_client, "request", fetch)
    await service._fetch("rbc", module.RBC_URL, module.parse_rbc)
    service._checked["desjardins"] = datetime.now(UTC)
    assert (await service.offers()).sources["rbc"] == "current"
    await service._fetch("rbc", module.RBC_URL, module.parse_rbc)
    result = await service.offers()
    assert result.sources["rbc"] == "stale"
    assert result.offers[0].nominal_rate == 4.80
    service._offers["rbc"][0].fetched_at = datetime.now(UTC) - timedelta(hours=25)
    assert (await service.offers()).sources["rbc"] == "unavailable"


def test_public_endpoint_returns_explicit_source_status(monkeypatch) -> None:
    now = datetime.now(UTC)
    payload = module.MortgageOffersResponse(offers=module.parse_rbc(RBC_HTML, now), sources={"rbc": "current", "desjardins": "unavailable"})
    monkeypatch.setattr(module.mortgage_offer_service, "offers", AsyncMock(return_value=payload))
    with TestClient(app) as client:
        result = client.get("/api/v1/shopping/mortgages")
    assert result.status_code == 200
    assert result.json()["offers"][0]["nominal_rate"] == 4.80
    assert result.json()["sources"]["desjardins"] == "unavailable"
