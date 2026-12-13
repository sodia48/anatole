from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_shopping_context_uses_selected_category_without_profile() -> None:
    response = client.post("/api/v1/workspace/assistant", json={
        "message": "Quels critères regarder ici ?",
        "advisor_context": {"space": "shop", "shopping_category": "credit_card"},
    })
    assert response.status_code == 200
    payload = response.json()
    assert payload["intent"] == "shopping"
    assert "cartes de crédit" in payload["answer"]
    assert "N/D" in payload["answer"]


def test_project_context_keeps_advisor_route_and_guardrail() -> None:
    response = client.post("/api/v1/workspace/assistant", json={
        "message": "Que dois-je regarder ici ?",
        "advisor_context": {"space": "projects", "scenario_kind": "home"},
    })
    assert response.status_code == 200
    assert response.json()["intent"] == "advisor"
    assert "projet immobilier" in response.json()["answer"]
    assert "Commence par trois choses" not in response.json()["answer"]
    forbidden = client.post("/api/v1/workspace/assistant", json={
        "message": "Quelle action acheter ?",
        "advisor_context": {"space": "shop", "shopping_category": "credit_card"},
    })
    assert forbidden.status_code == 200
    assert forbidden.json()["guardrail_triggered"] is True
