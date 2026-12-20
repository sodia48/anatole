"""Exercise both Assistant entry points without network access or portfolio data."""

import sqlite3
from datetime import date

import pytest
from pydantic import ValidationError

from app.schemas.assistant_context import AssistantContext, NavigationAction, UnifiedAssistantRequest
from app.schemas.workspace import AssistantRequest
from app.services import pm_assistant, pm_index, pm_queries
from app.services.anatole_assistant_orchestrator import AnatoleAssistantOrchestrator
from app.services.assistant import assistant_service
from app.services.canada_360_providers import provider_router


@pytest.fixture
def market(tmp_path, monkeypatch):
    today = lambda: date(2026, 12, 20)
    monkeypatch.setattr(pm_index, "today", today)
    monkeypatch.setattr(pm_queries, "today", today)
    index = tmp_path / "markets.sqlite"
    monkeypatch.setattr(pm_index, "INDEX", index)
    src = {"source_name": "Fixture", "source_url": "https://example.org/evidence",
           "source_license": "test", "retrieved_at": "2026-12-19"}
    companies = [
        dict(src, id="qc", name="Company Q", city="Montréal", province="QC", kind="private",
             sector="Intelligence artificielle", sector_en="Artificial intelligence"),
        dict(src, id="on", name="Company O", city="Toronto", province="ON", kind="unknown", sector="Autre"),
        dict(src, id="bc", name="Company B", city="Vancouver", province="BC", kind="listed", sector="Autre"),
    ]
    events = [
        dict(src, id="round", company_id="qc", date="2026-11-01", kind="equity", amount=900, currency="CAD",
             participants=["Investor F", "Investor G"], status="closed"),
        dict(src, id="round2", company_id="on", date="2026-10-05", kind="equity", amount=800, currency="CAD",
             participants=["Investor H"], status="sold"),
        dict(src, id="round3", company_id="on", date="2026-11-01", kind="equity", amount=600, currency="CAD",
             participants=["Investor H"], status="cancelled"),
        dict(src, id="ipo", company_id="on", date="2026-11-03", kind="ipo_filing", status="announced",
             title="Dépôt F-1", title_en="F-1 filing"),
        dict(src, id="deal", company_id="qc", date="2026-10-01", kind="acquisition", status="announced",
             title="Achat A", title_en="Purchase A"),
        dict(src, id="past", company_id="bc", date="2026-09-30", kind="acquisition", status="announced",
             title="Achat B", title_en="Purchase B"),
    ]
    support = [dict(src, id="aid", company_id="on", kind="grant", date="2026-12-01",
                    status="committed", amount=123, currency="CAD", agency="Programme", agency_en="Program")]
    db = sqlite3.connect(index)
    try:
        pm_index.load_index(db, companies, events, support, {}, {})
    finally:
        db.close()

    async def forbidden(*args, **kwargs):
        pytest.fail("Private Markets should never call an LLM")

    monkeypatch.setattr(provider_router, "generate_internal_evidence", forbidden)
    return AnatoleAssistantOrchestrator()


@pytest.mark.parametrize("lang,question,expected,excluded", [
    ("fr", "Quelles sont les entreprises privées les mieux financées au Québec ?", "Company Q", "Company O"),
    ("en", "Which private companies are best funded in Quebec?", "900 CAD", "Company O"),
    ("fr", "Qui investit dans l’intelligence artificielle au Canada ?", "Investor F", "Investor H"),
    ("en", "Who invests in artificial intelligence in Canada?", "Investor G", "Investor H"),
    ("fr", "Quelles entreprises ont bénéficié d’investissements gouvernementaux ?", "engagé", "Company Q"),
    ("en", "Which companies received government investments?", "committed", "Company Q"),
    ("fr", "Quelles entreprises préparent une introduction en bourse ?", "Dépôt F-1", "Company B"),
    ("en", "Which companies are preparing for an IPO?", "F-1 filing", "Company B"),
    ("fr", "Quels sont les investisseurs les plus actifs à Montréal ?", "Investor G", "900 CAD"),
    ("en", "Who are the most active investors in Montreal?", "Investor F", "900 CAD"),
    ("fr", "Quelles acquisitions ont été annoncées ce trimestre ?", "Achat A", "Achat B"),
    ("en", "Which acquisitions were announced this quarter?", "Purchase A", "Purchase B"),
    ("fr", "Compare les investissements privés du Québec et de l’Ontario.", "QC · 900 CAD", "1\u00a0400 CAD"),
    ("en", "Compare private investments in Quebec and Ontario.", "ON · 800 CAD", "1,400 CAD"),
    ("fr", "Qui a investi dans Company Q ?", "Investor G", "Investor H"),
])
@pytest.mark.asyncio
async def test_questions_are_local_and_sourced(market, question, expected, excluded, lang):
    context = AssistantContext(language=lang, surface="private_markets", route="/marches-prives")
    context.portfolio_scope.authorized = True
    req = UnifiedAssistantRequest(context=context, message=question, portfolio_consent=True,
                                  portfolio_positions=[{"symbol": "SHOP", "quantity": 2, "average_cost": 25}])
    response = await market.answer(req)
    assert response.intent == "private_markets"
    assert expected in response.answer and excluded not in response.answer
    assert not response.context.portfolio_scope.authorized
    assert response.evidence[0].sources[0].url == "https://example.org/evidence"
    assert response.synthesis_mode == "deterministic" and not response.synthesis_provider
    assert response.actions[0].href.startswith("/marches-prives?view=")
    assert response.actions[0].href == response.links[0].href


@pytest.mark.asyncio
async def test_legacy_route_and_guardrail(market):
    legacy = await assistant_service.answer(AssistantRequest(message="Qui investit en IA au Canada ?"))
    assert legacy.intent == "private_markets" and "Investor G" in legacy.answer
    guarded = await market.answer(UnifiedAssistantRequest(message="Dois-je acheter une action sur les marchés privés ?"))
    assert guarded.guardrail_triggered
    for question in ("Quelle est l’inflation au Québec ?", "Who invests in ETFs?", "Compare RY et TD", "Analyse mon portefeuille"):
        assert not pm_assistant.match_private(question)


def test_missing_ambiguous_or_unavailable_is_never_a_zero(market, monkeypatch, tmp_path):
    result = pm_assistant.report_private("Which companies received paid government grants?", "en")
    assert "No documented" in result["answer"] and "123 CAD" not in result["answer"]
    result = pm_assistant.report_private("Compare les investissements privés de l’Ontario", "fr")
    assert "Précisez" in result["answer"]
    monkeypatch.setattr(pm_index, "INDEX", tmp_path / "missing.sqlite")
    response = pm_assistant.report_private("Private markets", "en")
    assert "unavailable" in response["answer"] and not response["sources"]


@pytest.mark.parametrize("href", ["/marches-prives?view=deals&lang=fr&next=https://example.org",
                                  "/marches-prives?view=deals&lang=fr&city=%2F%2Fevil", "//marches-prives"])
def test_navigation_validation(href):
    with pytest.raises(ValidationError):
        NavigationAction(label="Private markets", href=href)
