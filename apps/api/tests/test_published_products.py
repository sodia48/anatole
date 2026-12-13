from datetime import UTC, datetime
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
import pytest

from app.preview_shopping import app
from app.services.published_products import (
    PublishedProductsResponse, parse_eq_gics, parse_simplii_line, parse_simplii_loan,
    parse_tangerine_card, parse_td_card, published_product_services,
)

NOW = datetime.now(UTC)
TANGERINE = '<h1>Money-Back Credit Card</h1><p>$0 Annual Fee 20.95% Purchase Interest Rate 22.95% Cash Advance Interest Rate</p>'
TD = '<h1>TD Cash Back Visa* Card</h1><p>Annual Fee $0 Interest: Purchases 21.99% Interest: Cash Advances 22.99%</p>'
GICS = '<p>Most popular GIC terms (1 to 5 years) Non-registered Term Rate 1 1 Year 3.70% 15 Month 3.80% 2 Year 4.05% 3 Year 4.00% 4 Year 4.10% 5 Year 4.15% Most popular GIC terms (1 to 5 years) Registered GICs TFSA Term Rate 1 1 Year 9.99% EQ Bank GICs are non-redeemable</p>'


@pytest.mark.parametrize('parser,html,expected', [(parse_tangerine_card, TANGERINE, 20.95), (parse_td_card, TD, 21.99)])
def test_card_price_requires_exact_heading_and_complete_unique_tuple(parser, html, expected):
    product = parser(html + '<p>Welcome bonus 10% Penalty APR 29.95%</p>', NOW)[0]
    assert product.annual_rate == expected
    assert product.annual_fee == 0
    assert parser(html.replace('h1', 'nav'), NOW) == []
    assert parser('<script>' + html + '</script>', NOW) == []
    assert parser(html.replace(str(expected), 'N/A'), NOW) == []
    assert parser(html + html.replace(str(expected), '25.99'), NOW) == []


def test_gics_are_non_registered_same_term_named_rows_only():
    rows = parse_eq_gics(GICS, NOW)
    assert [(p.term_months, p.annual_rate) for p in rows] == [(12, 3.7), (24, 4.05), (36, 4), (48, 4.1), (60, 4.15)]
    assert parse_eq_gics(GICS.replace('Non-registered', 'Other'), NOW) == []
    assert parse_eq_gics(GICS.replace('EQ Bank GICs are non-redeemable', ''), NOW) == []
    assert all(p.annual_fee is None for p in rows)


def test_quote_products_never_treat_prime_or_examples_as_personal_rates():
    line = parse_simplii_line('<h1>Personal Line of Credit</h1> personal line of credit rate is based on prime plus a percentage determined at the time of credit approval <p>Example 7.5%</p>', NOW)[0]
    loan = parse_simplii_loan('Fixed Rate Loans Your rate will depend on your credit position Example 8.5%', NOW)[0]
    for product in (line, loan):
        assert product.pricing == 'quote'
        assert product.annual_rate is None
        assert product.annual_fee is None
        assert product.excluded_provinces == ['QC']
        assert product.eligibility_source_url == 'https://www.simplii.com/en/faq.html'
    assert parse_simplii_loan('Some unrelated rate 5%', NOW) == []


@pytest.mark.parametrize('category', ['credit_card', 'gic', 'credit_line', 'personal_loan'])
def test_real_routes_and_category_allowlist(category, monkeypatch):
    service = published_product_services[category]
    payload = PublishedProductsResponse(offers=[], sources={key: 'unavailable' for key in service._sources()})
    monkeypatch.setattr(service, 'offers', AsyncMock(return_value=payload))
    with TestClient(app) as client:
        response = client.get(f'/api/v1/shopping/products/{category}')
        assert response.status_code == 200
        assert response.json() == payload.model_dump(mode='json')
        assert client.get('/api/v1/shopping/products/arbitrary').status_code == 422
        assert client.get('/api/v1/account/me').status_code == 404
