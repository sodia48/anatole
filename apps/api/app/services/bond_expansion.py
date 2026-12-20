"""Additional public issue records. All amounts are in original currency units."""

from __future__ import annotations

import io
import json
import re
from datetime import date, datetime
from pathlib import Path

from app.services.bond_auctions import _date, _decimal
from app.services.debt_profile_parsing import Document, number

ALBERTA = "https://www.alberta.ca/system/files/custom_downloaded_images/investor-relations-alberta-term-debt-outstanding.pdf"
MFA = "https://mfa.bc.ca/investor-relations/bonds/"
OTTAWA = ("https://ottawa.ca/en/investor-relations/green-bonds-city-ottawa/"
          "city-ottawa-green-debenture-treasurers-information-report-2024/green-and-sustainable-debenture-issuance")
BENCHMARK = "https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/"
ISSUER = "Municipal Finance Authority of British Columbia"
MFA_REPORT = "https://mfa.bc.ca/sites/default/files/Investors/Annual%20Report/2025_mfa_financial_statements.pdf#page=32"
# December 31 schedule, thousands of CAD. Require the current public issue
# table to agree with all four dimensions before showing this archived balance.
MFA_BULLETS = {
    "62620DAQ4": (2022, "2027-06-01", 3.35, 655_000),
    "626209JC5": (2007, "2027-12-01", 4.95, 790_000),
    "62620DAF8": (2018, "2028-10-23", 3.05, 725_000),
    "62620DAS0": (2023, "2028-12-03", 4.50, 750_000),
    "62620DAH4": (2019, "2029-10-09", 2.55, 1_100_000),
    "62620DAU5": (2025, "2030-10-02", 3.30, 875_000),
    "62620DAL5": (2021, "2031-04-15", 2.30, 700_000),
    "62620DAP6": (2022, "2032-04-08", 3.30, 670_000),
    "62620DAR2": (2023, "2033-12-03", 4.05, 650_000),
    "62620DAT8": (2024, "2034-12-03", 3.75, 580_000),
    "62620DAV3": (2025, "2035-06-03", 4.05, 725_000),
    "62620DAN1": (2021, "2041-09-27", 2.50, 350_000),
}


def archive(key: str) -> list[dict]:
    if key not in ("AB", "Ottawa"):
        return []
    try:
        path = Path(__file__).resolve().parents[1] / "data" / "bond_register_archive.json"
        batch = json.loads(path.read_text(encoding="utf-8"))[key]
        return [{**batch["common"], **dict(zip(batch["columns"], row, strict=True))} for row in batch["values"]]
    except (OSError, ValueError, TypeError, KeyError):
        return []


def _mdy(value: str) -> str | None:
    try:
        month, day, year = re.fullmatch(r"([A-Z][a-z]+) (\d{1,2})-(\d{2}|\d{4})", value).groups()
        return date(int(year) + (2000 if len(year) == 2 else 0),
                    datetime.strptime(month[:3], "%b").month, int(day)).isoformat()
    except (AttributeError, ValueError):
        return None


def alberta_text(text: str, today: date) -> list[dict]:
    # Layout extraction is intentional. Plain text glues settlement years to
    # issued amounts and may transpose "Issued" and "Outstanding".
    compact = " ".join(text.split())
    if not re.search("Coupon Rate Currency Outstanding Issued Government Lending ISIN CUSIP Settlement", compact):
        return []
    stamps = set(re.findall(r"Term debt outstanding as of ([A-Z][a-z]+ \d{1,2}, 20\d\d)", compact))
    if len(stamps) != 1:
        return []
    try:
        observed = datetime.strptime(stamps.pop(), "%B %d, %Y").date()
    except ValueError:
        return []
    if observed > today:
        return []
    issues = {}
    for line in text.splitlines():
        row = line.split()
        if len(row) < 10 or row[2] != "Bond" or row[4] not in {"CAD", "USD", "EUR", "CHF", "AUD", "NZD", "SEK"}:
            continue
        due, first = _mdy(" ".join(row[:2])), _mdy(" ".join(row[-2:]))
        if not due or not first or not first <= observed.isoformat() < due:
            continue
        coupon = _decimal(row[3][:-1], maximum=25) if row[3].endswith("%") else None
        balance, issued = number(row[5]), number(row[6])
        if coupon is None or not balance or not issued or not 0 < balance <= issued <= 100_000_000_000:
            continue
        tail = row[7:-2]
        cusip = tail.pop() if tail and re.fullmatch(r"[A-Z0-9]{9}", tail[-1]) else None
        isin = tail.pop() if tail and re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", tail[-1]) else None
        # Cross-check purpose breakdown before accepting the principal.
        if not tail or len(tail) > 2 or not all(number(v) for v in tail) or sum(number(v) for v in tail) != balance:
            continue
        if isin and cusip and isin[:2] in {"US", "CA"} and isin[2:11] != cusip:
            continue
        key = isin or cusip or (first, due, row[4], coupon)
        if key in issues:
            return []
        issues[key] = {
            "issuer": "Province of Alberta", "issuer_level": "provincial", "jurisdiction": "AB",
            "official_url": ALBERTA, "observed_at": observed.isoformat(), "issue_date": first,
            "maturity_date": due, "coupon_percent": coupon, "bond_type": "fixed", "currency": row[4],
            "outstanding_amount": int(balance), "issued_total": int(issued), "isin": isin, "cusip": cusip,
        }
    return list(issues.values())


def alberta_pdf(content: bytes, today: date) -> list[dict]:
    from pypdf import PdfReader

    if len(content) > 2_000_000 or not content.startswith(b"%PDF-"):
        return []
    pages = PdfReader(io.BytesIO(content)).pages
    if not 1 <= len(pages) <= 10:
        return []
    rows = alberta_text("\n".join(page.extract_text(extraction_mode="layout") for page in pages), today)
    return rows if len(rows) >= 45 else []  # Reject a partial parse of the issuer's register.


def municipal_finance_bc(html: str, today: date) -> list[dict]:
    """Public CUSIPs only. 'Amount' alone is not necessarily residual principal."""
    result = {}
    for table in Document(html).tables:
        if not table or table[0][:5] != ["CUSIP", "Maturity Date", "Coupon", "Amount", "Type"]:
            continue
        for row in table[1:]:
            if len(row) < 5 or not re.fullmatch(r"[A-Z0-9]{9}", row[0]):
                continue
            match = re.fullmatch(r"(\d{2})-([A-Za-z]+)-(\d{2})", row[1])
            due = _mdy(f"{match[2]} {match[1]}-{match[3]}") if match else None
            amount, coupon = number(row[3]), _decimal(row[2], maximum=25)
            kind = row[4].split()[-1].lower() if row[4] else ""
            if not due or not amount or kind not in ("bullet", "amortizer") or coupon is None:
                continue
            result[row[0]] = {
                "issuer_level": "municipal", "issuer": ISSUER, "jurisdiction": "BC", "pooled": True,
                "sector": "pooled", "cusip": row[0], "coupon_percent": coupon, "maturity_date": due,
                "currency": "CAD", "reported_amount": int(amount), "bond_type": "fixed",
                "repayment": kind, "official_url": MFA,
            }
            known = MFA_BULLETS.get(row[0])
            if (kind == "bullet" and known and today >= date(2025, 12, 31)
                    and (due, coupon, amount) == (known[1], known[2], known[3] * 1000)):
                result[row[0]].update(issue_year=known[0], observed_at="2025-12-31", balance_url=MFA_REPORT,
                                      outstanding_amount=int(amount), balance_archive=True)
    return list(result.values())


def ottawa_bonds(html: str, today: date) -> list[dict]:
    """Ottawa reports maturity month, original issue and subsequent taps, not live balances."""
    result = {}
    for table in Document(html).tables:
        if not table or table[0] != ["Year", "Stage", "Issuance"]:
            continue
        for row in table[1:]:
            if len(row) != 3 or not re.fullmatch(r"20\d\d", row[0]) or int(row[0]) > today.year:
                continue
            terms = re.search(r"(?:(\d+\.\d+)% of |[Rr]e-open )([A-Z][a-z]{2}) (20\d\d)\)", row[1])
            amount = number(row[2].removeprefix("$"))
            if not terms or not amount or int(row[0]) >= int(terms[3]):
                continue
            first = _mdy(f"{terms[2]} 1-{terms[3]}")
            if not first:
                continue
            month = first[:7]
            if terms[1]:
                # This issuer's report explicitly distinguishes pre-2024 green
                # from sustainable issues. Do not extrapolate to future reports.
                result[month] = {
                    "issuer_level": "municipal", "issuer": "City of Ottawa", "jurisdiction": "ON", "city": "Ottawa",
                    "bond_type": "green" if int(row[0]) < 2024 else "sustainable", "currency": "CAD",
                    "maturity_year": int(terms[3]), "maturity_month": month, "issue_year": int(row[0]),
                    "issue_amount": int(amount), "coupon_percent": float(terms[1]), "official_url": OTTAWA,
                    "report_url": OTTAWA, "taps": [], "evidence": "report",
                }
            elif month in result:
                item = result[month]
                item["taps"].append({"year": int(row[0]), "amount": int(amount)})
                item["reopenings"] = len(item["taps"])
    return list(result.values())


def benchmarks(html: str, today: date) -> list[dict]:
    """Use the bank's list of current benchmark issues. No third-party yield feed."""
    section = Document(html).text.partition("The current benchmark bond issues")[2].partition("Sources:")[0]
    pattern = r"(2 year|3 year|5 year|7 year|10 year|Long|RRB) - (\d{4}\.\d\d\.\d\d), (\d+(?:\.\d+)?)% \((\d{4}\.\d\d\.\d\d)\)"
    result = []
    for label, maturity, coupon, effective in re.findall(pattern, section):
        due = _date(maturity.replace(".", "-"))
        when = _date(effective.replace(".", "-"))
        if due and when and when <= today.isoformat() < due:
            result.append({"observed_at": when, "benchmark": label.split()[0], "maturity_date": due,
                           "coupon_percent": float(coupon)})
    return result


def published_terms() -> list[dict]:
    """Dated individual disclosures. No current balance inferred from face value."""
    records = []

    def finance(name, issued, maturity, coupon, amount, url, **attributes):
        record = {
            "issuer_level": "corporate", "sector": "finance", "jurisdiction": "CA",
            "issuer": name, "coupon_percent": coupon, "issue_amount": amount, "currency": "CAD",
            "bond_type": "bond", "official_url": url, "issue_date": issued,
            "stale": True, "evidence": "terms", "observed_at": issued, **attributes,
        }
        if len(maturity) == 10:
            record.update(maturity_date=maturity)
        else:
            record.update(maturity_year=int(maturity[:4]), maturity_month=maturity if len(maturity) == 7 else None)
        records.append(record)

    finance("Royal Bank of Canada", "2025-12-16", "2030-12-16", 4.25, 9_387_000,
            "https://www.sec.gov/Archives/edgar/data/1000275/000095010325016157/dp238771_424b2-rates165.htm",
            currency="USD", cusip="78014RP79", coupon_kind="fixed", frequency=2, seniority="senior",
            call_from="2027-06-16", call_type="whole", bond_type="fixed",
            program_url="https://www.sec.gov/Archives/edgar/data/1000275/000095010325009131/dp231901_424b2-opsn1b.htm")
    finance("The Toronto-Dominion Bank", "2026-03-18", "2032-04-07", 3.857, 1_500_000_000,
            "https://www.td.com/ca/en/about-td/for-investors/investor-relations/fixed-income-investor/debt-information/sustainable-bonds",
            bond_type="green", isin="CA89116WDV24", cusip="89116WDV2", coupon_kind="published")
    finance("Bank of Montreal", "2024-07-03", "2034-07-03", 4.976, 1_000_000_000,
            "https://www.bmo.com/ir/archive/en/bmo_ar2024.pdf#page=180",
            program_url="https://newsroom.bmo.com/2024-06-25-Bank-of-Montreal-Announces-Subordinated-Notes-Issue",
            coupon_kind="fixed_float", reset_date="2029-07-03", frequency=2, later_frequency=4, seniority="subordinated",
            call_from="2029-07-03", call_type="regulatory")
    finance("The Bank of Nova Scotia", None, "2036-08-01", 4.223, None,
            "https://www.scotiabank.com/ca/en/about/investors-shareholders/regulatory-disclosures/additional-disclosures.html?a=Subordinated-Debt",
            coupon_kind="published", reported_amount=1_250_000_000, call_from="2031-08-01", seniority="subordinated",
            checked_on="2026-12-20")
    finance("Canadian Imperial Bank of Commerce", "2025-04-02", "2035-04-02", 4.15, 1_250_000_000,
            "https://www.cibc.com/en/about-cibc/investor-relations/regulatory-capital-instruments.html",
            program_url="https://www.cibc.com/content/dam/cibc-public-assets/about-cibc/investor-relations/pdfs/annual_meetings/ar-25-en.pdf#page=52",
            cusip="13607PG57", coupon_kind="fixed_float", reset_date="2030-04-02", frequency=2, later_frequency=4,
            seniority="subordinated", observed_at=None, checked_on="2026-12-20", outstanding_amount=1_250_000_000)
    finance("National Bank of Canada", "2025-06-26", "2035-08-15", 4.333, 750_000_000,
            "https://www.nbc.ca/content/dam/bnc/a-propos-de-nous/relations-investisseurs/assemblee-annuelle/2026/na-annual-report-2025.pdf#page=206",
            coupon_kind="fixed_float", seniority="subordinated")
    finance("Fédération des caisses Desjardins du Québec", "2025-01-24", "2035-01", 4.264, 1_250_000_000,
            "https://www.desjardins.com/ressources/pdf/d50-etat-financier-mcd-2025-e.pdf#page=89",
            coupon_kind="fixed_float", seniority="subordinated", observed_at="2025-12-31")
    finance("Manulife Financial Corporation", "2021-02-19", "2081-06-19", 3.375, 2_000_000_000,
            "https://www.manulife.com/content/dam/corporate/investors/MFC_CFS_2021_Q4_EN.pdf#page=61",
            coupon_kind="reset", reset_date="2026-06-19", frequency=2, series="LRCN 1")
    finance("Sun Life Financial Inc.", "2023-07-04", "2035", 5.50, 500_000_000,
            "https://www.sunlife.com/en/newsroom/news-releases/announcement/sun-life-completes-second-sustainability-bond-offering/123758/",
            coupon_kind="fixed_float", bond_type="sustainable", seniority="subordinated", series="2023-1")

    # Peel is the issuer. These amounts cover only Mississauga's share. The
    # city reports each bullet principal separately from sinking fund deposits.
    for due, coupon, share in (("2035-06-02", 3.85, 60_000_000), ("2055-12-02", 4.0, 84_156_000)):
        records.append({
            "issuer": "Regional Municipality of Peel", "city": "Mississauga", "borrower": "City of Mississauga",
            "issuer_level": "municipal", "jurisdiction": "ON", "sector": "pooled", "pooled": True,
            "currency": "CAD", "coupon_percent": coupon, "issue_year": 2025, "maturity_date": due,
            "bond_type": "fixed", "outstanding_amount": share, "observed_at": "2025-12-31", "stale": True,
            "official_url": "https://www.mississauga.ca/wp-content/uploads/2026/05/13210652/City-Consolidated_2025.pdf#page=31",
        })
    records.append({
        "issuer": "City of Winnipeg", "city": "Winnipeg", "jurisdiction": "MB", "issuer_level": "municipal",
        "currency": "CAD", "issue_amount": 200_000_000, "issue_year": 2024, "maturity_month": "2064-06",
        "maturity_year": 2064, "coupon_percent": 4.7, "observed_at": "2024-12-31", "stale": True,
        "bond_type": "fixed", "official_url": "https://dmis.winnipeg.ca/DownloadMeetingDocument/777293/FIN_Annual-Financial-Report-2024_FINAL.pdf#page=55",
    })
    records.append({
        "issuer": "Yukon Development Corporation", "jurisdiction": "YT", "issuer_level": "territorial_agency",
        "sector": "energy", "currency": "CAD", "issue_date": "2010-06-30", "maturity_date": "2040-06-29",
        "outstanding_amount": 100_000_000, "coupon_percent": 5.0, "bond_type": "fixed", "repayment": "bullet",
        "observed_at": "2024-03-31", "frequency": 2, "stale": True,
        "official_url": "https://open.yukon.ca/information/c5a31769-93f5-4b0a-9bff-d57551764a56/resource/ac789373-d2fb-3fc5-acf9-24b3a5310fd8/download/fin_spring_2025.pdf#page=44",
    })
    records.append({
        "issuer": "Government of the Northwest Territories", "jurisdiction": "NT", "issuer_level": "territorial",
        "sector": "government", "currency": "CAD", "issue_date": "2020-09-29", "maturity_date": "2051-09-29",
        "issue_amount": 180_000_000, "coupon_percent": 2.2, "bond_type": "fixed", "frequency": 2,
        # Public accounts give a carrying value, not a confirmed redemption amount.
        "carrying_value": 180_022_000, "observed_at": "2026-03-31", "stale": True,
        "official_url": "https://www.fin.gov.nt.ca/sites/fin/files/2025-2026_public_accounts_section_i_-_consolidated_financial_statements.pdf#page=45",
        "program_url": "https://www.fin.gov.nt.ca/sites/fin/files/resources/section_i.pdf#page=50",
    })
    # The city owes debentures to the corporation. These serial balances do not
    # all mature at once, nor are they a second issue of the agency's pool.
    for series, year, balance, low, high in (
        ("BL9", 2034, 10_853_000, 1.2, 3.7), ("BN6", 2035, 114_000, 1.05, 3.9),
        ("BO8", 2026, 559_000, 1.45, 2.9), ("BP8", 2026, 735_000, 1.2, 2.95),
        ("BQ8", 2027, 971_000, 1.2, 2.7), ("BR6", 2027, 1_953_000, 1.65, 2.9),
        ("BT8", 2038, 42_931_000, 2.1, 3.7), ("BU7", 2028, 1_663_000, 2.55, 3.4),
        ("BU8", 2028, 3_101_000, 2.55, 3.4), ("BW11", 2029, 4_531_000, 1.95, 2.45),
        ("BX7", 2030, 2_556_000, 0.9, 2.05), ("BY11", 2030, 4_611_000, 0.5, 1.8),
        ("CA9", 2031, 4_043_000, 0.85, 2.37), ("CA10", 2026, 1_334_000, 0.85, 2.17),
        ("CC4", 2032, 4_241_000, 4.26, 4.7), ("CC5", 2027, 2_152_000, 3.95, 4.7),
        ("CG7", 2034, 6_930_000, 3.36, 3.96), ("CG8", 2027, 6_692_000, 3.36, 3.96),
        ("CH8", 2045, 21_837_000, 2.85, 4.895), ("CI3", 2035, 11_914_000, 2.48, 3.95),
        ("CI4", 2030, 8_830_000, 2.48, 3.156),
    ):
        records.append({
            "issuer": "City of Moncton", "borrower": "City of Moncton", "jurisdiction": "NB", "city": "Moncton",
            "issuer_level": "municipal", "currency": "CAD", "series": series, "maturity_year": year,
            "lender": "New Brunswick Municipal Finance Corporation", "coupon_kind": "range",
            "coupon_min": low, "coupon_max": high, "reported_amount": balance, "observed_at": "2025-12-31",
            "bond_type": "bond", "stale": True, "repayment": "serial",
            "official_url": "https://www5.moncton.ca/docs/budget/consolidated-financial-statements-2025.pdf#page=18",
            "program_url": "https://www2.gnb.ca/content/dam/gnb/Gateways/ABCs/Annual-reports2/2024-2025/FTB-MFC-2024-2025-annual-report-E.pdf#page=6",
        })
    return records
