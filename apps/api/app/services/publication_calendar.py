"""Supplement the existing StatCan/BoC calendar without projecting unannounced releases."""

from __future__ import annotations

import asyncio
import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.services.debt_profile_parsing import Document, StalePage, official_html

FED = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
CMHC = "https://www.cmhc-schl.gc.ca/professionals/housing-markets-data-and-research/news-releases-reports-calendar"

# Exact, non-recurring public notices. No day inferred from the previous year,
# the end of the fiscal year or the document's month of publication.
FISCAL_NOTICES = (
    ("2026-11-05", "CA", "budget", "https://www.canada.ca/en/department-finance/news/2026/11/government-of-canada-releases-budget-2026-masters-of-our-destiny.html"),
    ("2026-04-28", "CA", "update", "https://www.canada.ca/en/department-finance/news/2026/04/government-of-canada-releases-2026-spring-economic-update-canada-strong-for-all.html"),
    ("2026-03-18", "QC", "budget", "https://www.finances.gouv.qc.ca/Budget_et_mise_a_jour/budget/documents/Budget2627_Communique1fr.pdf"),
    ("2026-12-10", "QC", "update", "https://www.finances.gouv.qc.ca/Budget_et_mise_a_jour/maj/documents/COMFR_MAJ_20261210.pdf"),
    ("2026-03-26", "ON", "budget", "https://budget.ontario.ca/2026/"),
    ("2026-02-17", "BC", "budget", "https://www.bcbudget.gov.bc.ca/2026/materials/"),
    ("2026-02-26", "AB", "budget", "https://www.alberta.ca/budget-media-embargo-registration"),
    ("2026-03-18", "SK", "budget", "https://www.saskatchewan.ca/Government/News-and-Media/2026/march/18/2026-27-budget-protecting-saskatchewan"),
    ("2026-03-24", "MB", "budget", "https://news.gov.mb.ca/news/index.html?item=72937"),
    ("2026-03-17", "NB", "budget", "https://www.gnb.ca/en/news/n-b.2026.03.budget-2026-27-putting-new-brunswickers-first.html"),
    ("2026-02-23", "NS", "budget", "https://news.novascotia.ca/en/2026/02/23/budget-2026-27-defending-nova-scotia"),
    ("2026-12-17", "NS", "update", "https://news.novascotia.ca/en/2026/12/17/second-budget-2026-27-forecast-update-released"),
    ("2026-04-14", "PE", "budget", "https://www.princeedwardisland.ca/en/information/finance-and-affordability/budget-address-2026"),
    ("2026-04-29", "NL", "budget", "https://www.gov.nl.ca/releases/2026/fin/0429n01/"),
    ("2026-02-05", "NT", "budget", "https://www.gov.nt.ca/en/newsroom/gnwt-releases-budget-2026-2027"),
    ("2026-03-19", "YT", "budget", "https://yukon.ca/en/news/budget-2026-begins-road-fiscal-recovery"),
    ("2026-05-25", "NU", "budget", "https://www.assembly.nu.ca/sites/default/files/2026-05/20260525_Blues_English_0.pdf#page=7"),
    ("2026-10-29", "ON", "update", "https://news.ontario.ca/en/release/1008214/a_plan_to_protect_ontario"),
    ("2026-12-16", "BC", "update", "https://news.gov.bc.ca/releases/2026FIN0037-001191"),
    ("2026-08-27", "AB", "update", "https://www.alberta.ca/budget-documents"),
    ("2026-11-26", "AB", "update", "https://www.alberta.ca/budget-documents"),
    ("2026-11-25", "SK", "update", "https://www.saskatchewan.ca/government/news-and-media/2026/november/25/government-of-saskatchewan-releases-mid-year-financial-report"),
    ("2026-12-14", "MB", "update", "https://news.gov.mb.ca/news/print%2Cindex.html?archive=&item=76477"),
    ("2026-11-13", "NB", "update", "https://www.gnb.ca/en/news/n-b.2026.11.second-quarter-financial-results-show-decreased-deficit-for-202627.html"),
    ("2026-10-30", "PE", "update", "https://www.princeedwardisland.ca/en/news/peis-fall-fiscal-update-highlights-economic-resilience-and-improved-net-debt-outlook"),
    ("2026-11-23", "NL", "update", "https://www.gov.nl.ca/releases/2026/fin/1123n06/"),
    ("2026-10-05", "YT", "update", "https://yukon.ca/en/news/yukon-government-introduces-fall-capital-appropriation-and-updates-yukon-finances"),
    ("2026-10-26", "NT", "update", "https://www.gov.nt.ca/en/newsroom?f%5B0%5D=field_news_department%3A90"),
)


def _day(year, month, day):
    try:
        value = datetime.strptime(f"{year} {month[:3]} {day}", "%Y %b %d")
        return value.date().isoformat()
    except ValueError:
        return None


def fed_decisions(page: str, today: date):
    # Two-day scheduled meetings only. Exclude strategy meetings, minutes
    # releases, and special historical meetings without a dated statement.
    result = {}
    sections = re.split(r"(20\d\d) FOMC Meetings", page)
    for year, section in zip(sections[1::2], sections[2::2]):
        if not today.year - 1 <= int(year) <= today.year + 1:
            continue
        for meeting in section.split("fomc-meeting__month")[1:]:
            month = re.search(r"<strong>\s*([a-zA-Z/]+)\s*</strong>", meeting[:160])
            days = re.search(r"fomc-meeting__date[^>]+>\s*\d{1,2}[-–](\d{1,2})(?=[*<\s])", meeting[:350])
            if not month or not days or "strategy meeting" in meeting[:520].lower():
                continue
            stamp = _day(year, month[1].split("/")[-1], days[1])
            if not stamp or stamp == "2027-10-27":  # Fed's revised 2027 strategy-only meeting, 12 Nov 2026.
                continue
            statement = f"/newsevents/pressreleases/monetary{stamp.replace('-', '')}a.htm"
            published = statement in meeting
            if stamp < today.isoformat() and not published:
                continue
            result[stamp] = {"day": stamp, "region": "US", "kind": "fed", "tentative": not published,
                             "url": "https://www.federalreserve.gov" + statement if published else FED}
    return list(result.values())


def housing_releases(page: str):
    doc = Document(page)
    names = {"Rental Market Report": "rental", "Housing Supply Report": "supply",
             "Housing Market Outlook": "outlook", "Residential Mortgage Industry Report": "mortgage"}
    events = {}
    for table in doc.tables:
        if not table or table[0][:3] != ["Report", "Last published date", "Next published date"]:
            continue
        for row in table[1:]:
            if len(row) < 3 or row[0] not in names:
                continue
            for raw in row[1:3]:
                match = re.fullmatch(r"([A-Za-z]+) (\d{1,2}), (20\d\d)", raw)
                if match and (stamp := _day(match[3], match[1], match[2])):
                    events[names[row[0]], stamp] = True
    section = doc.text.partition("Monthly Housing Starts and Other Construction Data")[2].split("Housing Information Monthly")[0]
    for year, releases in re.findall(r"(20\d\d) release dates:\s*(.+?)(?=20\d\d release dates:|$)", section):
        for month, day in re.findall(r"(?:Monday|Tuesday|Wednesday|Thursday|Friday), ([A-Za-z]+)\.? (\d{1,2})\b", releases):
            if stamp := _day(year, month, day):
                events["starts", stamp] = True
    return [{"day": day, "region": "CA", "kind": kind, "url": CMHC} for kind, day in events]


async def publication_calendar():
    today = datetime.now(ZoneInfo("America/Toronto")).date()
    events = [{"day": day, "region": code, "kind": kind, "url": url} for day, code, kind, url in FISCAL_NOTICES]
    sources = {}
    pages = await asyncio.gather(official_html(FED), official_html(CMHC), return_exceptions=True)
    for name, page in zip(("Fed", "CMHC"), pages):
        html = page if isinstance(page, str) else ""
        items = fed_decisions(html, today) if name == "Fed" else housing_releases(html)
        stale = isinstance(page, StalePage)
        sources[name] = "unavailable" if not items else "stale" if stale else "available"
        events.extend(dict(row, stale=stale) for row in items)
    return {"events": sorted(events, key=lambda r: r["day"]), "sources": sources, "as_of": today.isoformat()}
