import asyncio
from datetime import UTC, datetime, timedelta
from math import cos, sin, sqrt
from statistics import correlation, covariance, mean, stdev
from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.schemas.stocks import Candle, Quote
from app.schemas.workspace import PortfolioAnalyzeRequest, PortfolioSnapshot
from app.services.currency_conversion import currency_conversion_service
from app.services.equity_sessions import EASTERN, equity_window
from app.services.market_data import NativeBars, market_data_service
from app.services.portfolio import PortfolioService
from app.services.portfolio_risk_lab import risk_sample
from app.services.portfolio_symbols import distinguish_listings


NOW = datetime(2026, 12, 19, 19, tzinfo=UTC)
TICKERS = {"NA": "NA.TO", "US:NA": "NA"}


def bars(ticker, count=245, phase=0, now=NOW, constant=False, *, days=None):
    fx = ticker == "CAD=X"
    ca = ticker.endswith(".TO")
    if days is None:
        # Include synthetic weekday bars even on holidays to test the admission filter.
        days = [now - timedelta(days=i) for i in range(1, 367)]
        days = [d for d in days if d.weekday() < 5][:count][::-1]
    data = []
    for i, day in enumerate(days):
        value = 1.35 if fx else 100
        if not constant:
            value *= 1 + .00032*i + .018*sin(i*.71+phase) + .012*cos(i*.33-phase)
        data.append(Candle(time=int(day.timestamp()), open=value, high=value, low=value,
                           close=value, volume=500))
    return NativeBars(data, {
        "symbol": ticker, "currency": "CAD" if ca or fx else "USD",
        "dataGranularity": "1d", "instrumentType": "CURRENCY" if fx else "EQUITY",
        "exchangeName": "CCY" if fx else "TOR" if ca else "NMS",
        "exchangeTimezoneName": "Europe/London" if fx else "America/Toronto" if ca else "America/New_York",
    })


def request(base="CAD", extra=None):
    req = PortfolioAnalyzeRequest(positions=[
        dict(symbol="NA", quantity=10, average_cost=15),
        dict(symbol="NA", quantity=3, average_cost=0, market="US"),
        *(extra or []),
    ], base_currency=base)
    return req.model_copy(update={"positions": distinguish_listings(req.positions)})


def calculate(book, fx, **kwargs):
    return risk_sample(request(), TICKERS, book, fx, now=NOW, **kwargs)


@pytest.mark.parametrize("base", ["CAD", "USD"])
def test_covariance_weights_and_dated_exchange_in_both_directions(base):
    ca, us, fx = bars("NA.TO"), bars("NA", phase=2), bars("CAD=X", phase=3)
    s = risk_sample(request(base), TICKERS, {"NA.TO": ca, "NA": us}, {"CAD=X": fx}, now=NOW)
    # Independent joint closure oracle for this fixture, Jan 12 to Dec 18, 2026.
    closed = {"01-19", "02-16", "04-03", "05-18", "05-25", "06-19", "07-01",
              "07-03", "08-03", "09-07", "10-12", "11-26"}
    dates = [datetime.fromtimestamp(c.time, EASTERN).date().isoformat() for c in ca]
    assert len(dates) - 1 == 244 and (dates[0], dates[-1]) == ("2026-01-12", "2026-12-18")
    eligible = [i for i in range(1, len(dates))
                if dates[i-1][5:] not in closed and dates[i][5:] not in closed]
    assert s.reason is None and s.observations == len(eligible) == 220 and s.fx
    a = [c.close/(f.close if base=="USD" else 1) for c,f in zip(ca,fx)]
    b = [u.close*(f.close if base=="CAD" else 1) for u,f in zip(us,fx)]
    capital = a[-1]*10+b[-1]*3
    w = a[-1]*10 / capital
    assert s.capital == pytest.approx(capital)
    assert [e.ticker for e in s.exposures] == ["NA.TO", "NA"]
    assert [e.weight for e in s.exposures] == pytest.approx([w,1-w])
    x,y = [[p[i]/p[i-1]-1 for i in eligible] for p in [a,b]]
    assert s.daily_mean == pytest.approx(w*mean(x)+(1-w)*mean(y))
    variance = (w*stdev(x))**2+((1-w)*stdev(y))**2+2*w*(1-w)*covariance(x,y)
    assert s.daily_sigma == pytest.approx(sqrt(variance))
    returns = [w*i + (1-w)*j for i,j in zip(x,y,strict=True)]
    for exposure, series in zip(s.exposures, (x,y), strict=True):
        cov = exposure.variance_share * variance / exposure.weight
        assert cov == pytest.approx(covariance(series, returns))
        assert cov/(exposure.daily_sigma*s.daily_sigma) == pytest.approx(correlation(series, returns))
    assert sum(e.variance_share for e in s.exposures) == pytest.approx(1)
    assert s.exposures[0].variance_share == pytest.approx(
        (w*w*stdev(x)**2+w*(1-w)*covariance(x,y))/variance)


def test_only_matching_endpoints_today_never_used():
    book = {"NA.TO": bars("NA.TO"), "NA": bars("NA")}
    fx = {"CAD=X": bars("CAD=X")}
    del fx["CAD=X"][50]
    # A missing FX weekday removes both adjacent returns, beyond the 24 holiday exclusions.
    assert calculate(book,fx).observations == 218
    fx["CAD=X"].pop()
    assert calculate(book,fx).reason == "fx"
    book["NA"].pop()
    assert calculate(book,{"CAD=X": bars("CAD=X")}).reason == "dates"
    monday = datetime(2026,12,21,16,tzinfo=UTC)
    now = monday+timedelta(days=1)
    s = risk_sample(request(),TICKERS,{k:bars(k,now=now) for k in TICKERS.values()},
                    {"CAD=X":bars("CAD=X",now=now)},now=monday)
    assert s.end == "2026-12-18"


@pytest.mark.parametrize("field,value", [
    ("symbol","NA.TO"), ("currency",None), ("currency","GBp"), ("currency","CAD"),
    ("exchangeName","TOR"), ("instrumentType","OPTION"), ("dataGranularity","1wk"),
])
def test_unverified_history_fail_closed(field,value):
    book = {k:bars(k) for k in TICKERS.values()}
    book["NA"].meta[field]=value
    s = calculate(book,{"CAD=X": bars("CAD=X")})
    assert s.reason=="history" and s.covered==1 and s.capital is None and s.daily_mean is None


def test_no_fabricated_zero_contribution_or_fx():
    book = {k:bars(k,constant=True) for k in TICKERS.values()}
    assert calculate(book,{}).reason=="fx"
    fx = {"CAD=X":bars("CAD=X",constant=True)}
    s = calculate(book,fx)
    assert s.daily_mean==s.daily_sigma==0 and s.exposures[0].variance_share is None
    assert calculate(book,fx,demo=True).reason=="demo"
    fx["CAD=X"].meta["symbol"]="CADUSD=X"
    assert calculate(book,fx).reason=="fx"
    book["NA"][5].close=0
    assert calculate(book,fx).reason=="history"


@pytest.mark.parametrize("extra",[
    dict(symbol="CASH",statement=dict(kind="cash",currency="CAD")),
    dict(symbol="CA10",statement=dict(kind="bond",currency="CAD")),
])
def test_exclusions_are_not_a_complete_book(extra):
    r=request(extra=[dict(**extra,quantity=2,average_cost=0)])
    assert risk_sample(r,TICKERS,{},{}).reason=="scope"


def test_observations_and_age_gate():
    for count, accepted, reason in [(60,55,"short"), (61,56,"short"), (64,59,"short"), (65,60,None)]:
        book={k:bars(k,count) for k in TICKERS.values()}
        sample = calculate(book, {"CAD=X":bars("CAD=X")})
        assert sample.observations == accepted and sample.reason == reason
    old={k:bars(k,now=NOW-timedelta(days=10)) for k in TICKERS.values()}
    assert calculate(old,{"CAD=X":bars("CAD=X")}).reason=="dates"


def service_clock(monkeypatch):
    # Pin both consumers of datetime.now(), including calls from TestClient's thread.
    from app.services import portfolio, portfolio_risk_lab

    instant = datetime(2026, 12, 30, 0, 24, tzinfo=UTC)  # Dec 29, 19:24 in Toronto

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.astimezone().replace(tzinfo=None)

    monkeypatch.setattr(portfolio, "datetime", Clock)
    monkeypatch.setattr(portfolio_risk_lab, "datetime", Clock)
    return instant


def tsx_closes(now, count=245):
    # Noon is inside both regular and early sessions. Exclude today's bars even after close.
    noon = now.astimezone(EASTERN).replace(hour=12, minute=0, second=0, microsecond=0)
    dates = []
    for offset in range(1, 367):
        state, _, close = equity_window("TSX", noon - timedelta(days=offset))
        if state == "open":
            dates.append(close)
            if len(dates) == count:
                return dates[::-1]
    raise AssertionError("Not enough reviewed TSX sessions for the fixture")


@pytest.mark.parametrize("stamp,end,reason", [
    ("2026-07-14T23:59:59Z", "2026-07-13", None),  # Friday to Monday
    ("2026-07-15T00:00:00Z", "2026-07-13", None),
    ("2026-07-15T04:00:00Z", "2026-07-14", None),  # Toronto midnight, EDT
    ("2026-12-29T23:59:59Z", "2026-12-24", None),
    ("2026-12-30T00:24:00Z", "2026-12-24", None),
    ("2026-12-30T04:59:59Z", "2026-12-24", None),
    ("2026-12-30T05:00:00Z", "2026-12-29", "dates"),  # EST, no bridge over closures
    ("2026-12-31T05:00:00Z", "2026-12-30", None),
])
def test_closed_sessions_across_midnights(stamp, end, reason):
    now = datetime.fromisoformat(stamp)
    days = tsx_closes(now, 90)
    if now.month == 12:
        assert [d.day for d in days if d.month == 12 and d.day in (25, 28)] == []
        assert next(d.hour for d in days if (d.month, d.day) == (12, 24)) == 13
    req = PortfolioAnalyzeRequest(positions=[dict(symbol="RY", quantity=1, average_cost=100)])
    sample = risk_sample(req, {"RY": "RY.TO"}, {"RY.TO": bars("RY.TO", days=days)}, {}, now=now)
    assert sample.end == end and sample.reason == reason
    assert sample.observations >= 60
    assert (sample.daily_sigma is None) == (reason is not None)


def exercise(monkeypatch):
    monkeypatch.setattr(settings,"market_data_provider","yahoo")
    now = service_clock(monkeypatch)
    days = tsx_closes(now)
    stocks=["RY","TD","XIC"]
    positions=[dict(symbol=k,quantity=q,average_cost=0) for k,q in zip(stocks,[12,18,25])]
    req=PortfolioAnalyzeRequest(positions=positions)
    data={k:bars(k,phase=i*.7,days=days) for i,k in enumerate(
        ["RY.TO","TD.TO","XIC.TO","^GSPTSE","CAD=X","CL=F"])}
    quotes=[Quote(ticker=k+".TO",symbol=k,name=k,exchange="TSX",currency="CAD",price=105,
                  previous_close=104,change=1,change_percent=.96,day_high=106,day_low=103,
                  volume=100,timestamp=now,source="synthetic",delayed=True) for k in stocks]
    svc=PortfolioService()
    calls=[]
    async def history(tickers,**opts):
        calls.append(sorted(tickers))
        assert opts["exact_symbols"] and opts["interval"]=="1d"
        return {k:data[k] for k in tickers}
    monkeypatch.setattr(market_data_service,"get_history_many_strict",history)
    monkeypatch.setattr(market_data_service,"get_quotes",AsyncMock(return_value=quotes))
    monkeypatch.setattr(svc,"_canada_10y_driver",AsyncMock(return_value=([],True)))
    monkeypatch.setattr(currency_conversion_service,"rate_to_cad",AsyncMock(return_value=1))
    async def native(symbol,ccy,batch):
        return batch
    monkeypatch.setattr(currency_conversion_service,"candles_to_cad",native)

    async def run():
        fast=await svc.analyze(req,fast=True)
        assert not calls and fast.risk_sample is None
        full=await svc.analyze(req)
        again=await svc.analyze(req)
        assert len(calls)==2 and again.risk_sample==full.risk_sample
        assert market_data_service.get_quotes.await_count==3
        return fast,full
    fast,full=asyncio.run(run())
    assert full.risk_sample.reason is None and full.risk_sample.expected==3
    assert full.risk_sample.end and not full.risk_sample.fx
    assert full.risk_sample.end == "2026-12-24"
    assert PortfolioSnapshot.model_validate(full.model_dump(exclude={"risk_sample"})).risk_sample is None
    return dict(positions=positions,fast=fast.model_dump(mode="json"),full=full.model_dump(mode="json"))


def test_actual_service_fast_full_cache_and_legacy(monkeypatch):
    exercise(monkeypatch)


def test_exact_yahoo_parser_preserves_currency_without_inventing_it(monkeypatch):
    monkeypatch.setattr(settings,"market_data_provider","yahoo")
    raw = bars("NA.TO")
    async def chart(ticker,*args,**kwargs):
        assert kwargs.get("normalize_symbol") is False
        return dict(meta=raw.meta,timestamp=[c.time for c in raw],
                    indicators={"quote":[{k:[getattr(c,k) for c in raw]
                                          for k in ("open","high","low","close","volume")}]})
    monkeypatch.setattr(market_data_service.yahoo,"chart",chart)
    async def load():
        return (await market_data_service.get_history_many_strict(
            ["NA.TO"],range_="1y", interval="1d",exact_symbols=True))["NA.TO"]
    series=asyncio.run(load())
    assert series == raw and series.meta["currency"]=="CAD"
    del raw.meta["currency"]
    series=asyncio.run(load())
    assert series == raw and series.meta["currency"] is None
    assert calculate({"NA.TO":series,"NA":bars("NA")},{"CAD=X":bars("CAD=X")}).reason=="history"


def test_closed_portfolio_http_contract(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.routes import workspace

    supplied=exercise(monkeypatch)
    app=FastAPI()
    app.include_router(workspace.router)
    async def provide(req,fast=False):
        assert len(req.positions)==3
        return supplied["fast" if fast else "full"]
    monkeypatch.setattr(workspace.portfolio_service,"analyze",provide)
    path=next(r.path for r in workspace.router.routes if r.endpoint is workspace.portfolio)
    with TestClient(app) as client:
        payload={"positions":supplied["positions"]}
        fast=client.post(path+"?fast=true", json=payload)
        full=client.post(path, json=payload)
    assert fast.status_code==full.status_code==200
    assert fast.json()["risk_sample"] is None
    assert full.json()["risk_sample"]==supplied["full"]["risk_sample"]


def test_explicit_market_conflict_rejected_before_analysis():
    with pytest.raises(ValueError):
        request(extra=[dict(symbol="AB.TO", market="US", quantity=2, average_cost=0)])


def test_exact_venue_and_carried_bars():
    book = {k:bars(k) for k in TICKERS.values()}
    fx = {"CAD=X": bars("CAD=X")}
    book["NA.TO"].meta["exchangeName"] = "VAN"
    assert calculate(book,fx).reason=="history"
    book["NA.TO"].meta["exchangeName"] = "TOR"
    book["NA"][-1].fallback = True
    assert calculate(book,fx).reason=="history"
    book["NA"][-1].fallback = False
    fx["CAD=X"][-1].fallback = True
    assert calculate(book,fx).reason=="fx"


@pytest.mark.parametrize("optional", [False, True])
def test_fallback_batch_preserves_valuation_but_not_a_fresh_lab(monkeypatch, optional):
    book = {k:bars(k) for k in TICKERS.values()}
    fx = {"CAD=X": bars("CAD=X")}
    batch = fx if optional else book
    loader = AsyncMock(side_effect=[batch, TimeoutError()])
    monkeypatch.setattr(market_data_service,"get_history_many_strict",loader)
    svc = PortfolioService()
    async def run():
        fresh = await svc._cached_history_batch(list(batch), optional=optional)
        svc.history_cache_fresh_seconds = svc.driver_cache_fresh_seconds = 0
        old = await svc._cached_history_batch(list(batch), optional=optional)
        return fresh,old
    fresh,old = asyncio.run(run())
    assert fresh==old and old is not fresh and loader.await_count==2
    assert calculate(book,fx).reason is None
    assert (calculate(book,old).reason=="fx" if optional else calculate(old,fx).reason=="history")


def _chart_payload(series, meta):
    return dict(meta=meta, timestamp=[c.time for c in series],
                indicators={"quote": [{key: [getattr(c, key) for c in series]
                                       for key in ("open", "high", "low", "close", "volume")}]})


@pytest.mark.parametrize("ticker,venue,valid", [
    ("NA.TO", "VAN", False), ("TOI.V", "TOR", False),
    ("NA.TO", "TOR", True), ("TOI.V", "VAN", True),
    ("NA.TO", None, True),
])
@pytest.mark.asyncio
async def test_exact_native_history_checks_venue_before_return(monkeypatch, ticker, venue, valid):
    from app.services.observations import ListingConflict

    provider = market_data_service.yahoo
    raw = bars(ticker)
    meta = {"exchangeName": venue, "currency": "USD"} if venue else {}
    monkeypatch.setattr(provider, "chart", AsyncMock(return_value=_chart_payload(raw, meta)))
    convert = AsyncMock(return_value=raw)
    monkeypatch.setattr(currency_conversion_service, "candles_to_cad", convert)
    if not valid:
        for normalize in (True, False):
            with pytest.raises(ListingConflict):
                await provider.history(ticker, "1y", "1d", normalize_symbol=normalize)
        convert.assert_not_awaited()
        return
    native = await provider.history(ticker, "1y", "1d", normalize_symbol=False)
    assert native == raw and native.meta["currency"] == meta.get("currency")
    assert native.meta["exchangeName"] == venue and native.meta["symbol"] is None
    convert.assert_not_awaited()
    if venue:
        await provider.history(ticker, "1y", "1d")
        convert.assert_awaited_once_with(ticker, "USD", raw)


@pytest.mark.parametrize("ticker,venue,valid", [
    ("NA.TO", "VAN", False), ("TOI.V", "TOR", False),
    ("NA.TO", "TOR", True), ("TOI.V", "VAN", True),
])
def test_portfolio_rejects_conflicting_history_but_keeps_quote(monkeypatch, ticker, venue, valid):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.routes import workspace

    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    now = service_clock(monkeypatch)
    raw = bars(ticker, days=tsx_closes(now))
    meta = dict(raw.meta, exchangeName=venue, currency="CAD", exchangeTimezoneName="America/Toronto")

    async def chart(symbol, *args, **kwargs):
        if symbol != ticker:
            raise RuntimeError("unavailable fixture")
        return _chart_payload(raw, meta)

    current = Quote(ticker=ticker, symbol=ticker.removesuffix(".TO"), name="TEST",
                    exchange="TOR" if ticker.endswith(".TO") else "VAN", currency="CAD",
                    price=140, previous_close=139, change=1, change_percent=.72, day_high=141,
                    day_low=138, volume=100, timestamp=now, source="fixture")
    service = PortfolioService()
    monkeypatch.setattr(market_data_service.yahoo, "chart", chart)
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=[current]))
    monkeypatch.setattr(service, "_canada_10y_driver", AsyncMock(return_value=([], True)))
    monkeypatch.setattr(workspace, "portfolio_service", service)
    app = FastAPI()
    app.include_router(workspace.router, prefix="/api/v1/workspace")
    with TestClient(app) as client:
        response = client.post("/api/v1/workspace/portfolio?fast=false", json={
            "positions": [{"symbol": ticker, "quantity": 10, "average_cost": 120}],
        })
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["total_market_value"] == 1400
    risk, position = data["risk"], data["positions"][0]
    if valid:
        assert risk["history_observations"] > 0 and risk["volatility_percent"] > 0
        assert position["relative_volume"] == .2 and data["risk_sample"]["reason"] is None
        assert data["risk_sample"]["end"] == "2026-12-24"
    else:
        assert not data["performance"] and risk["history_observations"] == 0
        assert risk["volatility_percent"] is None and risk["max_drawdown_percent"] is None
        assert position["relative_volume"] is None and position["momentum_20d"] is None
        assert data["risk_sample"]["reason"] == "history"


@pytest.mark.parametrize("ticker,market,ccy,closed,open_day", [
    ("NA.TO", "CA", "CAD", "2026-07-01", "2026-07-03"),
    ("TOI.V", "CA", "CAD", "2026-07-01", "2026-07-03"),
    ("NA", "US", "USD", "2026-07-03", "2026-07-01"),
])
def test_lab_only_excludes_the_relevant_exchange_holiday(ticker, market, ccy, closed, open_day):
    now = datetime(2026, 7, 10, 18, tzinfo=UTC)
    symbol = ticker.removesuffix(".TO")
    req = PortfolioAnalyzeRequest(positions=[dict(symbol=symbol, market=market, quantity=1, average_cost=0)],
                                  base_currency=ccy)
    raw = bars(ticker, 90, now=now, constant=True)
    if ticker.endswith(".V"):
        raw.meta.update(currency=ccy, exchangeName="VAN", exchangeTimezoneName="America/Toronto")

    def sample():
        return risk_sample(req, {symbol:ticker}, {ticker:raw}, {}, now=now)

    original = sample()
    assert original.reason is None and original.daily_sigma == 0
    by_date = {datetime.fromtimestamp(c.time, EASTERN).date().isoformat(): c for c in raw}
    by_date[closed].close = 1
    assert sample() == original
    assert by_date[closed].close == 1  # shared source is immutable for the risk reader
    by_date[open_day].close = 120
    assert sample().daily_sigma > 0


@pytest.mark.parametrize("native,ghost,reason", [
    ("CAD", False, None), ("CAD", True, None), ("USD", False, "history"),
])
def test_risk_lab_http_holiday_and_native_currency(monkeypatch, native, ghost, reason):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.routes import workspace

    now = service_clock(monkeypatch)
    monkeypatch.setattr(settings, "market_data_provider", "yahoo")
    days = tsx_closes(now, 90)
    if ghost:
        days.append(datetime(2026, 12, 28, 16, tzinfo=EASTERN))  # TSX closed, US open
    raw = bars("NA.TO", days=days, constant=True)
    if ghost:
        raw[-1].close = 999
    quote = Quote(ticker="NA.TO", symbol="NA", name="Fixture", exchange="TOR", currency="CAD",
                  native_currency=native, price=140, previous_close=139, change=1, change_percent=.72,
                  day_high=141, day_low=138, volume=100, timestamp=now, source="fixture")
    service = PortfolioService()
    async def history(tickers, **kwargs):
        return {"NA.TO": raw} if "NA.TO" in tickers else {}
    async def unchanged(symbol, currency, batch):
        return batch
    monkeypatch.setattr(market_data_service, "get_history_many_strict", history)
    monkeypatch.setattr(market_data_service, "get_quotes", AsyncMock(return_value=[quote]))
    monkeypatch.setattr(currency_conversion_service, "candles_to_cad", unchanged)
    monkeypatch.setattr(currency_conversion_service, "rate_to_cad", AsyncMock(return_value=1))
    monkeypatch.setattr(service, "_canada_10y_driver", AsyncMock(return_value=([], True)))
    monkeypatch.setattr(workspace, "portfolio_service", service)
    app = FastAPI()
    app.include_router(workspace.router, prefix="/api/v1/workspace")
    with TestClient(app) as client:
        response = client.post("/api/v1/workspace/portfolio?fast=false", json={
            "positions": [{"symbol":"NA", "quantity":10, "average_cost":120}],
        })
    assert response.status_code == 200
    data = response.json()
    assert data["total_market_value"] == 1400
    lab = data["risk_sample"]
    assert lab["reason"] == reason
    if reason:
        assert lab["daily_sigma"] is lab["daily_mean"] is lab["capital"] is None
        assert lab["covered"] == 0 and lab["exposures"] == []
    else:
        assert lab["end"] == "2026-12-24" and lab["capital"] == 1000
        assert lab["daily_sigma"] == 0 and not lab["fx"]


def test_converted_quote_is_checked_against_native_history_before_fx():
    from types import SimpleNamespace

    req = PortfolioAnalyzeRequest(positions=[dict(symbol="NA", quantity=1, average_cost=0)])
    quote = SimpleNamespace(currency="CAD", native_currency="USD")
    raw = bars("NA.TO", constant=True)
    raw.meta["currency"] = "USD"
    fx = bars("CAD=X", constant=True)
    sample = risk_sample(req, {"NA":"NA.TO"}, {"NA.TO":raw}, {"CAD=X":fx},
                         now=NOW, position_quotes={"NA":quote})
    assert sample.reason is None and sample.fx and sample.capital == pytest.approx(135)
    assert sample.exposures[0].currency == "USD" and sample.daily_sigma == 0
    fx.meta["currency"] = "USD"
    assert risk_sample(req, {"NA":"NA.TO"}, {"NA.TO":raw}, {"CAD=X":fx},
                       now=NOW, position_quotes={"NA":quote}).reason == "fx"
