"""Evidence and comparison layer for the public diagnostic. No network I/O."""
from __future__ import annotations

from collections import OrderedDict
from datetime import date
from math import isfinite
from statistics import fmean

from app.schemas.fundamental_intelligence import (
    FundamentalDiagnostic, FundamentalMeasure, FundamentalObservation,
    ResearchChange, ResearchInput, ValuationRank,
)
from app.schemas.fundamentals import FinancialPeriod, FundamentalSnapshot
from app.services.fundamental_intelligence import MEASURES, MeasureDefinition, _measure

LABELS = {
    "total_revenue": ("Revenus", "Revenue"),
    "gross_profit": ("Bénéfice brut", "Gross profit"),
    "operating_income": ("Résultat opérationnel", "Operating income"),
    "net_income": ("Bénéfice net", "Net income"),
    "operating_cash_flow": ("Flux opérationnel", "Operating cash flow"),
    "capital_expenditure": ("Investissements signés", "Signed capital expenditure"),
    "free_cash_flow": ("Flux disponible", "Free cash flow"),
    "total_debt": ("Dette totale", "Total debt"),
    "total_cash": ("Trésorerie", "Cash"),
    "net_debt": ("Dette nette", "Net debt"),
    "current_assets": ("Actifs courants", "Current assets"),
    "current_liabilities": ("Passifs courants", "Current liabilities"),
    "total_assets": ("Actif total", "Total assets"),
    "stockholder_equity": ("Capitaux propres", "Equity"),
    "ebitda": ("BAIIA", "EBITDA"),
    "diluted_average_shares": ("Nombre moyen d’actions diluées", "Diluted weighted average shares"),
    "share_repurchases": ("Rachats d’actions", "Share repurchases"),
    "income_tax_expense": ("Impôt", "Income tax expense"),
    "income_before_tax": ("Bénéfice avant impôt", "Pretax income"),
}
EXTRA = (
    MeasureDefinition("gross_margin", "Marge brute", "Gross margin", "profitability", "percent",
                      "ratio", "gross_profit", "total_revenue", 100,
                      method_fr="Bénéfice brut ÷ revenus × 100.", method_en="Gross profit ÷ revenue × 100."),
    MeasureDefinition("roe_end", "ROE sur fonds propres de clôture", "ROE on closing equity", "profitability",
                      "percent", "ratio", "net_income", "stockholder_equity", 100,
                      method_fr="Bénéfice net ÷ capitaux propres de clôture × 100.",
                      method_en="Net income ÷ closing equity × 100."),
    MeasureDefinition("roa_end", "ROA sur actif de clôture", "ROA on closing assets", "profitability",
                      "percent", "ratio", "net_income", "total_assets", 100,
                      method_fr="Bénéfice net ÷ actif de clôture × 100.",
                      method_en="Net income ÷ closing assets × 100."),
)
DEFINITIONS = {item.key: item for item in (*MEASURES, *EXTRA)}


def _term(row: FinancialPeriod, key: str) -> ResearchInput | None:
    value = getattr(row, key, None)
    if value is None or not isfinite(value):
        return None
    src = row.field_sources.get(key, row.source)
    fr, en = LABELS[key]
    is_count = key == "diluted_average_shares"
    return ResearchInput(
        label_fr=fr, label_en=en, value=value, period_end=row.period_end,
        unit="shares" if is_count else row.currency,
        native_currency=None if is_count else (
            row.native_currency if row.fx_rate_to_cad is not None else row.currency
        ),
        source=src, calculated=key in row.calculated_fields,
        revised=bool(src and src.revised),
    )


def _compatible(inputs: list[ResearchInput]) -> bool:
    if not inputs or any(not item.source for item in inputs):
        return False
    if len({item.source.source_type for item in inputs}) != 1:
        return False
    units = {(item.unit, item.native_currency) for item in inputs if item.unit != "shares"}
    return not units or (len(units) == 1 and None not in next(iter(units)))


def _inputs(*pairs: tuple[FinancialPeriod, str]) -> list[ResearchInput]:
    terms = [_term(row, field) for row, field in pairs]
    if not all(terms) or not _compatible(terms):
        return []
    return terms


def _evidence(measure: FundamentalMeasure, point: FundamentalObservation,
              periods: dict[str, FinancialPeriod]) -> None:
    definition = DEFINITIONS[measure.key]
    row = periods[point.period_end.date().isoformat()]
    equation = None
    pairs = []
    for operand in point.inputs:
        name, _, end = operand.partition("@")
        source_row = periods.get(end) if end else row
        if source_row is None:
            return
        pairs.append((source_row, name))
    if definition.operation == "growth":
        equation = "(A ÷ B − 1) × 100"
    elif definition.operation == "net_debt_to_ebitda":
        if row.net_debt is None or "net_debt" in row.calculated_fields:
            pairs = [(row, key) for key in ("total_debt", "total_cash", "ebitda")]
            equation = "(A − B) ÷ C"
        else:
            equation = "A ÷ B"
    elif definition.operation == "ratio":
        equation = "A ÷ B" + (" × 100" if definition.multiplier == 100 else "")
    elif measure.key == "free_cash_flow" and "free_cash_flow" in row.calculated_fields:
        pairs = [(row, "operating_cash_flow"), (row, "capital_expenditure")]
        equation = "A + B"
    terms = [_term(*pair) for pair in pairs]
    if not all(terms):
        return
    point.terms = terms
    if equation and _compatible(terms):
        point.equation = equation


def _annual_summary(measure: FundamentalMeasure, periods: dict[str, FinancialPeriod]) -> None:
    for point in measure.observations:
        _evidence(measure, point, periods)
    for window in (3, 5, 10):
        points = measure.observations[:window]
        if len(points) != window or points[0].period_end != next(iter(periods.values())).period_end:
            continue
        if any(not 300 <= (a.period_end.date()-b.period_end.date()).days <= 430
               for a, b in zip(points, points[1:])):
            continue
        if all(point.terms for point in points) and _compatible([t for p in points for t in p.terms]):
            measure.averages[window] = fmean(point.value for point in points)


def _adjacent(rows, index):
    return len(rows) > index and all(
        70 <= (rows[k].period_end.date() - rows[k+1].period_end.date()).days <= 110
        for k in range(index)
    )


def _changes(snapshot: FundamentalSnapshot, family: str) -> list[ResearchChange]:
    """Quarter comparisons use consecutive observations. Prefer year-on-year for seasonality."""
    q = sorted((r for r in snapshot.quarterly_financials if r.period_type == "quarterly"),
               key=lambda r: r.period_end, reverse=True)
    a = sorted((r for r in snapshot.annual_financials if r.period_type == "annual"),
               key=lambda r: r.period_end, reverse=True)
    financial = family in {"bank", "insurance"}
    changes = []

    def add(key, fr, en, terms, equation, value, unit, kind="observation", weight=0):
        if terms and isfinite(value):
            changes.append((weight, ResearchChange(
                key=key, label_fr=fr, label_en=en, terms=terms, equation=equation,
                value=value, unit=unit, kind=kind,
            )))

    def direction(value):
        return "strength" if value > 0 else "vulnerability" if value < 0 else "observation"

    if _adjacent(q, 1):
        for key in ["total_revenue", "net_income"]:
            terms = _inputs((q[0], key), (q[1], key))
            if terms:
                delta = terms[0].value - terms[1].value
                fr, en = LABELS[key]
                add("quarter_"+key, fr+" · trimestre précédent", en+" · prior quarter", terms,
                    "A − B", delta, terms[0].unit, weight=abs(delta/max(1, abs(terms[1].value))))

    if _adjacent(q, 4) and 330 <= (q[0].period_end.date()-q[4].period_end.date()).days <= 400:
        now, prior = q[0], q[4]
        prev_pair = (q[1], q[5]) if _adjacent(q, 5) and 330 <= (q[1].period_end.date()-q[5].period_end.date()).days <= 400 else None
    elif len(a) >= 2 and 300 <= (a[0].period_end.date()-a[1].period_end.date()).days <= 430:
        now, prior = a[:2]
        prev_pair = (a[1], a[2]) if len(a) >= 3 and 300 <= (a[1].period_end.date()-a[2].period_end.date()).days <= 430 else None
    else:
        now = prior = prev_pair = None

    if now:
        if prev_pair:
            terms = _inputs(*[(row, "total_revenue") for row in (now, prior, *prev_pair)])
            if terms and all(t.value > 0 for t in terms):
                x, y, z, w = [t.value for t in terms]
                delta = 100*(x/y-z/w)
                fr, en = ("Accélération", "Acceleration") if delta > 0 else (
                    ("Ralentissement", "Deceleration") if delta < 0 else ("Stabilité", "Unchanged"))
                add("growth", "Croissance annuelle des revenus · "+fr, "Annual revenue growth · "+en,
                    terms, "(A ÷ B − C ÷ D) × 100", delta, "pp", direction(delta), abs(delta)/5)
        numerator = "net_income" if financial else "operating_income"
        terms = _inputs((now, numerator), (now, "total_revenue"), (prior, numerator), (prior, "total_revenue"))
        if terms and terms[1].value > 0 and terms[3].value > 0:
            delta = (terms[0].value/terms[1].value - terms[2].value/terms[3].value)*100
            add("margin", ("Marge nette" if financial else "Marge opérationnelle")+" sur un an",
                ("Net" if financial else "Operating")+" margin YoY", terms, "(A ÷ B − C ÷ D) × 100",
                delta, "pp", direction(delta), abs(delta)/2)
        terms = _inputs((now, "total_debt"), (prior, "total_debt"))
        if not financial and terms and terms[1].value > 0 and terms[0].value >= 0:
            change = 100*(terms[0].value/terms[1].value - 1)
            large = change >= 20 - 1e-10
            add("debt", "Dette totale sur un an"+(" · hausse ≥ 20 %" if large else ""),
                "Total debt YoY"+(" · increase ≥ 20%" if large else ""), terms, "(A ÷ B − 1) × 100",
                change, "%", "vulnerability" if large else "observation", abs(change)/20)
        terms = _inputs((now, "diluted_average_shares"), (prior, "diluted_average_shares"))
        if terms and terms[0].value > terms[1].value > 0:
            delta = 100*(terms[0].value/terms[1].value-1)
            add("dilution", "Actions diluées moyennes sur un an · dilution possible",
                "Average diluted shares YoY · possible dilution", terms, "(A ÷ B − 1) × 100",
                delta, "%", "vulnerability", delta/5)

    for rows in (q, a):
        if rows:
            terms = _inputs((rows[0], "share_repurchases"))
            if terms and terms[0].source.confidence == "official" and terms[0].source.source_url and not terms[0].calculated:
                if terms[0].value:
                    add("repurchases", "Rachats documentés", "Documented buybacks", terms, "|A|",
                        abs(terms[0].value), terms[0].unit)
                break
    return [item for _, item in sorted(changes, key=lambda x: -x[0])]


# One public multiple per UTC day and source, never positions or user data.
# No cross-process persistence, no fabricated backfill and no extra market request.
_HISTORY: OrderedDict[tuple, dict[date, float]] = OrderedDict()
_MULTIPLES = {"trailing_pe":"P/E", "price_to_book":"P/B", "price_to_sales":"P/S", "enterprise_to_ebitda":"EV/EBITDA"}


def _valuation_history(snapshot: FundamentalSnapshot) -> list[ValuationRank]:
    if snapshot.stale or snapshot.refresh_in_progress or snapshot.status == "unavailable":
        return []
    observations = []
    for key, label in _MULTIPLES.items():
        value = getattr(snapshot.metrics, key)
        if value is None or not isfinite(value) or value <= 0:
            continue
        stamp = snapshot.generated_at.date()
        identity = snapshot.ticker, key, snapshot.source, snapshot.native_currency or snapshot.currency
        history = _HISTORY.setdefault(identity, {})
        _HISTORY.move_to_end(identity)
        if len(_HISTORY) > 2048:
            _HISTORY.popitem(last=False)
        history[stamp] = value
        if len(history) > 252:
            del history[min(history)]
        dates = sorted(day for day in history if day <= stamp)
        if not dates:
            continue
        below = sum(history[d] < value for d in dates)
        equal = sum(history[d] == value for d in dates)
        observations.append(ValuationRank(
            key=label, value=value, start=dates[0].isoformat(), end=stamp.isoformat(), count=len(dates),
            percentile=(below + equal/2)*100/len(dates) if len(dates) >= 5 else None,
        ))
    return observations


def enrich_diagnostic(snapshot: FundamentalSnapshot, result: FundamentalDiagnostic) -> FundamentalDiagnostic:
    """Only the interactive endpoint needs the expanded, auditable response."""
    annual = sorted((r for r in snapshot.annual_financials if r.period_type == "annual"),
                    key=lambda r: r.period_end, reverse=True)
    periods = {r.period_end.date().isoformat(): r for r in annual}
    result.annual_count = len(annual)
    result.quarter_count = len(snapshot.quarterly_financials)
    result.official_count = snapshot.official_coverage.official_periods
    result.changes = _changes(snapshot, result.sector_family)
    result.valuations = _valuation_history(snapshot)
    for definition in EXTRA:
        item = _measure(snapshot, annual, definition, result.sector_family)
        if item.observations:
            result.measures.append(item)
            for dimension in result.dimensions:
                if dimension.key == item.dimension:
                    dimension.measure_keys.append(item.key)
                    dimension.available_count += 1
    for measure in result.measures:
        _annual_summary(measure, periods)
    return result
