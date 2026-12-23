"""Canadian exempt offerings. All network work is explicit and offline from page requests."""

from __future__ import annotations

import csv
import gzip
import hashlib
import html
import io
import json
import logging
import os
import re
import time
import urllib.error
import urllib.request
import zipfile
from collections import defaultdict
from contextlib import contextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Iterator
from xml.etree import ElementTree as ET


Row = dict[str, Any]
BUNDLE = Path(__file__).resolve().parents[1] / "data" / "pm_deals.jsonl.gz"
HOST = "https://www.sec.gov"
CATALOG = HOST + "/data-research/sec-markets-data/form-d-data-sets"
TICKERS = HOST + "/files/company_tickers_exchange.json"
LICENSE = "sec-edgar"
START = "2019q1"
LOG = logging.getLogger(__name__)
MIB = 1024 * 1024
ACCESSION = re.compile(r"[0-9]{10}-[0-9]{2}-[0-9]{6}")
# SEC EDGAR State and Country Codes. Z4 gives no province, B1 is Botswana.
PROVINCES = {
    "A0": ("AB", "ALBERTA"), "A1": ("BC", "BRITISH COLUMBIA"),
    "A2": ("MB", "MANITOBA"), "A3": ("NB", "NEW BRUNSWICK"),
    "A4": ("NL", "NEWFOUNDLAND"), "A5": ("NS", "NOVA SCOTIA"),
    "A6": ("ON", "ONTARIO"), "A7": ("PE", "PRINCE EDWARD ISLAND"),
    "A8": ("QC", "QUEBEC"), "A9": ("SK", "SASKATCHEWAN"),
    "B0": ("YT", "YUKON"),
}
JURISDICTIONS = {f"{p}, CANADA" for _, p in PROVINCES.values()} | {"CANADA (FEDERAL LEVEL)"}
_MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _fetch(url: str, limit: int, *, cover: bool = False) -> bytes:
    """Explicit public SEC URLs only. Keep well below the fair-access ceiling."""
    if not url.startswith(HOST + "/"):
        raise ValueError("Unexpected EDGAR host")
    req = urllib.request.Request(url, headers={
        "User-Agent": os.environ.get("SEC_USER_AGENT") or "Anatole contact@anatole.app",
        "Accept-Encoding": "identity",
    })
    opener = urllib.request.build_opener(_NoRedirect)
    for attempt in range(2):
        time.sleep(0.5 if attempt == 0 else 2.0)
        try:
            with opener.open(req, timeout=25) as response:
                data = response.read(limit if cover else limit + 1)
                if not data or len(data) > limit:
                    raise ValueError("Empty or oversized EDGAR response")
                return data
        except urllib.error.HTTPError as exc:
            if exc.code not in {500, 502, 503, 504} or attempt:
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt:
                raise
    raise RuntimeError("EDGAR unreachable")


def _catalog() -> dict[str, str]:
    html = _fetch(CATALOG, MIB).decode("utf-8")
    links = re.findall(
        r'href=["\'](?:https://www\.sec\.gov)?(/files/[a-z]+/data/form-d-data-sets/'
        r'((?:20[0-9]{2})q[1-4])_d\.zip)["\']', html, re.I,
    )
    urls = {key.lower(): HOST + uri for uri, key in links if key.lower() >= START}
    if START not in urls:
        raise ValueError("Missing SEC Form D catalogue")
    return dict(sorted(urls.items()))


def _date(value: str) -> str:
    # FORMDSUBMISSION changed formats in 2023. Avoid locale-dependent %b.
    if re.fullmatch(r"\d{2}-[A-Za-z]{3}-\d{4}", value):
        return date(int(value[-4:]), _MONTHS.index(value[3:6].upper()) + 1, int(value[:2])).isoformat()
    return date.fromisoformat(value[:10]).isoformat()


def _read_table(archive: zipfile.ZipFile, name: str) -> Iterator[Row]:
    files = [f for f in archive.infolist() if f.filename.split("/")[-1].upper() == name + ".TSV"]
    if len(files) != 1 or not 0 < files[0].file_size <= 32 * MIB:
        raise ValueError(f"Missing, duplicated or oversized EDGAR table: {name}")
    with archive.open(files[0]) as raw, io.TextIOWrapper(raw, encoding="utf-8-sig") as stream:
        table = csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)
        if "ACCESSIONNUMBER" not in (table.fieldnames or ()):
            raise ValueError("Missing EDGAR accession number column")
        yield from table


def _amount(raw: str) -> int | None:
    return int(raw) if re.fullmatch(r"[0-9]{1,15}", raw or "") else None


def _province(issuer: Row) -> str | None:
    code = issuer["STATEORCOUNTRY"]
    if code not in PROVINCES:
        return None
    province, name = PROVINCES[code]
    if (issuer["STATEORCOUNTRYDESCRIPTION"] or "").strip().upper() == f"{name}, CANADA":
        return province
    return None


def _fact(sub: Row, issuer: Row, deal: Row, multiple: bool) -> Row:
    """Allowlist of corporate and offering fields. Retain invalidations for amendments."""
    accession = sub["ACCESSIONNUMBER"]
    if not ACCESSION.fullmatch(accession) or not re.fullmatch(r"[0-9]{1,10}", issuer["CIK"]):
        raise ValueError("Malformed Form D identifier")
    previous = deal["PREVIOUSACCESSIONNUMBER"] or ""
    amended = sub["SUBMISSIONTYPE"] == "D/A"
    result: Row = {
        "accession": accession,
        "published": _date(sub["FILING_DATE"]),
        "file": sub["FILE_NUM"].strip(),
    }
    if amended:
        result["previous"] = previous
    # Test and pooled-fund filings, options-only grants, combinations and joint
    # offerings cannot be assigned a cash financing to a single corporation.
    if (sub["TESTORLIVE"] != "LIVE" or sub["SUBMISSIONTYPE"] not in ("D", "D/A")
            or (deal["ISAMENDMENT"] == "true") != amended or multiple
            or issuer["ENTITYTYPE"] != "Corporation" or not _province(issuer)
            or issuer["JURISDICTIONOFINC"].upper() not in JURISDICTIONS
            or deal["INDUSTRYGROUPTYPE"] == "Pooled Investment Fund"
            or deal["INVESTMENTFUNDTYPE"] or deal["ISPOOLEDINVESTMENTFUNDTYPE"] == "true"
            or deal["ISBUSINESSCOMBINATIONTRANS"] != "false"
            or (deal["ISEQUITYTYPE"] == "true") == (deal["ISDEBTTYPE"] == "true")):
        return result

    sold, target = _amount(deal["TOTALAMOUNTSOLD"]), _amount(deal["TOTALOFFERINGAMOUNT"])
    if (not sold or deal["YETTOOCCUR"] == "true" or not deal["SALE_DATE"]
            or (target is not None and sold > target)
            or (target is None and deal["TOTALOFFERINGAMOUNT"] != "Indefinite")):
        return result
    try:
        sale = _date(deal["SALE_DATE"])
    except ValueError:
        return result
    if not "2019-01-01" <= sale <= result["published"]:
        return result
    text = (deal["SALESAMTCLARIFICATIONOFRESP"] or "").lower()
    # Avoid unclear currency, non-cash and grant/option exercise valuations.
    if re.search(r"(?:\bcad\b|canadian dollars?|c\$|cdn|euros?|\beur\b|\bgbp\b)", text) and not re.search(
        r"conver|exchange rate|translated|exchanged|u\.?s\.?\s?(?:dollars?|\$|d\b)", text,
    ):
        return result
    if re.search(r"non[- ]?cash|exercise price|services rendered|compensation|stock option|"
                 r"debt settlement|settlement of|share exchange|in lieu of|in consideration for", text):
        return result
    name = " ".join(issuer["ENTITYNAME"].split())
    if not name or re.search(r"\b(?:funds?|reit|fonds|feeder|spv)\b", name, re.I):
        return result
    if sub.get("SIC_CODE"):
        result["sic"] = sub["SIC_CODE"]
    result.update(
        name=name, province=_province(issuer), city=" ".join(issuer["CITY"].split()),
        sector=deal["INDUSTRYGROUPTYPE"], sale=sale, sold=sold, target=target,
        kind="equity" if deal["ISEQUITYTYPE"] == "true" else "debt",
    )
    return result


def _archive(data: bytes, known: set[str]) -> list[tuple[str, Row]]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        issuers, multiple = {}, set()
        for issuer in _read_table(archive, "ISSUERS"):
            a = issuer["ACCESSIONNUMBER"]
            if issuer["IS_PRIMARYISSUER_FLAG"] != "YES":
                multiple.add(a)
            elif _province(issuer) or issuer["CIK"] in known:
                issuers[a] = issuer
        forms = {r["ACCESSIONNUMBER"]: r for r in _read_table(archive, "FORMDSUBMISSION")
                 if r["ACCESSIONNUMBER"] in issuers}
        facts, matched = [], set()
        for deal in _read_table(archive, "OFFERING"):
            a = deal["ACCESSIONNUMBER"]
            if a not in issuers:
                continue
            if a in matched or a not in forms or None in deal or None in issuers[a]:
                raise ValueError(f"Unmatched or malformed Form D: {a}")
            matched.add(a)
            fact = _fact(forms[a], issuers[a], deal, a in multiple)
            if fact.get("sale") or "previous" in fact:
                facts.append((issuers[a]["CIK"].zfill(10), fact))
        if matched != forms.keys() or len(forms) != len(issuers) or not any(f.get("sale") for _, f in facts):
            raise ValueError("Incomplete Form D archive")
        return facts


_SECTORS = {
    "Other": "Autre", "Other Technology": "Autres technologies", "Biotechnology": "Biotechnologie",
    "Metal Mining": "Extraction de minerais métalliques", "Gold and Silver Ores": "Minerais d’or et d’argent",
    "Other Energy": "Autres énergies", "Other Health Care": "Autres soins de santé",
    "Oil and Gas": "Pétrole et gaz", "Manufacturing": "Fabrication", "Pharmaceuticals": "Pharmaceutique",
    "Retailing": "Commerce de détail", "Investing": "Placements", "Agriculture": "Agriculture",
    "Business Services": "Services aux entreprises", "Restaurants": "Restauration",
    "Energy Conservation": "Économies d’énergie", "Environmental Services": "Services environnementaux",
    "Computers": "Informatique", "Other Banking and Financial Services": "Autres services financiers",
    "Other Real Estate": "Autre immobilier", "Telecommunications": "Télécommunications",
    "Coal Mining": "Extraction de charbon", "Commercial": "Immobilier commercial",
    "Residential": "Immobilier résidentiel", "Electric Utilities": "Services d’électricité",
    "Commercial Banking": "Banque commerciale", "Insurance": "Assurance", "Hospitals": "Hôpitaux",
    "Construction": "Construction", "Physicians": "Médecins", "Health Insurance": "Assurance maladie",
    "REITS and Finance": "FPI et financement", "Investment Banking": "Banque d’investissement",
}


def _latest(rows: list[Row]) -> list[Row]:
    # Aggregate the most recent cumulative declaration, never add an amendment.
    # A more recent excluded filing invalidates the earlier snapshot too.
    by_file: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        by_file[r["file"]].append(r)
    by_sale: dict[tuple[str, str], list[Row]] = defaultdict(list)
    for versions in by_file.values():
        replaced = {r.get("previous") for r in versions}
        active = [r for r in versions if r["accession"] not in replaced]
        if not active:
            continue
        row = max(active, key=lambda r: (r["published"], "previous" in r, r["accession"]))
        if "sale" in row:
            by_sale[row["sale"], row["kind"]].append(row)
    # Two filings with identical amounts on the same first-sale date count once.
    # Conflicting totals for the same issuer, instrument and day need manual review.
    return [max(group, key=lambda r: (r["published"], r["accession"]))
            for group in by_sale.values() if len({r["sold"] for r in group}) == 1]


def _read(path: Path) -> Iterator[Row]:
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def _groups(path: Path) -> Iterator[tuple[str, list[Row], Row, list[Row]]]:
    records = _read(path)
    header = next(records)
    if header.get("version") != 1:
        raise ValueError("Unknown Form D bundle format")
    registrations: dict[str, list[Row]] = defaultdict(list)
    for a, filing in header.get("registrations", {}).items():
        if filing["url"]:
            registrations[filing["cik"]].append({**filing, "accession": a})
    for group in records:
        rows = _latest(group["filings"])
        if not rows:
            continue
        for r in rows:
            if "retrieved_at" not in r:
                r["retrieved_at"] = header["quarters"][r["archive"]]["retrieved_at"]
        yield group["cik"], rows, group.get("listing", {}), registrations.get(group["cik"], [])


def _source(cik: str, r: Row) -> Row:
    accession = r["accession"]
    return {
        "source_name": "SEC EDGAR · Form D/A" if "previous" in r else "SEC EDGAR · Form D",
        "source_license": LICENSE,
        "source_url": f"{HOST}/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{accession}-index.html",
        "published_at": r["published"], "retrieved_at": r["retrieved_at"],
        "verification_status": "declared", "coverage_status": "partial",
    }


def _location(r: Row) -> Row:
    province, sector = r["province"], r["sector"]
    full = next(name for short, name in PROVINCES.values() if short == province)
    city = re.sub(rf",?\s+(?:{province}|{full})$", "", r["city"], flags=re.I).strip(" ,")
    if city.isupper():
        city = city.title().replace("'S", "'s")
    if sector == "Other" and r.get("sic") in {"1000", "1040", "1090"}:
        sector = "Gold and Silver Ores" if r["sic"] == "1040" else "Metal Mining"
    return {"city": city, "province": province, "sector": _SECTORS.get(sector, sector), "sector_en": sector,
            "sic": r.get("sic")}


def iter_companies(path: Path = BUNDLE) -> Iterator[Row]:
    """Stream the latest corporate identity per SEC CIK, never infer private status."""
    for cik, rows, listing, _ in _groups(path):
        last = max(rows, key=lambda r: (r["published"], r["accession"]))
        last = dict(last)
        codes = {r["sic"] for r in rows if r.get("sic")}
        if not last.get("sic") and len(codes) == 1 and last["sector"] == "Other":
            prior = max((r for r in rows if r.get("sic")), key=lambda r: r["published"])
            last["sic"] = prior["sic"]
            last["sic_source"] = _source(cik, prior)["source_url"]
        name = last["name"]
        aliases = sorted({r["name"] for r in rows if r["name"].casefold() != name.casefold()})
        yield {
            "id": f"sec-{cik}", "registry_number": f"CIK {cik}",
            "name": name, "aliases": aliases, "status": "unknown",
            "kind": "listed" if listing and listing["exchange"] != "OTC" else "unknown",
            **_location(last), **_source(cik, last), **listing,
            **({"sic_source": last["sic_source"]} if last.get("sic_source") else {}),
        }


def iter_events(path: Path = BUNDLE) -> Iterator[Row]:
    """One date of first sale per placement. The amount sold is in nominal USD."""
    for cik, rows, _, registrations in _groups(path):
        for doc in registrations:
            yield {
                "id": f"sec-{cik}-{doc['accession']}", "company_id": f"sec-{cik}",
                "date": doc["filed"], "effective_date": doc["filed"], "published_at": doc["filed"],
                "kind": "ipo_filing", "status": "announced",
                "title": f"Projet de premier appel public à l’épargne aux États-Unis · {doc['form']}",
                "title_en": f"Proposed US initial public offering · {doc['form']}",
                "source_name": f"SEC EDGAR · {doc['form']}", "source_license": LICENSE,
                "retrieved_at": doc["retrieved_at"], "source_url": doc["url"],
                "verification_status": "declared", "coverage_status": "partial",
            }
        for r in rows:
            debt = r["kind"] == "debt"
            yield {
                "id": f"sec-{cik}-{r.get('root', r['accession'])}",
                "company_id": f"sec-{cik}", "date": r["sale"], "effective_date": r["sale"],
                "kind": r["kind"], "amount": r["sold"], "currency": "USD",
                "offering_amount": r["target"], "status": "sold",
                "title": ("Placement privé de titres de créance" if debt else "Placement privé en actions"),
                "title_en": ("Private debt placement" if debt else "Private equity placement"),
                **_location(r), **_source(cik, r),
            }


def _listings(ciks: set[str], today: str) -> dict[str, Row]:
    data = json.loads(_fetch(TICKERS, 2 * MIB))
    if data["fields"] != ["cik", "name", "ticker", "exchange"] or len(data["data"]) < 1000:
        raise ValueError("Incomplete SEC ticker file")
    listings: dict[str, Row] = {}
    for number, _, symbol, exchange in data["data"]:
        cik = str(number).zfill(10)
        if cik not in ciks or not symbol or exchange not in {"Nasdaq", "NYSE", "CBOE", "TXSE", "OTC"}:
            continue
        if cik not in listings or listings[cik]["exchange"] == "OTC":
            listings[cik] = {"symbol": symbol, "exchange": exchange,
                             "listing_source_url": TICKERS, "listing_retrieved_at": today}
    return listings


def _save(path: Path, header: Row, filings: dict[str, list[Row]], listings: dict[str, Row]) -> None:
    """Publish a single deterministic gzip file only after validating the complete input."""
    tmp = path.with_suffix(".tmp")
    try:
        with tmp.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as stream:
            def write(record: Row) -> None:
                encoded = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                stream.write(encoded.encode() + b"\n")

            write(header)
            for cik, rows in sorted(filings.items()):
                group = {"cik": cik, "filings": sorted(rows, key=lambda f: (f["published"], f["accession"]))}
                if cik in listings:
                    group["listing"] = listings[cik]
                write(group)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _merge_archive(filings: dict[str, list[Row]], quarter: str, facts: list[tuple[str, Row]]) -> None:
    # An archive supersedes provisional XML records. Keep the first accession as the public event ID.
    by_file: dict[str, str] = {r["file"]: r.get("root", r["accession"])
                               for rows in filings.values() for r in rows if "archive" in r}
    for cik, fact in sorted(facts, key=lambda x: (x[1]["published"], "previous" in x[1], x[1]["accession"])):
        file_number = fact["file"]
        if not re.fullmatch(r"021-[0-9]+", file_number):
            raise ValueError("Malformed Form D file number")
        if not fact.get("sale") and file_number not in by_file:
            continue
        root = by_file.setdefault(file_number, fact.get("previous") or fact["accession"])
        if "previous" in fact:
            fact["root"] = root
        filings.setdefault(cik, []).append({**fact, "archive": quarter})


def _master(quarter: str, ciks: set[str]) -> list[tuple[str, str, str, str]]:
    """Use SEC's compressed master index rather than fetching every non-Canadian filing."""
    url = f"{HOST}/Archives/edgar/full-index/{quarter[:4]}/QTR{quarter[-1]}/master.gz"
    data = _fetch(url, 8 * MIB)
    result = []
    seen_header = False
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        while line := stream.readline(4096):
            if stream.tell() > 64 * MIB or len(line) == 4096:
                raise ValueError("Oversized SEC master index")
            if not seen_header:
                seen_header = line.startswith(b"CIK|Company Name|Form Type|Date Filed|")
                continue
            if b"|D|" not in line and b"|D/A|" not in line and b"|F-1|" not in line and b"|S-1|" not in line:
                continue
            ci, _, form, filed, filename = line.decode("latin-1").strip().split("|")
            cik = ci.zfill(10)
            if cik in ciks and form in {"D", "D/A", "S-1", "F-1"}:
                accession = filename.split("/")[-1].removesuffix(".txt")
                if not ACCESSION.fullmatch(accession) or not filename.startswith(f"edgar/data/{ci}/"):
                    raise ValueError("Malformed SEC master index")
                result.append((_date(filed), cik, accession, form))
    if not seen_header:
        raise ValueError("Missing SEC master index")
    return sorted(result)


def _xml(cik: str, accession: str, filed: str, form: str, existing: dict[str, Row]) -> Row:
    url = f"{HOST}/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/primary_doc.xml"
    data = _fetch(url, MIB)
    if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper() or b"\x00" in data:
        raise ValueError("Invalid Form D XML")
    xml = ET.fromstring(data)

    def get(path: str) -> str:
        return (xml.findtext(path) or "").strip()

    if (xml.tag != "edgarSubmission" or get("primaryIssuer/cik").zfill(10) != cik
            or get("submissionType") != form or get("testOrLive") != "LIVE"):
        raise ValueError("Unexpected Form D XML identity")
    previous = get("offeringData/typeOfFiling/newOrAmendment/previousAccessionNumber")
    parent = existing.get(previous, {})
    sub = {
        "ACCESSIONNUMBER": accession, "SUBMISSIONTYPE": form, "FILING_DATE": filed,
        "FILE_NUM": parent.get("file", accession), "TESTORLIVE": get("testOrLive"),
    }
    issuer = {
        "CIK": cik, "ENTITYNAME": get("primaryIssuer/entityName"),
        "CITY": get("primaryIssuer/issuerAddress/city"),
        "STATEORCOUNTRY": get("primaryIssuer/issuerAddress/stateOrCountry"),
        "STATEORCOUNTRYDESCRIPTION": get("primaryIssuer/issuerAddress/stateOrCountryDescription"),
        "JURISDICTIONOFINC": get("primaryIssuer/jurisdictionOfInc"),
        "ENTITYTYPE": get("primaryIssuer/entityType"),
    }
    deal = {
        "ISAMENDMENT": get("offeringData/typeOfFiling/newOrAmendment/isAmendment"),
        "PREVIOUSACCESSIONNUMBER": previous,
        "SALE_DATE": get("offeringData/typeOfFiling/dateOfFirstSale/value"),
        "YETTOOCCUR": get("offeringData/typeOfFiling/dateOfFirstSale/yetToOccur"),
        "INDUSTRYGROUPTYPE": get("offeringData/industryGroup/industryGroupType"),
        "INVESTMENTFUNDTYPE": get("offeringData/industryGroup/investmentFundInfo/investmentFundType"),
        "ISPOOLEDINVESTMENTFUNDTYPE": get("offeringData/typesOfSecuritiesOffered/isPooledInvestmentFundType"),
        "ISEQUITYTYPE": get("offeringData/typesOfSecuritiesOffered/isEquityType"),
        "ISDEBTTYPE": get("offeringData/typesOfSecuritiesOffered/isDebtType"),
        "ISBUSINESSCOMBINATIONTRANS": get("offeringData/businessCombinationTransaction/isBusinessCombinationTransaction"),
        "TOTALAMOUNTSOLD": get("offeringData/offeringSalesAmounts/totalAmountSold"),
        "TOTALOFFERINGAMOUNT": get("offeringData/offeringSalesAmounts/totalOfferingAmount"),
        "SALESAMTCLARIFICATIONOFRESP": get("offeringData/offeringSalesAmounts/clarificationOfResponse"),
    }
    if not issuer["ENTITYNAME"] or not deal["TOTALAMOUNTSOLD"] or not deal["ISAMENDMENT"]:
        raise ValueError("Incomplete Form D XML")
    multiple = xml.find(".//additionalIssuer") is not None
    fact = _fact(sub, issuer, deal, multiple)
    if form == "D/A":
        if not parent:
            # Wait until the authoritative quarterly file number is available.
            return {"accession": accession, "published": filed, "file": accession}
        fact["root"] = parent.get("root", previous)
    return fact


def _next(quarter: str) -> str:
    year, n = int(quarter[:4]), int(quarter[-1])
    return f"{year + (n == 4)}q{n % 4 + 1}"


def _ipo_document(cik: str, accession: str) -> str | None:
    # An S-1 or F-1 alone may register a resale, a direct listing or a follow-on.
    folder = f"/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/"
    index = _fetch(f"{HOST}{folder}{accession}-index.htm", MIB).decode("utf-8")
    match = re.search(r'href=["\'](?:/ix\?doc=)?' + re.escape(folder) + r'([\w.-]+\.html?)["\']', index, re.I)
    if not match:
        raise ValueError("No prospectus on the SEC filing index")
    url = HOST + folder + match[1]
    cover = _fetch(url, 160 * 1024, cover=True).decode("utf-8", "replace")
    text = " ".join(html.unescape(re.sub(r"<[^>]*>", " ", cover)).lower().split())[:12000]
    if (re.search(r"this is (?:our|the|an) initial public offering\b", text)
            and re.search(r"not publicly traded|no (?:prior |existing )?public market", text)
            and not re.search(r"\bresale\b|direct listing", text)):
        return url
    return None


def _provisional(filings: dict[str, list[Row]], header: Row, today: str, limit: int, warnings: list[str]) -> int:
    now = date.fromisoformat(today)
    current = f"{now.year}q{(now.month - 1) // 3 + 1}"
    seen = {r["accession"] for rows in filings.values() for r in rows}
    added = 0
    quarter = _next(max(header["quarters"]))
    registrations = header.setdefault("registrations", {})
    if _next(_next(quarter)) <= current:
        warnings.append("sec-quarter-backlog")
        return added
    while quarter <= current:
        for filed, cik, accession, form in _master(quarter, set(filings)):
            if accession in seen or accession in registrations or filed > today:
                continue
            if added >= limit:
                warnings.append("sec-xml-backlog")
                return added
            added += 1
            try:
                if form in {"F-1", "S-1"}:
                    url = _ipo_document(cik, accession)
                    registrations[accession] = {
                        "cik": cik, "filed": filed, "form": form, "url": url, "retrieved_at": today,
                    }
                else:
                    previous = {r["accession"]: r for r in filings[cik]}
                    row = _xml(cik, accession, filed, form, previous)
                    filings[cik].append({**row, "retrieved_at": today, "provisional": quarter})
                seen.add(accession)
            except (ET.ParseError, ValueError) as exc:
                LOG.warning("Invalid SEC filing %s: %s", accession, exc)
                warnings.append(f"sec-invalid-{accession}")
            except urllib.error.HTTPError as exc:
                if exc.code != 404:
                    raise
                warnings.append(f"sec-missing-{accession}")
        quarter = _next(quarter)
    return added


@contextmanager
def _lock(path: Path):
    marker = path.with_suffix(".lock")
    if marker.exists() and time.time() - marker.stat().st_mtime > 3600:
        marker.unlink(missing_ok=True)
    marker.touch(exist_ok=False)
    try:
        yield
    finally:
        marker.unlink(missing_ok=True)


def _stats(filings: dict[str, list[Row]]) -> tuple[int, int]:
    companies, events = 0, 0
    for rows in filings.values():
        versions = _latest(rows)
        companies += bool(versions)
        events += len(versions)
    return companies, events


def update_bundle(path: Path = BUNDLE, *, refresh: bool = False, live: bool = True,
                  limit: int = 16) -> Row:
    """Incremental update. Rebuild with refresh=True only in the offline CLI."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock(path):
        source = path if path.exists() else BUNDLE
        filings: dict[str, list[Row]] = {}
        listings: dict[str, Row] = {}
        header: Row = {"version": 1, "quarters": {}}
        checkpoint = path.with_suffix(".rebuild.gz")
        if refresh:
            source = checkpoint
        elif not source.exists():
            raise FileNotFoundError("Run scripts/update_private_deals.py --refresh first")
        if source.exists():
            records = _read(source)
            header = next(records)
            if header.get("version") != 1:
                raise ValueError("Unknown Form D bundle format")
            for group in records:
                cik = group["cik"]
                filings[cik] = group["filings"]
                if "listing" in group:
                    listings[cik] = group["listing"]
        today = datetime.now(UTC).date().isoformat()
        warnings: list[str] = []
        changed = refresh or not path.exists()
        quarters = header["quarters"]
        catalog = _catalog()
        expected = START
        while expected <= max(catalog):
            if expected not in catalog:
                raise ValueError("Incomplete SEC Form D catalogue")
            expected = _next(expected)
        if quarters and max(quarters) > max(catalog):
            raise ValueError("SEC catalogue predates the local bundle")
        missing = [key for key in catalog if key not in quarters]
        if not refresh and len(missing) > 1:
            warnings.append("sec-quarter-backlog")
            missing = missing[:1]
        for quarter in missing:
            url = catalog[quarter]
            data = _fetch(url, 8 * MIB)
            facts = _archive(data, set(filings))
            # Remove provisional entries once replaced by authoritative records.
            for cik in filings:
                filings[cik] = [r for r in filings[cik] if r.get("provisional") != quarter]
            _merge_archive(filings, quarter, facts)
            quarters[quarter] = {"url": url, "sha256": hashlib.sha256(data).hexdigest(), "retrieved_at": today}
            changed = True
            LOG.info("%s Form D: %s rows before consolidation", quarter, len(facts))
            del data, facts
            if refresh:
                _save(checkpoint, header, filings, listings)
        try:
            fresh = _listings(set(filings), today)
            if not fresh or (listings and len(fresh) < 0.8 * len(listings)):
                raise ValueError("Incomplete SEC ticker coverage")
            if listings.keys() != fresh.keys() or any(
                (r["symbol"], r["exchange"]) != (fresh[c]["symbol"], fresh[c]["exchange"])
                for c, r in listings.items()
            ):
                listings = fresh
                changed = True
        except (ValueError, KeyError, OSError) as exc:
            LOG.warning("SEC ticker update skipped: %s", exc)
            warnings.append("sec-tickers-unavailable")
        if live:
            before = sum(map(len, filings.values())) + len(header.get("registrations", {}))
            try:
                _provisional(filings, header, today, limit, warnings)
            except (ValueError, OSError, ET.ParseError) as exc:
                LOG.warning("SEC provisional update paused: %s", exc)
                warnings.append("sec-index-or-xml-unavailable")
            changed |= before != sum(map(len, filings.values())) + len(header.get("registrations", {}))
        companies, events = _stats(filings)
        if not events or not companies:
            raise ValueError("Empty Form D result")
        if refresh and warnings and path.exists():
            raise ValueError(f"Rebuild incomplete, keeping previous bundle: {warnings}")
        if changed:
            _save(path, header, filings, listings)
            if refresh:
                checkpoint.unlink(missing_ok=True)
        ipos = sum(1 for r in header.get("registrations", {}).values() if r["url"] and _latest(filings.get(r["cik"], [])))
        return {"changed": changed, "quarters": len(quarters), "latest": max(quarters),
                "companies": companies, "events": events + ipos, "transactions": events,
                "ipo_filings": ipos, "warnings": warnings}
