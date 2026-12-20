"""Bounded SEC N-PORT discovery. Independent from 13F totals and publication."""
import asyncio
import json
import logging
import re
from datetime import date
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree

import httpx
from sqlalchemy import inspect, select

from app.core.config import settings

LOG = logging.getLogger(__name__)
BUNDLE = Path(__file__).parents[1] / "data/institution_funds.json"
# SEC public filing locators, not portfolio observations.
SEEDS = {
    811030: "0001193125-26-474257",
    1944285: "0001193125-26-441388", 912147: "0001410368-26-120602",
    1722388: "0002000324-26-006508", 930667: "0001004726-26-010088",
    1655589: "0000940400-26-047353", 1485894: "0002071691-26-023545",
}


def url(cik, accession):
    if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
        raise ValueError("Invalid SEC accession")
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/primary_doc.xml"


def parse(xml, cik, accession, filed, observed):
    if len(xml) > 12_000_000 or b"<!DOCTYPE" in xml.upper():
        raise ValueError("Unexpected SEC document")
    root = ElementTree.fromstring(xml)
    for node in root.iter():
        node.tag = node.tag.rsplit("}", 1)[-1]
    period = root.findtext(".//repPdDate")
    if (root.findtext(".//submissionType") not in ("NPORT-P", "NPORT-P/A")
            or int(root.findtext(".//regCik")) != cik or period != observed
            or date.fromisoformat(period) > date.fromisoformat(filed)):
        raise ValueError("Fund or period mismatch")
    name = root.findtext(".//seriesName") or root.findtext(".//regName")
    series = root.findtext(".//seriesId") or str(cik)
    rows = []
    for item in root.findall(".//invstOrSec"):
        if (item.findtext("assetCat"), item.findtext("units"), item.findtext("payoffProfile")) != ("EC", "NS", "Long"):
            continue
        def identifier(tag):
            child = item.find("identifiers/" + tag)
            return child.get("value", "") if child is not None else ""
        code = item.findtext("cusip", "").upper()
        isin = identifier("isin")
        if not re.fullmatch("[A-Z0-9]{9}", code) or code == "000000000" or isin[2:-1] != code:
            continue
        shares, usd = Decimal(item.findtext("balance")), Decimal(item.findtext("valUSD"))
        if not (shares.is_finite() and usd.is_finite() and shares > 0 and usd >= 0):
            continue
        rows.append(dict(cusip=code, isin=isin, issuer=item.findtext("name"), ticker=identifier("ticker"),
                         shares=format(shares, "f"), usd=format(usd, "f")))
    if not rows or not name:
        raise ValueError("No validated equities")
    return dict(cik=cik, series=series, manager=name, observed=period, filed=filed, accession=accession,
                source=url(cik, accession), rows=rows)


def current(documents):
    # Amendments replace the complete report of this series for this observation only.
    latest = {}
    for doc in sorted(documents, key=lambda d: (d["filed"], d["accession"])):
        latest[doc["series"], doc["observed"]] = doc
    return list(latest.values())


async def fetch(client, address):
    await asyncio.sleep(1)
    response = await client.get(address)
    response.raise_for_status()
    return response.content


async def discover(client, cik, seed, seen, *, initial=False):
    recent = json.loads(await fetch(client, f"https://data.sec.gov/submissions/CIK{cik:010}.json"))["filings"]["recent"]
    for j, acc in enumerate(recent["accessionNumber"]):
        if acc in seen or recent["form"][j] not in ("NPORT-P", "NPORT-P/A"):
            continue
        if initial and acc != seed["accession"]:
            continue
        observed = recent["reportDate"][j]
        if not initial and observed < seed["observed"]:
            continue
        yield acc, recent["filingDate"][j], observed


async def bootstrap():
    data = []
    async with httpx.AsyncClient(headers={"User-Agent": settings.sec_user_agent}, timeout=35) as client:
        for cik, acc in SEEDS.items():
            async for key, filed, observed in discover(client, cik, {"accession": acc}, set(), initial=True):
                data.append(parse(await fetch(client, url(cik, key)), cik, key, filed, observed))
    if len(data) != len(SEEDS):
        raise ValueError("Incomplete SEC bootstrap")
    BUNDLE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


def read(store):
    with store.engine.connect() as conn:
        # Deployments may precede the scheduled additive migration.
        if not inspect(conn).has_table(store.nport.name):
            return {}
        return {k: json.loads(v) for k, v in conn.execute(select(store.nport))}


def save(store, key, value):
    with store.engine.begin() as conn:
        conn.execute(store.nport.insert().values(accession=key, payload=json.dumps(value)))


async def refresh(store):
    known = await asyncio.to_thread(read, store)
    summary = dict(checked=0, failed=0, accepted=0, skipped=0, limited=False)
    # Keep at most 54 SEC requests per run, including seven discovery calls.
    remaining = 47
    async with httpx.AsyncClient(headers={"User-Agent": settings.sec_user_agent}, timeout=35) as client:
        for fund in json.loads(BUNDLE.read_text("utf8")):
            cik = fund["cik"]
            try:
                budget = min(8, remaining)
                if not budget:
                    break
                async for key, filed, observed in discover(client, cik, fund, known.keys() | {fund["accession"]}):
                    remaining -= 1
                    content = await fetch(client, url(cik, key))
                    root = ElementTree.fromstring(content) if len(content) <= 12_000_000 and b"<!DOCTYPE" not in content.upper() else None
                    if root is None:
                        raise ValueError("Unexpected DTD")
                    series = root.findtext(".//{*}seriesId") or str(cik)
                    if int(root.findtext(".//{*}regCik")) != cik or root.findtext(".//{*}repPdDate") != observed:
                        raise ValueError("Unverified report")
                    value = parse(content, cik, key, filed, observed) if series == fund["series"] else {}
                    await asyncio.to_thread(save, store, key, value)
                    summary["accepted" if value else "skipped"] += 1
                    budget -= 1
                    if not budget:
                        break
                summary["checked"] += 1
            except Exception as error:
                summary["failed"] += 1
                LOG.warning("nport_unavailable cik=%s category=%s", cik, type(error).__name__)
                if isinstance(error, httpx.HTTPStatusError) and error.response.status_code in (403, 429):
                    summary["limited"] = True
                    break
    summary["pending"] = len(SEEDS) - summary["checked"] - summary["failed"]
    return summary


if __name__ == "__main__":
    asyncio.run(bootstrap())
