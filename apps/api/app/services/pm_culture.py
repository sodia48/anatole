"""Open SODEC investments in productions. Never treat a grant as an equity round."""
import csv
from datetime import date, datetime, UTC
from decimal import Decimal
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
import time
from urllib.parse import urlsplit

import httpx

CATALOG = "https://www.donneesquebec.ca/recherche/api/3/action/package_show?id=interventions-sodec"
SEED = Path(__file__).resolve().parents[1] / "data/pm_culture.json"
CORP = re.compile(r"\b(inc|incorporated|incorporée|ltd|ltée|ltee|limited|limitée|corp|corporation|"
                  r"coopérative|co-operative|société par actions|llp|s\.e\.c|s\.e\.n\.c)\b", re.I)


def key(*parts):
    return sha256(json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()[:20]


def clean(value):
    value = " ".join(value.split())
    return value if len(value) <= 250 and value.casefold() not in {"-", "0", "n/a", "n/d"} and "@" not in value else ""


def extract(raw):
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252")
    reader = csv.reader(StringIO(text), delimiter=";")
    names = {"BEN_MUNICIPALITE": "BEN_MUN", "SUB_MONTANT": "SUB_VALEUR"}
    header = [names.get(s.strip().upper(), s.strip().upper()) for s in next(reader)]
    rows = {}
    for fields in reader:
        if not any(fields):
            continue
        row = dict(zip(header, fields))
        if row["SUB_TYPE"].strip() != "Investissement" or row["BEN_TYPE"].strip() != "Entreprise":
            continue
        if row["ORG_NOM"].strip() != "SODEC":
            raise ValueError("Unknown agency")
        company = clean(row["BEN_NOM"])
        region = clean(row["BEN_RADM"])
        if not CORP.search(company) or len(region) < 3 or "hors" in region.casefold() or region.lower() in {"autres", "extérieur"}:
            continue
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", row["SUB_DATE"].strip()):
            continue
        stamp = date.fromisoformat(row["SUB_DATE"].strip())
        val = Decimal("".join(row["SUB_VALEUR"].split()).replace(",", "."))*100
        if not val.is_finite() or not 0 < val < 10**14 or val != int(val) or stamp > date.today():
            continue
        # Do not publish project descriptions, real names of creators or street addresses.
        name = company.casefold().replace(".", "")
        identity = key(name, str(stamp), clean(row["SUB_NOM"]), row["SUB_DESCRIPTION"].strip())
        record = [company, clean(row["BEN_MUN"]), str(stamp), int(val)]
        if identity in rows and record != rows[identity]:
            raise ValueError("Conflicting amounts")
        rows[identity] = record
    if not rows:
        raise ValueError("No investments")
    return rows


def refresh(previous, client):
    headers = {"If-None-Match": previous["etag"]} if previous.get("etag") else {}
    response = client.get(CATALOG, headers=headers)
    if response.status_code == 304:
        return previous
    response.raise_for_status()
    data = response.json()["result"]
    if "CC-BY 4.0" not in data["license_title"]:
        raise ValueError("Review licence")
    sources = previous.get("sources", {})
    result = dict(sources)
    for resource in data["resources"]:
        if resource["format"].upper() != "CSV" or not resource["url"]:
            continue
        uid, url = resource["id"], resource["url"]
        if urlsplit(url).hostname not in ("www.donneesquebec.ca", "donneesquebec.ca") or not url.startswith("https://"):
            raise ValueError("Untrusted source")
        revision = resource.get("last_modified") or resource["metadata_modified"]
        old = sources.get(uid, {})
        if old.get("revision") == revision and old.get("url") == url:
            continue
        time.sleep(1)
        with client.stream("GET", url) as stream:
            stream.raise_for_status()
            raw = bytearray()
            for chunk in stream.iter_bytes():
                raw.extend(chunk)
                if len(raw) > 25_000_000:
                    raise ValueError("Oversized archive")
        rows = extract(raw)
        if not set(old.get("rows", {})) <= rows.keys():
            raise ValueError("Partial archive or revised identity")
        changes = list(old.get("changes", []))
        for k, before in old.get("rows", {}).items():
            if before != rows[k]:
                changes.append([k, before, revision])
        result[uid] = dict(revision=revision, url=url, retrieved=datetime.now(UTC).date().isoformat(),
                           digest=sha256(raw).hexdigest(), rows=rows, changes=changes)
    if not result:
        raise ValueError("Missing sources")
    return dict(sources=result, etag=response.headers.get("etag"))


def collect(previous):
    with httpx.Client(timeout=30, headers={"User-Agent": "Anatole/4.0 open data"}) as client:
        return refresh(previous, client)


def records(bundle):
    # Conflicting annual publications stay in the archive for review.
    seen = {}
    for doc in bundle["sources"].values():
        for uid, row in doc["rows"].items():
            if seen.setdefault(uid, row) != row:
                seen[uid] = None
    for resource, doc in sorted(bundle["sources"].items()):
        for uid, row in doc["rows"].items():
            if not seen.pop(uid, None):
                continue
            company, city, day, cents = row
            yield dict(id="prod-"+uid, date=day, name=company, city=city, amount=cents/100,
                       source_name="SODEC · Données Québec", source_license="CC-BY-4.0",
                       source_url="https://www.donneesquebec.ca/recherche/dataset/interventions-sodec/resource/"+resource,
                       license_url="https://creativecommons.org/licenses/by/4.0/", retrieved_at=doc["retrieved"])
