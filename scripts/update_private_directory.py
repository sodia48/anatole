#!/usr/bin/env python3
"""Refresh the public private-markets directory outside the API process (stdlib only)."""

from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
import unicodedata
from contextlib import contextmanager
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from app.services.private_directory import (  # noqa: E402
    BUNDLE, REGISTRIES, SCHEMA, Award, RegistryRecord, manifest, registry_id,
)

CC = "0032ce54-c5dd-4b66-99a0-320a7b5e99f2"
GRANTS = "432527ab-7aac-45b5-81d6-7597107a7013"
QC = "https://www.donneesquebec.ca/recherche/"
CA = "https://open.canada.ca/data/"
NS = "https://data.novascotia.ca/"
FEDERAL = {
    "cc": "https://d4bf66bykfyaf.cloudfront.net/corporations-active-cbca-en.csv",
    "others": "https://d4bf66bykfyaf.cloudfront.net/corporations-active-non-cbca-en.csv",
    "g": CA + f"dataset/{GRANTS}/resource/1d15a62f-5656-49ad-8c88-f40ce689d831/download/grants.csv",
}
NAMES = {
    "cc": "Corporations Canada · LCSA / CBCA",
    "others": "Corporations Canada · Autres / Other",
    "g": "Canada · Subventions et contributions / Grants and contributions",
}
PROVINCES = frozenset("AB BC MB NB NL NS NT NU ON PE QC SK YT".split())
REGIONS = {"NF": "NL", "PEI": "PE", "Ontario": "ON", "Quebec": "QC", "Alberta": "AB"}
KINDS = {"G": "grant", "C": "contribution", "O": "other"}
SODEC_TYPES = {
    "Subvention": "grant", "Aide remboursable variable": "repayable",
    "Aide remboursable fixe": "repayable", "Investissement": "other",
}
# A broad, shortened description of the reported industry, not an inferred activity.
NAICS = {
    "11": ("Agriculture, forêt et pêche", "Agriculture, forestry and fishing"),
    "21": ("Mines, pétrole et gaz", "Mining, oil and gas"),
    "22": ("Services publics", "Utilities"),
    "23": ("Construction", "Construction"),
    "31": ("Fabrication", "Manufacturing"),
    "41": ("Commerce de gros", "Wholesale trade"),
    "44": ("Commerce de détail", "Retail trade"),
    "48": ("Transport et entreposage", "Transportation and warehousing"),
    "51": ("Information et culture", "Information and culture"),
    "52": ("Finance et assurances", "Finance and insurance"),
    "53": ("Immobilier et location", "Real estate and rental"),
    "54": ("Services professionnels, scientifiques et techniques", "Professional, scientific and technical services"),
    "55": ("Gestion de sociétés", "Management of companies"),
    "56": ("Services administratifs et gestion des déchets", "Administrative services and waste management"),
    "61": ("Enseignement", "Education"),
    "62": ("Santé et services sociaux", "Health and social assistance"),
    "71": ("Arts, spectacles et loisirs", "Arts, entertainment and recreation"),
    "72": ("Hébergement et restauration", "Accommodation and food services"),
    "81": ("Autres services", "Other services"),
    "91": ("Administrations publiques", "Public administration"),
}
COOP_SECTORS = {
    "SERVICES": "Services", "HOUSING": "Logement", "WORKER LABOUR": "Coopérative de travail",
    "AGRICULTURE": "Agriculture", "RETAIL CONSUMER PRODUCTS": "Commerce de détail",
    "CRAFT PRODUCTS": "Artisanat", "INVESTMENT": "Investissement", "FOREST PRODUCTS": "Produits forestiers",
    "FISH PRODUCTS": "Produits de la pêche", "MISCELLANEOUS": "Divers", "MARKETING": "Marketing",
}
CULTURE = {
    "Musique et variétés": "Music and entertainment", "Livre et édition": "Books and publishing",
    "Cinéma et production télévisuelle": "Film and television production",
    "Métiers d'art et marché de l'art": "Crafts and art market",
    "Audiovisuel": "Audiovisual", "Arts visuels": "Visual arts",
}
CORPORATE = re.compile(
    r"\b(inc|incorporated|incorporée|ltd|ltée|ltee|limited|limitée|corp|corporation|"
    r"coopérative|co-operative|société par actions|llp|s\.e\.c|s\.e\.n\.c)\b", re.I
)
CONTACT = re.compile(r"[\w.+-]+@[\w.-]+\.\w+|(?:\(\d{3}\)|\b\d{3})[ .-]?\d{3}[ .-]\d{4}\b|https?://", re.I)
POSTAL = re.compile(r"\b[A-Z]\d[A-Z][ -]?\d[A-Z]\d\b", re.I)
TERMINATION = re.compile(r"terminat(?:ed|ion)|résili(?:é|ation)|cancelled|annul(?:é|ation)", re.I)


def encoded(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def uid(prefix: str, *parts: str) -> str:
    return prefix + "-" + hashlib.sha256(encoded(parts)).hexdigest()[:20]


def business_check(text: str) -> str:
    """Conflict check only. Neither raw tax numbers nor these tags reach the API."""
    match = re.fullmatch(r"(\d{9})(?:[A-Z]{2}\d{4})?", text.strip().upper().replace(" ", ""))
    if not match or len(set(match[1])) < 2 or match[1] == "123456789":
        return ""
    digest = hashlib.sha256(match[1].encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest[:8]).decode().rstrip("=")


def clean(text: str, size=250) -> str:
    text = " ".join(text.split())
    if len(text) > size or CONTACT.search(text) or any(ord(c) < 32 for c in text):
        return ""
    return text if text.casefold() not in {"n/a", "n/d", "unknown", "none", "null", "0", "-"} else ""


def city(text: str) -> str:
    text = clean(text, 80)
    return "" if POSTAL.search(text) or re.search(r"\d{2,}|^\d+\s|@|#|c/o\b", text, re.I) else text


def province(code: str) -> str:
    code = REGIONS.get(code.strip(), code.strip())
    return code if code in PROVINCES else ""


def normalized(name: str, prov: str) -> str:
    # Keep suffixes, accents, ampersands, hyphens and province to avoid merging homonyms.
    return prov + "|" + " ".join(unicodedata.normalize("NFC", name).casefold().replace(".", "").split())


def day(text: str) -> str:
    try:
        d = date.fromisoformat(text.strip())
        return d.isoformat() if 1800 <= d.year <= 2100 else ""
    except ValueError:
        return ""


def cents(text: str) -> int | None:
    value = "".join(text.split()).replace(",", ".")
    if not re.fullmatch(r"\d{1,14}(?:\.\d+)?", value):
        return None
    try:
        n = Decimal(value) * 100
        return int(n) if n > 0 and n == n.to_integral_value() else None
    except InvalidOperation:
        return None


def naics(value: str) -> tuple[str, str]:
    code = value.strip()
    if not re.fullmatch(r"\d{2,6}", code):
        return "", ""
    sector = {"32": "31", "33": "31", "45": "44", "49": "48"}.get(code[:2], code[:2])
    return NAICS.get(sector, ("", ""))


def corporation(key: str, row: dict) -> RegistryRecord | None:
    if key == "ns":
        number, name = row["registry_id"].strip(), clean(row["co_op_name"])
        if not number.isdigit() or not name or not province(row["province_state"]):
            return None
        sector = clean(row["type"])
        return RegistryRecord(number, name, "", city(row["town"]), province(row["province_state"]),
                              day(row["incorporation_year"]), "cooperative",
                              sector=COOP_SECTORS.get(sector, sector), sector_en=sector.title())
    if row["Country"] != "CA" or row["Status"] != "Active":
        return None
    number, name = row["Corporation number"].strip(), clean(row["Corporate name - form 1"])
    prov = province(row["Province/territory"])
    if not name or not number.isdigit() or not prov:
        return None
    kind = {"Canada Not-for-profit Corporations Act": "nonprofit",
            "Canada Cooperatives Act": "cooperative"}.get(row["Governing legislation"], "unknown")
    alt = clean(row["Corporate name - form 2"])
    return RegistryRecord(number, name, alt if alt != name else "", city(row["City/town"]), prov,
                          day(row["Anniversary date"]), kind, clean(row["Status Detail"]),
                          business_check=business_check(row["Business number (BN)"]))


def grant(row: dict) -> tuple[str, int, Award | None] | None:
    """Keep void or invalid amendments as tombstones so originals cannot resurface."""
    if row["recipient_type"] != "F" or row["recipient_country"] != "CA":
        return None
    number = clean(row["agreement_number"], 80)
    owner = row["owner_org"].strip()
    if not number or not owner:
        return None
    # In 2021 WD's agreements were transferred to two successor agencies.
    # Their exports repeat the original WD reference and agreement number.
    successor = owner in {"prairiescan", "pacifican"} and row["ref_number"].startswith("GC-WD-DEO-")
    rid = uid("gc", "wd-deo" if successor else owner, number.casefold())
    revision = row["amendment_number"].strip()
    if not re.fullmatch(r"\d{1,6}", revision):
        return rid, 10**7, None
    rev = int(revision) * 2 + int(successor)
    terminated = TERMINATION.search(row["additional_information_en"] + " " + row["additional_information_fr"])
    when = day(row["agreement_start_date"])
    kind = KINDS.get(row["agreement_type"])
    value = cents(row["agreement_value"])
    name = clean(row["recipient_legal_name"])
    prov = province(row["recipient_province"])
    if (not (kind and when and value and prov and CORPORATE.search(name)) or terminated
            or not "1900-01-01" <= when <= date.today().isoformat()):
        return rid, rev, None
    agency_en, _, agency = row["owner_org_title"].partition("|")
    purpose = clean(row["agreement_title_fr"])
    purpose_en = clean(row["agreement_title_en"])
    # Employment titles sometimes carry personal identifiers. Some departments only
    # report an agreement number here, which is not a project description.
    if owner == "esdc-edsc" or purpose == number or not any(c.isalpha() for c in purpose):
        purpose = ""
    if owner == "esdc-edsc" or purpose_en == number or not any(c.isalpha() for c in purpose_en):
        purpose_en = ""
    ref = clean(row["ref_number"], 100)
    if not re.fullmatch(r"[A-Za-z0-9 ./_-]*\d[A-Za-z0-9 ./_-]*", ref):
        ref = ""
    return rid, rev, Award(
        rid, when, kind, value, clean(agency) or owner, clean(agency_en), clean(row["prog_name_fr"]),
        clean(row["prog_name_en"]), purpose, purpose_en, name, city(row["recipient_city"]), prov,
        "", *naics(row["naics_identifier"]), ref, business_check=business_check(row["recipient_business_number"]),
    )


def sodec(row: dict) -> Award | None:
    if row["BEN_TYPE"] != "Entreprise":
        return None
    name, when = clean(row["BEN_NOM"]), day(row["SUB_DATE"])
    value, kind = cents(row["SUB_VALEUR"]), SODEC_TYPES.get(row["SUB_TYPE"].strip())
    if not (CORPORATE.search(name) and when and value and kind):
        return None
    sector, program = clean(row["SUB_DOMAINE"]), clean(row["SUB_NOM"])
    # SUB_ID identifies a programme, not a unique grant. Derive the fingerprint
    # from the source fields. The free-text project description is never published.
    purpose = " · ".join(filter(None, (clean(row["SUB_VOLET"]), clean(row["SUB_SOUS-VOLET"]))))
    rid = uid("sq", normalized(name, "QC"), when, row["SUB_TYPE"], str(value),
              program, purpose, row["SUB_DESCRIPTION"].strip())
    region = clean(row["BEN_RADM"])
    if not region or len(region) < 3 or "hors" in region.casefold() or region.casefold() in {"autres", "extérieur"}:
        return None
    return Award(rid, when, kind, value, "SODEC", "SODEC", program, "", purpose, "",
                 name, city(row["BEN_MUN"]), "QC", region, sector, CULTURE.get(sector, ""),
                 clean(row["SUB_ID"]))


def parse(key: str, text, db: sqlite3.Connection, dest: Path) -> tuple[int, int]:
    is_qc = key.startswith("sodec-")
    reader = csv.reader(text, delimiter=";" if is_qc else ",", strict=True)
    header = next(reader, None)
    if not header:
        raise ValueError("Missing CSV header")
    if is_qc:
        header = [h.upper().strip().replace("SUB ID", "SUB_ID").replace("BEN_MUNICIPALITE", "BEN_MUN")
                  .replace("SUB_SOUS_VOLET", "SUB_SOUS-VOLET") for h in header]
    count = scanned = 0
    db.execute("DROP TABLE IF EXISTS incoming")
    db.execute("CREATE TABLE incoming(id TEXT PRIMARY KEY, revision INTEGER, data BLOB)")
    for fields in reader:
        if not any(fields):
            continue
        if len(fields) != len(header):
            raise ValueError(f"Invalid CSV width at {reader.line_num}")
        scanned += 1
        row = dict(zip(header, fields))
        if key == "g":
            result = grant(row)
            if not result:
                continue
            record_id, revision, award = result
            # The agreement value is the NEW TOTAL. Never sum amendments. If the
            # same revision has contradictory values, quarantine the agreement.
            db.execute("""
                INSERT INTO incoming VALUES(?,?,?)
                ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,
                    data=CASE WHEN excluded.revision>revision OR data=excluded.data
                         THEN excluded.data END
                WHERE excluded.revision>=revision
            """, (record_id, revision, encoded(award) if award else None))
        elif is_qc:
            award = sodec(row)
            if award:
                db.execute("INSERT OR IGNORE INTO incoming VALUES(?,0,?)", (award.id, encoded(award)))
        else:
            record = corporation(key, row)
            if record:
                db.execute("INSERT INTO incoming VALUES(?,0,?)", (record.number, encoded(record)))
    if key == "g":
        # Some departments reuse references for distinct agreements. Keep all
        # ambiguous references out of beneficiary totals pending clarification.
        db.execute("""
            DELETE FROM incoming WHERE id IN (
                SELECT id FROM (
                    SELECT id, COUNT(*) OVER (
                        PARTITION BY json_extract(CAST(data AS TEXT),'$[4]'),
                                     json_extract(CAST(data AS TEXT),'$[16]')
                    ) n FROM incoming WHERE data IS NOT NULL
                    AND json_extract(CAST(data AS TEXT),'$[16]')<>''
                ) WHERE n>1
            )
        """)
    with dest.open("wb") as stream:
        for payload, in db.execute("SELECT data FROM incoming WHERE data IS NOT NULL ORDER BY id"):
            stream.write(payload + b"\n")
            count += 1
    db.execute("DROP TABLE incoming")
    return scanned, count


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def log(key: str, status: str, **details) -> None:
    print(json.dumps({"at": now(), "source": key, "status": status, **details}), flush=True)


class _OfficialRedirect(HTTPRedirectHandler):
    # The federal CSV uses a temporary URL on the portal's own Azure storage.
    # Never persist that URL, follow a second redirect, or trust arbitrary hosts.
    BLOB = ("https://opencanada.blob.core.windows.net/opengovprod/resources/"
            "1d15a62f-5656-49ad-8c88-f40ce689d831/grants.csv")

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if req.full_url == FEDERAL["g"] and newurl.partition("?")[0] == self.BLOB:
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        return None


_opener = build_opener(_OfficialRedirect)


def request(url: str, etag=""):
    headers = {"User-Agent": "Anatole-Open-Data/1.0", "Accept-Encoding": "identity"}
    if etag:
        headers["If-None-Match"] = etag
    for attempt in range(3):
        time.sleep((0.3, 2, 6)[attempt])
        try:
            return _opener.open(Request(url, headers=headers), timeout=120)
        except HTTPError as exc:
            if exc.code == 304 and etag:
                exc.close()
                return None
            if (exc.code < 500 and exc.code != 429) or attempt == 2:
                raise
            if exc.code == 429:
                delay = exc.headers.get("Retry-After", "30")
                if not delay.isdigit() or int(delay) > 180:
                    raise
                time.sleep(int(delay))
            exc.close()
        except (OSError, HTTPException):
            if attempt == 2:
                raise


def metadata(url: str) -> dict:
    with request(url) as response:
        return json.loads(response.read(2_000_000))


def discover(key: str) -> dict:
    """Trust only reviewed datasets and explicit commercial licences, never a catalogue search."""
    if key == "ns":
        info = metadata(NS + "api/views/k29k-n2db.json")
        if info["licenseId"] != "OGL_NOVA_SCOTIA" or info["id"] != "k29k-n2db":
            raise ValueError("Unreviewed Nova Scotia source")
        return {"ns": dict(
            source_name="Nova Scotia Co-operatives",
            source_url=NS + "Business-and-Industry/Nova-Scotia-Co-operatives/k29k-n2db",
            source_license="OGL-NS-1.1", license_url="https://support.novascotia.ca/services/open-data-portal-licence",
            url=NS + "resource/k29k-n2db.csv?$limit=5000",
        )}
    if key == "sodec":
        info = metadata(QC + "api/3/action/package_show?id=interventions-sodec")["result"]
        dataset = "3d4d4536-5b94-4f4f-bb7c-2205ec9287a7"
        if info["license_id"] != "cc-by" or "CC-BY 4.0" not in info["license_title"] or info["id"] != dataset:
            raise ValueError("Unreviewed Québec source")
        files = {}
        for item in info["resources"]:
            match = re.search(r"(20\d\d)-(20\d\d)", item["name"] or "")
            if not match or not item["url"] or item["format"] != "CSV" or int(match[1]) < 2018:
                continue
            code = "sodec-" + match[1]
            prefix = QC + f"dataset/{dataset}/resource/{item['id']}/download/"
            if not item["url"].startswith(prefix) or code in files or int(match[2]) != int(match[1]) + 1:
                raise ValueError("Unexpected Québec resource")
            files[code] = dict(
                source_name="SODEC · Interventions " + match[0] + " · Données Québec",
                source_url=QC + "dataset/interventions-sodec/resource/" + item["id"],
                source_license="CC-BY-4.0", license_url="https://creativecommons.org/licenses/by/4.0/",
                url=item["url"],
            )
        if not files:
            raise ValueError("No eligible SODEC file")
        return files
    dataset = GRANTS if key == "g" else CC
    info = metadata(CA + "api/3/action/package_show?id=" + dataset)["result"]
    if (info["license_id"] != "ca-ogl-lgo" or info["id"] != dataset
            or FEDERAL[key] not in {r["url"] for r in info["resources"]}):
        raise ValueError("Unreviewed federal source")
    return {key: dict(
        source_name=NAMES[key], source_url=CA + "dataset/" + dataset,
        source_license="OGL-Canada-2.0", license_url="https://open.canada.ca/en/open-government-licence-canada/",
        url=FEDERAL[key],
    )}


def download(key: str, source: dict, previous: dict, db: sqlite3.Connection, dest: Path) -> dict | None:
    same = previous.get("url") == source["url"]
    response = request(source["url"], previous.get("etag") if same else None)
    if response is None:
        return None
    with response:
        if response.status != 200 or response.headers.get("Content-Encoding", "identity") != "identity":
            raise ValueError("Incomplete or encoded CSV")
        etag = response.headers.get("ETag")
        if same and etag and etag == previous.get("etag"):
            return None
        modified = response.headers.get("Last-Modified")
        stamp = parsedate_to_datetime(modified).astimezone(UTC).isoformat() if modified else None
        if stamp and previous.get("published_at") and stamp < previous["published_at"]:
            raise ValueError("Source predates last valid release")
        encoding = "cp1252" if key in ("sodec-2021", "sodec-2022", "sodec-2023") else "utf-8-sig"
        with io.TextIOWrapper(response, encoding=encoding, newline="") as text:
            scanned, count = parse(key, text, db, dest)
            if response.length not in (0, None):
                raise ValueError("Truncated CSV")
        return {**source, "rows": count, "scanned": scanned, "retrieved_at": now(),
                "published_at": stamp, "etag": etag}


def check(key: str, info: dict, previous: dict) -> None:
    baseline = {"cc": 100_000, "others": 10_000, "ns": 100, "g": 20_000}.get(key, 50)
    if info["rows"] < max(baseline, previous.get("rows", 0) * 0.90):
        raise ValueError("Empty or unexpectedly small source")
    if key == "ns" and info["scanned"] >= 5000:
        raise ValueError("Nova Scotia pagination required")


def member(archive: ZipFile, name: str):
    info = ZipInfo(name)
    info.compress_type = ZIP_DEFLATED
    return archive.open(info, "w")


def stage(db: sqlite3.Connection, current: Path, work: Path, sources: dict, changed: set) -> None:
    """Relink unchanged award data too, without downloading it or holding the register in RAM."""
    db.executescript("""
        CREATE TABLE awards(id TEXT PRIMARY KEY, source TEXT, label TEXT, stamp TEXT, industry INT, payload BLOB,
                            business TEXT, claim TEXT);
        CREATE TABLE registry(id TEXT PRIMARY KEY, source TEXT, payload BLOB);
    """)
    with ZipFile(current) if current.exists() else ZipFile(work / "empty.zip", "w") as old:
        for key in sorted(sources, key=lambda k: (k not in REGISTRIES, k), reverse=True):
            file = key + ".jsonl"
            with (work / file).open("rb") if key in changed else old.open(file) as stream:
                if key not in REGISTRIES:
                    for payload in stream:
                        item = Award(*json.loads(payload))
                        db.execute("INSERT OR IGNORE INTO awards VALUES(?,?,?,?,?,?,?,NULL)", (
                            item.id, key, normalized(item.name, item.province), item.date,
                            int(bool(item.sector)), payload, item.business_check,
                        ))
                    continue
                if not db.execute("SELECT 1 FROM sqlite_master WHERE name='claims'").fetchone():
                    db.executescript("""
                        UPDATE awards SET claim=CASE WHEN label IN (
                            SELECT label FROM awards WHERE business<>'' GROUP BY label
                            HAVING COUNT(DISTINCT business)>1
                        ) THEN label||char(31)||business ELSE label END;
                        CREATE TABLE claims AS SELECT claim,label,MAX(business) business,MIN(stamp) earliest,
                            CAST(NULL AS TEXT) matched FROM awards GROUP BY claim,label;
                        CREATE INDEX claims_by_label ON claims(label);
                    """)
                for payload in stream:
                    row = RegistryRecord(*json.loads(payload))
                    rid = registry_id(key, row.number)
                    db.execute("INSERT INTO registry VALUES(?,?,?)", (rid, key, payload))
                    for claim in {normalized(n, row.province) for n in (row.name, row.alias) if n}:
                        db.execute("""
                            UPDATE claims SET matched=CASE WHEN matched IS NULL THEN ? ELSE '' END
                            WHERE label=? AND (business='' OR ?='' OR business=?)
                            AND (earliest>=? OR (business<>'' AND business=?))
                        """, (rid, claim, row.business_check, row.business_check, row.registered, row.business_check))
    db.executescript("""
        CREATE INDEX awards_by_claim ON awards(claim,industry DESC,stamp DESC,id);
        CREATE TABLE beneficiaries(claim TEXT PRIMARY KEY, id TEXT, source TEXT, payload BLOB, linked INT, industry INT, stamp TEXT);
        CREATE INDEX beneficiary_id ON beneficiaries(id);
    """)
    for claim, matched, source, payload in db.execute("""
        SELECT c.claim,c.matched,a.source,a.payload FROM claims c JOIN awards a ON a.rowid=(
            SELECT rowid FROM awards WHERE claim=c.claim ORDER BY industry DESC, stamp DESC, id LIMIT 1
        )
    """):
        row = Award(*json.loads(payload))
        db.execute("INSERT INTO beneficiaries VALUES(?,?,?,?,?,?,?)", (
            claim, matched or uid("org", claim), source, encoded(row), int(bool(matched)), int(bool(row.sector)), row.date,
        ))
    db.commit()


def pack(db: sqlite3.Connection, target: Path, sources: dict) -> dict:
    counts = {k: 0 for k in sources}
    with ZipFile(target, "w") as archive:
        for key in sorted(sources):
            with member(archive, key + ".jsonl") as stream:
                if key in REGISTRIES:
                    for payload, code, linked in db.execute("""
                        SELECT r.payload,b.source,b.payload FROM registry r
                        LEFT JOIN beneficiaries b ON b.rowid=(SELECT rowid FROM beneficiaries WHERE id=r.id
                            ORDER BY industry DESC, stamp DESC, claim LIMIT 1) WHERE r.source=? ORDER BY r.rowid
                    """, (key,)):
                        row = RegistryRecord(*json.loads(payload))
                        if key != "ns":
                            match = Award(*json.loads(linked)) if linked else None
                            row = row._replace(sector=match.sector if match else "",
                                               sector_en=match.sector_en if match else "",
                                               sector_source=code if match and match.sector else "")
                        stream.write(encoded(row) + b"\n")
                        counts[key] += 1
                else:
                    for payload, cid in db.execute("""
                        SELECT a.payload,b.id FROM awards a JOIN beneficiaries b ON b.claim=a.claim
                        WHERE a.source=? ORDER BY a.claim,a.stamp,a.id
                    """, (key,)):
                        stream.write(encoded(Award(*json.loads(payload))._replace(company_id=cid)) + b"\n")
                        counts[key] += 1
                if counts[key] != sources[key]["rows"]:
                    if not key.startswith("sodec-") or counts[key] < sources[key]["rows"] * 0.95:
                        raise ValueError("Incomplete directory member: " + key)
                    sources[key]["rows"] = counts[key]
        beneficiaries = 0
        with member(archive, "beneficiaries.jsonl") as stream:
            for source, cid, payload in db.execute("""
                SELECT source,id,payload FROM beneficiaries WHERE NOT linked ORDER BY claim
            """):
                row = Award(*json.loads(payload))
                stream.write(encoded((source, cid, row.name, row.city, row.province, row.region,
                                      row.sector, row.sector_en)) + b"\n")
                beneficiaries += 1
        info = {
            "schema": SCHEMA, "updated_at": now(), "sources": sources,
            "companies": beneficiaries + sum(counts.get(k, 0) for k in REGISTRIES),
            "support": sum(n for key, n in counts.items() if key not in REGISTRIES),
            "beneficiaries": db.execute("SELECT COUNT(DISTINCT id) FROM beneficiaries").fetchone()[0],
            "matched_beneficiaries": db.execute(
                "SELECT COUNT(DISTINCT id) FROM beneficiaries WHERE linked"
            ).fetchone()[0],
        }
        archive.writestr(ZipInfo("manifest.json"), encoded(info))
    with ZipFile(target) as archive:
        if archive.testzip() is not None:
            raise ValueError("Corrupt directory archive")
    return info


@contextmanager
def exclusive(target: Path):
    # SQLite releases the write reservation even if this process crashes.
    lock = sqlite3.connect(target.with_suffix(".lock.db"), timeout=0)
    try:
        lock.execute("BEGIN IMMEDIATE")
        yield
    finally:
        lock.close()


def has_changed(source: dict, previous: dict) -> bool:
    """Check the publisher's validators, closing a changed CSV before reading any rows."""
    etag = previous.get("etag") if previous.get("url") == source["url"] else None
    response = request(source["url"], etag)
    if response is None:
        return False
    with response:
        if response.status != 200:
            raise ValueError("Unexpected HTTP status")
        return not etag or response.headers.get("ETag") != etag


def update(target=BUNDLE, *, force=False, only=None, check_only=False) -> int:
    """Preserve the previous snapshot for each failed source and signal degraded runs."""
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    csv.field_size_limit(4_194_304)
    with exclusive(target), tempfile.TemporaryDirectory(dir=target.parent, prefix="pm_directory.") as tmp:
        work = Path(tmp)
        sources = manifest(target)["sources"] if target.exists() else {}
        changed, failures = set(), set()
        db = sqlite3.connect(work / "scratch.db")
        try:
            # Only disposable staging tables live here. No application DB credentials needed.
            db.execute("PRAGMA journal_mode=OFF")
            db.execute("PRAGMA synchronous=OFF")
            db.execute("PRAGMA cache_size=-64000")
            for dataset in only or ("cc", "others", "ns", "g", "sodec"):
                try:
                    resources = discover(dataset)
                except (OSError, HTTPException, ValueError, KeyError, TypeError) as exc:
                    failures.add(dataset)
                    log(dataset, "catalogue_unavailable", error=type(exc).__name__)
                    continue
                if dataset == "sodec" and any(k.startswith("sodec-") and k not in resources for k in sources):
                    failures.add(dataset)
                    log(dataset, "missing_historical_resource")
                for key, resource in resources.items():
                    previous = sources.get(key, {})
                    try:
                        if check_only:
                            if has_changed(resource, previous):
                                changed.add(key)
                            log(key, "changed" if key in changed else "unchanged")
                            continue
                        info = download(key, resource, {} if force else previous, db, work / (key + ".jsonl"))
                        if not info:
                            log(key, "unchanged")
                            continue
                        check(key, info, previous)
                    except (OSError, HTTPException, ValueError, KeyError, csv.Error, sqlite3.IntegrityError) as exc:
                        failures.add(key)
                        log(key, "retained" if previous else "skipped", error=type(exc).__name__)
                        continue
                    sources[key] = info
                    changed.add(key)
                    log(key, "validated", scanned=info["scanned"], rows=info["rows"])
            if check_only:
                return 1 if failures else 3 if changed else 0
            if changed:
                if "cc" not in sources or "g" not in sources:
                    log("directory", "initial_snapshot_incomplete")
                    return 1
                stage(db, target, work, sources, changed)
                pending = work / "next.zip"
                info = pack(db, pending, sources)
                if pending.stat().st_size > 40_000_000:
                    raise ValueError("Directory exceeds the compressed artifact budget")
                os.replace(pending, target)
                log("directory", "published", companies=info["companies"], support=info["support"])
            return int(bool(failures))
        finally:
            db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=BUNDLE)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--force", action="store_true", help="Ignore validators and reparse even unchanged data.")
    mode.add_argument("--check", action="store_true", help="Check for updates without applying them (exit 3 if changed).")
    parser.add_argument("--only", action="append", choices=("cc", "others", "ns", "g", "sodec"))
    args = parser.parse_args()
    raise SystemExit(update(args.output, force=args.force, only=args.only, check_only=args.check))
