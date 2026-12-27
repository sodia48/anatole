import asyncio
from collections import Counter
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.schemas.stocks import StockNewsItem
from app.services import stock_news
from app.services.stock_news import (
    StockNewsService,
    _classification,
    _safe_url,
    _description_from_html,
    _thumbnail_url,
    _parse_enbridge_releases,
    _parse_five_n_releases,
)


def test_company_aliases_do_not_confuse_same_base_ticker() -> None:
    service = StockNewsService()
    payload = {
        "quotes": [
            {
                "symbol": "CNR",
                "longname": "Core Natural Resources, Inc.",
            },
            {
                "symbol": "CNR.TO",
                "longname": "Canadian National Railway Company",
            },
            {
                "symbol": "CNI",
                "longname": "Canadian National Railway Company",
            },
        ]
    }

    aliases = service._aliases(
        payload,
        symbol="CNR.TO",
        company="Canadian National Railway Company",
    )

    assert aliases == {"CNR.TO", "CNI"}
    assert "CNR" not in aliases


@pytest.fixture
def news_now(monkeypatch) -> datetime:
    """Keep the August and October article fixtures in the same 120-day window."""
    now = datetime(2026, 10, 21, 14, tzinfo=UTC)

    class NewsClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromtimestamp(now.timestamp(), tz)

    monkeypatch.setattr(stock_news, "datetime", NewsClock)
    return now


@pytest.mark.parametrize(("offset_seconds", "accepted"), [(-1, False), (0, True), (1, True)])
def test_recent_window_includes_exactly_120_days(news_now, offset_seconds, accepted) -> None:
    article = StockNewsItem(
        id="cutoff", title="Quarterly results", summary="", publisher="Wire",
        url="https://example.com/results",
        published_at=news_now - timedelta(days=120) + timedelta(seconds=offset_seconds),
    )
    rejected = Counter()
    selected = StockNewsService._rank_and_select([article], rejected)
    assert selected == ([article] if accepted else [])
    assert rejected["outside_recent_window"] == int(not accepted)


@pytest.mark.usefixtures("news_now")
def test_news_parser_keeps_only_company_related_articles() -> None:
    service = StockNewsService()
    timestamp = int(datetime(2026, 8, 29, 14, tzinfo=UTC).timestamp())
    payload = {
        "news": [
            {
                "uuid": "wrong-company",
                "title": "Core Natural Resources reports quarterly results",
                "publisher": "Wire",
                "link": "https://example.com/core-natural",
                "providerPublishTime": timestamp,
                "relatedTickers": ["CNR"],
            },
            {
                "uuid": "right-company",
                "title": "Canadian National Railway opens logistics hub",
                "publisher": "Wire",
                "link": "https://example.com/cn-rail",
                "providerPublishTime": timestamp + 60,
                "relatedTickers": ["CNI"],
                "thumbnail": {"resolutions": [{"url": "https://images.example.com/cn-rail.jpg", "width": 240, "height": 160}]},
            },
            {
                "uuid": "right-company-syndicated",
                "title": "Canadian National Railway opens logistics hub",
                "publisher": "Second Wire",
                "link": "https://example.com/cn-rail-syndicated",
                "providerPublishTime": timestamp + 90,
                "relatedTickers": ["CNI"],
            },
            {
                "uuid": "unsafe-url",
                "title": "Canadian National Railway update",
                "publisher": "Unknown",
                "link": "javascript:alert(1)",
                "providerPublishTime": timestamp + 120,
                "relatedTickers": ["CNI"],
            },
            {
                "uuid": "generic-canada",
                "title": "News of the day: Canada GDP grows",
                "publisher": "Daily",
                "link": "https://example.com/canada-gdp",
                "providerPublishTime": timestamp + 180,
                "relatedTickers": [],
            },
        ]
    }

    items = service._parse_items(
        payload,
        aliases={"CNR.TO", "CNI"},
        company="Canadian National Railway Company",
    )

    assert [item.id for item in items] == ["right-company", "right-company-syndicated"]
    assert items[0].related_tickers == ["CNI"]
    assert items[0].image_url == "https://images.example.com/cn-rail.jpg"
    grouped = service._rank_and_select(items, Counter())
    assert len(grouped) == 1
    assert {grouped[0].publisher, grouped[0].related_sources[0].publisher} == {"Wire", "Second Wire"}
    assert grouped[0].event_published_at == items[1].published_at


def test_yahoo_thumbnail_uses_a_suitable_https_resolution() -> None:
    row = {
        "thumbnail": {
            "originalUrl": "https://images.example.com/original.jpg",
            "resolutions": [
                {"url": "https://images.example.com/120.jpg", "width": 120, "height": 80},
                {"url": "https://images.example.com/320.jpg", "width": 320, "height": 210},
                {"url": "https://images.example.com/640.jpg", "width": 640, "height": 420},
            ],
        }
    }

    assert _thumbnail_url(row) == "https://images.example.com/320.jpg"


def test_yahoo_thumbnail_falls_back_to_original_url() -> None:
    assert _thumbnail_url({"thumbnail": {"originalUrl": "https://images.example.com/original.jpg"}}) == (
        "https://images.example.com/original.jpg"
    )


def test_yahoo_thumbnail_rejects_invalid_or_insecure_urls() -> None:
    assert _thumbnail_url({"thumbnail": {"resolutions": [{"url": "javascript:alert(1)", "width": 240}]}}) is None
    assert _thumbnail_url({"thumbnail": {"originalUrl": "http://images.example.com/original.jpg"}}) is None


def test_yahoo_thumbnail_is_optional() -> None:
    assert _thumbnail_url({}) is None
    item = StockNewsItem(
        id="no-image",
        title="Company update",
        summary="",
        url="https://example.com/update",
        publisher="Wire",
        published_at=datetime(2026, 8, 29, 14, tzinfo=UTC),
    )
    assert item.image_url is None


def test_untrusted_publisher_links_reject_private_hosts_and_credentials() -> None:
    assert _safe_url("https://example.com/article") == "https://example.com/article"
    assert _safe_url("http://example.com/article") is None
    assert _safe_url("https://127.0.0.1/private") is None
    assert _safe_url("https://localhost/private") is None
    assert _safe_url("https://user@example.com/article") is None


def test_article_description_is_cleaned_without_inventing_a_summary() -> None:
    page = """
        <html><head>
          <meta name="description" content="A short fallback description.">
          <meta property="og:description" content="Royal Bank reported higher quarterly earnings. The post Duplicate headline appeared first on Publisher.">
        </head></html>
    """

    assert _description_from_html(page) == (
        "Royal Bank reported higher quarterly earnings."
    )


@pytest.mark.usefixtures("news_now")
def test_french_empty_feed_falls_back_to_canadian_english(monkeypatch) -> None:
    service = StockNewsService()
    calls: list[tuple[str, str]] = []
    timestamp = int(datetime(2026, 8, 29, 14, tzinfo=UTC).timestamp())

    async def search(*, query: str, language: str, region: str = "CA"):
        assert query == "Royal Bank of Canada"
        calls.append((language, region))
        if language == "fr":
            return {"quotes": [], "news": []}
        return {
            "quotes": [{
                "symbol": "RY.TO",
                "quoteType": "EQUITY",
                "longname": "Royal Bank of Canada",
            }],
            "news": [
                {
                    "uuid": f"royal-bank-{index}",
                    "title": f"Royal Bank of Canada update {index}",
                    "publisher": "Wire",
                    "link": f"https://example.com/royal-bank-{index}",
                    "providerPublishTime": timestamp + index,
                    "relatedTickers": ["RY.TO"],
                }
                for index in range(10)
            ],
        }

    async def enrich(items, *, language: str):
        assert language == "fr"
        return [
            item.model_copy(update={"summary": f"Résumé {item.id}"})
            for item in items
        ]

    monkeypatch.setattr(service, "_search", search)
    monkeypatch.setattr(service, "_enrich_summaries", enrich)

    snapshot = asyncio.run(
        service._load(
            symbol="RY.TO",
            company="Royal Bank of Canada",
            language="fr",
        )
    )

    assert calls == [("fr", "CA"), ("en", "CA"), ("en", "US")]
    assert len(snapshot.items) == 10
    assert all(item.summary.startswith("Résumé ") for item in snapshot.items)


@pytest.mark.usefixtures("news_now")
def test_short_canadian_feed_is_completed_with_us_news(monkeypatch) -> None:
    service = StockNewsService()
    calls: list[tuple[str, str]] = []
    timestamp = int(datetime(2026, 8, 29, 14, tzinfo=UTC).timestamp())

    async def search(*, query: str, language: str, region: str = "CA"):
        assert query == "Agnico Eagle Mines Limited"
        calls.append((language, region))
        count = 4 if region == "CA" else 8
        prefix = region.casefold()
        return {
            "quotes": [{
                "symbol": "AEM",
                "quoteType": "EQUITY",
                "longname": "Agnico Eagle Mines Limited",
            }],
            "news": [
                {
                    "uuid": f"{prefix}-agnico-{index}",
                    "title": (
                        f"Agnico Eagle {region} operational update {index}"
                    ),
                    "publisher": "Wire",
                    "link": f"https://example.com/{prefix}-agnico-{index}",
                    "providerPublishTime": timestamp + index,
                    "relatedTickers": ["AEM"],
                }
                for index in range(count)
            ],
        }

    async def enrich(items, *, language: str):
        return [
            item.model_copy(update={"summary": f"Summary for {item.id}"})
            for item in items
        ]

    monkeypatch.setattr(service, "_search", search)
    monkeypatch.setattr(service, "_enrich_summaries", enrich)

    snapshot = asyncio.run(
        service._load(
            symbol="AEM.TO",
            company="Agnico Eagle Mines Limited",
            language="en",
        )
    )

    assert calls == [("en", "CA"), ("en", "US")]
    assert len(snapshot.items) == 12
    assert all(item.summary for item in snapshot.items)


def test_stock_news_route_is_honest_in_demo_mode(monkeypatch) -> None:
    monkeypatch.setattr(settings, "market_data_provider", "demo")

    response = TestClient(app).get(
        "/api/v1/stocks/RY/news",
        params={"company": "Royal Bank of Canada", "lang": "fr"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["ticker"] == "RY"
    assert payload["symbol"] == "RY.TO"
    assert payload["items"] == []
    assert payload["status"] == "unavailable"


def _news_row(title: str, publisher: str, index: int, *, ticker: str = "CNQ.TO") -> dict:
    return {
        "uuid": f"{publisher}-{index}", "title": title, "publisher": publisher,
        "link": f"https://example.com/{publisher.lower().replace(' ', '-')}/{index}",
        "providerPublishTime": int(datetime(2026, 10, 20, 14, tzinfo=UTC).timestamp()) + index,
        "relatedTickers": [ticker],
    }


def test_yahoo_ticker_hint_does_not_turn_a_generic_list_into_direct_news() -> None:
    row = _news_row("5 TSX dividend stocks for your TFSA, including CNQ", "The Motley Fool", 1)
    relevance, reason = _classification(row, aliases={"CNQ.TO"}, company="Canadian Natural Resources", symbol="CNQ.TO")
    assert relevance is None
    assert reason == "generalist"


def test_ten_generic_articles_from_one_publisher_are_excluded() -> None:
    payload = {"news": [_news_row(f"{index} top TSX dividend stocks for your TFSA", "The Motley Fool", index) for index in range(10)]}
    rejected = Counter()
    items = StockNewsService._parse_items(payload, aliases={"CNQ.TO"}, company="Canadian Natural Resources", symbol="CNQ.TO", rejected=rejected)
    assert items == []
    assert rejected["generalist"] == 10


def test_direct_release_and_sector_story_have_distinct_levels() -> None:
    payload = {"news": [
        _news_row("Canadian Natural Announces 2026 Third Quarter Results", "Newswire", 1),
        _news_row("Oil sands production expands in Alberta", "Energy Wire", 2),
        _news_row("Canadian Natural appears among ten dividend stocks", "Listicle", 3),
    ]}
    items = StockNewsService._parse_items(payload, aliases={"CNQ.TO"}, company="Canadian Natural Resources", symbol="CNQ.TO")
    assert [(item.publisher, item.relevance) for item in items] == [("Newswire", "direct"), ("Energy Wire", "sector")]


@pytest.mark.usefixtures("news_now")
def test_selection_balances_publishers_without_demoting_direct_news() -> None:
    payload = {"news": [
        *[_news_row(f"Canadian Natural announces production update {index}", "Dominant Wire", index) for index in range(8)],
        _news_row("Canadian Natural reports quarterly earnings", "Second Wire", 20),
        _news_row("Canadian Natural raises annual guidance", "Third Wire", 21),
    ]}
    candidates = StockNewsService._parse_items(payload, aliases={"CNQ.TO"}, company="Canadian Natural Resources", symbol="CNQ.TO")
    selected = StockNewsService._rank_and_select(candidates, Counter())
    assert len(selected) == 10
    assert len({item.publisher for item in selected[:4]}) == 3
    assert all(item.relevance == "direct" for item in selected)


@pytest.mark.usefixtures("news_now")
def test_same_announcement_from_two_publishers_is_grouped() -> None:
    payload = {"news": [
        _news_row("Canadian Natural reports quarterly earnings", "First Wire", 1),
        _news_row("Canadian Natural reports quarterly earnings today", "Second Wire", 2),
    ]}
    candidates = StockNewsService._parse_items(payload, aliases={"CNQ.TO"}, company="Canadian Natural Resources", symbol="CNQ.TO")
    rejected = Counter()
    selected = StockNewsService._rank_and_select(candidates, rejected)
    assert len(selected) == 1
    assert rejected["same_announcement"] == 1
    assert {source.publisher for source in selected[0].related_sources} == {"First Wire", "Second Wire"} - {selected[0].publisher}
    assert selected[0].event_published_at == max(item.published_at for item in candidates)


@pytest.mark.usefixtures("news_now")
def test_distinct_announcements_and_market_context_are_not_grouped() -> None:
    payload = {"news": [
        _news_row("TD Bank Group reports first quarter 2026 results", "Wire A", 1, ticker="TD.TO"),
        _news_row("TD Bank Group reports second quarter 2026 results", "Wire B", 2, ticker="TD.TO"),
        _news_row("Bank of Canada policy rate decision keeps interest rates stable", "Wire C", 3, ticker="TD.TO"),
        _news_row("Five dividend stocks for your TFSA, including TD", "Listicle", 4, ticker="TD.TO"),
    ]}
    candidates = StockNewsService._parse_items(payload, aliases={"TD.TO"}, company="The Toronto-Dominion Bank", symbol="TD.TO")
    selected = StockNewsService._rank_and_select(candidates, Counter())
    assert {(item.relevance, item.publisher) for item in selected} == {
        ("direct", "Wire A"), ("direct", "Wire B"), ("market", "Wire C")
    }


@pytest.mark.parametrize(("symbol", "company", "title"), [
    ("TD.TO", "The Toronto-Dominion Bank", "TD Bank Group announces quarterly results"),
    ("ENB.TO", "Enbridge Inc.", "Enbridge announces new pipeline project"),
    ("CNQ.TO", "Canadian Natural Resources", "Canadian Natural reports production update"),
    ("VNP.TO", "5N Plus Inc.", "5N+ announces gallium arsenide production expansion"),
])
def test_canadian_issuer_headlines_are_direct(symbol: str, company: str, title: str) -> None:
    relevance, reason = _classification({"title": title}, aliases={symbol}, company=company, symbol=symbol)
    assert (relevance, reason) == ("direct", "direct_title")


def test_five_n_official_index_preserves_verified_links_and_short_excerpts() -> None:
    page = '''<div class="news-list__list-el"><div class="news-list__title"><h2>
      <a href='/en/news/5n-reports-results/'>5N Plus reports second quarter results</a></h2></div>
      <div class="news-list__info"><p><strong>August 3, 2026 <span>|</span></strong> Montréal</p></div>
      <div class="news-list__text"><p>5N Plus reported revenue of $122.4 million.</p></div></div>
      <div class="news-list__list-el"><h2><a href="https://evil.example/news">5N Plus announces project</a></h2>
      <strong>August 4, 2026</strong></div>'''
    releases = _parse_five_n_releases(page, "VNP.TO")
    assert len(releases) == 1
    assert releases[0].origin == "company_release"
    assert releases[0].published_at.date().isoformat() == "2026-08-03"
    assert releases[0].url == "https://www.5nplus.com/en/news/5n-reports-results/"
    assert releases[0].summary == "5N Plus reported revenue of $122.4 million."


def test_news_endpoint_filters_and_paginates_cached_events(monkeypatch) -> None:
    import httpx
    from app.schemas.stocks import StockNewsSnapshot
    from app.services.stock_news import stock_news_service

    now = datetime.now(UTC)
    items = [StockNewsItem(id=str(index), title=f"Event {index}", summary="",
                           url=f"https://example.com/{index}", publisher="Wire", published_at=now,
                           relevance="direct" if index < 3 else "sector") for index in range(5)]

    async def snapshot(*args, **kwargs):
        return StockNewsSnapshot(ticker="TD", symbol="TD.TO", company="TD", items=items, generated_at=now)

    monkeypatch.setattr(stock_news_service, "get_snapshot", snapshot)
    async def fetch_pages():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            first = await client.get("/api/v1/stocks/TD/news", params={"page": 1, "page_size": 2, "relevance": "direct"})
            second = await client.get("/api/v1/stocks/TD/news", params={"page": 2, "page_size": 2, "relevance": "direct"})
            legacy = await client.get("/api/v1/stocks/TD/news")
            return first, second, legacy

    first, second, legacy = asyncio.run(fetch_pages())
    assert first.status_code == second.status_code == 200
    assert [item["id"] for item in first.json()["items"]] == ["0", "1"]
    assert [item["id"] for item in second.json()["items"]] == ["2"]
    assert first.json()["has_more"] is True
    assert second.json()["has_more"] is False
    assert first.json()["total_items"] == 3
    assert legacy.status_code == 200
    assert legacy.json()["page_size"] == 72
    assert len(legacy.json()["items"]) == 5


def test_company_release_parser_uses_verified_public_pdf_dates(monkeypatch) -> None:
    class Response:
        headers = {"content-type": "text/html"}
        text = '<cnrl-tab title="2026"><cnrl-news-release-card link="/wp-content/uploads/results.pdf" day="6" month="8"><h1 slot="heading">Canadian Natural Announces Quarterly Results</h1></cnrl-news-release-card></cnrl-tab>'
        content = text.encode()
        def raise_for_status(self):
            pass

    async def request(*args, **kwargs):
        return Response()

    monkeypatch.setattr("app.services.stock_news.shared_http_client.request", request)
    releases = asyncio.run(StockNewsService._company_releases("CNQ.TO"))
    assert [(item.origin, item.published_at.date().isoformat()) for item in releases] == [("company_release", "2026-08-06")]
    assert releases[0].url == "https://www.cnrl.com/wp-content/uploads/results.pdf"


@pytest.mark.usefixtures("news_now")
def test_secondary_source_failure_keeps_yahoo_direct_news(monkeypatch) -> None:
    service = StockNewsService()
    async def search(*, query: str, language: str, region: str = "CA"):
        return {"news": [_news_row("Canadian Natural reports quarterly earnings", "Independent Wire", 1)]}
    async def unavailable(symbol: str):
        raise RuntimeError("source offline")
    monkeypatch.setattr(service, "_search", search)
    monkeypatch.setattr(service, "_company_releases", unavailable)
    snapshot = asyncio.run(service._load(symbol="CNQ.TO", company="Canadian Natural Resources", language="en"))
    assert snapshot.status == "ok"
    assert len(snapshot.items) == 1
    assert snapshot.coverage_note == "Recent coverage is limited to available sources."


def test_no_direct_or_sector_news_is_honest(monkeypatch) -> None:
    service = StockNewsService()
    async def search(*, query: str, language: str, region: str = "CA"):
        return {"news": [_news_row("TFSA stocks to buy for retirement", "Listicle", 1)]}
    async def no_releases(symbol: str):
        return []
    monkeypatch.setattr(service, "_search", search)
    monkeypatch.setattr(service, "_company_releases", no_releases)
    snapshot = asyncio.run(service._load(symbol="CNQ.TO", company="Canadian Natural Resources", language="en"))
    assert snapshot.status == "partial"
    assert snapshot.items == []


def test_every_source_failing_is_distinguished_from_no_recent_news(monkeypatch) -> None:
    service = StockNewsService()

    async def failed_search(*, query: str, language: str, region: str = "CA"):
        raise RuntimeError("provider offline")

    async def failed_releases(symbol: str):
        raise RuntimeError("official index offline")

    monkeypatch.setattr(service, "_search", failed_search)
    monkeypatch.setattr(service, "_company_releases", failed_releases)
    snapshot = asyncio.run(service._load(symbol="VNP.TO", company="5N Plus Inc.", language="en"))
    assert snapshot.status == "unavailable"
    assert snapshot.items == []
    assert snapshot.detail == "All stock news sources are temporarily unavailable"


def test_enbridge_index_uses_official_dates_links_and_excerpts() -> None:
    page = '''<div class="news-items">
      <div class="news-feed-item"><p class="news-feed-date">October 5, 2026</p>
        <h3 class="news-item-title">Enbridge Reports Third Quarter Results</h3>
        <p class="news-feed-intro">Enbridge reported revenue of CDN$4.2 billion, compared with CDN$4.0 billion a year earlier.</p>
        <a href="/media-center/news/details?id=123892&amp;lang=en">Read More</a></div>
      <div class="news-feed-item"><p class="news-feed-date">September 9, 2026</p>
        <h3 class="news-item-title">Enbridge to Acquire Tallgrass Transport Business</h3>
        <p class="news-feed-intro">Enbridge agreed to acquire the crude transportation business.</p>
        <a href="/media-center/news/details?id=123889&amp;lang=en">Read More</a></div>
      <div class="news-feed-item"><p class="news-feed-date">September 99, 2026</p>
        <h3 class="news-item-title">Enbridge Invalid Date</h3>
        <a href="/media-center/news/details?id=123900">Read More</a></div>
      <div class="news-feed-item"><p class="news-feed-date">October 4, 2026</p>
        <h3 class="news-item-title">Enbridge Unsafe Link</h3>
        <a href="https://evil.example/article">Read More</a></div>
    </div>'''
    items = _parse_enbridge_releases(page, "ENB.TO")
    assert len(items) == 2
    assert items[0].published_at.date().isoformat() == "2026-10-05"
    assert items[0].url == "https://www.enbridge.com/media-center/news/details?id=123892&lang=en"
    assert "CDN$4.2 billion" in items[0].summary
    assert [item.event_type for item in items] == ["results", "acquisition"]


def test_enbridge_index_structure_change_is_reported() -> None:
    import pytest
    with pytest.raises(ValueError, match="structure_changed"):
        _parse_enbridge_releases("<html><h1>News Releases</h1></html>", "ENB.TO")


@pytest.mark.usefixtures("news_now")
def test_enbridge_aggregates_official_events_beyond_three_yahoo_results(monkeypatch) -> None:
    service = StockNewsService()
    yahoo = [
        _news_row("Enbridge reports third quarter earnings", "Wire", 1, ticker="ENB.TO"),
        _news_row("Enbridge announces acquisition of Tallgrass", "Wire", 2, ticker="ENB.TO"),
        _news_row("Enbridge announces new pipeline operations", "Wire", 3, ticker="ENB.TO"),
    ]
    async def search(*, query: str, language: str, region: str = "CA"):
        return {"news": yahoo}
    async def releases(symbol: str):
        assert symbol == "ENB.TO"
        return _parse_enbridge_releases('''
          <div class="news-feed-item"><p class="news-feed-date">October 20, 2026</p>
            <h3 class="news-item-title">Enbridge announces acquisition of Tallgrass</h3>
            <p class="news-feed-intro">Enbridge signed the Tallgrass acquisition agreement.</p>
            <a href="/media-center/news/details?id=1001">Read More</a></div>
          <div class="news-feed-item"><p class="news-feed-date">October 18, 2026</p>
            <h3 class="news-item-title">Enbridge closes equity financing</h3>
            <p class="news-feed-intro">Enbridge closed its common equity financing.</p>
            <a href="/media-center/news/details?id=1002">Read More</a></div>
          <div class="news-feed-item"><p class="news-feed-date">October 16, 2026</p>
            <h3 class="news-item-title">Enbridge appoints new chief executive officer</h3>
            <p class="news-feed-intro">The board appointed a new chief executive officer.</p>
            <a href="/media-center/news/details?id=1003">Read More</a></div>
          <div class="news-feed-item"><p class="news-feed-date">October 14, 2026</p>
            <h3 class="news-item-title">Enbridge declares quarterly dividend</h3>
            <p class="news-feed-intro">The company declared a quarterly dividend.</p>
            <a href="/media-center/news/details?id=1004">Read More</a></div>''', symbol)
    monkeypatch.setattr(service, "_search", search)
    monkeypatch.setattr(service, "_company_releases", releases)
    snapshot = asyncio.run(service._load(symbol="ENB.TO", company="Enbridge Inc.", language="en"))
    assert len(snapshot.items) > len(yahoo)
    assert sum(item.origin == "company_release" for item in snapshot.items) >= 3
    assert len({item.event_type for item in snapshot.items}) >= 3
