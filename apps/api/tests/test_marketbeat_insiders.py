from __future__ import annotations

from datetime import date

import pytest

from app.services.insiders import (
    MarketBeatInsiderService,
    ProviderTickerResult,
    SEDI_URL,
    parse_marketbeat_insider_html,
)


MARKETBEAT_HTML = """
<html>
  <body>
    <h2>Suncor Energy (TSE:SU) Insider Buying and Selling Activity</h2>
    <table>
      <thead>
        <tr>
          <th>Transaction Date</th>
          <th>Insider</th>
          <th>Buy/Sell</th>
          <th>Number of Shares</th>
          <th>Average Share Price</th>
          <th>Total Transaction</th>
          <th>Details</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>9/8/2026</td>
          <td>Adam Husain Albeldawi<br/>Insider</td>
          <td>Sell</td>
          <td>1,173</td>
          <td>C$95.01</td>
          <td>C$111,446.73</td>
          <td></td>
        </tr>
        <tr>
          <td>8/1/2026</td>
          <td>Example Director<br/>Director</td>
          <td>Buy</td>
          <td>500</td>
          <td>C$90.00</td>
          <td>C$45,000.00</td>
          <td></td>
        </tr>
      </tbody>
    </table>
  </body>
</html>
"""


def test_marketbeat_parser_keeps_explicit_cad_and_sedi_verification() -> None:
    trades = parse_marketbeat_insider_html(
        MARKETBEAT_HTML,
        ticker="SU",
        company="Suncor Energy",
        source_url="https://www.marketbeat.com/stocks/TSE/SU/insider-trades/",
    )

    assert len(trades) == 2
    sell = trades[0]
    assert sell.trade_date == date(2026, 9, 8)
    assert sell.insider_name == "Adam Husain Albeldawi"
    assert sell.role == "Insider"
    assert sell.transaction_type == "sell"
    assert sell.shares == 1173
    assert sell.price == pytest.approx(95.01)
    assert sell.value == pytest.approx(111446.73)
    assert sell.price_currency == "CAD"
    assert sell.value_currency == "CAD"
    assert sell.currency_source == "source"
    assert sell.source_name == "MarketBeat public"
    assert sell.official_source is False
    assert sell.regulatory_source_name == "SEDI"
    assert sell.official_verification_url == SEDI_URL


@pytest.mark.asyncio
async def test_canada_snapshot_exposes_only_marketbeat_and_sedi(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = MarketBeatInsiderService()
    trade = parse_marketbeat_insider_html(
        MARKETBEAT_HTML,
        ticker="SU",
        company="Suncor Energy",
    )[0].model_copy(update={"trade_date": date.today()})

    async def fake_marketbeat(
        ticker: str,
        company: str,
        *,
        days: int,
        force_refresh: bool,
    ) -> ProviderTickerResult:
        del ticker, company, days, force_refresh
        return ProviderTickerResult(
            trades=[trade],
            succeeded=True,
            detail="fixture",
        )

    async def keep_prices(trades):
        return trades

    monkeypatch.setattr(service, "marketbeat_ticker", fake_marketbeat)
    monkeypatch.setattr(
        "app.services.insiders.validate_canadian_trade_prices",
        keep_prices,
    )

    snapshot = await service.snapshot(
        market="canada",
        ticker="SU",
        days=180,
        scan_limit=1,
        result_limit=20,
    )

    assert snapshot.trades
    assert [source.source for source in snapshot.sources] == [
        "MarketBeat public",
        "SEDI — registre officiel",
    ]
    assert all("Finnhub" not in source.source for source in snapshot.sources)
    assert all("Yahoo" not in source.source for source in snapshot.sources)


@pytest.mark.asyncio
async def test_us_snapshot_still_delegates_to_sec(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = MarketBeatInsiderService()

    async def fake_us_radar(*, days: int, limit: int):
        del days, limit
        return [], 3

    monkeypatch.setattr(service, "us_radar", fake_us_radar)

    snapshot = await service.snapshot(
        market="us",
        ticker=None,
        days=180,
        scan_limit=3,
        result_limit=20,
    )

    assert snapshot.market == "États-Unis"
    assert snapshot.sources[0].source == "SEC EDGAR"


@pytest.mark.asyncio
async def test_blocked_page_falls_back_per_symbol_and_respects_window(monkeypatch):
    import httpx
    from datetime import timedelta
    from app.services import insiders

    service = MarketBeatInsiderService()
    calls = []
    ref = parse_marketbeat_insider_html(MARKETBEAT_HTML, ticker="SU", company="Suncor")[0]

    async def denied(client, url, **kwargs):
        calls.append(url)
        return httpx.Response(403, request=httpx.Request("GET", url))

    async def secondary(ticker, company, **kwargs):
        trades = [ref.model_copy(update={
            "id": str(age), "trade_date": date.today() - timedelta(days=age),
            "source_name": "Yahoo Finance — source secondaire",
        }) for age in (1, 31, -1)]
        return ProviderTickerResult(trades=trades, succeeded=True)

    async def no_history(rows):
        raise TimeoutError

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client(trust_env=False, **kwargs))
    monkeypatch.setattr(client, "get", denied)
    monkeypatch.setattr(service, "yahoo_ticker", secondary)
    monkeypatch.setattr(insiders, "validate_canadian_trade_prices", no_history)
    for days, expected in [(30, 1), (180, 2)]:
        snapshot = await service.snapshot(market="canada", ticker="SU.TO",
                                          days=days, scan_limit=1, result_limit=10)
        assert snapshot.summary.sells == expected
        assert snapshot.sources[0].status == "unavailable"
        assert snapshot.sources[1].count == expected
        assert snapshot.sources[1].source == "Yahoo Finance"
        assert all(not t.official_source and t.official_verification_url == SEDI_URL
                   for t in snapshot.trades)
    assert len(calls) == 1 and "marketbeat.com" in calls[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("success", [True, False])
async def test_empty_secondary_and_unavailable_are_different(monkeypatch, success):
    service = MarketBeatInsiderService()

    async def unavailable(*args, **kwargs):
        return ProviderTickerResult(trades=[], succeeded=False)

    async def secondary(*args, **kwargs):
        return ProviderTickerResult(trades=[], succeeded=success)

    monkeypatch.setattr(service, "marketbeat_ticker", unavailable)
    monkeypatch.setattr(service, "yahoo_ticker", secondary)
    snapshot = await service.snapshot(market="canada", ticker="SHOP", days=30,
                                      scan_limit=1, result_limit=10)
    assert snapshot.sources[1].status == ("available" if success else "unavailable")
    assert ("indisponibles" in snapshot.message) is not success


def test_yahoo_issuer_repurchase_is_not_an_insider_buy():
    import pandas as pd
    from app.services.insiders import parse_yahoo_insider_frame

    row = {"Start Date": "2026-10-01", "Insider": "Company", "Shares": 12}
    frame = pd.DataFrame([
        {**row, "Position": "Issuer", "Text": "Purchase"},
        {**row, "Position": "", "Text": "Redemption, retraction, cancelation, repurchase"},
        {**row, "Position": "Director of Issuer", "Insider": "Officer", "Text": "Purchase"},
    ])
    trades = parse_yahoo_insider_frame(frame, ticker="SU", company="Company")
    assert [t.insider_name for t in trades] == ["Officer"]


def test_no_net_amount_for_incompatible_or_incomplete_currency():
    from app.services.insiders import summarize_trades
    sell, buy = parse_marketbeat_insider_html(MARKETBEAT_HTML, ticker="SU", company="Suncor")
    assert summarize_trades([sell, buy]).net_value == pytest.approx(45000 - 111446.73)
    for extra in ({"value_currency": "USD"}, {"value_currency": None}, {"value": None}):
        assert summarize_trades([sell, buy.model_copy(update=extra)]).net_value is None

def test_yahoo_distinct_fills_gifts_and_blank_holdings():
    import pandas as pd
    from app.services.insiders import deduplicate_trades, parse_yahoo_insider_frame, summarize_trades

    base = {"Start Date": "2026-12-01", "Insider": "Officer", "Shares": 100,
            "Text": "Disposition in the public market", "Currency": pd.NA}
    rows = pd.DataFrame([
        {**base, "Value": 10200}, {**base, "Value": 10100}, {**base, "Value": 10200},
        {**base, "Text": "Disposition by gift", "Value": 0},
        {**base, "Text": pd.NA}, {**base, "Insider": pd.NA},
    ])
    trades = deduplicate_trades(parse_yahoo_insider_frame(rows, ticker="NA", company="Bank"))
    assert len(trades) == 3
    assert sorted(t.price for t in trades if t.transaction_type == "sell") == [101, 102]
    assert trades[-1].transaction_label == "Don"
    assert all(t.value_currency is None for t in trades)
    assert summarize_trades(trades).sells == 2
    assert summarize_trades(trades).net_value is None


@pytest.mark.asyncio
async def test_180_calendar_days_including_today(monkeypatch):
    from datetime import timedelta
    from app.services import insiders

    service = MarketBeatInsiderService()
    ref = parse_marketbeat_insider_html(MARKETBEAT_HTML, ticker="SU", company="Suncor")[0]

    async def rows(*args, **kwargs):
        return ProviderTickerResult(trades=[
            ref.model_copy(update={"id": str(age), "trade_date": date.today()-timedelta(days=age)})
            for age in (180, 179, 0, -1)
        ], succeeded=True)

    async def unchanged(trades):
        return trades

    monkeypatch.setattr(service, "marketbeat_ticker", rows)
    monkeypatch.setattr(insiders, "validate_canadian_trade_prices", unchanged)
    snapshot = await service.snapshot(market="canada", ticker="SU", days=180, scan_limit=1, result_limit=100)
    assert [row.id for row in snapshot.trades] == ["0", "179"]

def test_yahoo_price_tolerance_is_not_evidence_of_currency():
    from datetime import datetime, UTC
    from app.schemas.stocks import Candle
    from app.services.insiders import validate_trade_price, summarize_trades

    trade = parse_marketbeat_insider_html(MARKETBEAT_HTML, ticker="SU", company="Suncor")[0]
    trade = trade.model_copy(update={
        "source_name": "Yahoo Finance — source secondaire", "price_currency": None,
        "currency_source": "unknown", "value_currency": None, "price": 102,
    })
    candle = Candle(time=int(datetime(2026, 9, 8, tzinfo=UTC).timestamp()),
                    low=99, high=100, open=100, close=100, volume=200)
    validated = validate_trade_price(trade, {"SU.TO": [candle]})
    assert validated.price_validation == "plausible"
    assert validated.price_currency is None and validated.value_currency is None
    assert summarize_trades([validated]).net_value is None
    exact = validate_trade_price(trade.model_copy(update={"price": 100}), {"SU.TO": [candle]})
    assert exact.price_currency == "CAD"
    assert exact.currency_source == "inferred"
    assert summarize_trades([exact]).net_value is None
