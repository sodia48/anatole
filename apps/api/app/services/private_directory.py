"""Read the offline directory one record at a time. No network or account database."""

from __future__ import annotations

from io import TextIOWrapper
import json
from collections.abc import Iterator
from pathlib import Path
from typing import NamedTuple
from zipfile import ZipFile

BUNDLE = Path(__file__).resolve().parents[1] / "data" / "pm_directory.zip"
SCHEMA = 1
REGISTRIES = ("cc", "others", "ns")


class RegistryRecord(NamedTuple):
    number: str
    name: str
    alias: str
    city: str
    province: str
    registered: str
    kind: str
    status_detail: str = ""
    sector: str = ""
    sector_en: str = ""
    sector_source: str = ""
    business_check: str = ""


class Award(NamedTuple):
    id: str
    date: str
    kind: str
    cents: int
    agency: str
    agency_en: str
    program: str
    program_en: str
    purpose: str
    purpose_en: str
    name: str
    city: str
    province: str
    region: str
    sector: str
    sector_en: str
    reference: str
    company_id: str = ""
    business_check: str = ""


def _manifest(archive: ZipFile) -> dict:
    info = json.loads(archive.read("manifest.json"))
    if info["schema"] != SCHEMA:
        raise ValueError("Unknown directory format")
    return info


def manifest(path: Path | None = None) -> dict:
    with ZipFile(path or BUNDLE) as archive:
        return _manifest(archive)


def _sources(archive: ZipFile) -> dict:
    fields = ("source_name", "source_url", "source_license", "license_url", "published_at", "retrieved_at")
    return {
        key: {"source_key": key, **{field: meta[field] for field in fields}}
        for key, meta in _manifest(archive)["sources"].items()
    }


def _read(archive: ZipFile, key: str) -> Iterator[list]:
    # Decode UTF-8 in buffered blocks, keeping strict per-line JSON boundaries.
    decode = json.JSONDecoder().decode
    with archive.open(key + ".jsonl") as raw, TextIOWrapper(raw, encoding="utf8", newline="\n") as stream:
        for line in stream:
            yield decode(line.removeprefix("\ufeff"))  # json.loads(bytes) accepted a BOM per record.


def registry_id(key: str, number: str) -> str:
    return ("ns-" if key == "ns" else "cc-") + number


def iter_companies(path: Path | None = None) -> Iterator[dict]:
    with ZipFile(path or BUNDLE) as archive:
        sources = _sources(archive)
        for key in REGISTRIES:
            if key not in sources:
                continue
            source = sources[key]
            for record in _read(archive, key):
                row = RegistryRecord(*record)
                company = {
                    **source,
                    "id": registry_id(key, row.number),
                    "registry_number": row.number,
                    "name": row.name,
                    "aliases": [row.alias] if row.alias else [],
                    "city": row.city or None,
                    "province": row.province,
                    "incorporated": row.registered or None,
                    "date_basis": "incorporation" if key == "ns" else "anniversary",
                    "kind": row.kind,
                    "status": "unknown" if key == "ns" else "active",
                }
                if row.status_detail:
                    company["status_detail"] = row.status_detail
                if row.sector:
                    company.update(sector=row.sector, sector_en=row.sector_en or None)
                    if row.sector_source:
                        company["sector_source"] = sources[row.sector_source]
                yield company
        for key, uid, name, city, province, region, sector, sector_en in _read(archive, "beneficiaries"):
            yield {
                **sources[key],
                "id": uid,
                "name": name,
                "aliases": [],
                "city": city or None,
                "province": province,
                "region": region or None,
                "sector": sector or None,
                "sector_en": sector_en or None,
                "kind": "unknown",
                "status": "unknown",
            }


def iter_support(path: Path | None = None) -> Iterator[dict]:
    with ZipFile(path or BUNDLE) as archive:
        for key, source in _sources(archive).items():
            if key in REGISTRIES:
                continue
            for record in _read(archive, key):
                row = Award(*record)
                yield {
                    **source,
                    "id": row.id,
                    "company_id": row.company_id,
                    "date": row.date,
                    "effective_date": row.date,
                    "kind": row.kind,
                    "amount": row.cents / 100,
                    "currency": "CAD",
                    "status": "committed",
                    "agency": row.agency,
                    "agency_en": row.agency_en or None,
                    "program": row.program or None,
                    "program_en": row.program_en or None,
                    "purpose": row.purpose or None,
                    "purpose_en": row.purpose_en or None,
                    "province": row.province,
                    "city": row.city or None,
                    "region": row.region or None,
                    "reference": row.reference,
                    "verification_status": "reported",
                    "coverage_status": "partial",
                }
