from __future__ import annotations

import asyncio
import json
import os
import re
import unicodedata
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, date, datetime
from time import monotonic
from typing import Any, Literal

import httpx

from app.schemas.fundamentals import (
    FinancialPeriod,
    FinancialSource,
)


SEC_TICKERS_URL = (
    "https://www.sec.gov/files/company_tickers_exchange.json"
)
SEC_FACTS_URL = (
    "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
)

ANNUAL_FORMS = {
    "10-K",
    "10-K/A",
    "20-F",
    "20-F/A",
    "40-F",
    "40-F/A",
}
QUARTERLY_FORMS = {
    "10-Q",
    "10-Q/A",
    "6-K",
    "6-K/A",
}

# Cas où le symbole américain diffère du symbole TSX.
SEC_TICKER_ALIASES = {
    "CNR": "CNI",
    "MG": "MGA",
    "RCI.B": "RCI",
    "TECK.B": "TECK",
    "BIP.UN": "BIP",
    "BEP.UN": "BEP",
    "GIB.A": "GIB",
    "QBR.B": "QBCRF",
    "T": "TU",
    "CCO": "CCJ",
}


def _issuer_key(name: str) -> str:
    """Compare complete issuer names, allowing legal suffixes and SEC jurisdiction tags."""
    name = re.sub(r"\s*/[A-Z]{2,3}/?$", "", name.strip().upper())
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    words = re.findall(r"[A-Z0-9]+", plain.replace("&", " AND "))
    if words and words[0] == "THE":
        words.pop(0)
    while words and words[-1] in {"INC", "INCORPORATED", "LTD", "LIMITED", "CORP", "CORPORATION", "CO", "COMPANY"}:
        words.pop()
    return " ".join(words)


DURATION_CONCEPTS: dict[str, tuple[str, ...]] = {
    "total_revenue": (
        "Revenue",
        "Revenues",
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "RevenueFromContractsWithCustomers",
        "SalesRevenueNet",
    ),
    "cost_of_revenue": (
        "CostOfRevenue",
        "CostOfGoodsAndServicesSold",
        "CostOfSales",
    ),
    "gross_profit": ("GrossProfit",),
    "research_development": (
        "ResearchAndDevelopmentExpense",
        "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    ),
    "selling_general_administrative": (
        "SellingGeneralAndAdministrativeExpense",
        "GeneralAndAdministrativeExpense",
    ),
    "total_operating_expenses": (
        "OperatingExpenses",
        "CostsAndExpenses",
    ),
    "operating_income": (
        "OperatingIncomeLoss",
        "ProfitLossFromOperatingActivities",
    ),
    "ebit": (
        "EarningsBeforeInterestAndTaxes",
        "ProfitLossFromOperatingActivities",
    ),
    "interest_expense": (
        "InterestExpenseNonOperating",
        "FinanceCosts",
    ),
    "income_before_tax": (
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        "ProfitLossBeforeTax",
    ),
    "income_tax_expense": (
        "IncomeTaxExpenseBenefit",
        "IncomeTaxExpenseContinuingOperations",
    ),
    "net_income": (
        "NetIncomeLoss",
        "ProfitLoss",
        "ProfitLossAttributableToOwnersOfParent",
    ),
    "basic_eps": (
        "EarningsPerShareBasic",
        "BasicEarningsLossPerShare",
    ),
    "diluted_eps": (
        "EarningsPerShareDiluted",
        "DilutedEarningsLossPerShare",
    ),
    "diluted_average_shares": (
        "WeightedAverageNumberOfDilutedSharesOutstanding",
        "AdjustedWeightedAverageShares",
    ),
    "depreciation_amortization": (
        "DepreciationDepletionAndAmortization",
        "DepreciationAndAmortization",
    ),
    "operating_cash_flow": (
        "NetCashProvidedByUsedInOperatingActivities",
        "CashFlowsFromUsedInOperatingActivities",
    ),
    "capital_expenditure": (
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PurchaseOfPropertyPlantAndEquipment",
    ),
    "dividends_paid": (
        "PaymentsOfDividends",
        "PaymentsOfDividendsCommonStock",
        "DividendsPaid",
    ),
    "share_repurchases": (
        "PaymentsForRepurchaseOfCommonStock",
        "PurchaseOfTreasuryShares",
    ),
}

INSTANT_CONCEPTS: dict[str, tuple[str, ...]] = {
    "total_cash": (
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        "CashAndCashEquivalents",
    ),
    "current_assets": (
        "AssetsCurrent",
        "CurrentAssets",
    ),
    "current_liabilities": (
        "LiabilitiesCurrent",
        "CurrentLiabilities",
    ),
    "total_assets": ("Assets",),
    "total_liabilities": (
        "Liabilities",
        "LiabilitiesAndStockholdersEquity",
    ),
    "stockholder_equity": (
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
        "Equity",
        "EquityAttributableToOwnersOfParent",
    ),
    "_total_debt_direct": (
        "LongTermDebtAndFinanceLeaseObligations",
        "Borrowings",
    ),
    "_short_term_debt": (
        "ShortTermBorrowings",
        "LongTermDebtCurrent",
        "LongTermDebtAndFinanceLeaseObligationsCurrent",
        "BorrowingsCurrent",
        "CurrentBorrowings",
    ),
    "_long_term_debt": (
        "LongTermDebtNoncurrent",
        "LongTermDebtAndFinanceLeaseObligationsNoncurrent",
        "BorrowingsNoncurrent",
        "NoncurrentBorrowings",
    ),
}


@dataclass(slots=True)
class SECEdgarResult:
    cik: str
    entity_name: str
    annual: list[FinancialPeriod]
    quarterly: list[FinancialPeriod]


class SECEdgarFinancialsProvider:
    ticker_cache_ttl = 86_400
    facts_cache_ttl = 3_600

    def __init__(self) -> None:
        self._ticker_cache: tuple[
            float,
            dict[str, tuple[str, str]],
        ] | None = None
        # Full Company Facts responses can occupy tens of MiB once decoded.
        # Keep only the periods used by the application, never the raw filing tree.
        self._results: dict[str, tuple[float, SECEdgarResult | None]] = {}
        self.max_results = 32
        self._facts_slot = asyncio.Lock()
        self._ticker_slot = asyncio.Lock()

    @property
    def headers(self) -> dict[str, str]:
        user_agent = os.getenv(
            "SEC_USER_AGENT",
            "Anatole official-financials "
            "contact@anatole.app",
        )
        return {
            "User-Agent": user_agent,
            "Accept-Encoding": "gzip, deflate",
            "Host": "data.sec.gov",
        }

    @staticmethod
    def normalize_ticker(ticker: str) -> str:
        if ticker.strip().upper().startswith("US:"):
            return ticker.strip().upper()[3:].replace(".", "-")
        value = (
            ticker.strip()
            .upper()
            .removesuffix(".TO")
            .replace("-", ".")
        )
        return SEC_TICKER_ALIASES.get(value, value)

    async def _ticker_map(
        self,
    ) -> dict[str, tuple[str, str]]:
        now = monotonic()
        if (
            self._ticker_cache is not None
            and now - self._ticker_cache[0]
            < self.ticker_cache_ttl
        ):
            return self._ticker_cache[1]

        async with self._ticker_slot:
            if self._ticker_cache is not None and monotonic() - self._ticker_cache[0] < self.ticker_cache_ttl:
                return self._ticker_cache[1]
            return await self._download_tickers()

    async def _download_tickers(self) -> dict[str, tuple[str, str]]:
        headers = dict(self.headers)
        headers["Host"] = "www.sec.gov"

        async with await asyncio.to_thread(httpx.AsyncClient,
            headers=headers,
            timeout=20.0,
            follow_redirects=True,
        ) as client:
            response = await client.get(SEC_TICKERS_URL)
            response.raise_for_status()
            payload = await asyncio.to_thread(response.json)

        fields = payload.get("fields") or []
        rows = payload.get("data") or []
        indexes = {
            str(field): index
            for index, field in enumerate(fields)
        }
        output: dict[str, tuple[str, str]] = {}

        for row in rows:
            if not isinstance(row, list):
                continue
            try:
                ticker = str(row[indexes["ticker"]]).upper()
                cik = str(row[indexes["cik"]]).zfill(10)
                name = str(row[indexes["name"]])
            except (KeyError, IndexError):
                continue

            output[ticker] = (cik, name)

        self._ticker_cache = (monotonic(), output)
        return output

    async def resolve_cik(
        self,
        ticker: str,
        issuer_name: str | None = None,
    ) -> tuple[str, str] | None:
        # EDGAR's symbol table is US-centric. In particular, Nasdaq:NA
        # is not National Bank of Canada (NA.TO). Even a configured TSX
        # alias only identifies a candidate, not an issuer.
        listing = ticker.strip().upper()
        if listing.startswith("INTL:") or listing.endswith((".V", ".CN", ".NE")):
            return None
        domestic = not listing.startswith("US:")
        expected = _issuer_key(issuer_name or "")
        if domestic and (not expected or expected == _issuer_key(listing.removesuffix(".TO"))):
            return None
        mapping = await self._ticker_map()
        candidate = mapping.get(self.normalize_ticker(listing))
        if candidate is None or (domestic and expected != _issuer_key(candidate[1])):
            return None
        return candidate

    async def _company_facts(
        self,
        cik: str,
    ) -> dict[str, Any]:
        async with await asyncio.to_thread(httpx.AsyncClient,
            headers=self.headers,
            timeout=25.0,
            follow_redirects=True,
        ) as client:
            async with client.stream("GET", SEC_FACTS_URL.format(cik=cik)) as response:
                response.raise_for_status()
                data = bytearray()
                async for chunk in response.aiter_bytes(128 * 1024):
                    if len(data) + len(chunk) > 32 * 1024 * 1024:
                        raise ValueError("Oversized SEC filing")
                    data.extend(chunk)
        return await asyncio.to_thread(json.loads, data)

    @staticmethod
    def _date(value: Any) -> date | None:
        if not value:
            return None
        try:
            return date.fromisoformat(str(value))
        except ValueError:
            return None

    @staticmethod
    def _datetime(value: Any) -> datetime | None:
        parsed = SECEdgarFinancialsProvider._date(value)
        if parsed is None:
            return None
        return datetime(
            parsed.year,
            parsed.month,
            parsed.day,
            tzinfo=UTC,
        )

    @staticmethod
    def _number(value: Any) -> float | None:
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            return None
        return parsed if parsed == parsed else None

    @staticmethod
    def _form_period(
        fact: dict[str, Any],
        *,
        duration: bool,
    ) -> Literal["annual", "quarterly"] | None:
        form = str(fact.get("form") or "").upper()
        start = SECEdgarFinancialsProvider._date(
            fact.get("start")
        )
        end = SECEdgarFinancialsProvider._date(
            fact.get("end")
        )

        if form in ANNUAL_FORMS:
            return "annual"

        if form not in QUARTERLY_FORMS:
            return None

        if not duration:
            return "quarterly"

        if start is None or end is None:
            return None

        days = (end - start).days
        if 55 <= days <= 125:
            return "quarterly"

        # Les 6-K IFRS peuvent contenir des cumuls de six ou neuf mois.
        # Ces valeurs ne sont pas traitées comme un trimestre autonome.
        return None

    @staticmethod
    def _source_url(
        cik: str,
        accession: str,
    ) -> str:
        cik_number = str(int(cik))
        accession_clean = accession.replace("-", "")
        return (
            "https://www.sec.gov/Archives/edgar/data/"
            f"{cik_number}/{accession_clean}/"
            f"{accession}-index.html"
        )

    @staticmethod
    def _units_for_concept(
        payload: dict[str, Any],
        tags: tuple[str, ...],
    ) -> list[tuple[str, dict[str, Any]]]:
        output: list[tuple[str, dict[str, Any]]] = []
        facts = payload.get("facts") or {}

        for taxonomy in ("ifrs-full", "us-gaap"):
            namespace = facts.get(taxonomy) or {}
            for tag in tags:
                concept = namespace.get(tag)
                if not isinstance(concept, dict):
                    continue
                units = concept.get("units") or {}
                for unit, entries in units.items():
                    if not isinstance(entries, list):
                        continue
                    for entry in entries:
                        if isinstance(entry, dict):
                            output.append((str(unit), entry))
        return output

    @staticmethod
    def _preferred_currency(
        candidates: list[tuple[str, dict[str, Any]]],
    ) -> str | None:
        counts: dict[str, int] = {}
        for unit, entry in candidates:
            if "/shares" in unit.lower():
                continue
            if entry.get("form") not in ANNUAL_FORMS | QUARTERLY_FORMS:
                continue
            counts[unit] = counts.get(unit, 0) + 1

        if not counts:
            return None

        return max(counts, key=counts.get)

    def _periods(
        self,
        payload: dict[str, Any],
        cik: str,
        period_type: Literal["annual", "quarterly"],
    ) -> list[FinancialPeriod]:
        revenue_candidates = self._units_for_concept(
            payload,
            DURATION_CONCEPTS["total_revenue"],
        )
        preferred_currency = self._preferred_currency(
            revenue_candidates
        )

        rows: dict[date, dict[str, Any]] = {}
        filed_dates: dict[tuple[date, str], date] = {}

        def record(row, field, fact, end, value):
            # Different line items may come from different amendments.
            filed = self._date(fact.get("filed"))
            if field in row and (not filed or filed <= filed_dates.get((end, field), date.min)):
                return
            if field in {"capital_expenditure", "dividends_paid", "share_repurchases"}:
                value = -abs(value)
            accession = str(fact.get("accn") or "")
            src = FinancialSource(
                source_type="sec_edgar_xbrl", source_name="SEC EDGAR CompanyFacts XBRL",
                source_url=self._source_url(cik, accession) if accession else None,
                filed_at=self._datetime(filed) if filed else None,
                form=str(fact.get("form") or "") or None, confidence="official",
                revised=field in row and row[field] != value,
            )
            row.setdefault("field_sources", {})[field] = src
            if "source" not in row or field == "total_revenue":
                row["source"] = src
            filed_dates[end, field] = filed or date.min
            row[field] = value

        def accept_unit(field: str, unit: str) -> bool:
            lowered = unit.lower()
            if field in {
                "basic_eps",
                "diluted_eps",
            }:
                return "share" in lowered
            if field == "diluted_average_shares":
                return unit == "shares"
            if preferred_currency is None:
                return True
            return unit == preferred_currency

        for field, tags in DURATION_CONCEPTS.items():
            for unit, fact in self._units_for_concept(
                payload,
                tags,
            ):
                if not accept_unit(field, unit):
                    continue
                if (
                    self._form_period(
                        fact,
                        duration=True,
                    )
                    != period_type
                ):
                    continue

                end = self._date(fact.get("end"))
                value = self._number(fact.get("val"))

                if end is None or value is None:
                    continue

                row = rows.setdefault(
                    end,
                    {
                        "period_end": self._datetime(end),
                        "period_type": period_type,
                        "currency": preferred_currency,
                    },
                )

                record(row, field, fact, end, value)

        # Remplissage du bilan sur les mêmes dates de clôture.
        for field, tags in INSTANT_CONCEPTS.items():
            for unit, fact in self._units_for_concept(
                payload,
                tags,
            ):
                if (
                    preferred_currency is not None
                    and unit != preferred_currency
                ):
                    continue
                if (
                    self._form_period(
                        fact,
                        duration=False,
                    )
                    != period_type
                ):
                    continue

                end = self._date(fact.get("end"))
                value = self._number(fact.get("val"))

                if (
                    end is None
                    or value is None
                    or end not in rows
                ):
                    continue

                record(rows[end], field, fact, end, value)

        output: list[FinancialPeriod] = []

        for _, row in sorted(
            rows.items(),
            key=lambda pair: pair[0],
            reverse=True,
        ):
            direct_debt = row.pop(
                "_total_debt_direct",
                None,
            )
            short_debt = row.pop(
                "_short_term_debt",
                None,
            )
            long_debt = row.pop(
                "_long_term_debt",
                None,
            )
            total_debt = direct_debt

            if total_debt is None and (
                short_debt is not None
                or long_debt is not None
            ):
                total_debt = (
                    (short_debt or 0)
                    + (long_debt or 0)
                )

            sources = row["field_sources"]
            sources["total_debt"] = sources.pop("_total_debt_direct", None)
            components = [sources.pop(key) for key in ("_short_term_debt", "_long_term_debt") if key in sources]
            calculated = row["calculated_fields"] = []
            if total_debt is not None and direct_debt is None:
                calculated.append("total_debt")
                if components and all(part == components[0] for part in components):
                    sources["total_debt"] = components[0]
            row["total_debt"] = total_debt
            cash = row.get("total_cash")
            row["net_debt"] = (
                total_debt - cash
                if total_debt is not None
                and cash is not None
                else None
            )

            if row["net_debt"] is not None:
                calculated.append("net_debt")
                sources["net_debt"] = sources["total_debt"] if sources["total_debt"] == sources.get("total_cash") else None
            revenue = row.get("total_revenue")
            operating_cash_flow = row.get(
                "operating_cash_flow"
            )
            capex = row.get("capital_expenditure")
            if (
                row.get("free_cash_flow") is None
                and operating_cash_flow is not None
                and capex is not None
            ):
                calculated.append("free_cash_flow")
                ocf = sources.get("operating_cash_flow")
                sources["free_cash_flow"] = ocf if ocf == sources.get("capital_expenditure") else None
                row["free_cash_flow"] = (
                    operating_cash_flow + capex
                )

            output.append(FinancialPeriod(**row))

        limit = 10 if period_type == "annual" else 12
        return output[:limit]

    async def get_financials(
        self,
        ticker: str,
        issuer_name: str | None = None,
    ) -> SECEdgarResult | None:
        resolved = await self.resolve_cik(ticker, issuer_name)
        if resolved is None:
            return None

        cik, entity_name = resolved
        cached = self._results.get(cik)
        if cached is not None and monotonic() - cached[0] < self.facts_cache_ttl:
            return deepcopy(cached[1])
        async with self._facts_slot:
            # Recheck after waiting. Concurrent page loads share one extraction.
            cached = self._results.get(cik)
            if cached is not None and monotonic() - cached[0] < self.facts_cache_ttl:
                return deepcopy(cached[1])
            payload = await self._company_facts(cik)
            reported = payload.get("cik")
            if reported is not None and str(reported).zfill(10) != cik.zfill(10):
                raise ValueError("SEC filing CIK mismatch")
            annual = await asyncio.to_thread(self._periods, payload, cik, "annual")
            quarterly = await asyncio.to_thread(self._periods, payload, cik, "quarterly")
            del payload
            result = SECEdgarResult(cik, entity_name, annual, quarterly) if annual or quarterly else None
            self._results.pop(cik, None)
            while len(self._results) >= self.max_results:
                self._results.pop(next(iter(self._results)))
            self._results[cik] = (monotonic(), result)
            return deepcopy(result)


sec_edgar_financials_provider = (
    SECEdgarFinancialsProvider()
)
