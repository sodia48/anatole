"""Synthetic records exercise intake and timing rules, never deployed as seeds."""
import asyncio
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from runpy import run_path

import pytest

from app.services import ratewatch as rw, ratewatch_calendar as cal, rates_intelligence as ri
from app.services.ratewatch_survey import parse

SCRIPTS = Path(__file__).resolve().parents[3] / "scripts"
DAY = "2027-01-27"
END = rw.instant("2027-01-27T09:45:00-05:00")
EARLY = END - timedelta(days=1)
URL = "https://unit.example/review"
SOURCE = {"id":"a", "hosts":["unit.example"], "verified_urls":[URL],
          "approved":True, "rights":rw.RIGHTS, "method":"institution"}
ITEM = dict(meeting=DAY, period=DAY, provider="a", url=URL, method="institution", unit="percent/bp",
            published="2027-01-12T00:00:00Z", observed="2027-01-13T00:00:00Z",
            expires="2027-01-28T00:00:00Z", version=1, verified=True, rights=rw.RIGHTS, explicit=True)


def point(rows, when=END, minimum=3):
    return rw.panel(rows, DAY, END, when, minimum)


def test_clock_and_fallback(monkeypatch):
    assert cal.utc(cal.opening(DAY)) == END.isoformat()
    assert cal.utc(cal.opening("2027-07-21")).endswith("13:45:00+00:00")
    dates = [{"date":DAY}, {"date":"2027-03-03"}]
    table = {"upcoming":dates}
    assert cal.ttl(END-timedelta(minutes=1), dates) == 30
    assert cal.ttl(END+timedelta(minutes=10), dates) == 30
    assert cal.ttl(EARLY, dates) == 1800
    for minutes in (-585, -1, 0, 61, 900):
        now = END+timedelta(minutes=minutes)
        row = cal.reconcile(table, [], now, set(), True)[0]
        assert row["date"] == DAY
        assert row["phase"] == ("pending" if minutes >= 0 else "upcoming")
    assert cal.reconcile(table, [], EARLY, {DAY}, True)[0]["date"] == "2027-03-03"
    assert not cal.reconcile({}, [], EARLY, set(), True)
    changed = {"date":DAY, "at":"2027-01-27T16:00:00Z", "source":"rss"}
    assert cal.reconcile(table, [changed], END, set(), True)[0]["phase"] == "upcoming"
    changed.update(date="2027-01-28", at="2027-01-28T16:00:00Z")
    monkeypatch.setattr(cal, "_supplement", lambda *args: [])
    assert cal.reconcile(table, [changed], END, set(), False)[0]["date"] == "2027-01-28"
    assert cal.reconcile({"upcoming":[changed]}, dates[:1], END, set(), True)[0]["date"] == "2027-01-28"


def test_interruption_and_recovery(monkeypatch):
    class Cache:
        bad = True

        def peek(self, key, max_age_seconds):
            if self.bad and max_age_seconds < 7 * 86400:
                return None
            return {"decisions":[], "upcoming":[{"date":"2099-01-01"}]}

        async def get_or_load(self, *args, **kwargs):
            if self.bad:
                raise TimeoutError()
            return {"decisions":[], "upcoming":[{"date":"2099-01-03"}]}

    async def empty():
        return []

    cache = Cache()
    monkeypatch.setattr(ri, "_schedule", cache)
    monkeypatch.setattr(ri, "timed_events", empty)
    monkeypatch.setattr(cal, "_supplement", lambda *args: [])
    stale = asyncio.run(ri._calendar())
    assert stale["freshness"] == "stale" and stale["upcoming"][0]["date"] == "2099-01-01"
    cache.bad = False
    recovered = asyncio.run(ri._calendar())
    assert recovered["freshness"] == "delayed" and recovered["upcoming"][0]["date"] == "2099-01-03"


def test_independent_samples_and_no_zero_fill():
    rows = [{**ITEM, "provider":str(i), "direction":"hold" if i < 4 else "hike"} for i in range(6)]
    assert point(rows)["mean"] is None
    for i, probs in enumerate([[5,80,15], [10,60,30], [0,40,60]]):
        rows.append({**ITEM, "provider":str(10+i), "p":probs})
    panel = point(rows + rows)
    assert panel["counts"] == [0,4,2] and panel["n"] == 6
    assert panel["shares"] == pytest.approx([0,200/3,100/3])
    assert panel["mean"] == [5,60,35] and panel["probability_count"] == 3
    assert point(rows[:2])["shares"] is None
    assert point(rows[2:6])["leaders"] == ["hold","hike"]
    assert point([{**ITEM,"rate":4.5,"prior":4.25}])["n"] == 0
    assert rw.panel(rows, "2027-03-03", END, EARLY)["n"] == 0


@pytest.mark.parametrize("extra", [
    {"p":[0,None,100]}, {"p":[0,99,0]}, {"p":[True,99,0]}, {"p":[0,101,-1]},
    {"p":[float("nan"),100,0]}, {"unit":"fraction"}, {"rights":"view"}, {"explicit":False},
    {"url":URL+"-copy"}, {"direction":"hike","prior":3,"rate":2.75},
    {"published":"2027-01-12"}, {"observed":END.isoformat()}, {"verified":False},
    {"period":"Q1"}, {"provider":"credit"}, {"move":None}, {"withdrawn":True},
])
def test_intake_rejects(extra):
    with pytest.raises(ValueError):
        rw.normalize({**ITEM,"direction":"hold",**extra}, {"a":SOURCE}, EARLY)


def test_revisions_withdrawals_cutoff_conflicts_and_gaps():
    before = {**ITEM,"direction":"hold"}
    later = {**ITEM,"direction":"cut","version":2,"published":"2027-01-26T01:00:00Z",
             "observed":"2027-01-26T02:00:00Z"}
    end = point([before, later], minimum=1)
    old = point([before, later], END-timedelta(days=7), 1)
    assert end["rows"][0]["previous"] == "hold"
    assert rw.changes(end, old)["shares"]["delta"] == [100,-100,0]
    assert rw.changes(end, point([]))["shares"]["changed"]
    assert rw.changes(end, point([]))["shares"]["delta"] is None
    assert point([{**later,"observed":END.isoformat()}])["n"] == 0
    assert point([before, {**later,"withdrawn":True}])["missing"][0]["status"] == "withdrawn"
    assert point([before, {**later,"expires":END.isoformat()}])["missing"][0]["status"] == "expired"
    assert point([later, {**later,"direction":"hike"}])["missing"][0]["status"] == "conflict"
    assert not point([before], END-timedelta(days=30))["rows"]


def test_market_assumptions_and_identification():
    assert rw.binary(4,0,25) == [None,84,16]
    assert rw.binary(-20,-50,0) == [40,60,None]
    for args in [(1,-25,0), (1,-25,25), (0,0,0), (None,0,25)]:
        with pytest.raises(ValueError):
            rw.binary(*args)
    row = {**ITEM,"method":"corra_ois","move":4,"bounds":[0,25],"assumptions":"test"}
    assert point([row])["market"]["p"] == [None,84,16]
    assert "p" not in rw.panel([row], DAY, END, END, first=False)["market"]
    event = dict(cutoff=END.isoformat(),date=DAY,rate=3,change_bps=25)
    assert not rw.evaluate([event], [row], 1)["metrics"]


def test_monthly_coa_against_decimal_cash_account():
    # April 2026. Good Friday and weekend are carried from Thursday, April 2.
    spans = [1,4,1,1,1,1,3,1,1,1,1,3,1,1,1,1,3,1,1,1,1]
    account = Decimal(1)
    periods = []
    day = 1
    for span in spans:
        rate = Decimal("2.54" if day < 16 else "2.79")
        account += account * rate * span / 36500
        periods.append({"date":f"2026-04-{day:02}", "days":span})
        day += span
    assert day == 31
    periods[0]["realized"] = 2.54
    price = float(100-(account-1)*36500/30)
    assert rw.coa_move(price, periods, "2026-04-16", 2.5, 4) == pytest.approx(25, abs=1e-5)
    with pytest.raises(ValueError):
        rw.coa_move(price, periods[:-1], "2026-04-16", 2.5, 4)


def test_review_replay_release_and_score():
    script = run_path(str(SCRIPTS / "ratewatch_review.py"))
    book = {"sources":{"a":SOURCE}, "observations":[], "releases":{}}
    item = {**ITEM,"p":[5,80,15],"rate":2.5,"direction":"hold"}
    accepted, rejected, repeated = script["validate"](book, [item]*100, EARLY)
    assert not rejected and len(accepted) == 1 and repeated == 99
    book["observations"].extend(accepted)
    assert script["validate"](book, [item], EARLY) == ([],[],1)
    assert script["validate"](book, [{**item,"rate":3}], EARLY)[1]
    release = dict(meeting=DAY, scheduled=END.isoformat(), published=(END-timedelta(minutes=15)).isoformat(),
                   verified=True, url="https://www.bankofcanada.ca/2027/01/fad-press-release-2027-01-27/")
    assert script["release"](book, release, END)
    assert not script["release"](book, release, END)
    event = dict(date=DAY,rate=2.75,change_bps=25)
    assert rw.evaluate([event], accepted, 3)["records"] == []
    event.update(book["releases"][DAY])
    assert event["cutoff"] == release["published"]
    result = rw.evaluate([event], accepted, 3)
    assert [x["lag"] for x in result["records"]] == [0,1,7]
    row = result["records"][0]
    assert row["hit"] == 0 and row["mae"] == row["surprise"] == 25
    assert row["brier"] == pytest.approx(.05**2+.8**2+.85**2)
    assert all("rank" not in x for x in result["metrics"])


def test_vintages_and_first_publication():
    model = run_path(str(SCRIPTS / "ratewatch_model.py"))
    for key in model["FEATURES"]:
        row = dict(key=key, first_release=True, change=-.2, source=URL,
                   seen=EARLY.isoformat(), published=EARLY.isoformat())
        assert model["vintage"]([row],key,END) == "cut"
        assert model["vintage"]([{**row,"first_release":False}],key,END) is None
        assert model["vintage"]([{**row,"seen":END.isoformat()}],key,END) is None
    assert not model["evaluate"](ri.archived_decisions(), [])["eligible"]


def test_survey_does_not_turn_quarters_into_months():
    html = """<meta name="publication_date" content="2026-11-09"><table>
    forecast for the Bank of Canada policy interest rate?
    25th percentile Median 75th percentile Number of responses
    <tbody><tr><td>2027</td></tr><tr><td>Q1</td><td>2</td><td>3</td><td>3</td><td>12</td></tr>
    </tbody></table>"""
    url = URL+"/survey-third-quarter-of-2026/"
    assert parse(html, url, date(2026,11,10))["values"] == {"2027-Q1":[2,3,3,12]}
    with pytest.raises(ValueError):
        parse(html, url, date(2026,11,8))
