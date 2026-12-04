from datetime import UTC, datetime, timedelta
import pytest
from app.services.bank_products import parse_eq, parse_tangerine_chequing, BankProductService

NOW = datetime.now(UTC)

def test_eq_base_rate_does_not_capture_bonus_or_script_values():
    rows = parse_eq('<script>Personal Account Base rate: 29%</script><p>Personal Account Base rate: 1.50% Bonus interest rate: 3.00%</p>', NOW)
    assert rows[0].annual_rate == 1.5
    assert rows[0].monthly_fee is None
    assert parse_eq('<p>Bonus interest rate: 3.00%</p>', NOW) == []
    assert parse_eq('<script>Personal Account Base rate: 1.50%</script>', NOW) == []

def test_chequing_fee_requires_named_product_and_published_fee_statement():
    assert parse_tangerine_chequing('Chequing Account With no monthly fees', NOW)[0].monthly_fee == 0
    assert parse_tangerine_chequing('Savings Account With no monthly fees', NOW) == []
    assert parse_tangerine_chequing('Chequing Account', NOW) == []

@pytest.mark.asyncio
async def test_bank_cache_marks_failed_source_stale_and_expires():
    service = BankProductService()
    service._offers['eq_savings'] = parse_eq('Personal Account Base rate: 1.50%', NOW)
    service._checked = {key: NOW for key in service._sources()}
    service._failed.add('eq_savings')
    result = await service.offers()
    assert result.offers[0].status == 'stale'
    service._offers['eq_savings'][0].fetched_at = NOW - timedelta(days=2)
    result = await service.offers()
    assert result.offers == []
    assert result.sources['eq_savings'] == 'unavailable'


def test_real_bank_route_returns_contract_and_preview_has_no_accounts(monkeypatch):
    from fastapi.testclient import TestClient
    from app.preview_shopping import app
    from app.services.bank_products import BankProductsResponse, bank_product_service

    async def offers():
        return BankProductsResponse(
            offers=parse_eq('Personal Account Base rate: 1.50%', NOW),
            sources={'eq_savings': 'current', 'tangerine_chequing': 'unavailable'},
        )

    monkeypatch.setattr(bank_product_service, 'offers', offers)
    with TestClient(app) as client:
        response = client.get('/api/v1/shopping/bank-products')
        assert response.status_code == 200
        payload = response.json()
        assert payload['offers'][0]['annual_rate'] == 1.5
        assert payload['offers'][0]['monthly_fee'] is None
        assert payload['sources']['eq_savings'] == 'current'
        assert client.get('/api/v1/account/me').status_code == 404
