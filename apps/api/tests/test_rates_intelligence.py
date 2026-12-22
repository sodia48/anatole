"""Only deterministic public-format fixtures. No live provider or user accounts."""
from datetime import date

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes.rates_intelligence import router
from app.services import rates_intelligence as ri, rates_series as feeds

POLICY = """<table id="target-table">
<tr><th data-date="2024-01-24">January 24, 2024</th><td>2.75</td><td>---</td></tr>
<tr><th data-date="2024-03-06">March 6, 2024</th><td>2.50</td><td>-0.25</td></tr>
<tr><th data-date="2024-04-10">April 10, 2024</th><td>2.75</td><td>+0.25</td></tr>
<tr><th data-date="2024-05-06">May 6</th><td>2.75</td><td>?</td></tr>
<tr><th data-date="2099-10-09">October 9, 2099</th><td>3</td><td>+0.25</td></tr>
</table>
<table><caption>Schedule for 2027</caption>
<tr><td>January&nbsp;27</td><td>Interest rate announcement and <em>Monetary Policy Report</em></td></tr>
<tr><td>March&nbsp;3</td><td>Interest rate announcement</td></tr>
<tr><td>April&nbsp;34</td><td>Interest rate announcement</td></tr>
<tr><td>June 10</td><td>Survey</td></tr>
</table>
<a href="https://www.bankofcanada.ca/2024/04/fad-press-release-2024-04-10/">Release</a>
<a href="https://www.bankofcanada.ca/publications/mpr/mpr-2024-04-10/">MPR</a>"""
US = b'Date,"2 Yr","5 Yr","10 Yr","30 Yr"\n04/10/24,3.0,3.5,4.4,4.55\n04/09/2024,2.9,3.7,4.2,na\n'
OECD = (b"REF_AREA,FREQ,MEASURE,UNIT_MEASURE,METHODOLOGY,TIME_PERIOD,OBS_VALUE,OBS_STATUS,UNIT_MULT\n"
        b"CAN,M,IRLT,PA,N,2024-02,3.25,A,0\nUSA,M,IRLT,PA,N,2024-02,4.12,P,0\n")
ZERO = b"Date, ZC300YR, ZC3000YR, \n2024-02-01, 0.0242, 0.0437, \n2024-02-02, 0.0277, na, \n"


@pytest.fixture(autouse=True)
def clean():
    feeds._cache._entries.clear()
    ri._schedule._entries.clear()
    yield
    feeds._cache._entries.clear()
    ri._schedule._entries.clear()


def test_source_parsing_rejects_invalid_values_and_corrects_closes():
    doc = b"""{"observations":[{"d":"2024-04-10","a":{"v":"2.3"},"fx":{"v":"1.25"}},
        {"d":"2024-04-10","a":{"v": "2.4"}},{"d":"2024-04-09","a":{"v":"-0.1"}},
        {"d":"2099-12-01","a":{"v":"3"}},{"d":"2024-01-01","a":{"v":true},"fx":{"v":"0"}},
        {"d":"2024-02-30","a":{"v":"1.1"}},{"d":"2024-03-01","a":{"v":"NaN"}}]}"""
    actual = feeds._valet(doc, {"2Y": "a", "CADUSD": "fx"})
    assert actual["2Y"] == {"2024-04-10": 2.4, "2024-04-09": -0.1}
    assert actual["CADUSD"] == {"2024-04-10": 0.8}
    assert feeds._zero(ZERO)["30Y"] == {"2024-02-01": 4.37}


def test_us_and_oecd_historical_csv_filter_unit_frequency_status_and_period():
    us = feeds._treasury(US + b"13/32/24,99,99,99,\n01/01/2099,99,99,99,\n")
    assert us["10Y"] == {"2024-04-10": 4.4, "2024-04-09": 4.2}
    assert us["30Y"] == {"2024-04-10": 4.55}
    extra = (b"CAN,A,IRLT,PA,N,2024-03,8.1,A,0\nCAN,M,IRLT,PA,N,2024-04,99,A,3\n"
             b"CAN,M,IRLT,PA,N,2024-05,95,M,0\nCAN,M,IR3T,PA,N,2024-06,8,A,0\n")
    parsed = feeds._monthly(OECD + extra)
    assert parsed["CA"] == {"2024-02-01": 3.25} and parsed["US"] == {"2024-02-01": 4.12}
    assert not parsed["CH"]


@pytest.mark.parametrize("period,expected", [
    ("1D", "2024-03-30"), ("1W", "2024-03-24"), ("1M", "2024-02-29"), ("3M", "2023-12-31"),
    ("6M", "2023-09-30"), ("YTD", "2023-12-31"), ("1Y", "2023-03-31"), ("3Y", "2021-03-31"),
    ("5Y", "2019-03-31"), ("10Y", "2014-03-31"),
])
def test_heatmap_calendar_boundaries_and_non_trading_days(period, expected):
    end = date(2024, 3, 31)
    assert ri._base(end, period).isoformat() == expected
    changes = ri.movements([(expected, 2.5), (end.isoformat(), 2.35)])
    assert changes[period]["from"] == expected and changes[period]["bps"] == -15
    assert "1D" not in ri.movements([("2024-03-05", 1.0), ("2024-03-31", 2.0)])


def test_spread_rejects_incompatible_bases_preserves_observation_dates():
    def rates(points):
        return feeds.series({"history": points}, "example", "test", "https://example.org/")
    a = rates([("2024-01-01", 3.5), ("2024-01-02", 3.0), ("2024-01-03", 3.5)])
    b = rates([("2024-01-02", 3.5), ("2024-01-03", 3.25), ("2024-01-04", 3.0)])
    result = ri.differential(a, b, "10Y-2Y")
    assert result["history"] == [("2024-01-02", -50), ("2024-01-03", 25)]
    assert result["freshness"] == "stale" and result["stats"]["mean"] == -12.5
    assert result["stats"]["percentile"] == 100 and result["stats"]["count"] == 2
    with pytest.raises(ValueError):
        ri.differential(a, {**b, "frequency": "monthly"}, "mixed")
    with pytest.raises(ValueError):
        ri.differential(a, {**b, "unit": "bp"}, "mixed")
    assert not ri.differential(a, rates([("2024-01-04", 2.2)]), "missing")["history"]


def test_inversion_and_normalization_only_on_observed_dates():
    rows = {
        "10Y": {"history": [(str(i), r) for i, r in enumerate([3.4, 2.9, 2.8, 2.5, 2.6, 3.1])]},
        "2Y": {"history": [(str(i), 2.8) for i in (0, 1, 2, 4, 5)]},
    }
    assert [(r["date"], r["kind"]) for r in ri._crossings(rows)] == [("4", "inversion"), ("5", "normalization")]


def test_boc_policy_announcement_dates_not_effective_dates_or_implicit_holds():
    result = ri.parse_decisions(POLICY, date(2026, 12, 31))
    assert [r["change_bps"] for r in result["decisions"]] == [25, -25, 0]
    assert result["decisions"][0]["report_url"].endswith("/mpr-2024-04-10/")
    assert result["decisions"][0]["url"].endswith("/fad-press-release-2024-04-10/")
    assert result["decisions"][1]["url"] == ri.POLICY_PAGE
    assert [r["date"] for r in result["upcoming"]] == ["2027-01-27", "2027-03-03"]
    assert result["upcoming"][0]["report"]
    with pytest.raises(ValueError):
        ri.parse_decisions("<p>Checking your browser...</p>", date.today())


@pytest.mark.asyncio
async def test_partial_refresh_stale_data_and_full_outage(monkeypatch):
    now = feeds.today().isoformat()
    result = {"a": {now: 2.2}, "b": {now: 2.8}}
    async def request(*args, **kwargs):
        if not result:
            raise TimeoutError
        return httpx.Response(200, content=b"official")
    monkeypatch.setattr(feeds.shared_http_client, "request", request)

    async def get():
        return await feeds._batch("test", "https://www.bankofcanada.ca/", {}, lambda _: result, 120)

    original = await get()
    feeds._cache.store("test", original, age_seconds=121)
    result = {"a": {now: 2.3}, "b": {}}
    refreshed = await get()
    assert refreshed["a"]["history"][-1][1] == 2.3
    assert refreshed["b"]["stale"] and refreshed["b"]["history"] == original["b"]["history"]
    feeds._cache.store("test", refreshed, age_seconds=121)
    result = {}
    fallback = await get()
    assert fallback["a"]["stale"] and fallback["a"]["history"] == refreshed["a"]["history"]
    feeds._cache._entries.clear()
    assert await get() == {}


def test_fixed_income_intelligence_http_contracts_and_single_fetch(monkeypatch):
    calls = []
    async def request(method, url, **kwargs):
        assert method == "GET" and url.startswith("https://")
        calls.append(url)
        if "/valet/" in url:
            return httpx.Response(200, json={"observations": [
                {"d": day, **{code: {"v": str(v)} for code in [*feeds.CANADIAN.values(), *feeds.LENDING.values()]}}
                for day, v in (("2024-04-09", 2.4), ("2024-04-10", 2.5))
            ]})
        body = (POLICY.encode() if url == ri.POLICY_PAGE else ZERO if url == feeds.ZERO_CSV
                else OECD if url == feeds.OECD_DATA else US)
        return httpx.Response(200, content=body)

    monkeypatch.setattr(feeds.shared_http_client, "request", request)
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    with TestClient(app) as client:
        def get(path):
            response = client.get("/api/v1/fixed-income/" + path)
            assert response.status_code == 200
            return response.json()

        daily = get("rates")["series"]
        assert daily["1M"]["changes"]["1D"]["bps"] == 10
        assert daily["Long"]["id"] != get("rates/zero-coupon")["series"]["30Y"]["id"]
        compact = get("rates?history=false")["series"]
        assert compact["Policy"]["latest"] == 2.5 and "history" not in compact["Policy"]
        assert len(calls) == 2
        refs = get("references")["series"]
        assert refs["Loans"]["id"] == "V122667804" and refs["Mortgage5Y"]["frequency"] == "weekly"
        assert refs["Mortgage"]["frequency"] == "monthly" and refs["CADUSD"]["latest"] == 0.4
        assert get("spreads")["series"]["CA-US-2Y"]["latest"] == -50
        assert get("international")["monthly"]["CA"]["currency"] == "CAD"
        decisions = get("decisions")["decisions"]
        assert decisions[0]["reaction_bps"]["10Y"] == 10 and not decisions[1]["reaction_bps"]
        assert len([url for url in calls if "/valet/" in url]) == 2
        assert client.get("/api/v1/fixed-income/rates?history=invalid").status_code == 422


def test_ratewatch_retains_today_until_confirmed_and_preserves_zero():
    today = date(2027, 1, 27)
    assert ri.parse_decisions(POLICY, today)["upcoming"][0]["date"] == today.isoformat()
    hold = '<tr><th data-date="2027-01-27">January 27</th><td>2.75</td><td>---</td></tr>'
    parsed = ri.parse_decisions(POLICY.replace("</table>", hold + "</table>", 1), today)
    assert parsed["decisions"][0]["change_bps"] == 0
    assert [x["date"] for x in parsed["upcoming"]] == ["2027-03-03"]


def test_watch_query_is_optional_and_validates_meeting(monkeypatch):
    async def watch(meeting, details):
        return {"date": meeting.isoformat(), "details": details}

    async def existing():
        return {"decisions": [], "upcoming": []}

    monkeypatch.setattr(ri, "ratewatch", watch)
    monkeypatch.setattr(ri, "decisions", existing)
    app = FastAPI()
    app.include_router(router)
    with TestClient(app) as client:
        path = "/fixed-income/decisions"
        assert client.get(path).json() == {"decisions": [], "upcoming": []}
        assert client.get(path + "?watch=true&meeting=bad").status_code == 422
        result = client.get(path + "?watch=true&meeting=2027-01-27&details=true")
        assert result.headers["cache-control"] == "no-store"
        assert result.json() == {"date": "2027-01-27", "details": True}
