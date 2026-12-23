from datetime import date

import pytest

from app.services import publication_calendar as calendar


def test_fed_keeps_final_day_only_and_excludes_strategy_dates():
    def meeting(month, days, after=""):
        return (f'<div class="fomc-meeting__month"><strong>{month}</strong></div>'
                f'<div class="fomc-meeting__date">{days}</div>{after}')

    page = "2026 FOMC Meetings" + meeting("December", "8-9*", "/newsevents/pressreleases/monetary20261209a.htm")
    page += "2027 FOMC Meetings" + meeting("January", "26-27") + meeting("October", "26-27")
    page += meeting("November", "16-17*") + meeting("December", "13-14", "Monetary Policy Strategy Meeting")
    rows = calendar.fed_decisions(page, date(2026, 12, 20))
    assert [e["day"] for e in rows] == ["2026-12-09", "2027-01-27", "2027-11-17"]
    assert not rows[0]["tentative"] and rows[1]["tentative"]
    assert rows[0]["url"].endswith("monetary20261209a.htm")


def test_cmhc_does_not_invent_day_for_month_only_publication():
    page = """<table><tr><th>Report</th><th>Last published date</th><th>Next published date</th></tr>
      <tr><td>Residential Mortgage Industry Report</td><td>October 27, 2026</td><td>May 2027</td></tr></table>
      Monthly Housing Starts and Other Construction Data 2026 release dates:
      Friday, Jan. 16 Tuesday, Dec. 15 Housing Information Monthly Tuesday, Dec. 29"""
    assert {e["day"] for e in calendar.housing_releases(page)} == {"2026-10-27", "2026-01-16", "2026-12-15"}


@pytest.mark.asyncio
async def test_public_budget_notices_remain_when_external_sources_fail(monkeypatch):
    async def fail(url):
        raise TimeoutError()

    monkeypatch.setattr(calendar, "official_html", fail)
    result = await calendar.publication_calendar()
    assert result["sources"] == {"Fed": "unavailable", "CMHC": "unavailable"}
    budgets = [e for e in result["events"] if e["kind"] == "budget"]
    assert len({e["region"] for e in budgets}) == 14
    assert [e["day"] for e in budgets if e["region"] == "NU"] == ["2026-05-25"]
    updates = [e for e in result["events"] if e["kind"] == "update"]
    assert len({e["region"] for e in updates}) == 13
    assert ("2026-11-23", "NL") in {(e["day"], e["region"]) for e in updates}
    assert all(e["url"].startswith("https://") and e["day"].startswith("2026-") for e in budgets)
