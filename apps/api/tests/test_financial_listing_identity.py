from unittest.mock import AsyncMock

import pytest

from app.services import official_financials as official
from app.services.fundamentals import FundamentalsService
from app.services.sec_edgar import SECEdgarFinancialsProvider


@pytest.mark.asyncio
async def test_canadian_symbol_alone_never_identifies_a_us_issuer(monkeypatch):
    provider = SECEdgarFinancialsProvider()
    facts = AsyncMock()
    monkeypatch.setattr(provider, "_company_facts", facts)
    monkeypatch.setattr(provider, "_ticker_map", AsyncMock(return_value={
        "NA": ("0001872302", "Nano Labs Ltd"),
        "AC": ("0000000001", "Unrelated issuer"),
        "T": ("0000000002", "AT&T Inc."),
        "TU": ("0000000003", "TELUS CORP"),
        "RY": ("0000000004", "ROYAL BANK OF CANADA /CAN/"),
    }))

    assert await provider.get_financials("NA.TO", "National Bank of Canada") is None
    assert await provider.resolve_cik("NA", "National Bank of Canada") is None
    assert await provider.resolve_cik("AC.TO", "Air Canada") is None
    assert await provider.resolve_cik("NA.TO") is None
    assert await provider.resolve_cik("NA.TO", "NA") is None
    assert await provider.resolve_cik("NA.V", "National Bank of Canada") is None
    assert await provider.resolve_cik("T.TO", "Another Company") is None
    facts.assert_not_awaited()

    assert await provider.resolve_cik("US:NA") == ("0001872302", "Nano Labs Ltd")
    assert await provider.resolve_cik("US:T") == ("0000000002", "AT&T Inc.")
    assert await provider.resolve_cik("T.TO", "TELUS Corporation") == ("0000000003", "TELUS CORP")
    assert await provider.resolve_cik("RY.TO", "Royal Bank of Canada") == (
        "0000000004", "ROYAL BANK OF CANADA /CAN/"
    )


@pytest.mark.asyncio
async def test_same_symbol_enrichment_does_not_cross_exchanges(monkeypatch):
    service = official.OfficialFinancialsService()
    provider = SECEdgarFinancialsProvider()
    facts = AsyncMock(return_value={"facts": {}})
    constituent = official.CompositeConstituent("NA", "National Bank of Canada", "Financials")
    lookup = AsyncMock(return_value=constituent)
    statements = AsyncMock(return_value=None)
    issuer = AsyncMock(return_value=None)
    monkeypatch.setattr(provider, "_company_facts", facts)
    monkeypatch.setattr(provider, "_ticker_map", AsyncMock(return_value={"NA": ("0001872302", "Nano Labs Ltd")}))
    monkeypatch.setattr(official, "sec_edgar_financials_provider", provider)
    monkeypatch.setattr(official.tsx_composite_universe_service, "find", lookup)
    monkeypatch.setattr(official.yahoo_statements_service, "get_financials", statements)
    monkeypatch.setattr(official.issuer_financial_documents_service, "get_financials", issuer)
    monkeypatch.setattr(service.local, "get", lambda _: ([], []))

    source = FundamentalsService()
    bank = await service.enrich(source._unavailable("NA", "NA.TO", "offline"))
    assert bank.official_coverage.is_tsx_composite
    assert bank.name == "National Bank of Canada"
    assert bank.official_coverage.sec_cik is None
    facts.assert_not_awaited()

    other = await service.enrich(source._unavailable("US:NA", "NA", "offline"))
    assert not other.official_coverage.is_tsx_composite
    lookup.assert_awaited_once_with("NA")
    facts.assert_awaited_once_with("0001872302")
    for backend in (statements, issuer):
        assert [call.args[0] for call in backend.await_args_list] == ["NA", "US:NA"]
