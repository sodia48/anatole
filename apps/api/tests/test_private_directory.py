"""Exercise the distributed snapshot and its offline refresh without any network requests."""
import csv
import io
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

import pytest

from app.services import private_directory as directory

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from scripts import update_private_directory as importer  # noqa: E402


def test_real_snapshot_streams_and_links_companies_to_support():
    info = directory.manifest()
    assert info["companies"] > 100_000 and info["support"] > 1000
    assert directory.BUNDLE.stat().st_size < 40_000_000
    assert {"cc", "others", "ns", "g"} <= info["sources"].keys()
    assert any(k.startswith("sodec-") for k in info["sources"])
    # Track beneficiary IDs only. Do not materialize the national registry.
    recipients, sources = set(), set()
    count = 0
    for award in directory.iter_support():
        count += 1
        recipients.add(award["company_id"])
        sources.add(award["source_key"])
        if award["currency"] != "CAD" or award["amount"] <= 0 or award["status"] != "committed":
            pytest.fail("Invalid amount or timing")
        if award["date"] > award["retrieved_at"][:10] or "business_check" in award:
            pytest.fail("Invalid effective date or internal data leak")
    assert count == info["support"] and len(recipients) == info["beneficiaries"]
    regions = set()
    count = 0
    for company in directory.iter_companies():
        count += 1
        regions.add(company["province"])
        recipients.discard(company["id"])
        sources.add(company["source_key"])
        if company["kind"] not in ("cooperative", "nonprofit", "unknown"):
            pytest.fail("Registration cannot confirm a share listing status")
        if {"business_check", "address", "postal_code", "director"} & company.keys():
            pytest.fail("Unexpected identifying fields")
        if company["source_key"] in ("cc", "others") and company["date_basis"] != "anniversary":
            pytest.fail("Conflated anniversary and incorporation")
    assert not recipients and count == info["companies"] and regions == importer.PROVINCES
    assert sources == info["sources"].keys()
    assert all(s["source_license"] in {"OGL-Canada-2.0", "CC-BY-4.0", "OGL-NS-1.1"}
               and s["license_url"].startswith("https://") for s in info["sources"].values())


def federal(**kwargs):
    return {
        "agreement_number": "TEST-001", "owner_org": "test", "owner_org_title": "Agency | Agence",
        "ref_number": "987-2025-2026-Q1-00001", "recipient_type": "F", "recipient_country": "CA",
        "recipient_legal_name": "Exemple inc.", "recipient_business_number": "818181818",
        "recipient_city": "Québec", "recipient_province": "QC", "amendment_number": "0",
        "additional_information_en": "", "additional_information_fr": "", "agreement_start_date": "2025-04-20",
        "agreement_type": "C", "agreement_value": "120.05", "naics_identifier": "541514",
        "agreement_title_fr": "Recherche", "agreement_title_en": "Research",
        "prog_name_fr": "Programme", "prog_name_en": "Program", **kwargs,
    }


def test_grant_amendment_is_a_replacement_conflicts_and_terminations_are_not_money(tmp_path):
    def parse(rows):
        buf = io.StringIO(newline="")
        writer = csv.DictWriter(buf, fieldnames=list(federal()))
        writer.writeheader()
        writer.writerows(rows)
        buf.seek(0)
        target = tmp_path / "records.jsonl"
        with closing(sqlite3.connect(":memory:")) as db:
            importer.parse("g", buf, db, target)
        return [directory.Award(*json.loads(line)) for line in target.read_bytes().splitlines()]

    original = federal()
    amendment = federal(amendment_number="1", agreement_value="100.10")
    award, = parse([amendment, original, amendment])
    assert award.cents == 10010 and award.kind == "contribution" and award.agency == "Agence"
    assert award.sector.startswith("Services") and award.sector_en.startswith("Professional")
    assert not parse([original, federal(agreement_number="TEST-002")])  # ambiguous reference
    assert not parse([original, federal(agreement_value="3.00")])
    transferred = federal(owner_org="wd-deo", ref_number="GC-WD-DEO-2021-2022-Q3-120")
    successor = {**transferred, "owner_org": "prairiescan", "owner_org_title": "PrairiesCan | PrairiesCan"}
    actual, = parse([successor, transferred])
    assert actual.agency == "PrairiesCan"
    assert not parse([federal(agreement_start_date="1899-12-30")])
    for changes in ({"agreement_value": "-2"}, {"additional_information_fr": "Entente résiliée"},
                    {"agreement_value": ""}, {"agreement_start_date": "2025-02-30"}):
        assert not parse([original, {**amendment, **changes}])
    assert not parse([federal(recipient_type="P"), federal(recipient_country="US"),
                      federal(recipient_legal_name="Sans forme sociale")])


def test_quebec_legal_entities_only_and_no_equity_inference():
    source = {
        "BEN_TYPE": "Entreprise", "BEN_NOM": "Exemple inc.", "BEN_MUN": "Québec", "BEN_RADM": "Capitale-Nationale",
        "SUB_NOM": "Soutien", "SUB_ID": "SUB_SODEC", "SUB_DATE": "2023-02-01", "SUB_DOMAINE": "Livre et édition",
        "SUB_TYPE": "Investissement", "SUB_VALEUR": "10 000", "SUB_VOLET": "Création", "SUB_SOUS-VOLET": "",
        "SUB_DESCRIPTION": "Projet",
    }
    row = importer.sodec(source)
    assert row.kind == "other" and row.cents == 1_000_000
    assert importer.sodec({**source, "SUB_TYPE": "Aide remboursable fixe"}).kind == "repayable"
    assert not importer.sodec({**source, "BEN_TYPE": "Individu"})
    assert not importer.sodec({**source, "BEN_RADM": "Hors Québec"})
    for value in ("0", "NA", "-10", "NaN", "Infinity", "0.001"):
        assert importer.cents(value) is None
    assert importer.province("NF") == "NL"
    assert not importer.city("123 Test Street") and not importer.city("A1A 1A1")


def test_refresh_relinks_only_unambiguous_legal_names_and_retains_last_good(tmp_path, monkeypatch):
    path = tmp_path / "bundle.zip"
    row = directory.RegistryRecord("123", "Example Inc.", "Exemple INC", "Québec", "QC", "2024-07-01", "unknown",
                                   business_check=importer.business_check("818181818RC0001"))
    grant = importer.grant(federal())[2]
    data = {"cc": [row], "g": [grant]}

    def download(key, source, previous, db, dest):
        records = data[key]
        if records is None:
            return None
        if records == "down":
            raise TimeoutError
        dest.write_bytes(b"".join(importer.encoded(record) + b"\n" for record in records))
        return dict(source_name=key, source_url="https://example.invalid/", source_license="test",
                    license_url="https://example.invalid/", retrieved_at="2026-01-01", published_at="2026-01-01",
                    rows=len(records), scanned=len(records))

    real_check = importer.check
    monkeypatch.setattr(importer, "discover", lambda k: {k: {}})
    monkeypatch.setattr(importer, "download", download)
    monkeypatch.setattr(importer, "check", lambda key, info, old: real_check(key, info, old) if not info["rows"] else None)
    assert importer.update(path, only=["cc", "g"]) == 0
    assert next(directory.iter_support(path))["company_id"] == "cc-123"
    assert next(directory.iter_companies(path))["sector_source"]["source_key"] == "g"
    before = path.read_bytes()
    monkeypatch.setattr(importer, "has_changed", lambda resource, old: True)
    assert importer.update(path, only=["cc"], check_only=True) == 3 and path.read_bytes() == before
    monkeypatch.setattr(importer, "has_changed", lambda resource, old: False)
    assert importer.update(path, only=["cc"], check_only=True) == 0 and path.read_bytes() == before
    data.update(cc=None, g=None)
    assert importer.update(path, only=["cc", "g"]) == 0 and path.read_bytes() == before
    data.update(cc=[], g="down")
    assert importer.update(path, only=["cc", "g"]) == 1 and path.read_bytes() == before
    data.update(cc=[row, row._replace(number="456")], g=None)
    assert importer.update(path, only=["cc", "g"]) == 0
    beneficiary = next(directory.iter_support(path))["company_id"]
    assert beneficiary.startswith("org-")
    data["cc"] = [row._replace(business_check=importer.business_check("737373737"))]
    assert importer.update(path, only=["cc"]) == 0
    assert next(directory.iter_support(path))["company_id"] == beneficiary
    with importer.exclusive(path), pytest.raises(sqlite3.OperationalError):
        importer.update(path, only=["cc"])


def test_licence_changes_are_rejected_before_any_csv_download(monkeypatch):
    monkeypatch.setattr(importer, "metadata", lambda url: {
        "result": {"license_id": "cc-by-nc"}, "licenseId": "UNKNOWN",
    })
    for key in ("cc", "others", "ns", "g", "sodec"):
        with pytest.raises(ValueError):
            importer.discover(key)
