"""Statistiques historiques sans accès aux fournisseurs. Conventions dans docs/funds-metrics.md."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from itertools import pairwise
from math import expm1, fsum, isfinite, log1p, prod, sqrt
from statistics import covariance, fmean, stdev
from typing import Any

Rows = Sequence[Mapping[str, Any]]
Result = dict[str, Any]
Levels = dict[date, float]
_PERIODS = {"daily": 252, "weekly": 52, "monthly": 12}
_MINIMUM = {"daily": 60, "weekly": 52, "monthly": 36}
_EPSILON = 1e-12
_PAIR_KEYS = ("beta", "correlation", "covariance")


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        return float(value) if isfinite(value) else None
    except OverflowError:
        return None


def _date(value: Any) -> date | None:
    if isinstance(value, str) and len(value) == 10:
        try:
            parsed = date.fromisoformat(value)
            if parsed.isoformat() == value:
                return parsed
        except ValueError:
            pass
    return None


def _currency(value: str | None) -> str | None:
    code = value.strip().upper() if isinstance(value, str) else ""
    if len(code) == 3 and code.isascii() and code.isalpha() and code not in ("UNK", "XXX"):
        return code
    return None


def _levels(points: Rows, currency: str | None, basis: str | None) -> Levels:
    if not _currency(currency) or basis not in ("price", "nav", "total_return"):
        raise ValueError("La devise et le type de série doivent être précisés.")
    values: Levels = {}
    for row in points or ():
        if not isinstance(row, Mapping):
            raise ValueError("Point historique invalide.")
        day, value = _date(row.get("date")), _number(row.get("value"))
        if day is None or value is None or value <= 0:
            raise ValueError("Date invalide ou valeur absente, non finie ou non positive.")
        if day in values and values[day] != value:
            raise ValueError("Plusieurs valeurs contradictoires pour la même date.")
        values[day] = value
    if len(values) < 2:
        raise ValueError("Il faut au moins deux valeurs à des dates distinctes.")
    # Keep squared returns, covariance and annualization within floating-point range.
    if max(values.values()) / min(values.values()) > 1e140:
        raise ValueError("Écart de valeurs hors plage de calcul.")
    return dict(sorted(values.items()))


def _reference(
    points: Rows, currency: str | None, basis: str | None,
    reference_currency: str | None, reference_basis: str | None,
) -> Levels:
    if _currency(currency) != _currency(reference_currency) or basis != reference_basis:
        raise ValueError("Comparaison impossible entre devises ou types de séries différents.")
    return _levels(points, reference_currency, reference_basis)


def _frequency(days: list[date]) -> str:
    gaps = [(b - a).days for a, b in pairwise(days)]
    if max(gaps) <= 5 and all(day.weekday() < 5 for day in days):
        if len(gaps) < _MINIMUM["daily"] or 210 <= 365 * len(gaps) / sum(gaps) <= 275:
            return "daily"
    if min(gaps) >= 4 and max(gaps) <= 10 and 6.8 <= fmean(gaps) <= 7.2:
        return "weekly"
    if min(gaps) >= 23 and max(gaps) <= 37 and all(
        12 * (b.year - a.year) + b.month - a.month == 1 for a, b in pairwise(days)
    ):
        return "monthly"
    raise ValueError("Série irrégulière, interrompue ou de fréquence non prise en charge.")


def _sufficient(observations: int, frequency: str) -> None:
    minimum = _MINIMUM[frequency]
    if observations < minimum:
        raise ValueError(f"Historique insuffisant pour le risque ({observations} rendements sur {minimum} requis).")


def _period_rate(rate: float, periods: int) -> float:
    return expm1(log1p(rate / 100) / periods)


def _risk(levels: Levels, frequency: str, rate: float | None, result: Result) -> None:
    _sufficient(len(levels) - 1, frequency)
    periods = _PERIODS[frequency]
    returns = [b / a - 1 for a, b in pairwise(levels.values())]
    sigma = stdev(returns)
    result["volatility_pct"] = sigma * sqrt(periods) * 100
    peak = worst = 0.0
    for value in levels.values():
        peak = max(peak, value)
        worst = min(worst, value / peak - 1)
    result["max_drawdown_pct"] = worst * 100
    if rate is None:
        return
    target = _period_rate(rate, periods)
    excess = (fmean(returns) - target) * sqrt(periods)
    downside = sqrt(fmean(min(0.0, r - target) ** 2 for r in returns))
    if sigma > _EPSILON:
        result["sharpe"] = excess / sigma
    else:
        result["warnings"].append("Sharpe indisponible en raison d’une volatilité nulle.")
    if downside > _EPSILON:
        result["sortino"] = excess / downside
    else:
        result["warnings"].append("Sortino indisponible sans écart à la baisse par rapport au taux cible.")


def _compare(left: Levels, right: Levels, frequency: str, rate: float | None, result: Result) -> None:
    if frequency != _frequency(list(right)):
        raise ValueError("Les deux historiques ont des fréquences différentes.")
    # Match both endpoints, never a one-session return with a two-session return.
    right_intervals = set(pairwise(right))
    shared = [interval for interval in pairwise(left) if interval in right_intervals]
    if not shared:
        raise ValueError("Aucun intervalle de rendement commun.")
    start, end = shared[0][0], shared[-1][1]
    result.update(
        start_date=start.isoformat(), end_date=end.isoformat(),
        observations=len(shared), frequency=frequency,
    )
    _sufficient(len(shared), frequency)
    if frequency == "daily":
        density = 365 * len(shared) / (end - start).days
        if density < 210 or any((b[0] - a[1]).days > 5 for a, b in pairwise(shared)):
            raise ValueError("Les rendements communs présentent trop de lacunes.")
    elif any(a[1] != b[0] for a, b in pairwise(shared)):
        raise ValueError("Les rendements communs ne sont pas consécutifs.")
    x = [left[b] / left[a] - 1 for a, b in shared]
    y = [right[b] / right[a] - 1 for a, b in shared]
    periods = _PERIODS[frequency]
    cov = covariance(x, y)
    sx, sy = stdev(x), stdev(y)
    result["covariance"] = cov * periods
    if sy <= _EPSILON:
        raise ValueError("La référence a une volatilité nulle. Bêta, alpha et corrélation indisponibles.")
    beta = cov / (sy * sy)
    result["beta"] = beta
    if rate is not None:
        rf = _period_rate(rate, periods)
        result["alpha_pct"] = ((fmean(x) - rf) - beta * (fmean(y) - rf)) * periods * 100
    if sx <= _EPSILON:
        raise ValueError("Corrélation indisponible en raison d’une volatilité nulle.")
    result["correlation"] = max(-1.0, min(1.0, cov / (sx * sy)))


def pair_metrics(
    left: Rows,
    right: Rows,
    *,
    left_currency: str | None,
    right_currency: str | None,
    left_basis: str | None,
    right_basis: str | None,
) -> Result:
    """Bêta de gauche par rapport à droite, covariance annualisée en décimal²."""
    result: Result = dict.fromkeys((*_PAIR_KEYS, "start_date", "end_date", "frequency"))
    result.update(observations=0, warnings=[])
    try:
        levels = _levels(left, left_currency, left_basis)
        reference = _reference(right, left_currency, left_basis, right_currency, right_basis)
        _compare(levels, reference, _frequency(list(levels)), None, result)
    except ValueError as exc:
        result["warnings"].append(str(exc))
    return result


def metrics(
    points: Rows,
    *,
    risk_free_pct: float | None = None,
    benchmark: Rows | None = None,
    currency: str | None = None,
    benchmark_currency: str | None = None,
    basis: str | None = None,
    benchmark_basis: str | None = None,
) -> Result:
    """Rendements et risques de la série fournie, sans autre déduction de frais."""
    result: Result = dict.fromkeys((
        "start_date", "end_date", "frequency", "return_pct", "annualized_return_pct",
        "volatility_pct", "max_drawdown_pct", "sharpe", "sortino", "alpha_pct", *_PAIR_KEYS,
        "benchmark_start_date", "benchmark_end_date",
    ))
    warnings: list[str] = []
    rate = _number(risk_free_pct)
    if rate is None or rate <= -100:
        rate = None
        warnings.append("Sharpe, Sortino et alpha nécessitent un taux sans risque annuel explicite supérieur à −100 %.")
    result.update(
        currency=_currency(currency), basis=basis, observations=0, benchmark_observations=0,
        risk_free_pct=rate, warnings=warnings,
    )
    try:
        levels = _levels(points, currency, basis)
        days = list(levels)
        start, end = days[0], days[-1]
        result.update(start_date=start.isoformat(), end_date=end.isoformat(), observations=len(days) - 1)
        frequency = result["frequency"] = _frequency(days)
        if basis != "total_return":
            warnings.append("Variation du cours ou de la valeur liquidative hors réinvestissement des distributions.")
        growth = levels[end] / levels[start]
        result["return_pct"] = (growth - 1) * 100
        if (end.year, end.month, end.day) >= (start.year + 1, start.month, start.day):
            result["annualized_return_pct"] = (growth ** (365 / (end - start).days) - 1) * 100
        _risk(levels, frequency, rate, result)
    except ValueError as exc:
        warnings.append(str(exc))
        return result
    if benchmark is None:
        warnings.append("Bêta et alpha indisponibles sans série de référence.")
        return result
    comparison: Result = {}
    try:
        reference = _reference(benchmark, currency, basis, benchmark_currency, benchmark_basis)
        _compare(levels, reference, frequency, rate, comparison)
    except ValueError as exc:
        warnings.append(str(exc))
    for key in (*_PAIR_KEYS, "alpha_pct"):
        result[key] = comparison.get(key)
    for key in ("start_date", "end_date", "observations"):
        if key in comparison:
            result[f"benchmark_{key}"] = comparison[key]
    return result


def calendar_metrics(returns_dict: Mapping[str | int, float]) -> Result:
    """Capitalisation de rendements d’années civiles complètes en points de pourcentage."""
    result: Result = dict.fromkeys(("start_year", "end_year", "return_pct", "annualized_return_pct"))
    result.update(observations=0, warnings=[])
    annual: dict[int, float] = {}
    for key, value in (returns_dict or {}).items():
        year = str(key)
        pct = _number(value)
        if (
            len(year) != 4 or not year.isascii() or not year.isdigit() or year.startswith("0")
            or int(year) in annual or pct is None or pct < -100
        ):
            result["warnings"].append("Année ou rendement civil invalide ou en double.")
            return result
        annual[int(year)] = pct
    if not annual:
        result["warnings"].append("Aucun rendement annuel publié.")
        return result
    first, last = min(annual), max(annual)
    result.update(start_year=first, end_year=last, observations=len(annual))
    if last - first + 1 != len(annual):
        result["warnings"].append("Les années publiées ne sont pas consécutives.")
        return result
    growth = prod(1 + annual[y] / 100 for y in sorted(annual))
    if not isfinite(growth * 100):
        result["warnings"].append("Rendement cumulé hors plage de calcul.")
        return result
    result.update(return_pct=(growth - 1) * 100, annualized_return_pct=(growth ** (1 / len(annual)) - 1) * 100)
    return result


@dataclass(frozen=True)
class _Holding:
    name: str
    identifier: str
    weight: float


def _holdings(rows: Rows) -> tuple[dict[str, _Holding], dict[str, _Holding | None], float]:
    by_id: dict[str, _Holding] = {}
    by_name: dict[str, _Holding | None] = {}
    weights = []
    for row in rows or ():
        if not isinstance(row, Mapping):
            raise ValueError("Position invalide.")
        name, identifier, weight = row.get("name"), row.get("id"), _number(row.get("weight_pct"))
        if not isinstance(name, str) or not name.strip() or weight is None or not 0 <= weight <= 100:
            raise ValueError("Nom ou poids invalide. Seules les positions longues sont prises en charge.")
        if not weight:
            continue
        if identifier is not None and not isinstance(identifier, str):
            raise ValueError("Identifiant de position invalide.")
        name = " ".join(name.split())
        identifier = (identifier or "").strip().upper()
        key = name.casefold()
        previous = by_name.get(key)
        if identifier in by_id or (key in by_name and not identifier) or (previous and not previous.identifier):
            raise ValueError("Plusieurs positions portent le même identifiant ou un nom ambigu.")
        item = _Holding(name, identifier, weight)
        if identifier:
            by_id[identifier] = item
        # Homonyms with distinct identifiers can only match by identifier.
        by_name[key] = None if key in by_name else item
        weights.append(weight)
    coverage = fsum(weights)
    if not 0 < coverage <= 100 + _EPSILON:
        raise ValueError("Positions absentes ou somme des poids supérieure à 100 %.")
    return by_id, by_name, min(100.0, coverage)


def overlap(left: Rows, right: Rows, *, left_date: str | None, right_date: str | None) -> Result:
    """Poids commun observé à une même date, sans renormaliser les listes partielles."""
    result: Result = dict.fromkeys(("overlap_pct", "left_coverage_pct", "right_coverage_pct"))
    result.update(common_count=0, partial=True, common=[], warnings=[])
    try:
        if _date(left_date) is None or left_date != right_date:
            raise ValueError("Les deux compositions doivent porter sur la même date vérifiée.")
        ids_a, names_a, coverage_a = _holdings(left)
        ids_b, names_b, coverage_b = _holdings(right)
    except ValueError as exc:
        result["warnings"].append(str(exc))
        return result

    matches = [(ids_a[key], ids_b[key]) for key in ids_a.keys() & ids_b.keys()]
    ambiguous = False
    for key in names_a.keys() & names_b.keys():
        a, b = names_a[key], names_b[key]
        if a is None or b is None:
            if (a and not a.identifier) or (b and not b.identifier):
                ambiguous = True
            continue
        if a.identifier and b.identifier:
            continue
        if a.identifier not in ids_b and b.identifier not in ids_a:
            matches.append((a, b))
    common = [{"name": a.name, "weight_pct": min(a.weight, b.weight)} for a, b in matches]
    common.sort(key=lambda item: (-item["weight_pct"], item["name"]))
    partial = min(coverage_a, coverage_b) < 100 - _EPSILON
    if partial:
        result["warnings"].append("Chevauchement limité aux positions publiées. Les poids ne sont pas renormalisés.")
    if ambiguous:
        result["warnings"].append("Certains noms correspondent à plusieurs titres et ne permettent aucun rapprochement.")
    if any(not a.identifier or not b.identifier for a, b in matches):
        result["warnings"].append("Certains rapprochements reposent sur le nom exact, faute d’identifiant commun.")
    result.update(
        overlap_pct=min(100.0, fsum(item["weight_pct"] for item in common)),
        left_coverage_pct=coverage_a, right_coverage_pct=coverage_b,
        common_count=len(common), partial=partial, common=common,
    )
    return result
