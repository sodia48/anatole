from __future__ import annotations

import asyncio
import logging
import math
import statistics
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from time import monotonic

from app.core.resilience import AsyncStaleCache
from app.schemas.stocks import Candle, Quote
from app.schemas.workspace import (
    PortfolioAllocation,
    PortfolioAnalyzeRequest,
    PortfolioContributor,
    PortfolioPerformancePoint,
    PortfolioPositionSnapshot,
    PortfolioRisk,
    PortfolioSnapshot,
)
from app.services.market_data import market_data_service
from app.services.portfolio_risk_lab import LastGoodBatch, risk_sample
from app.services.bank_of_canada import bank_of_canada_valet_service
from app.services.currency_conversion import currency_conversion_service
from app.services.portfolio_symbols import distinguish_listings, portfolio_provider_ticker
from app.services.portfolio_intelligence import (
    build_correlation_matrix,
    build_horizon_results,
    build_portfolio_risk_reading,
    build_stress_tests,
)
from app.services.portfolio_intelligence_v12 import (
    build_attribution, build_correlation_clusters, build_factor_sensitivities,
    build_risk_contributions,
)
from app.services.portfolio_sectors import direct_metadata

logger = logging.getLogger(__name__)


TRADING_DAYS = 252
RISK_FREE_RATE_PERCENT = 3.0


def _returns(candles: list[Candle]) -> dict[int, float]:
    output: dict[int, float] = {}
    for previous, current in zip(candles, candles[1:], strict=False):
        if previous.close:
            output[current.time // 86_400] = current.close / previous.close - 1
    return output


def _momentum(candles: list[Candle], sessions: int = 20) -> float | None:
    if len(candles) <= sessions or candles[-sessions - 1].close == 0:
        return None
    return (candles[-1].close / candles[-sessions - 1].close - 1) * 100


def _average_volume(candles: list[Candle], sessions: int = 20) -> float | None:
    if not candles:
        return None
    sample = candles[-sessions:] if len(candles) >= sessions else candles
    return sum(item.volume for item in sample) / len(sample)


def _position_score(
    *,
    change_percent: float,
    momentum: float | None,
    relative_volume: float | None,
    rsi: float | None,
    trend: str,
) -> float | None:
    if momentum is None or relative_volume is None:
        return None
    score = 50.0
    score += max(-18.0, min(18.0, momentum * 1.8))
    score += max(-8.0, min(8.0, change_percent * 2.0))
    score += max(-5.0, min(8.0, (relative_volume - 1.0) * 8.0))
    score += {"Haussière": 12.0, "Mixte": 2.0, "Baissière": -14.0}.get(
        trend,
        0.0,
    )
    if rsi is not None:
        if 48 <= rsi <= 68:
            score += 6.0
        elif rsi >= 80 or rsi <= 25:
            score -= 8.0
    return round(max(0.0, min(100.0, score)), 1)


def _risk_statistics(
    returns: list[float],
    benchmark_returns: list[float | None],
) -> tuple[float | None, float | None, float | None, float | None]:
    if len(returns) < 5:
        return None, None, None, None

    volatility = statistics.stdev(returns) * math.sqrt(TRADING_DAYS) * 100
    daily_rf = (1 + RISK_FREE_RATE_PERCENT / 100) ** (1 / TRADING_DAYS) - 1
    sharpe = None
    if len(returns) >= 20 and statistics.stdev(returns) > 1e-12:
        sharpe = (
            (statistics.mean(returns) - daily_rf)
            / statistics.stdev(returns)
            * math.sqrt(TRADING_DAYS)
        )

    beta = None
    aligned = [
        (portfolio_return, benchmark_return)
        for portfolio_return, benchmark_return in zip(
            returns,
            benchmark_returns,
            strict=False,
        )
        if benchmark_return is not None
    ]
    if len(aligned) >= 20:
        aligned_portfolio = [item[0] for item in aligned]
        aligned_benchmark = [item[1] for item in aligned]
        variance = statistics.variance(aligned_benchmark)
        if variance > 1e-12:
            left_mean = statistics.mean(aligned_portfolio)
            right_mean = statistics.mean(aligned_benchmark)
            covariance = sum(
                (left - left_mean) * (right - right_mean)
                for left, right in zip(
                    aligned_portfolio,
                    aligned_benchmark,
                    strict=False,
                )
            ) / (len(aligned) - 1)
            beta = covariance / variance

    level = 100.0
    peak = 100.0
    worst = 0.0
    for value in returns:
        level *= 1 + value
        peak = max(peak, level)
        if peak:
            worst = min(worst, level / peak - 1)

    return volatility, beta, worst * 100, sharpe


def _risk_level(
    volatility: float | None,
    top_position: float,
    drawdown: float | None,
) -> str | None:
    if volatility is None or drawdown is None:
        return None
    risk_points = 0
    if volatility is not None:
        risk_points += 0 if volatility < 18 else 1 if volatility < 28 else 2
    risk_points += 0 if top_position < 25 else 1 if top_position < 40 else 2
    if drawdown is not None:
        risk_points += 0 if drawdown > -12 else 1 if drawdown > -25 else 2
    if risk_points <= 1:
        return "Faible"
    if risk_points <= 3:
        return "Modéré"
    if risk_points <= 4:
        return "Élevé"
    return "Très élevé"


def _pnl_percent(pnl: float, cost_basis: float) -> float | None:
    return pnl / cost_basis * 100 if cost_basis else None


def _covered_performance(
    return_maps: dict[str, dict[int, float]],
    weights: dict[str, float],
    benchmark_map: dict[int, float],
) -> tuple[list[float], list[float | None], list[PortfolioPerformancePoint], float]:
    all_days = sorted(set().union(*(values.keys() for values in return_maps.values())) if return_maps else set())
    portfolio_returns: list[float] = []
    benchmark_returns: list[float | None] = []
    performance: list[PortfolioPerformancePoint] = []
    portfolio_level = 100.0
    benchmark_level = 100.0
    daily_coverages: list[float] = []
    for day in all_days:
        available = [symbol for symbol, values in return_maps.items() if day in values]
        available_weight = sum(weights[symbol] for symbol in available)
        daily_coverages.append(available_weight)
        if not available or available_weight < 0.70:
            continue
        if not performance:
            performance.append(PortfolioPerformancePoint(
                time=max(0, (day - 1) * 86_400),
                portfolio=100.0,
                benchmark=100.0 if benchmark_map else None,
            ))
        daily_return = sum(weights[symbol] * return_maps[symbol][day] for symbol in available)
        portfolio_level *= 1 + daily_return
        portfolio_returns.append(daily_return)
        benchmark_value = benchmark_map.get(day)
        if benchmark_value is not None:
            benchmark_level *= 1 + benchmark_value
        benchmark_returns.append(benchmark_value)
        performance.append(PortfolioPerformancePoint(
            time=day * 86_400,
            portfolio=round(portfolio_level, 4),
            benchmark=round(benchmark_level, 4) if benchmark_value is not None else None,
        ))
    coverage = (
        min(100.0, max(0.0, sum(daily_coverages) / len(daily_coverages) * 100))
        if daily_coverages else 0.0
    )
    return portfolio_returns, benchmark_returns, performance, coverage


def _allocation(
    positions: list[PortfolioPositionSnapshot],
    attribute: str,
) -> list[PortfolioAllocation]:
    values: dict[str, float] = defaultdict(float)
    total = sum(item.market_value for item in positions) or 1.0
    for item in positions:
        raw_key = getattr(item, attribute)
        if raw_key is None and attribute == "native_currency":
            raw_key = item.currency
        values[str(raw_key)] += item.market_value
    return [
        PortfolioAllocation(
            key=key.casefold().replace(" ", "-"),
            label=key,
            value=round(value, 2),
            weight_percent=round(value / total * 100, 2),
        )
        for key, value in sorted(
            values.items(),
            key=lambda entry: entry[1],
            reverse=True,
        )
    ]


class PortfolioService:
    # La valorisation doit gagner la course aux connexions HTTP.
    fast_quote_deadline_seconds = 4.0

    # Les historiques quotidiens changent lentement : on peut les réutiliser
    # plusieurs minutes sans figer les cotations de séance.
    core_history_deadline_seconds = 5.0
    optional_history_deadline_seconds = 2.0
    driver_deadline_seconds = 1.25
    history_cache_fresh_seconds = 30 * 60.0
    history_cache_stale_seconds = 24 * 60 * 60.0
    driver_cache_fresh_seconds = 30 * 60.0
    driver_cache_stale_seconds = 24 * 60 * 60.0

    def __init__(self) -> None:
        # Cache par instance : le singleton de production le conserve entre les
        # requêtes, tandis que chaque test PortfolioService() reste isolé.
        self._core_history_cache: AsyncStaleCache[
            tuple[tuple[str, ...], str, str],
            dict[str, list[Candle]],
        ] = AsyncStaleCache(
            max_entries=256,
            metric_namespace="portfolio-core-history",
        )
        self._driver_history_cache: AsyncStaleCache[
            tuple[tuple[str, ...], str, str],
            dict[str, list[Candle]],
        ] = AsyncStaleCache(
            max_entries=32,
            metric_namespace="portfolio-driver-history",
        )

    async def _cached_history_batch(
        self,
        tickers: list[str],
        *,
        optional: bool,
    ) -> dict[str, list[Candle]]:
        normalized = tuple(sorted(dict.fromkeys(tickers)))
        key = (normalized, "1y", "1d")
        cache = (
            self._driver_history_cache
            if optional
            else self._core_history_cache
        )
        deadline = (
            self.optional_history_deadline_seconds
            if optional
            else self.core_history_deadline_seconds
        )
        concurrency = 2 if optional else 10
        attempts = 1
        return await cache.get_or_load(
            key,
            lambda: market_data_service.get_history_many_strict(
                list(normalized),
                range_="1y",
                interval="1d",
                concurrency=concurrency,
                deadline_seconds=deadline,
                attempts=attempts,
                exact_symbols=True,
            ),
            fresh_seconds=(
                self.driver_cache_fresh_seconds
                if optional
                else self.history_cache_fresh_seconds
            ),
            stale_seconds=(
                self.driver_cache_stale_seconds
                if optional
                else self.history_cache_stale_seconds
            ),
            on_stale=LastGoodBatch,
        )

    async def _canada_10y_driver(
        self,
    ) -> tuple[list[tuple[int, float]], bool]:
        if market_data_service.demo_mode:
            return [], False
        try:
            yields = await asyncio.wait_for(
                bank_of_canada_valet_service.yields(),
                timeout=self.driver_deadline_seconds,
            )
            return yields.get("V39055", []), False
        except Exception:  # noqa: BLE001
            return [], True

    async def _fx_rates(
        self,
        currencies: set[str],
        base_currency: str,
    ) -> tuple[dict[str, float | None], list[str]]:
        notes: list[str] = []
        requested = sorted({
            value.strip().upper()
            for value in currencies
            if value
        })
        if base_currency not in requested:
            requested.append(base_currency)

        cad_rates = await asyncio.gather(
            *(currency_conversion_service.rate_to_cad(currency) for currency in requested),
            return_exceptions=True,
        )
        to_cad: dict[str, float | None] = {}
        for currency, result in zip(requested, cad_rates, strict=False):
            to_cad[currency] = None if isinstance(result, Exception) else result

        base_to_cad = 1.0 if base_currency == "CAD" else to_cad.get(base_currency)
        if base_to_cad is None or base_to_cad <= 0:
            return (
                {currency: (1.0 if currency == base_currency else None) for currency in requested},
                [f"Conversion vers {base_currency} indisponible."],
            )

        rates: dict[str, float | None] = {}
        for currency in requested:
            if currency == base_currency:
                rates[currency] = 1.0
                continue
            rate_to_cad = to_cad.get(currency)
            if rate_to_cad is None or rate_to_cad <= 0:
                rates[currency] = None
                notes.append(
                    f"Conversion {currency}/{base_currency} indisponible; "
                    "la position est exclue des agrégats."
                )
                continue
            rates[currency] = rate_to_cad / base_to_cad
        return rates, notes

    async def analyze(
        self,
        request: PortfolioAnalyzeRequest,
        *,
        fast: bool = False,
    ) -> PortfolioSnapshot:
        started_at = monotonic()
        request = request.model_copy(update={"positions": distinguish_listings(request.positions)})
        symbols = [item.symbol for item in request.positions]
        provider_symbols = {
            item.symbol: portfolio_provider_ticker(item.symbol, item.market)
            for item in request.positions
        }
        history_tickers = {
            symbol: market_data_service.normalize_ticker(provider_symbol)
            for symbol, provider_symbol in provider_symbols.items()
        }
        benchmark_ticker = market_data_service.normalize_ticker(request.benchmark)
        core_history_tickers = list(dict.fromkeys([
            *history_tickers.values(),
            benchmark_ticker,
        ]))
        optional_history_tickers = ["CL=F", "CAD=X"]
        canada_10y: list[tuple[int, float]] = []
        canada_10y_unavailable = False
        if fast:
            # Un symbole lent ne doit plus bloquer toute la première peinture.
            # Les cotations terminées dans la fenêtre sont rendues immédiatement;
            # les loaders restants continuent à nourrir le cache partagé.
            quotes = await market_data_service.get_quotes(
                list(provider_symbols.values()),
                deadline_seconds=self.fast_quote_deadline_seconds,
            )
            histories = {}
        else:
            # Quotes, historiques principaux, drivers de stress et Banque du
            # Canada démarrent ensemble. La série 10 ans ne rajoute donc plus
            # jusqu'à 1.25 s après le reste du calcul.
            quotes, core_histories, optional_histories, driver_result = await asyncio.gather(
                market_data_service.get_quotes(
                    list(provider_symbols.values()),
                    deadline_seconds=self.fast_quote_deadline_seconds,
                ),
                self._cached_history_batch(
                    core_history_tickers,
                    optional=False,
                ),
                self._cached_history_batch(
                    optional_history_tickers,
                    optional=True,
                ),
                self._canada_10y_driver(),
            )
            canada_10y, canada_10y_unavailable = driver_result
            histories = {
                symbol: core_histories.get(ticker, [])
                for symbol, ticker in history_tickers.items()
            }
            histories[request.benchmark] = core_histories.get(
                benchmark_ticker,
                core_histories.get(request.benchmark, []),
            )
            histories.update(optional_histories)
            available_histories = sum(len(histories.get(symbol, [])) >= 2 for symbol in history_tickers)
            logger.info("portfolio_history positions_requested=%s histories_available=%s",
                        len(history_tickers), available_histories)
            benchmark_points = len(histories.get(request.benchmark, []))
            logger.info(
                "portfolio_history benchmark=%s points=%s status=%s",
                benchmark_ticker,
                benchmark_points,
                "ok" if benchmark_points >= 2 else "unavailable",
            )
        # Exact provider tickers preserve both market and class. A Canadian
        # fallback must never substitute for a missing US listing or vice versa.
        exact = {item.ticker.upper(): item for item in quotes}
        position_quotes = {
            item.symbol: exact.get(history_tickers[item.symbol].upper())
            for item in request.positions
        }

        if not fast and request.base_currency == "CAD":
            conversion_jobs = {
                item.symbol: currency_conversion_service.candles_to_cad(
                    history_tickers[item.symbol],
                    (
                        position_quotes[item.symbol].native_currency
                        or position_quotes[item.symbol].currency
                    ),
                    histories.get(item.symbol, []),
                )
                for item in request.positions
                if position_quotes.get(item.symbol) is not None
                and histories.get(item.symbol)
            }
            if conversion_jobs:
                converted = await asyncio.gather(
                    *conversion_jobs.values(),
                    return_exceptions=True,
                )
                for symbol, result in zip(conversion_jobs, converted, strict=False):
                    # A failed FX conversion cannot leave native returns in a CAD series.
                    histories[symbol] = [] if isinstance(result, Exception) else result

        currencies = {
            quote.currency
            for quote in position_quotes.values()
            if quote is not None
        }
        currencies.update(
            quote.native_currency
            for quote in position_quotes.values()
            if quote is not None and quote.native_currency
        )
        fx_rates, notes = await self._fx_rates(
            currencies,
            request.base_currency,
        )
        if canada_10y_unavailable:
            notes.append(
                "La série officielle Canada 10 ans est temporairement indisponible."
            )

        raw_positions: list[dict[str, object]] = []
        for item in request.positions:
            quote = position_quotes.get(item.symbol)
            candles = histories.get(item.symbol, [])
            if quote is None:
                notes.append(f"Aucune cotation n'a été récupérée pour {item.symbol}.")
                continue
            if quote.source.startswith("demo-fallback") and not market_data_service.demo_mode:
                notes.append(f"La cotation réelle de {item.symbol} est indisponible; la position est exclue.")
                continue
            technicals = market_data_service.calculate_technicals(candles)
            average_volume = _average_volume(candles)
            relative_volume = quote.volume / average_volume if average_volume and quote.volume is not None else None
            momentum = _momentum(candles)
            name, sector = direct_metadata(item.symbol, item.market, quote.name)
            market_fx_rate = fx_rates.get(quote.currency)
            cost_currency = quote.native_currency or quote.currency
            cost_fx_rate = (
                quote.fx_rate_to_cad if quote.currency == request.base_currency == "CAD"
                and cost_currency != "CAD" and quote.fx_rate_to_cad
                else fx_rates.get(cost_currency)
            )
            if market_fx_rate is None or cost_fx_rate is None:
                continue
            known = not item.statement or (
                item.statement.cost_known and item.statement.currency == cost_currency
            )
            if not known:
                notes.append(f"{item.symbol} · Coût inconnu ou devise différente. Gain latent non calculé.")
            cost_basis = item.quantity * item.average_cost * cost_fx_rate if known else None
            market_value = item.quantity * quote.price * market_fx_rate
            pnl = market_value - cost_basis if cost_basis is not None else None
            raw_positions.append(
                {
                    "input": item,
                    "quote": quote,
                    "name": name,
                    "sector": sector,
                    "fx_rate": market_fx_rate,
                    "cost_fx_rate": cost_fx_rate,
                    "cost_basis": cost_basis,
                    "market_value": market_value,
                    "pnl": pnl,
                    "momentum": momentum,
                    "technicals": technicals,
                    "relative_volume": relative_volume,
                }
            )

        total_market_value = sum(
            float(item["market_value"])
            for item in raw_positions
        )
        complete_costs = bool(raw_positions) and all(row["cost_basis"] is not None for row in raw_positions)
        total_cost_basis = sum(float(row["cost_basis"]) for row in raw_positions) if complete_costs else None
        horizon_positions: list[PortfolioPositionSnapshot] = []
        coverage_amounts: dict[tuple[str, str], Decimal] = {}

        for raw in raw_positions:
            item = raw["input"]
            quote = raw["quote"]
            technicals = raw["technicals"]
            assert hasattr(item, "symbol")
            assert isinstance(quote, Quote)
            market_value = float(raw["market_value"])
            cost_basis = float(raw["cost_basis"]) if raw["cost_basis"] is not None else None
            pnl = float(raw["pnl"]) if raw["pnl"] is not None else None
            weight = (
                market_value / total_market_value * 100
                if total_market_value
                else 0.0
            )
            score = _position_score(
                change_percent=quote.change_percent,
                momentum=raw["momentum"] if isinstance(raw["momentum"], float) else None,
                relative_volume=raw["relative_volume"] if isinstance(raw["relative_volume"], float) else None,
                rsi=technicals.rsi_14,
                trend=technicals.trend,
            )
            # Test coverage on monetary amounts before converting each weight to a float.
            coverage_amounts[item.market, item.symbol] = (
                Decimal(str(item.quantity)) * Decimal(str(quote.price)) * Decimal(str(raw["fx_rate"]))
            )
            horizon_positions.append(
                PortfolioPositionSnapshot(
                    symbol=item.symbol,
                    ticker=quote.ticker,
                    name=str(raw["name"]),
                    sector=str(raw["sector"]),
                    market=item.market,
                    currency=quote.currency,
                    native_currency=quote.native_currency or quote.currency,
                    native_price=round(
                        quote.price / quote.fx_rate_to_cad,
                        4,
                    ) if quote.fx_rate_to_cad and quote.currency == "CAD" else round(quote.price, 4),
                    quantity=item.quantity,
                    average_cost=item.average_cost if cost_basis is not None else None,
                    price=round(quote.price, 4),
                    fx_rate=round(float(raw["cost_fx_rate"]), 6),
                    cost_basis=round(cost_basis, 2) if cost_basis is not None else None,
                    market_value=round(market_value, 2),
                    unrealized_pnl=round(pnl, 2) if pnl is not None else None,
                    unrealized_pnl_percent=(round(value, 2) if pnl is not None and (value := _pnl_percent(pnl, cost_basis)) is not None else None),
                    day_pnl=round(
                        item.quantity * quote.change * float(raw["fx_rate"]),
                        2,
                    ),
                    day_change_percent=quote.change_percent,
                    weight_percent=weight,
                    momentum_20d=(round(float(raw["momentum"]), 2) if raw["momentum"] is not None else None),
                    rsi_14=technicals.rsi_14,
                    relative_volume=(round(float(raw["relative_volume"]), 3) if raw["relative_volume"] is not None else None),
                    trend=technicals.trend,
                    score=score,
                    source=quote.source,
                    delayed=quote.delayed,
                )
            )

        # Keep unrounded inputs only for horizon and stress calculations.
        # Other consumers and the public position DTO keep their historical precision.
        horizon_positions.sort(key=lambda item: item.market_value, reverse=True)
        positions = [
            row.model_copy(update={
                "day_change_percent": round(row.day_change_percent, 2),
                "weight_percent": round(row.weight_percent, 2),
            })
            for row in horizon_positions
        ]
        total_pnl = sum(item.unrealized_pnl for item in positions) if complete_costs else None
        total_day_pnl = sum(item.day_pnl for item in positions)

        weights = {
            item.symbol: item.weight_percent / 100
            for item in positions
        }
        return_maps = {
            symbol: _returns(histories.get(symbol, []))
            for symbol in weights
        }
        benchmark_map = _returns(histories.get(request.benchmark, []))
        portfolio_returns, benchmark_returns, performance, history_coverage = _covered_performance(return_maps, weights, benchmark_map)
        portfolio_level = performance[-1].portfolio if performance else 100.0
        history_observations = len(portfolio_returns)
        if not fast and history_coverage >= 70:
            volatility, beta, max_drawdown, sharpe = _risk_statistics(
                portfolio_returns,
                benchmark_returns,
            )
        else:
            volatility, beta, max_drawdown, sharpe = None, None, None, None
            if not fast:
                notes.append(
                    "Couverture historique inférieure à 70 %; les statistiques "
                    "de risque restent indisponibles."
                )
        if not fast:
            logger.info(
                "portfolio_history_coverage weighted_coverage=%.2f%% observations=%s",
                history_coverage,
                history_observations,
            )
        top_position = positions[0].weight_percent if positions else 0.0
        top_three = sum(item.weight_percent for item in positions[:3])
        hhi = sum((item.weight_percent / 100) ** 2 for item in positions) * 10_000
        diversification = max(0.0, min(100.0, 110 - hhi / 55))
        risk_level = _risk_level(volatility, top_position, max_drawdown)

        score_parts: list[tuple[float, float]] = [(diversification, 0.25)] if positions else []
        scored_weight = sum(item.weight_percent for item in positions if item.score is not None)
        if scored_weight >= 70:
            holdings_score = sum(item.score * item.weight_percent for item in positions if item.score is not None) / scored_weight
            score_parts.append((holdings_score, 0.45))
        if performance:
            score_parts.append((max(0.0, min(100.0, 50 + (portfolio_level - 100) * 2.0)), 0.15))
        if volatility is not None:
            score_parts.append((max(0.0, min(100.0, 100 - volatility * 1.8)), 0.10))
        if max_drawdown is not None:
            score_parts.append((max(0.0, min(100.0, 100 + max_drawdown * 2.5)), 0.05))
        score_weight = sum(weight for _, weight in score_parts)
        portfolio_score = round(sum(value * weight for value, weight in score_parts) / score_weight, 1) if score_weight >= 0.7 else None

        if top_position >= 40:
            notes.append(
                f"Concentration élevée : {positions[0].symbol} représente "
                f"{top_position:.1f} % du portefeuille."
            )
        if not positions:
            notes.append("Aucune position exploitable n'a été calculée.")

        observed_at = datetime.now(UTC)
        performance_horizons, contribution_horizons = build_horizon_results(
            horizon_positions, histories, observed_at, histories.get(request.benchmark, []),
            coverage_amounts=coverage_amounts,
        )
        correlation = build_correlation_matrix(positions, histories)
        stress_tests = build_stress_tests(
            horizon_positions, histories, canada_10y, coverage_amounts=coverage_amounts,
        )
        risk_contributions = build_risk_contributions(positions, histories)
        factor_sensitivities = build_factor_sensitivities(positions, histories, canada_10y)
        correlation_clusters = build_correlation_clusters(correlation, positions, risk_contributions)
        attribution = build_attribution(positions, performance_horizons, contribution_horizons)
        sector_allocation = _allocation(positions, "sector")
        risk_reading = build_portfolio_risk_reading(
            positions,
            [(item.label, item.weight_percent) for item in sector_allocation],
            correlation,
        )

        contributors = [
            PortfolioContributor(
                symbol=item.symbol,
                name=item.name,
                value=item.day_pnl,
                value_percent=item.day_change_percent,
                kind="day",
            )
            for item in sorted(
                positions,
                key=lambda entry: entry.day_pnl,
                reverse=True,
            )[:5]
            if item.day_pnl > 0
        ]
        detractors = [
            PortfolioContributor(
                symbol=item.symbol,
                name=item.name,
                value=item.day_pnl,
                value_percent=item.day_change_percent,
                kind="day",
            )
            for item in sorted(
                positions,
                key=lambda entry: entry.day_pnl,
            )[:5]
            if item.day_pnl < 0
        ]

        snapshot = PortfolioSnapshot(
            risk_sample=None if fast else risk_sample(
                request, history_tickers, core_histories, optional_histories,
                demo=market_data_service.demo_mode, position_quotes=position_quotes,
            ),
            base_currency=request.base_currency,
            benchmark=request.benchmark,
            benchmark_name="S&P/TSX Composite",
            total_market_value=round(total_market_value, 2),
            total_cost_basis=round(total_cost_basis, 2) if complete_costs else None,
            total_unrealized_pnl=round(total_pnl, 2) if complete_costs else None,
            total_unrealized_pnl_percent=(round(value, 2) if complete_costs and (value := _pnl_percent(total_pnl, total_cost_basis)) is not None else None),
            total_day_pnl=round(total_day_pnl, 2),
            total_day_change_percent=round(
                total_day_pnl / max(total_market_value - total_day_pnl, 1) * 100,
                2,
            ),
            portfolio_score=portfolio_score,
            positions=positions,
            sector_allocation=sector_allocation,
            currency_allocation=_allocation(positions, "native_currency"),
            performance=performance,
            risk=PortfolioRisk(
                volatility_percent=(round(volatility, 2) if volatility is not None else None),
                beta=(round(beta, 2) if beta is not None else None),
                max_drawdown_percent=(round(max_drawdown, 2) if max_drawdown is not None else None),
                sharpe_ratio=(round(sharpe, 2) if sharpe is not None else None),
                concentration_hhi=round(hhi, 1),
                top_position_percent=round(top_position, 2),
                top_three_percent=round(top_three, 2),
                diversification_score=round(diversification, 1),
                risk_level=risk_level,
                history_coverage_percent=round(history_coverage, 2),
                history_observations=history_observations,
            ) if positions else None,
            contributors=contributors,
            detractors=detractors,
            performance_horizons=performance_horizons,
            contribution_horizons=contribution_horizons,
            correlation=correlation,
            stress_tests=stress_tests,
            risk_contributions=risk_contributions,
            factor_sensitivities=factor_sensitivities,
            correlation_clusters=correlation_clusters,
            attribution=attribution,
            risk_reading=risk_reading,
            methodology="Les horizons supérieurs à un jour reconstituent la performance des positions actuelles en supposant les quantités constantes. Les corrélations et sensibilités utilisent uniquement des historiques stricts réellement disponibles.",
            notes=notes,
            generated_at=observed_at,
            refresh_after_seconds=30,
        )
        logger.info(
            "portfolio_snapshot_complete fast=%s positions_requested=%s positions_priced=%s histories=%s duration_ms=%s",
            fast,
            len(request.positions),
            len(positions),
            len(histories),
            round((monotonic() - started_at) * 1000),
        )
        logger.info("portfolio_risk_contribution_built coverage_bucket=%s position_count=%s",
                    "high" if risk_contributions.coverage.coverage_percent >= 90 else
                    "partial" if risk_contributions.coverage.coverage_percent >= 70 else "low",
                    len(positions))
        logger.info("portfolio_attribution_built position_count=%s horizon_count=%s",
                    len(positions), len(attribution))
        logger.info("portfolio_clusters_built position_count=%s cluster_count=%s",
                    len(positions), len(correlation_clusters))
        return snapshot


portfolio_service = PortfolioService()
