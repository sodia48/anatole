from __future__ import annotations

from datetime import UTC, datetime, timedelta
from time import perf_counter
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
BMO_HTML = '''<h2>Special Rates for Amortization under 25 years</h2><table>
<tr><td>3 year fixed (closed)</td><td>4.94%</td><td>4.97%</td></tr>
<tr><td>5 year Smart Fixed (closed)</td><td>5.14%</td><td>5.16%</td></tr>
<tr><td>5 year Smart Fixed (default insured)</td><td>4.99%</td><td>5.01%</td></tr>
<tr><td>5 year variable (closed)</td><td>4.35%</td><td>4.37%</td></tr></table>
<h2>Special Rates for Amortization over 25 years</h2><p>5 year variable (closed) 4.45% 4.47%</p>'''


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
    bmo = module.parse_bmo(BMO_HTML, now)
    assert [(offer.id, offer.nominal_rate, offer.apr) for offer in bmo] == [
        ("bmo-36-fixed-standard", 4.94, 4.97),
        ("bmo-60-fixed-standard", 5.14, 5.16),
        ("bmo-60-fixed-insured", 4.99, 5.01),
        ("bmo-60-variable-standard", 4.35, 4.37),
    ]
    assert bmo[1].prepayment_percent == 10
    assert bmo[0].prepayment_percent == 20
    assert module.parse_bmo(BMO_HTML.replace("Special Rates for Amortization under 25 years", "Other rates"), now) == []
    assert module.parse_bmo(BMO_HTML.replace("5.14%", "N/A"), now)[1].id != "bmo-60-fixed-standard"


async def test_source_failure_marks_last_good_stale_without_inventing_rate(monkeypatch) -> None:
    service = module.MortgageOfferService()
    monkeypatch.setattr(service, "_sources", lambda: {"rbc": (module.RBC_URL, module.parse_rbc), "desjardins": (module.DESJARDINS_URL, module.parse_desjardins)})
    response = httpx.Response(200, text=RBC_HTML, request=httpx.Request("GET", module.RBC_URL))
    fetch = AsyncMock(side_effect=[response, RuntimeError("upstream failed")])
    monkeypatch.setattr(module.shared_http_client, "request", fetch)
    await service._fetch("rbc", module.RBC_URL, module.parse_rbc)
    service._checked["desjardins"] = datetime.now(UTC)
    assert (await service.offers()).sources["rbc"] == "current"
    await service._fetch("rbc", module.RBC_URL, module.parse_rbc)
    result = await service.offers()
    assert result.sources["rbc"] == "stale"
    detail = result.source_details["rbc"]
    assert detail.institution == "RBC"
    assert detail.verified_at == result.offers[0].fetched_at
    assert detail.checked_at > detail.verified_at
    assert detail.source_url == module.RBC_URL
    assert result.source_details["desjardins"].verified_at is None
    assert result.source_details["desjardins"].institution == "Desjardins"
    assert result.offers[0].nominal_rate == 4.80
    service._offers["rbc"][0].fetched_at = datetime.now(UTC) - timedelta(hours=25)
    assert (await service.offers()).sources["rbc"] == "unavailable"


async def test_warm_cache_is_immediate_while_one_bounded_refresh_is_slow(monkeypatch) -> None:
    import asyncio

    service = module.MortgageOfferService()
    monkeypatch.setattr(service, "_sources", lambda: {"rbc": (module.RBC_URL, module.parse_rbc)})
    service._offers["rbc"] = module.parse_rbc(RBC_HTML, datetime.now(UTC) - timedelta(hours=7))
    service._checked["rbc"] = datetime.now(UTC) - timedelta(hours=7)
    release = asyncio.Event()
    calls = 0

    async def slow_fetch(*_args) -> None:
        nonlocal calls
        calls += 1
        await release.wait()

    monkeypatch.setattr(service, "_fetch", slow_fetch)
    try:
        start = perf_counter()
        responses = await asyncio.gather(*(service.offers() for _ in range(10)))
        assert perf_counter() - start < 0.3
        assert calls == 1
        assert all(response.source_details["rbc"].refresh_in_progress for response in responses)
        assert all(response.sources["rbc"] == "stale" for response in responses)
    finally:
        release.set()
        await asyncio.gather(*service._tasks.values())


async def test_cold_concurrent_requests_share_first_fetch(monkeypatch) -> None:
    import asyncio

    service = module.MortgageOfferService()
    monkeypatch.setattr(service, "_sources", lambda: {"rbc": (module.RBC_URL, module.parse_rbc)})
    response = httpx.Response(200, text=RBC_HTML, request=httpx.Request("GET", module.RBC_URL))
    fetch = AsyncMock(return_value=response)
    monkeypatch.setattr(module.shared_http_client, "request", fetch)
    results = await asyncio.gather(*(service.offers() for _ in range(5)))
    assert fetch.await_count == 1
    assert all(result.sources["rbc"] == "current" for result in results)


def test_public_endpoint_returns_explicit_source_status(monkeypatch) -> None:
    now = datetime.now(UTC)
    payload = module.MortgageOffersResponse(offers=module.parse_rbc(RBC_HTML, now), sources={"rbc": "current", "desjardins": "unavailable"})
    monkeypatch.setattr(module.mortgage_offer_service, "offers", AsyncMock(return_value=payload))
    with TestClient(app) as client:
        result = client.get("/api/v1/shopping/mortgages")
    assert result.status_code == 200
    assert result.json()["offers"][0]["nominal_rate"] == 4.80
    assert result.json()["sources"]["desjardins"] == "unavailable"
