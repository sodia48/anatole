"""The PR preview exposes rates without mounting account or admin routes."""

from fastapi.testclient import TestClient

from app.preview_shopping import app
from app.services.mortgage_offers import MortgageOffersResponse, mortgage_offer_service


def test_preview_route_is_available_without_account_database(monkeypatch) -> None:
    async def offers() -> MortgageOffersResponse:
        return MortgageOffersResponse(
            offers=[], sources={"rbc": "unavailable", "desjardins": "unavailable"}
        )

    monkeypatch.setattr(mortgage_offer_service, "offers", offers)
    with TestClient(app) as client:
        response = client.get("/api/v1/shopping/mortgages")
        assert response.status_code == 200
        assert response.json() == {
            "offers": [],
            "source_details": {},
            "sources": {"rbc": "unavailable", "desjardins": "unavailable"},
        }
        assert client.get("/api/v1/account/me").status_code == 404
        assert client.get("/api/v1/admin/institutions").status_code == 404
