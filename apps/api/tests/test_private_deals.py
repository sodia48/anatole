import gzip
import json
import re
from datetime import date

import pytest

from app.services import private_deals as deals


def test_real_bundle_is_linked_and_private_status_is_never_inferred():
    companies = {r["id"]: r for r in deals.iter_companies()}
    seen, dates, sales = set(), set(), set()
    for r in deals.iter_events():
        assert r["company_id"] in companies
        assert r["id"] not in seen
        assert re.fullmatch(r"sec-[0-9-]+", r["id"])
        seen.add(r["id"])
        assert r["source_url"].startswith("https://www.sec.gov/Archives/edgar/data/")
        assert r["source_license"] == "sec-edgar"
        assert r["verification_status"] == "declared"
        assert date.fromisoformat(r["date"]) <= date.fromisoformat(r["published_at"]) <= date.fromisoformat(r["retrieved_at"])
        if r["kind"] == "ipo_filing":
            assert r.get("amount") is None
            continue
        key = r["company_id"], r["date"], r["kind"]
        assert key not in sales
        sales.add(key)
        assert r["kind"] in {"equity", "debt"} and r["status"] == "sold"
        assert r["amount"] > 0 and r["currency"] == "USD"
        assert r["offering_amount"] is None or r["amount"] <= r["offering_amount"]
        dates.add(r["date"][:4])
    assert len(companies) >= 1000 and len(sales) >= 1000 and len(dates) >= 6
    assert all(c["kind"] in {"unknown", "listed"} for c in companies.values())
    assert all(c["kind"] == "unknown" for c in companies.values() if c.get("exchange") == "OTC")
    assert all(c["status"] == "unknown" for c in companies.values())


def test_real_sec_amendment_is_a_replacement_and_sale_is_not_target():
    items = {r["id"]: r for r in deals.iter_events()}
    dapper = items["sec-0001735169-0001735169-21-000002"]
    assert dapper["date"] == "2021-03-17"
    assert dapper["amount"] == 304_668_518 and "Form D/A" in dapper["source_name"]
    agile = items["sec-0001792660-0000898432-19-001308"]
    assert agile["offering_amount"] == 200_000_000 and agile["amount"] == 140_000_000
    data = gzip.decompress(deals.BUNDLE.read_bytes()).lower()
    assert all(k not in data for k in (b'"street1"', b'"zipcode"', b'"phone"', b'"signature"', b'"relatedpersons"'))


def test_ineligible_correction_and_conflicts_are_suppressed():
    original = {"file": "1", "accession": "a", "published": "2026-02-01", "sale": "2026-01-30",
                "kind": "debt", "sold": 5}
    correction = {**original, "previous": "a", "accession": "b", "sold": 3}
    assert deals._latest([correction, original]) == [correction]
    assert not deals._latest([original, {k: v for k, v in correction.items() if k != "sale"}])
    other = {**original, "file": "2", "accession": "c"}
    assert len(deals._latest([original, other])) == 1
    assert not deals._latest([original, {**other, "sold": 8}])


def test_codes_currency_and_mixed_issues(monkeypatch):
    assert not deals._province({"STATEORCOUNTRY": "B1", "STATEORCOUNTRYDESCRIPTION": "BOTSWANA"})
    assert not deals._province({"STATEORCOUNTRY": "A8", "STATEORCOUNTRYDESCRIPTION": "ONTARIO, CANADA"})
    assert deals._date("18-DEC-2026") == "2026-12-18" and deals._date("2019-03-20 12:20:16") == "2019-03-20"
    cik, accession = "0001019742", "0001019742-26-000002"
    xml = f"""<edgarSubmission><submissionType>D</submissionType><testOrLive>LIVE</testOrLive>
    <primaryIssuer><cik>{cik}</cik><entityName>BARKSDALE RESOURCES CORP.</entityName>
    <issuerAddress><city>VANCOUVER</city><stateOrCountry>A1</stateOrCountry>
    <stateOrCountryDescription>BRITISH COLUMBIA, CANADA</stateOrCountryDescription></issuerAddress>
    <jurisdictionOfInc>BRITISH COLUMBIA, CANADA</jurisdictionOfInc><entityType>Corporation</entityType>
    </primaryIssuer><offeringData><typeOfFiling><newOrAmendment><isAmendment>false</isAmendment>
    </newOrAmendment><dateOfFirstSale><value>2026-10-08</value></dateOfFirstSale></typeOfFiling>
    <typesOfSecuritiesOffered><isEquityType>true</isEquityType></typesOfSecuritiesOffered>
    <businessCombinationTransaction><isBusinessCombinationTransaction>false</isBusinessCombinationTransaction>
    </businessCombinationTransaction><offeringSalesAmounts><totalAmountSold>25</totalAmountSold>
    <totalOfferingAmount>Indefinite</totalOfferingAmount></offeringSalesAmounts></offeringData></edgarSubmission>"""

    def parsed(text):
        monkeypatch.setattr(deals, "_fetch", lambda *_: text.encode())
        return deals._xml(cik, accession, "2026-10-18", "D", {})

    assert parsed(xml)["sold"] == 25 and parsed(xml)["target"] is None
    for before, after in [
        (">25<", ">0<"), (">25<", ">-25<"), ("Indefinite", "15"), ("A1", "Z4"),
        ("</typesOfSecuritiesOffered>", "<isDebtType>true</isDebtType></typesOfSecuritiesOffered>"),
        ("</offeringSalesAmounts>", "<clarificationOfResponse>Amounts in CAD</clarificationOfResponse></offeringSalesAmounts>"),
        ("</primaryIssuer>", "</primaryIssuer><additionalIssuer/>"),
        ("Corporation", "Limited Partnership"), ("2026-10-08", "2026-11-08"),
        ("</offeringData>", "<industryGroup><industryGroupType>Pooled Investment Fund</industryGroupType></industryGroup></offeringData>"),
    ]:
        assert "sale" not in parsed(xml.replace(before, after))
    with pytest.raises(ValueError):
        parsed("<!DOCTYPE data>" + xml)
    with pytest.raises(ValueError):
        parsed(xml.replace(cik, "10"))


def test_ipo_requires_explicit_statement_and_absence_of_public_market(monkeypatch):
    files = [b'<a href="/Archives/edgar/data/123/000000012326000001/f1.htm">']
    doc = b"This is the initial public offering. Our shares are not publicly traded."
    monkeypatch.setattr(deals, "_fetch", lambda *_, **kwargs: files[bool(kwargs.get("cover"))])
    for text in (b"Registration statement", doc + b" Direct listing", doc + b" resale", doc):
        files[1:] = [text]
        assert bool(deals._ipo_document("123", "0000000123-26-000001")) == (text == doc)


def test_incremental_retry_and_last_good_snapshot(tmp_path, monkeypatch):
    target = tmp_path / "pm_deals.jsonl.gz"
    header = next(deals._read(deals.BUNDLE))
    urls = {q: data["url"] for q, data in header["quarters"].items()}
    listings = {g["cik"]: g["listing"] for g in list(deals._read(deals.BUNDLE))[1:] if "listing" in g}
    monkeypatch.setattr(deals, "_catalog", lambda: urls)
    monkeypatch.setattr(deals, "_listings", lambda *_: listings)
    monkeypatch.setattr(deals, "_fetch", lambda *_: pytest.fail("Already processed archive downloaded again"))
    assert deals.update_bundle(target, live=False)["changed"]
    first = target.read_bytes()
    assert not deals.update_bundle(target, live=False)["changed"]
    with deals._lock(target), pytest.raises(FileExistsError):
        deals.update_bundle(target)
    urls[deals._next(max(urls))] = "https://www.sec.gov/invalid.zip"
    monkeypatch.setattr(deals, "_fetch", lambda *_: b"")
    with pytest.raises(deals.zipfile.BadZipFile):
        deals.update_bundle(target)
    assert target.read_bytes() == first and not target.with_suffix(".lock").exists()
    monkeypatch.setattr(deals, "_fetch", lambda *_: b"zip")
    monkeypatch.setattr(deals, "_archive", lambda *_: [("0000000123", {
        "accession": "0000000123-26-000001", "file": "021-000001", "published": "2026-11-01",
        "sale": "2026-10-26", "kind": "debt", "sold": 100, "target": None, "name": "Test",
        "city": "Montreal", "province": "QC", "sector": "Other",
    })])
    assert deals.update_bundle(target, live=False)["changed"]
    assert not deals.update_bundle(target, live=False)["changed"]
    assert json.loads(gzip.decompress(target.read_bytes()).splitlines()[0])["quarters"].keys() == urls.keys()
