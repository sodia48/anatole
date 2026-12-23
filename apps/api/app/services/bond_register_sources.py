"""Bounded, label-based extraction of publicly documented Canadian securities."""

from __future__ import annotations

import re
from datetime import date, datetime

from app.services.debt_profile_parsing import Document, dated, number
from app.services.provincial_debt_sources import PROFILE_URLS, parse_new_brunswick_issues

CANADA = ("https://www.banqueducanada.ca/marches/adjudications-de-titres-du-gouvernement/"
          "encours-bons-tresor-obligations-gouvernement/")
QUEBEC = "https://www.finances.gouv.qc.ca/ministere/financement/relations_investisseurs/emprunts_quebec.asp"
ONTARIO = "https://www.ofina.on.ca/borrowing_debt/bondissues.htm"
ONTARIO_FORM = "https://www.ofina.on.ca/OntBonds/ontbonds.asp"
NB = PROFILE_URLS["NB"]
ISSUERS = {
    "CA": ("Government of Canada", CANADA), "QC": ("Gouvernement du Québec", QUEBEC),
    "ON": ("Province of Ontario", ONTARIO), "NB": ("Province of New Brunswick", NB),
}


def _bond(code, observed, due, rate, amount, currency, **fields):
    issuer, url = ISSUERS[code]
    return {"issuer_level": "federal" if code == "CA" else "provincial", "issuer": issuer,
            "jurisdiction": code, "official_url": url, "observed_at": observed,
            "maturity_date": due, "coupon_percent": rate, "outstanding_amount": amount,
            "currency": currency, **fields}


def _date(text):
    parsed = dated(text)
    return parsed.date().isoformat() if parsed else None


def _fr_amount(text):
    # Space-separated thousands only. A changed column or separator must not
    # convert a percentage or a malformed grouping into principal.
    if not re.fullmatch(r"\d+(?: \d{3})*", text):
        return None
    return int(text.replace(" ", ""))


def canada_bonds(html: str, today: date) -> list[dict]:
    """HTML serves one complete daily Valet snapshot instead of the huge YTD file."""
    header = ["En date du", "Échéance", "Émission", "Taux du coupon", "ISIN", "Type d'instrument", "Encours"]
    kinds = {"BD-FIX": "fixed", "BD-REAL": "real_return", "MM-TBILL": "bill"}
    rows, totals = {}, set()
    for table in Document(html).tables:
        if not table:
            continue
        if table[0][:2] == ["En date du", "Encours"] and len(table) == 2 and len(table[1]) >= 2:
            totals.add((table[1][0], _fr_amount(table[1][1])))
        if table[0][:7] != header:
            continue
        for row in table[1:]:
            if len(row) < 7:
                continue
            stamp, maturity, issued = map(_date, row[:3])
            isin, kind = row[4], kinds.get(row[5])
            rate, amount = number(row[3], french=True), _fr_amount(row[6])
            if not kind or not re.fullmatch(r"CA[A-Z0-9]{9}\d", isin):
                continue
            if not all((stamp, maturity, issued, amount)) or not issued <= stamp < maturity or stamp > today.isoformat():
                continue
            if rate is None or rate > 25 or isin in rows:
                return []
            # Nominal principal only. Inflation-adjusted amounts are not additive.
            rows[isin] = _bond("CA", stamp, maturity, rate, amount, "CAD", isin=isin, cusip=isin[2:11],
                               bond_type=kind, issue_date=issued)
    stamps = {row["observed_at"] for row in rows.values()}
    if len(stamps) != 1:
        return []
    total = sum(row["outstanding_amount"] for row in rows.values())
    if totals and max((n or 0 for day, n in totals if day in stamps), default=0) != total:
        return []
    return list(rows.values())


def _quebec_bond(stamp, coupon, start, end, millions):
    if (coupon is None or coupon > 25 or not millions or millions > 100_000 or
            not 1900 <= start <= int(stamp[:4]) <= end <= 2200 or start >= end):
        return None
    return _bond("QC", stamp, None, coupon, millions * 1_000_000, "CAD",
                 issue_year=start, maturity_year=end, bond_type="benchmark")


def quebec_bonds(html: str, today: date) -> list[dict]:
    doc = Document(html)
    section = doc.text.partition("Émissions de référence au Canada")[2].split("Sur les marchés internationaux")[0]
    match = re.search(r"En date du (\d{1,2} [a-zéûîô]+ 20\d{2})", section)
    stamp = _date(match[1]) if match else None
    if not stamp or stamp > today.isoformat():
        return []
    for table in doc.tables:
        if not table or len(table[0]) != 5:
            continue
        titles = [title.replace("’", "'") for title in table[0]]
        if titles[1:4] != ["Coupon (%)", "Date d'émission", "Date d'échéance"] or not re.fullmatch(
                r"Encours\s*1?\s*\(M\$\)", titles[4]):
            continue
        rows = []
        for row in table[1:]:
            if len(row) != 5 or not all(re.fullmatch(r"\d{4}", y) for y in row[2:4]):
                continue
            item = _quebec_bond(stamp, number(row[1], french=True), int(row[2]), int(row[3]), _fr_amount(row[4]))
            if item:
                rows.append(item)
        return rows
    return []


def quebec_archive() -> list[dict]:
    # Ministère des Finances, Émissions de référence au Canada, footnote 1.
    # Only years were published. No ISIN, CUSIP or exact day is imputed.
    return [_quebec_bond("2026-06-29", *entry) for entry in (
        (2.5, 2016, 2026, 4500), (2.75, 2017, 2027, 6000), (2.75, 2018, 2028, 6000),
        (2.3, 2019, 2029, 6500), (1.9, 2020, 2030, 10800), (1.5, 2021, 2031, 9000),
        (6.25, 2000, 2032, 4200), (3.25, 2022, 2032, 8400), (3.6, 2023, 2033, 12300),
        (4.45, 2024, 2034, 12000), (4, 2025, 2035, 10500), (4, 2026, 2036, 3000),
        (5.75, 2003, 2036, 4083), (5, 2006, 2038, 5000), (5, 2009, 2041, 9200),
        (4.25, 2011, 2043, 7500), (3.5, 2013, 2045, 10000), (3.5, 2015, 2048, 11650),
        (3.1, 2019, 2051, 14000), (2.85, 2021, 2053, 11500), (4.4, 2022, 2055, 16700),
        (4.2, 2024, 2057, 12150),
    )]


def ontario_bonds(html: str, today: date) -> list[dict]:
    doc = Document(html)
    if "Issued and Outstanding Amounts are denominated in millions of their corresponding currency" not in doc.text:
        return []
    header = ["Bond Type", "Issue Date", "Maturity Date", "Coupon", "Currency", "Amount Issued",
              "Amount Outstanding", "CUSIP", "Series", "Comment"]
    rows = []
    for table in doc.tables:
        if not table or table[0] != header:
            continue
        for row in table[1:]:
            if len(row) != 10 or row[4] not in {"CAD", "USD", "EUR", "GBP", "CHF", "AUD"}:
                continue
            try:
                issued, maturity = (datetime.strptime(text, "%m/%d/%Y").date() for text in row[1:3])
            except ValueError:
                continue
            amount, balance = number(row[5]), number(row[6])
            if not balance or balance > 100_000 or not issued <= today < maturity:
                continue
            coupon = re.fullmatch(r"(\d+(?:\.\d+)?)%", row[3])
            rate = number(coupon[1]) if coupon else None
            if rate is not None and rate > 25:
                continue
            cusip = row[7] if re.fullmatch(r"[A-Z0-9]{9}", row[7]) else None
            isin = row[7] if re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", row[7]) else None
            series = row[8] if re.fullmatch(r"[A-Z0-9-]{1,16}", row[8]) else None
            if not (cusip or isin or series):
                continue
            # OFA provides a retrieval time, not an explicit accounting date.
            rows.append(_bond("ON", None, maturity.isoformat(), rate, round(balance * 1e6), row[4],
                              issue_date=issued.isoformat(), issue_amount=round(amount * 1e6) if amount else None,
                              cusip=cusip, isin=isin, series=series, bond_type="fixed" if rate is not None else "bond"))
    return rows


def new_brunswick_bonds(html: str, today: date) -> list[dict]:
    doc = Document(html)
    stamp = re.search(r"As of ([A-Z][a-z]+ \d{1,2}, 20\d{2}) Public debt outstanding", doc.text)
    observed = _date(stamp[1]) if stamp else None
    if not observed or observed > today.isoformat():
        return []
    recent = {row.isin: row for row in reversed(parse_new_brunswick_issues(html))}
    rows = {}
    for table in doc.tables:
        if not table or table[0][:6] != ["Maturity", "Series", "Security Issued", "Amount Outstanding", "Currency", "ISIN / CUSIP"]:
            continue
        for row in table[1:]:
            if len(row) != 7 or row[4] not in {"CAD", "USD", "EUR", "CHF"}:
                continue
            terms = re.fullmatch(r"(\d+(?:\.\d+)?)% of ([A-Z][a-z]+ \d{1,2}, 20\d{2})", row[2])
            amount = re.fullmatch(r"(\d+(?:\.\d+)?) (million|billion)", row[3])
            ids = re.fullmatch(r"([A-Z0-9]{12}) / ([A-Z0-9]{9})", row[5])
            if not terms or not amount or not ids or (ids[1].startswith(("CA", "US")) and ids[1][2:11] != ids[2]):
                continue
            due = _date(row[0])
            value, rate = number(amount[1]), number(terms[1])
            if (not due or due <= observed or due != _date(terms[2]) or not value or value > 100_000
                    or rate is None or rate > 25):
                continue
            last = recent.get(ids[1])
            settled = (last.settlement_date.isoformat() if last and last.maturity_date.isoformat() == due
                       and last.coupon_percent == rate and last.currency == row[4] else None)
            security = _bond("NB", observed, due, rate, round(value * (1e6 if amount[2] == "million" else 1e9)),
                             row[4], isin=ids[1], cusip=ids[2], series=row[1], settlement_date=settled,
                             issue_amount=last.issue_amount if settled else None, bond_type="fixed")
            # In December 2026 series RL appears twice with conflicting principal.
            # Retain the common terms, never sum or choose a balance arbitrarily.
            previous = rows.setdefault(ids[1], security)
            if previous != security:
                previous.update(outstanding_amount=None, balance_conflict=True)
                if any(previous[k] != security[k] for k in ("maturity_date", "coupon_percent", "currency")):
                    previous["invalid"] = True
    return [row for row in rows.values() if not row.get("invalid")]
