"""Regression cases for the overlapping StatCan JSON and HTML feeds."""

from datetime import UTC, datetime, timedelta
import json

import pytest

from app.services.calendar import STATCAN_URLS, _parse_statcan_html, _parse_statcan_json
from app.services.regions import ALL_CANADIAN_REGIONS
from app.services.statcan_releases import merge_statcan_events

NOW = datetime(2026, 12, 19, 14, tzinfo=UTC)
ARTICLE = "/n1/daily-quotidien/261223/dq261223a-eng.htm"


def _json(*rows, language="en"):
    return _parse_statcan_json(
        json.dumps([
            {"title": title, "date": "2026-12-23 00:00:01", "description": period, "url": url}
            for title, period, url in rows
        ]),
        now=NOW,
        language=language,
    )


@pytest.mark.parametrize(
    "lang,day,period,national,provincial",
    [
        ("fr", "23 décembre", "octobre 2026", "Produit intérieur brut par industrie",
         "Emploi, rémunération et heures de travail, et postes vacants"),
        ("en", "December 23", "October 2026", "Gross domestic product by industry",
         "Payroll employment, earnings and hours, and job vacancies"),
    ],
)
def test_statcan_matches_period_and_recovers_unclosed_items(lang, day, period, national, provincial):
    # The last </li> before </ol> is optional on StatCan. Exclude the lockup
    # marker, contact and links outside the schedule, even before the footer.
    links = "".join(f"<li>Unrelated link {n}</li>" for n in range(27))
    content = f"""
        <h3>{day}</h3><ol class="upcominglist">
        <li><div class="releaseblock"><div class="lockup">(Avis)</div>
        <div class="rtitle">{national}, <span class="refper">{period}</span></div>
        <p class="contact">(Desk)</p></div></li>
        <li><div class="releaseblock"><div class="rtitle">{provincial},
        <span class="refper">{period}</span></div></div>
        </ol>
        <ul>{links}</ul>
    """
    html = _parse_statcan_html(content, now=NOW, language=lang)
    assert [e.title for e in html] == [f"{title}, {period}" for title in (national, provincial)]
    json_rows = _json((national, period, ""), (provincial, period.upper(), ""), language=lang)
    results = merge_statcan_events(json_rows, html)
    assert results == json_rows
    assert results[0].regions == ["CA"]
    assert results[1].regions == list(ALL_CANADIAN_REGIONS)


def test_statcan_preserves_reference_period_scope_release_time_and_publication_id():
    rows = _json(
        ("Retail trade", "October 2026", ""),
        ("Retail trade", "September 2026", ""),
        ("Retail trade", "October 2026", ""),  # repeated JSON row
        ("Retail trade: Advance indicator", "October 2026", ""),
        ("Retail trade, Ontario", "October 2026", ""),
        ("Retail trade, Quebec", "October 2026", ""),
        ("Business survey", "", ARTICLE),
        ("Business survey", "", ARTICLE.replace("223a", "223b")),
    )
    html = _parse_statcan_html("""
        <h3>December 23</h3><ul><li>Retail trade, October 2026</li></ul>
        <h3>December 24</h3><ul><li>Retail trade, October 2026</li></ul>
    """, now=NOW, language="en")
    results = merge_statcan_events(rows, html)
    assert len(results) == len({e.id for e in results}) == 8
    assert [e.starts_at.day for e in results] == [23] * 7 + [24]
    assert results[3].regions == ["ON"]
    assert results[4].regions == ["QC"]
    assert results[5].url != results[6].url
    assert len(merge_statcan_events(rows, [html[0].model_copy(update={
        "starts_at": html[0].starts_at + timedelta(hours=1)
    })])) == 8


def test_statcan_uses_daily_identifier_and_prefers_official_release_link():
    html = _parse_statcan_html(f"""
        <h3>December 23</h3><ul>
        <li><a href="{ARTICLE}">Retail trade, October 2026</a></li>
        <li><a href="https://statcan.gc.ca.invalid/other">Other publication</a></li>
        </ul>
    """, now=NOW, language="en")
    assert html[0].url == "https://www150.statcan.gc.ca" + ARTICLE
    assert html[1].url == STATCAN_URLS["en"]
    for href in ("", "//www.statcan.gc.ca" + ARTICLE + "?ref=calendar"):
        results = merge_statcan_events(_json(("Retail trade", "October 2026", href)), html)
        assert len(results) == 2
        assert ARTICLE in results[0].url
    distinct = _json(("Retail trade", "October 2026", ARTICLE.replace("223a", "223b")))
    assert len(merge_statcan_events(distinct, html)) == 3


def test_plain_list_preserves_separate_days_at_year_boundary_and_ignores_footer():
    html = _parse_statcan_html("""
        <h2>December 21, 2026 to January 4, 2027</h2>
        <h3>December 23</h3><ul><li>First release</li></ul>
        <h3>January 4</h3><ul><li>Second release</li></ul>
        <footer><ul><li>All contacts</li></ul></footer>
    """, now=NOW, language="en")
    assert [e.starts_at.date().isoformat() for e in html] == ["2026-12-23", "2027-01-04"]
