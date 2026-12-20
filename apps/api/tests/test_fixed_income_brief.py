"""Shared English/French economic assistant answers, without external providers."""
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.assistant_context import NavigationAction, UnifiedAssistantRequest
from app.services import anatole_assistant_orchestrator as unified
from app.services import fixed_income_brief as brief
from app.services.assistant_synthesis import SynthesisOutcome
from app.services.canada_360_assistant import Canada360AssistantService, _history_for_prompt
from app.services.public_finance import FinanceService


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    service = FinanceService()
    service.next_attempt = float("inf")
    monkeypatch.setattr(brief, "finance_service", lambda: service)

    async def synthetic(bundle, question, fallback, *args, **kwargs):
        return SynthesisOutcome(fallback)

    monkeypatch.setattr(unified, "synthesize_from_evidence", synthetic)
    return service


async def both(question, lang="fr"):
    global_answer = await unified.AnatoleAssistantOrchestrator().answer(UnifiedAssistantRequest(
        message=question, context={"language": lang, "surface": "canada360", "route": "/canada"}))
    local = await Canada360AssistantService().answer(question=question, lang=lang, jurisdiction="CA")
    assert global_answer.intent == local.intent == "fixed_income"
    assert global_answer.actions == local.actions == local.history[-1].actions
    assert global_answer.answer == local.answer
    if brief.finance_topic(question) in {"risk", "mortgage"}:
        assert _history_for_prompt(local.history) == ""
    return global_answer


async def test_comparison_and_ranking_share_period_and_sources(offline):
    response = await both("Comment les finances du Québec se comparent-elles à celles de l’Ontario ?")
    assert all(key in response.answer for key in ("2025–26", "Québec", "Ontario", "15,96 %", "non consolidées"))
    assert response.actions[0].href == "/canada/observatoire?view=finance"
    assert len(response.evidence[0].sources) == 2
    ranking = await both("Quelle province possède la dette nette par habitant la plus élevée ?")
    facts = ranking.evidence[0].facts
    assert len(facts) == 10
    series = [s for s in offline.current.series if s.key == "net_debt_per_capita"
              and s.region not in ("CA", "YT", "NT", "NU")]
    assert facts[0].value == brief.Brief("finance", "fr").fmt(max(dict(s.observations)[2025] for s in series)) + " CAD/hab."
    growth = await both("Which provinces have the highest real GDP growth in 2024?", "en")
    assert "2024" in growth.answer and "Real GDP growth" in growth.answer
    assert growth.actions[0].href.endswith("view=compare")
    assert "Nunavut" not in growth.answer
    assert len(growth.evidence[0].facts) == 10


async def test_verified_maturities_do_not_claim_total_refinancing(monkeypatch):
    current = datetime.now(UTC).year

    async def registry():
        return {"as_of": f"{current}-01-01", "issues": [
            dict(issuer_level="provincial", jurisdiction="QC", currency=currency,
                 outstanding_amount=amount, maturity_year=current + year,
                 official_url="https://www.finances.gouv.qc.ca/", observed_at=f"{current}-01-01")
            for year, amount, currency in ((1, 1000, "CAD"), (4, 550, "CAD"), (2, 990, "USD"), (9, 800, "CAD"))
        ]}

    monkeypatch.setattr(brief.bond_registry, "get_registry", registry)
    response = await both("Combien le Québec devra-t-il refinancer au cours des prochaines années ?")
    assert "1\u202f550 CAD" in response.answer and "partielle" in response.answer
    assert len(response.evidence[0].facts) == 2
    assert response.actions[0].href.endswith("view=wall")


async def test_curve_corrects_inversion_premise_and_requires_same_close(monkeypatch):
    day = datetime(2025, 11, 7, tzinfo=UTC)
    points = [SimpleNamespace(tenor=term, observed_at=day, latest=rate)
              for term, rate in (("2Y", 3.2), ("10Y", 3.75))]

    async def curve():
        return SimpleNamespace(points=points, quality=SimpleNamespace(observed_at=day, freshness="delayed"))

    monkeypatch.setattr(brief.bank_of_canada_valet_service, "curve", curve)
    response = await both("Pourquoi la courbe des taux canadienne est-elle inversée ?")
    assert "normale" in response.answer and "55,00 pb" in response.answer
    points[1].latest = 2.75
    response = await both("Why is the yield curve inverted?", "en")
    assert "inverted" in response.answer and "-45.00 bp" in response.answer
    points[0].observed_at -= timedelta(days=2)
    response = await both("Pourquoi la courbe des taux est-elle inversée ?")
    assert "même jour" in response.answer and "45,00 pb" not in response.answer


async def test_private_scenarios_never_invoke_ai_or_guess_missing_inputs(monkeypatch):
    async def forbidden(*args, **kwargs):
        pytest.fail("Private scenario inputs must stay in the local calculator")

    monkeypatch.setattr(unified, "synthesize_from_evidence", forbidden)
    risk = await both("Quel serait l'effet d'une hausse de 100 points de base sur mes obligations ?")
    assert "-1,00 %" in risk.answer and "Par année" in risk.answer
    precise = await both("My bonds have a modified duration of 6.5. What if rates rise by 100 bp?", "en")
    assert "-6.50 %" in precise.answer
    incomplete = await both("Quelle serait la variation de mon paiement hypothécaire ?")
    assert "solde" in incomplete.answer and not incomplete.evidence[0].facts
    payment = await both("Variation d'une hypothèque de 300 000 CAD sur 25 ans à 4 % avec une hausse de 100 pb")
    assert "166,75 CAD" in payment.answer
    assert "1\u202f578,06" in payment.answer and "1\u202f744,81" in payment.answer
    assert payment.actions[0].href.endswith("view=renewal")


async def test_housing_uses_only_overlapping_months(monkeypatch):
    dates = [f"{2020 + i // 12}-{i % 12 + 1:02d}-01" for i in range(36)]
    source = {"date": dates[-1], "freshness": "delayed", "source": "Statistics Canada",
              "url": "https://www150.statcan.gc.ca/"}
    homes = [[d, 2000 - i] for i, d in enumerate(dates) if i != 2]

    async def rates(**kwargs):
        return {"Policy": dict(source, history=[[d, i / 10] for i, d in enumerate(dates)])}

    async def macro():
        return {"series": {"Housing": dict(source, history=homes)}}

    monkeypatch.setattr(brief.rates_series, "canadian", rates)
    monkeypatch.setattr(brief.economic_lab, "business_cycle", macro)
    question = "Quel est le lien historique entre les taux et les mises en chantier ?"
    response = await both(question)
    assert "n=35" in response.answer and "-1,000" in response.answer
    assert "causal" in response.answer
    del homes[20:]
    assert not (await both(question)).evidence[0].facts


@pytest.mark.parametrize("href", ["/canada/observatoire?view=finance&url=https://example.com",
                                  "/taux-obligations/marches?view=unknown",
                                  "//canada/observatoire?view=compare"])
def test_no_arbitrary_new_assistant_navigation(href):
    with pytest.raises(ValidationError):
        NavigationAction(label="Unsafe", href=href)


def test_skill_boundaries():
    assert brief.finance_topic("Canadian housing starts") is None
    assert brief.finance_topic("Puis-je obtenir une aide hypothécaire ?") is None
    assert brief.finance_topic("La dette de RY augmente-t-elle ?") is None
    assert brief.finance_topic("Quelle est la dette nette de RY ?") is None
    assert brief.finance_topic("Quel est le cours de l'action RY ?") is None


async def test_territorial_scope_tables_and_comparable_index():
    result = await both("Compare l’indice territorial du Yukon et du Nunavut en 2025.")
    assert "−1 … +1" in result.answer and "100" in result.answer and "| --- |" in result.answer
    assert result.actions[0].href.endswith("view=index&region=YT")
    assert {f.label for f in result.evidence[0].facts} == {"Yukon", "Territoires du Nord-Ouest", "Nunavut"}
    prices = await both("What was the cost of living in Iqaluit in 2025?", "en")
    assert "117,179 CAD/family" in prices.answer and "Capital city only" in prices.answer
    assert "Iqaluit" in prices.answer
    cpi = await both("Quelle est l’inflation au Nunavut en 2025 ?")
    assert "Iqaluit" in cpi.answer and "0,83 %" in cpi.answer
    gdp = await both("PIB réel par habitant au Yukon en 2025")
    assert "CAD 2017/hab." in gdp.answer


async def test_separate_official_schedule_survives_registry_failure(monkeypatch):
    async def failed():
        raise TimeoutError

    monkeypatch.setattr(brief.bond_registry, "get_registry", failed)
    result = await both("Combien le Manitoba devra-t-il refinancer en 2029 ?")
    assert "4\u202f122\u202f000\u202f000 CAD" in result.answer and "2026-03-31" in result.answer
    assert "mars" in result.answer and "▰" in result.answer
    assert result.evidence[0].sources[0].url.endswith("#page=133")


async def test_business_insolvencies_lag_calendar_months(monkeypatch):
    dates = [f"{2020 + i // 12}-{i % 12 + 1:02d}-01" for i in range(36)]
    source = {"date": dates[-1], "freshness": "delayed", "source": "OSB", "url": "https://open.canada.ca/"}

    async def rates(**kwargs):
        return {"Policy": dict(source, history=[[d, i] for i, d in enumerate(dates) if i != 4])}

    async def macro():
        return {"series": {"Insolvencies": dict(source, history=[[d, i] for i, d in enumerate(dates)])}}

    monkeypatch.setattr(brief.rates_series, "canadian", rates)
    monkeypatch.setattr(brief.economic_lab, "business_cycle", macro)
    result = await both("Taux et insolvabilités des entreprises avec un décalage de 3 mois")
    assert "n=32" in result.answer and "2020-04" in result.answer and "3 mois" in result.answer
    assert "2022-12 | 32,00 | 35" in result.answer


async def test_registry_exact_match_and_fund_rights(monkeypatch):
    from app.services import bond_fund_data

    async def register():
        return {"as_of": "2026-05-03", "issues": [
            dict(issuer="Canada", official_url="https://www.canada.ca/", cusip="135087N67", coupon_percent=2.0,
                 maturity_year=2030, currency="CAD", outstanding_amount=5500)]}

    async def funds():
        return {"funds": {"XBB": {"manager": "iShares", "source_url": "https://www.blackrock.com/",
                                  "metrics": {"ytm": {"status": "rights_required", "value": 9.9},
                                              "duration": {"status": "available", "value": 4.25, "unit": "yr",
                                                           "source_url": "https://www.blackrock.com/", "as_of": "2026-05-03"}}}}}

    monkeypatch.setattr(brief.bond_registry, "get_registry", register)
    monkeypatch.setattr(bond_fund_data, "verified_data", funds)
    answer = await both("What is the bond coupon for CUSIP 135087N67?", "en")
    assert "5,500 CAD" in answer.answer and "2.000 %" in answer.answer and "market yield" in answer.answer
    assert not (await both("What is the bond coupon for CUSIP 135087N6?", "en")).evidence[0].facts
    result = await both("Quelle est la durée modifiée et le rendement à échéance de XBB ?")
    assert "9,9" not in result.answer and "4,25" in result.answer and "non confirmée" in result.answer
    assert result.actions[0].href.endswith("view=funds")
