from __future__ import annotations

from datetime import UTC, datetime
from time import monotonic
from typing import Any

from app.core.resilience import shared_http_client
from app.core.telemetry import reliability_monitor
from app.data.etf_catalog import ETF_CATALOG
from app.schemas.stocks import Observation
from app.services.observations import market_observation
from app.services.tsx60 import TSX60
from app.schemas.workspace import (
    DataQualityEndpoint,
    DataQualityMetric,
    DataQualitySnapshot,
    DataQualitySource,
)
from app.services.calendar import calendar_service
from app.services.cockpit import cockpit_service
from app.services.etf import etf_service
from app.services.etf_holdings import etf_holdings_service
from app.services.fundamentals import fundamentals_service
from app.services.insiders import insider_service
from app.services.ipo import ipo_service
from app.services.market_data import market_data_service
from app.services.news import news_service
from app.services.psychology import psychology_service
from app.services.screener import screener_service
from app.services.tsx_composite_universe import tsx_composite_universe_service


_STARTED_AT = monotonic()


def _age(timestamp: float) -> float | None:
    if not timestamp:
        return None
    return max(0.0, monotonic() - timestamp)


def _latest_language_cache(
    cached: Any,
    cached_at: Any,
) -> tuple[Any | None, float]:
    """Return the freshest localized snapshot without treating dict.items as data."""
    if not isinstance(cached, dict):
        return cached, float(cached_at) if isinstance(cached_at, (int, float)) else 0.0
    if not cached:
        return None, 0.0

    timestamps = cached_at if isinstance(cached_at, dict) else {}
    language = max(cached, key=lambda key: float(timestamps.get(key, 0.0)))
    return cached[language], float(timestamps.get(language, 0.0))


def _cached_source(
    *,
    key: str,
    label: str,
    category: str,
    cached,
    count: int,
    source: str,
    detail: str,
    cached_at: float = 0,
    ttl: float | None = None,
    coverage: tuple[int, int] | None = None,
    feeds=(),
    quotes=None,
    on_demand: bool = False,
    official: bool = False,
) -> DataQualitySource:
    checked = datetime.now(UTC)
    age = _age(cached_at)
    expired = age is not None and ttl is not None and age > ttl
    states = [feed.status for feed in feeds]
    failed = bool(states) and all(s == "unavailable" for s in states)
    impaired = any(s not in {"ok", "available"} for s in states)
    # IPO can retain just one verified list while its siblings are current.
    retained = key == "ipo" and any(getattr(feed, "stale", False) for feed in feeds)
    fallback = expired or retained or "stale" in states or (failed and count > 0)
    technical = "unknown"
    if failed:
        technical = "unavailable"
    elif impaired or expired:
        technical = "degraded"
    elif states or (cached is not None and age is not None):
        technical = "ok"

    # Feed statuses can establish a successful empty response. For an
    # unobserved or failed feed the number of actual records is unknown.
    available = cached is not None and (count > 0 or bool(states) and not impaired)
    availability = "available" if available else "unavailable" if failed else "unknown"
    quality = Observation(
        checked_at=checked, availability=availability, fallback=fallback,
        provenance="official" if official else "derived" if category == "Analyse" else "provider",
        reason="source_unavailable" if failed else "cache_fallback" if fallback else None,
    )
    if quotes:
        dates = [getattr(q, "quote_as_of", None) or getattr(q, "timestamp", None) for q in quotes]
        oldest = min(dates) if all(isinstance(d, datetime) and d.tzinfo for d in dates) else None
        quality = market_observation(
            oldest, checked, currency="CAD",
            # Mixed ETF lists have no common verified trading calendar.
            exchange="TSX" if key in {"quotes", "screener-tsx60", "screener-composite"} else "",
            delayed=any(getattr(q, "delayed", True) for q in quotes),
            demo=any(getattr(q, "source", "").startswith("demo") for q in quotes),
            fallback=fallback or any(getattr(q, "fallback", False)
                                     or getattr(getattr(q, "quality", None), "fallback", False)
                                     for q in quotes),
        )
        quality.availability = availability
    # Publication, planned event and build times are not observation times.
    seconds = ((checked - quality.as_of).total_seconds()
               if quality.as_of and quality.as_of <= checked else None)
    covered, total = coverage if coverage and (available or states) else (None, None)
    percent = 100 * covered / total if total and covered is not None else None
    if failed and not available:
        status = "unavailable"
    elif cached is None:
        status = "idle"
    elif impaired and any(s in {"ok", "available"} for s in states):
        # A single feed on fallback does not make the entire calendar stale.
        status = "degraded"
    elif quality.freshness == "stale" or quality.fallback:
        status = "stale"
    elif (technical != "ok" or quality.freshness == "unknown"
          or quality.provenance == "demo" or percent is not None and percent < 100):
        status = "degraded"
    else:
        status = "healthy"
    return DataQualitySource(
        key=key, label=label, category=category, status=status, technical_status=technical,
        coverage_percent=percent, coverage_count=covered, coverage_total=total,
        coverage_unit=("feeds" if key == "calendar" else "instruments") if total else None,
        freshness_seconds=round(seconds, 1) if seconds is not None else None,
        cache_age_seconds=round(age, 1) if age is not None else None,
        quality=quality, item_count=count if available else None, source=source, detail=detail,
        limitation="on_demand" if on_demand else "feed" if official else "delayed" if quotes else "unknown",
    )


def _coverage(rows, expected: set[str]) -> tuple[int, int]:
    symbols = {getattr(row, "symbol", "") for row in rows}
    return len(symbols & expected), len(expected)



class DataQualityService:
    def snapshot(self) -> DataQualitySnapshot:
        metrics = shared_http_client.metrics
        request_count = max(metrics.requests, 1)
        retry_rate = metrics.retries / request_count * 100
        failure_rate = metrics.failures / request_count * 100
        reliability = reliability_monitor.snapshot()
        api_error_rate = float(reliability["error_rate_5xx"])

        cockpit = cockpit_service._cached
        tsx60_cache = screener_service._cache.get("tsx60")
        tsx60_cached_at, tsx60_screener = (
            tsx60_cache if tsx60_cache is not None else (0.0, None)
        )
        composite_cache = screener_service._cache.get("composite")
        composite_cached_at, composite_screener = (
            composite_cache if composite_cache is not None else (0.0, None)
        )
        composite_universe_cache = tsx_composite_universe_service._cache
        composite_universe_cached_at, composite_universe = (
            composite_universe_cache
            if composite_universe_cache is not None
            else (0.0, None)
        )
        screener_warmed = tsx60_screener is not None or composite_screener is not None
        news, news_cached_at = _latest_language_cache(
            news_service._cached,
            news_service._cached_at,
        )
        calendar, calendar_cached_at = _latest_language_cache(
            calendar_service._cached,
            calendar_service._cached_at,
        )
        calendar_feeds = calendar.source_statuses if calendar else []
        impaired = [feed.source for feed in calendar_feeds if feed.status != "ok"]
        psychology = psychology_service._cached
        ipo = ipo_service._cached
        tsx_symbols = {entry.symbol for entry in TSX60}
        etfs = {entry["ticker"] for entry in ETF_CATALOG}
        etf_quotes = {k: q for k, q in etf_service._quote_cache.items() if k in etfs}

        sources: list[DataQualitySource] = [
            _cached_source(
                key="quotes",
                label="Cotations TSX 60",
                category="Marché",
                cached=cockpit,
                cached_at=cockpit_service._cached_at,
                ttl=cockpit_service.cache_ttl_seconds,
                count=len(cockpit.constituents) if cockpit else 0,
                source="Yahoo public + secours Anatole",
                detail="Prix, variation de séance, volume et largeur du marché.",
                quotes=cockpit.constituents if cockpit else None,
                coverage=_coverage(cockpit.constituents, tsx_symbols) if cockpit else None,
            ),
            _cached_source(
                key="screener-tsx60",
                label="Screener TSX 60",
                category="Analyse",
                cached=tsx60_screener,
                cached_at=tsx60_cached_at,
                ttl=screener_service.tsx60_cache_ttl_seconds,
                count=len(tsx60_screener.items) if tsx60_screener else 0,
                source="Yahoo public + moteur Anatole",
                detail="Historique, RSI, momentum, volume relatif et score.",
                quotes=tsx60_screener.items if tsx60_screener else None,
                coverage=_coverage(tsx60_screener.items, tsx_symbols) if tsx60_screener else None,
            ),
            _cached_source(
                key="screener-composite",
                label="Screener S&P/TSX Composite",
                category="Analyse",
                cached=composite_screener,
                cached_at=composite_cached_at,
                ttl=screener_service.composite_cache_ttl_seconds,
                count=len(composite_screener.items) if composite_screener else 0,
                source="BlackRock XIC + Yahoo public + moteur Anatole",
                detail="Univers Composite, historique, RSI, momentum, volume relatif et score.",
                quotes=composite_screener.items if composite_screener else None,
            ),
            _cached_source(
                key="tsx-composite-universe",
                label="Univers S&P/TSX Composite",
                category="Marché",
                cached=composite_universe,
                cached_at=composite_universe_cached_at,
                ttl=tsx_composite_universe_service.cache_ttl_seconds,
                count=len(composite_universe) if composite_universe else 0,
                source="Positions officielles BlackRock XIC",
                detail="Liste opérationnelle des sociétés canadiennes du Composite, hors espèces et dérivés.",
                official=True,
            ),
            _cached_source(
                key="etf-directory",
                label="Répertoire ETF",
                category="ETF",
                cached=etf_quotes or None,
                cached_at=getattr(etf_service, "_last_full_refresh", 0.0),
                ttl=300,
                count=len(etf_quotes),
                source="Catalogue Anatole + Yahoo public",
                detail="Catalogue complet toujours disponible; cotations enrichies en arrière-plan.",
                quotes=list(etf_quotes.values()),
                coverage=(len(etf_quotes), len(etfs)),
            ),
            _cached_source(
                key="etf-holdings",
                label="Participations ETF",
                category="ETF",
                cached=etf_holdings_service._snapshot_cache or None,
                on_demand=True,
                count=len(etf_holdings_service._snapshot_cache),
                source="Fournisseurs ETF + yfinance",
                detail="Compositions chargées à la demande puis mises en cache.",
            ),
            _cached_source(
                key="news",
                label="Actualités officielles",
                category="Découverte",
                cached=news,
                cached_at=news_cached_at,
                ttl=news_service.cache_ttl_seconds,
                count=len(news.items) if news else 0,
                source="Banque du Canada + Statistique Canada",
                detail="Flux RSS/Atom officiels avec déduplication et sentiment lexical.",
                feeds=getattr(news, "source_statuses", ()),
                official=True,
            ),
            _cached_source(
                key="calendar",
                label="Calendrier économique",
                category="Découverte",
                cached=calendar,
                cached_at=calendar_cached_at,
                ttl=calendar_service.cache_ttl_seconds,
                count=len(calendar.events) if calendar else 0,
                source="Banque du Canada + Statistique Canada",
                detail=("Source(s) en repli ou indisponible(s) — " + ", ".join(impaired)
                        if impaired else "Événements officiels canadiens, importance et catégories."),
                feeds=calendar_feeds, official=True,
                coverage=(len(calendar_feeds) - len(impaired), len(calendar_feeds))
                if calendar_feeds else None,
            ),
            _cached_source(
                key="psychology",
                label="Psychologie du marché",
                category="Analyse",
                cached=psychology,
                cached_at=psychology_service._cached_at,
                ttl=psychology_service.cache_ttl_seconds,
                count=len(psychology.components) if psychology else 0,
                source="TSX Composite + largeur TSX 60",
                detail="Momentum, volatilité, tendance et leadership sectoriel.",
            ),
            _cached_source(
                key="ipo",
                label="IPO et nouvelles inscriptions",
                category="Découverte",
                cached=ipo,
                cached_at=ipo_service._cached_at,
                ttl=getattr(ipo, "refresh_after_seconds", 3600),
                count=len(ipo.items) if ipo else 0,
                source="TMX + SEC EDGAR",
                detail="Sources officielles canadiennes et américaines.",
                feeds=getattr(ipo, "sources", ()), official=True,
            ),
            _cached_source(
                key="insiders",
                label="Transactions d’initiés",
                category="Découverte",
                cached=insider_service._snapshot_cache or None, on_demand=True,
                count=len(insider_service._snapshot_cache),
                source="SEDI/Yahoo + SEC Form 4",
                detail="Scans à la demande avec cache par marché, période et univers.",
            ),
            _cached_source(
                key="fundamentals",
                label="Fondamentaux",
                category="Sociétés",
                cached=fundamentals_service._cache or None, on_demand=True,
                count=len(fundamentals_service._cache),
                source="Documents officiels + Yahoo statements",
                detail="Résultats, états financiers et consensus chargés à la demande.",
            ),
        ]

        degraded = sum(item.status in {"degraded", "stale", "unavailable"} for item in sources)
        active_sources = sum(item.status != "idle" for item in sources)
        measured = [item.coverage_percent for item in sources if item.coverage_percent is not None]
        average_coverage = sum(measured) / len(measured) if measured else None

        provider_penalty = 20 if market_data_service.demo_mode else 0
        failure_penalty = min(25.0, failure_rate * 2.5)
        retry_penalty = min(12.0, retry_rate * 0.35)
        degraded_penalty = degraded * 4.0
        idle_penalty = max(0, len(sources) - active_sources) * 1.0
        api_penalty = min(20.0, api_error_rate * 4.0)
        score = max(
            0.0,
            min(
                100.0,
                100
                - provider_penalty
                - failure_penalty
                - retry_penalty
                - degraded_penalty
                - idle_penalty
                - api_penalty,
            ),
        )
        status = (
            "Excellent"
            if score >= 90
            else "Bon"
            if score >= 75
            else "Dégradé"
            if score >= 50
            else "Critique"
        )

        recommendations: list[str] = []
        if market_data_service.demo_mode:
            recommendations.append(
                "Le fournisseur est en mode démonstration; active MARKET_DATA_PROVIDER=yahoo en production."
            )
        if failure_rate >= 3:
            recommendations.append(
                "Le taux d’échec upstream est élevé; consulte les logs Render avec le X-Request-ID."
            )
        if retry_rate >= 10:
            recommendations.append(
                "Les sources publiques demandent de nombreux retries; évite les rafraîchissements manuels répétés."
            )
        if api_error_rate >= 1:
            recommendations.append(
                "Le taux HTTP 5xx du processus dépasse 1 %; utilise le X-Request-ID pour isoler les routes concernées."
            )
        if float(reliability["p95_duration_ms"]) >= 2500:
            recommendations.append(
                "Le temps de réponse p95 dépasse 2,5 s; vérifie les routes lentes avant le prochain déploiement."
            )
        if degraded:
            recommendations.append(
                "Ouvre les cartes dégradées ci-dessous pour identifier la source ou le cache concerné."
            )
        if not recommendations:
            recommendations.append(
                "Aucune action urgente. Les sources inactives se réchauffent à la première ouverture de leur section."
            )

        metric_items = [
            DataQualityMetric(
                key="provider",
                label="Mode fournisseur",
                value="Démonstration" if market_data_service.demo_mode else "Données publiques",
                status="degraded" if market_data_service.demo_mode else "healthy",
                detail="Source active pour les cotations et historiques de marché.",
            ),
            DataQualityMetric(
                key="coverage",
                label="Couverture moyenne",
                value=f"{average_coverage:.0f} %" if measured else "—",
                status="neutral" if not measured else "healthy" if average_coverage >= 70 else "degraded",
                detail=f"{len(measured)} sources avec un dénominateur vérifiable.",
            ),
            DataQualityMetric(
                key="upstream",
                label="Échecs upstream",
                value=f"{failure_rate:.1f} %" if metrics.requests else "—",
                status="neutral" if not metrics.requests else "healthy" if failure_rate < 2 else "degraded" if failure_rate < 8 else "critical",
                detail=f"{metrics.failures} échecs sur {metrics.requests} requêtes externes.",
            ),
            DataQualityMetric(
                key="retries",
                label="Retries externes",
                value=f"{retry_rate:.1f} %" if metrics.requests else "—",
                status="neutral" if not metrics.requests else "healthy" if retry_rate < 8 else "degraded",
                detail=f"Pic de {metrics.peak_active} requêtes simultanées; limite globale configurée à 6.",
            ),
            DataQualityMetric(
                key="api-5xx",
                label="Erreurs API 5xx",
                value=f"{api_error_rate:.2f} %" if reliability['total_requests'] else "—",
                status="neutral" if not reliability['total_requests'] else "healthy" if api_error_rate < 1 else "degraded" if api_error_rate < 5 else "critical",
                detail=f"{reliability['total_5xx']} réponses 5xx sur {reliability['total_requests']} requêtes reçues.",
            ),
            DataQualityMetric(
                key="api-p95",
                label="Latence API p95",
                value=f"{float(reliability['p95_duration_ms']):.0f} ms" if reliability['total_requests'] else "—",
                status="neutral" if not reliability['total_requests'] else "healthy" if float(reliability["p95_duration_ms"]) < 1500 else "degraded" if float(reliability["p95_duration_ms"]) < 4000 else "critical",
                detail=f"{reliability['slow_requests']} requêtes ont dépassé 2,5 secondes.",
            ),
            DataQualityMetric(
                key="uptime",
                label="Disponibilité du processus",
                value=f"{(monotonic() - _STARTED_AT) / 3600:.1f} h",
                status="neutral",
                detail="Temps écoulé depuis le démarrage du processus FastAPI courant.",
            ),
        ]

        endpoints = [
            DataQualityEndpoint(path="/health", label="Santé API", status="available", detail="Liveness locale sans dépendance externe."),
            DataQualityEndpoint(path="/api/v1/market/cockpit", label="Cockpit", status="available" if cockpit else "not_warmed", detail="Cache conservé en cas de panne temporaire."),
            DataQualityEndpoint(path="/api/v1/discovery/screener", label="Screener", status="available" if screener_warmed else "not_warmed", detail="Caches distincts TSX 60 et Composite, historique groupé et limitation de concurrence."),
            DataQualityEndpoint(path="/api/v1/discovery/etfs/{ticker}/holdings", label="Participations ETF", status="available", detail="Chargement à la demande avec cache de composition."),
            DataQualityEndpoint(path="/api/v1/discovery/ipo", label="IPO", status="available" if ipo else "not_warmed", detail="TMX et SEC EDGAR; dernières données conservées en secours."),
            DataQualityEndpoint(path="/api/v1/discovery/insiders", label="Initiés", status="available" if insider_service._snapshot_cache else "not_warmed", detail="Scans limités pour protéger l’API publique."),
            DataQualityEndpoint(path="/api/v1/analysis/terminal", label="Terminal Pro", status="available" if screener_warmed else "not_warmed", detail="Réutilise les caches Cockpit et Screener."),
            DataQualityEndpoint(path="/api/v1/workspace/portfolio", label="Portefeuille", status="available", detail="Analyse à la demande; positions stockées uniquement dans le navigateur."),
            DataQualityEndpoint(path="/api/v1/reliability/status", label="Observabilité v0.8", status="available", detail="Latence, taux 5xx, erreurs récentes et signalements bêta du processus courant."),
        ]

        return DataQualitySnapshot(
            overall_score=round(score, 1),
            overall_status=status,
            provider_mode="demo" if market_data_service.demo_mode else "public",
            uptime_seconds=round(monotonic() - _STARTED_AT, 1),
            metrics=metric_items,
            sources=sources,
            endpoints=endpoints,
            recommendations=recommendations,
            generated_at=datetime.now(UTC),
            refresh_after_seconds=60,
        )


data_quality_service = DataQualityService()
