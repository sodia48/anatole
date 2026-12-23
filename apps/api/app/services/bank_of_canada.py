from __future__ import annotations

import os
from calendar import monthrange
from datetime import UTC, date, datetime, timedelta

from app.schemas.fixed_income import (
    CanadaYieldCurveSnapshot, CanadaYieldHistory, FixedIncomeCurvePoint,
    FixedIncomeDataQuality, FixedIncomeHistoryObservation, FixedIncomeSignal,
)

from app.core.data_hub import shared_data_hub
from app.core.resilience import AsyncStaleCache, shared_http_client


VALET_URL = "https://www.bankofcanada.ca/valet/observations/{series}/json"
# Keep the CANSIM response keys used by the Cockpit, options and portfolio.
TERMINAL_TENORS = {"V39051": "2Y", "V39055": "10Y"}
CURVE_TTL = 900
HISTORY_TTL = 1800

# Series confirmed against the official Valet catalogue.
CURVE_SERIES = {
    "2Y": ("BD.CDN.2YR.DQ.YLD", "2 year"),
    "3Y": ("BD.CDN.3YR.DQ.YLD", "3 year"),
    "5Y": ("BD.CDN.5YR.DQ.YLD", "5 year"),
    "7Y": ("BD.CDN.7YR.DQ.YLD", "7 year"),
    "10Y": ("BD.CDN.10YR.DQ.YLD", "10 year"),
    "Long": ("BD.CDN.LONG.DQ.YLD", "Long-term"),
    "Real Long": ("BD.CDN.RRB.DQ.YLD", "Real return, long-term"),
    "1-3Y": ("CDN.AVG.1YTO3Y.AVG", "Marketable average, 1 to 3 years"),
    "3-5Y": ("CDN.AVG.3YTO5Y.AVG", "Marketable average, 3 to 5 years"),
    "5-10Y": ("CDN.AVG.5YTO10Y.AVG", "Marketable average, 5 to 10 years"),
    ">10Y": ("CDN.AVG.OVER.10.AVG", "Marketable average, over 10 years"),
    "Policy": ("V39079", "Target for the overnight rate"),
}
CURVE_SOURCE_URL = "https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/"
HISTORY_MONTHS = {"1M": 1, "3M": 3, "1Y": 12, "5Y": 60, "10Y": 120}


def _history_start(end: date, period: str) -> date:
    """Calendar periods anchored to a close, clamped to the last day of the target month."""
    if period == "1D":
        return end - timedelta(days=1)
    if period == "1W":
        return end - timedelta(days=7)
    if period not in HISTORY_MONTHS:
        raise ValueError("Unsupported history period")
    year, month = divmod(end.year * 12 + end.month - 1 - HISTORY_MONTHS[period], 12)
    return date(year, month + 1, min(end.day, monthrange(year, month + 1)[1]))


def _parse_curve_observations(payload: dict, keys: tuple[str, ...]) -> dict[str, list[tuple[datetime, float]]]:
    # A correction to a given close cannot itself become the preceding close.
    parsed: dict[str, dict[datetime, float]] = {key: {} for key in keys}
    today = datetime.now(UTC).date()
    for row in payload.get("observations", []):
        if not isinstance(row, dict):
            continue
        try:
            day = date.fromisoformat(row["d"])
        except (KeyError, TypeError, ValueError):
            continue
        if day > today or day.year < 1900:
            continue
        close = datetime.combine(day, datetime.min.time(), UTC)
        for key in keys:
            raw = row.get(CURVE_SERIES[key][0])
            if not isinstance(raw, dict) or isinstance(raw.get("v"), bool):
                continue
            try:
                value = float(raw["v"])
            except (KeyError, TypeError, ValueError, OverflowError):
                continue
            if -10 <= value <= 100:
                parsed[key][close] = value
    return {key: sorted(values.items()) for key, values in parsed.items()}


def _curve_point(key: str, rows: list[tuple[datetime, float]], now: datetime, *,
                 stale_cache: bool = False) -> FixedIncomeCurvePoint:
    series, label = CURVE_SERIES[key]
    latest = rows[-1] if rows else None
    previous = rows[-2] if len(rows) > 1 else None
    return FixedIncomeCurvePoint(
        official_series_id=series, label=label, tenor=key,
        latest=latest[1] if latest else None,
        previous_observed_at=previous[0] if previous else None,
        previous=previous[1] if previous else None,
        bp_change=round((latest[1] - previous[1]) * 100, 2) if latest and previous else None,
        observed_at=latest[0] if latest else None,
        source_url="https://www.bankofcanada.ca/valet/series/" + series + "/json",
        freshness=("delayed" if latest and not stale_cache and (now - latest[0]).days <= 5 else
                   "stale" if latest else "unavailable"),
    )


def _spread(a: FixedIncomeCurvePoint, b: FixedIncomeCurvePoint) -> float | None:
    if not a.observed_at or a.observed_at != b.observed_at:
        return None
    return round((b.latest - a.latest) * 100, 2) if a.latest is not None and b.latest is not None else None


def _curve_shape(spread_bps: float | None) -> str:
    if spread_bps is None:
        return "unknown"
    if spread_bps < -5:
        return "inverted"
    if spread_bps <= 5:
        return "flat"
    return "normal"


def _curve_signals(points: dict[str, FixedIncomeCurvePoint]) -> list[FixedIncomeSignal]:
    ten, two, policy = points["10Y"], points["2Y"], points["Policy"]
    observed = ten.observed_at or two.observed_at or policy.observed_at
    if observed is None:
        return []
    try:
        threshold = min(100.0, max(1.0, float(os.getenv("CANADA_10Y_MOVE_SIGNAL_BPS", "10"))))
    except ValueError:
        threshold = 10.0
    signals: list[FixedIncomeSignal] = []

    def add(kind: str, detail: str, at: datetime | None = None) -> None:
        signals.append(FixedIncomeSignal(kind=kind, detail=detail,
            observed_at=at or observed, source_url=CURVE_SOURCE_URL))

    if ten.bp_change is not None and abs(ten.bp_change) >= threshold:
        add("ten_year_move", f"Canada 10Y moved {ten.bp_change:+g} bp since its prior observation")
    current = _spread(two, ten)
    if (current is not None and two.previous is not None and ten.previous is not None
            and two.previous_observed_at is not None and two.previous_observed_at == ten.previous_observed_at):
        previous = round((ten.previous - two.previous) * 100, 2)
        if (current < 0 <= previous) or (previous < 0 <= current):
            add("curve_zero_cross", f"Canada 2s10s crossed zero to {current:+.1f} bp")
        if _curve_shape(current) != _curve_shape(previous):
            add("curve_shape_change", f"Canada 2s10s shape changed to {_curve_shape(current)}")
    if policy.bp_change is not None and policy.bp_change != 0:
        add("policy_change", f"Overnight target changed {policy.bp_change:+g} bp", policy.observed_at)
    return signals


class BankOfCanadaValetService:
    def __init__(self) -> None:
        self._cache: AsyncStaleCache[
            str,
            dict[str, list[tuple[int, float]]],
        ] = shared_data_hub.cache(
            "bank-of-canada-yields",
            max_entries=4,
        )
        self._curve_cache: AsyncStaleCache[str, dict[str, list[tuple[datetime, float]]]] = shared_data_hub.cache(
            "bank-of-canada-curve", max_entries=8,
        )

    async def _load(self) -> dict[str, list[tuple[int, float]]]:
        keys = tuple(TERMINAL_TENORS.values())
        series = ",".join(CURVE_SERIES[key][0] for key in keys)
        payload = await shared_http_client.get_json(
            VALET_URL.format(series=series), params={"recent": 260}, attempts=2,
        )
        rows = _parse_curve_observations(payload, keys)
        output = {alias: [(int(close.timestamp()), value) for close, value in rows[key]]
                  for alias, key in TERMINAL_TENORS.items()}
        if not any(output.values()):
            raise RuntimeError("Bank of Canada Valet returned no usable observations")
        return output

    async def yields(self) -> dict[str, list[tuple[int, float]]]:
        return await self._cache.get_or_load(
            "terminal-rates",
            self._load,
            fresh_seconds=CURVE_TTL,
            stale_seconds=86_400,
        )

    async def _load_curve(self) -> dict[str, list[tuple[datetime, float]]]:
        keys = tuple(CURVE_SERIES)
        series = ",".join(CURVE_SERIES[key][0] for key in keys)
        payload = await shared_http_client.get_json(
            VALET_URL.format(series=series), params={"recent": 15}, attempts=2,
        )
        rows = _parse_curve_observations(payload, keys)
        if not any(rows.values()):
            raise RuntimeError("Bank of Canada curve has no observations")
        return rows

    async def curve(self) -> CanadaYieldCurveSnapshot:
        now = datetime.now(UTC)
        try:
            rows = await self._curve_cache.get_or_load(
                "latest", self._load_curve, fresh_seconds=CURVE_TTL, stale_seconds=86_400,
            )
        except Exception:
            rows = {key: [] for key in CURVE_SERIES}
        # An expired snapshot served on refresh failure can still contain yesterday's close.
        stale_cache = self._curve_cache.peek("latest", max_age_seconds=CURVE_TTL) is None
        points = {key: _curve_point(key, rows.get(key, []), now, stale_cache=stale_cache) for key in CURVE_SERIES}
        benchmarks = [points[key] for key in ("2Y", "3Y", "5Y", "7Y", "10Y", "Long")]
        latest = max((point.observed_at for point in benchmarks if point.observed_at), default=None)
        available = sum(point.latest is not None and point.observed_at == latest for point in benchmarks)
        freshness = ("stale" if any(point.freshness == "stale" for point in benchmarks if point.latest is not None)
                     else "delayed" if available else "unavailable")
        quality = FixedIncomeDataQuality(
            scope="federal_curve",
            status="full" if available == 6 and freshness == "delayed" else "partial" if available else "unavailable",
            source=CURVE_SOURCE_URL,
            observed_at=latest,
            freshness=freshness, coverage=f"{available}/6 benchmark tenors",
        )
        return CanadaYieldCurveSnapshot(
            points=benchmarks,
            marketable_averages=[points[key] for key in ("1-3Y", "3-5Y", "5-10Y", ">10Y")],
            spread_2s10s_bps=_spread(points["2Y"], points["10Y"]),
            spread_2s5s_bps=_spread(points["2Y"], points["5Y"]),
            spread_5s_long_bps=_spread(points["5Y"], points["Long"]),
            spread_10s_long_bps=_spread(points["10Y"], points["Long"]),
            policy_rate=points["Policy"], real_long_yield=points["Real Long"],
            curve_shape=_curve_shape(_spread(points["2Y"], points["10Y"])),
            signals=_curve_signals(points),
            generated_at=now, quality=quality,
        )

    async def history(self, period: str) -> CanadaYieldHistory:
        # Fetch a buffer for weekends/holidays. It must not leak into the displayed window.
        today = datetime.now(UTC).date()
        start = (_history_start(today, period) - timedelta(days=10)).isoformat()
        keys = ("2Y", "3Y", "5Y", "7Y", "10Y", "Long")
        series = ",".join(CURVE_SERIES[key][0] for key in keys)

        async def load() -> dict[str, list[tuple[datetime, float]]]:
            payload = await shared_http_client.get_json(
                VALET_URL.format(series=series), params={"start_date": start}, attempts=2,
            )
            rows = _parse_curve_observations(payload, keys)
            if not any(rows.values()):
                raise RuntimeError("Bank of Canada history unavailable")
            return rows

        cache_key = "history:" + period
        try:
            rows = await self._curve_cache.get_or_load(
                cache_key, load, fresh_seconds=HISTORY_TTL, stale_seconds=86_400,
            )
        except Exception:
            rows = {key: [] for key in keys}
        by_date: dict[datetime, dict[str, float]] = {}
        for key, values in rows.items():
            for close, value in values:
                by_date.setdefault(close, {})[key] = value
        dates = sorted(by_date)
        latest_date = dates[-1].date() if dates else None
        first = _history_start(latest_date or today, period)
        if period == "1D":
            dates = dates[-2:]
        else:
            dates = [close for close in dates if close.date() >= first]
        observations = [FixedIncomeHistoryObservation(observed_at=close.date(), yields_percent=by_date[close])
                        for close in dates]
        stale_cache = self._curve_cache.peek(cache_key, max_age_seconds=HISTORY_TTL) is None
        stale = bool(latest_date and (stale_cache or (today - latest_date).days > 5))
        complete = (len(dates) >= 2 and not stale and all(len(by_date[close]) == len(keys) for close in dates)
                    and dates[0].date() <= first + timedelta(days=5)
                    and all((b - a).days <= 5 for a, b in zip(dates, dates[1:])))
        return CanadaYieldHistory(
            period=period, observations=observations, source_url=CURVE_SOURCE_URL,
            quality=FixedIncomeDataQuality(
                scope="federal_curve", status="full" if complete else "partial" if observations else "unavailable",
                source=CURVE_SOURCE_URL,
                observed_at=datetime.combine(latest_date, datetime.min.time(), UTC) if latest_date else None,
                freshness="stale" if stale else "delayed" if observations else "unavailable",
                coverage=f"{len(observations)} dates",
            ),
        )


bank_of_canada_valet_service = BankOfCanadaValetService()
