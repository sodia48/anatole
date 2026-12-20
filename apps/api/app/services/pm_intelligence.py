"""Offline enrichment. Stable source IDs only. Unknown fields stay absent."""
import json
from pathlib import Path

BOOK = json.loads((Path(__file__).parents[1] / "data/pm_evidence.json").read_text("utf8"))
# Editorial context only. Never feed this back into issuer classification.
_CONTEXT = json.loads((Path(__file__).parents[1] / "data/pm_sectors.json").read_text("utf8"))
SECTORS = {key: value for keys, value in _CONTEXT.items() for key in keys.split("|")}
OUTLINES = json.loads((Path(__file__).parents[1] / "data/pm_americas.json").read_text("utf8"))
# Broad Canadian sector families, never an official establishment assignment.
FAMILIES = {
    "11": "Agriculture|Agriculture, forestry and fishing",
    "21": "Mining, oil and gas|Metal Mining|Gold and Silver Ores|Coal Mining|Oil and Gas",
    "22": "Electric Utilities", "23": "Construction",
    "31-33": "Manufacturing|Aerospace", "41": "Wholesale trade",
    "44-45": "Retail trade|Retailing", "48-49": "Transportation and warehousing",
    "51": "Information and culture|Telecommunications|Film and television production",
    "52": "Insurance|Commercial Banking|Investment Banking|Health Insurance",
    "54": "Professional, scientific and technical services",
    "56": "Administrative services and waste management", "61": "Education",
    "62": "Health and social assistance|Hospitals|Physicians",
    "71": "Arts, entertainment and recreation", "72": "Accommodation and food services|Restaurants",
    "81": "Other services", "91": "Public administration",
}
CODES = {label: k for k, names in FAMILIES.items() for label in names.split("|")}
SIC = {
    "1400": ("Extraction de minéraux non métalliques", "Nonmetallic minerals", "21"),
    "7372": ("Édition de logiciels", "Software publishing", "51"),
    "7371": ("Programmation informatique", "Computer programming", "54"),
    "2834": ("Fabrication pharmaceutique", "Pharmaceutical manufacturing", "31-33"),
    "2000": ("Fabrication alimentaire", "Food manufacturing", "31-33"),
    "3713": ("Carrosseries de véhicules", "Vehicle bodies", "31-33"),
    "0100": ("Agriculture", "Agriculture", "11"),
}


def companies(rows):
    for row in rows:
        key = row["id"]
        profile = BOOK["profiles"].get(key)
        site = BOOK["websites"].get(key)
        if site and site[0] == row["name"]:
            row = dict(row, website=site[1])
        if profile and row["name"].casefold() == profile["expected"].casefold():
            old = row.copy()
            row = {**row, **{k: v for k, v in profile.items() if k not in
                             ("links", "projects", "people", "activities", "expected")}}
            row["reviewed"] = BOOK["reviewed"]
            if old["name"] != row["name"]:
                row["aliases"] = list(dict.fromkeys([*(old.get("aliases") or []), old["name"]]))
            if profile.get("status_url"):
                row["kind"] = "listed"
                row["ticker"] = profile["symbol"]
                if old.get("symbol") and old["symbol"] != row["ticker"]:
                    row["secondary"] = old["exchange"] + " · " + old["symbol"]
            row["change_log"] = changes(old, row)
        elif profile:
            row = dict(row, review_required=True)
        elif row.get("sector_en") == "Other" and row.get("sic") in SIC:
            fr, en, code = SIC[row["sic"]]
            row = dict(row, sector=fr, sector_en=en, family=code)
        yield row


def filings(events, fx):
    """Keep the US disclosure as evidence of the global close, not a second inflow."""
    for event in events:
        close = BOOK["placements"].get(event["id"])
        if close:
            if (event["company_id"] != close["issuer"] or event.get("currency") != "USD"
                    or event.get("amount") != close["sold"] or event["status"] != "sold"
                    or event["kind"] != "equity"):
                raise ValueError("Review amended placement before publishing")
            cad, day, rate = fx.cad(event["amount"], "USD", event["date"])
            evidence = dict(close, filing=event["source_url"], filed=event["published_at"],
                            sold_cad=cad, fx_date=day, fx_rate=rate)
            event = dict(event, placement=evidence, amount=close["amount"], currency="CAD",
                         published_at=close["published"], source_url=close["url"],
                         source_license="facts-links", source_name="Issuer / émetteur",
                         retrieved_at=BOOK["reviewed"], status="closed",
                         title="Placement global clôturé", title_en="Global placement closed")
            for k in ("offering_amount", "sector", "sector_en"):
                event.pop(k, None)
        yield event


def detail(market, x, raw_sector):
    profile = BOOK["profiles"].get(x["id"], {}) if x.get("reviewed") else {}
    fields = {key: profile[key] for key in ("people", "links", "projects", "activities") if key in profile}
    x.update(fields)
    if x["id"] in PROPONENTS.values():
        x["inventory"] = inventory(market.lang, company=x)
    if x.get("projects"):
        x["geography"] = OUTLINES

    if not x.get("family"):
        x["family"] = CODES.get(raw_sector)
    checks = ["sector", "description", "website", "leaders", "amount", "projects", "links", "city"]
    x["coverage"] = sum(bool(x.get(k) or (k == "leaders" and x.get("people"))) for k in checks)
    if not x.get("sector") or raw_sector in ("Other", None):
        return {}
    sector = market.db.execute("SELECT sector FROM c WHERE id=?", (x["id"],)).fetchone()[0]
    # Only current membership is used here. No claim about industry at transaction date.
    def query(columns, tail, joins=""):
        return market.all("SELECT " + columns + " FROM c " + joins + " WHERE c.sector=? " + tail, [sector])
    join = "JOIN events e ON e.company_id=c.id"
    return dict(
        context=SECTORS.get(raw_sector, {}).get(market.lang),
        regions=query("c.province label, count(*) n, sum(c.amount) amount", "GROUP BY c.province ORDER BY n DESC"),
        annual=query("substr(e.date,1,4) label,sum(e.cad) amount", "AND e.funding=1 GROUP BY 1 ORDER BY 1", join),
        active=query("i.name label,i.id,count(DISTINCT e.id) n",
                     "AND e.funding=1 GROUP BY i.id ORDER BY n DESC,i.name LIMIT 6",
                     join + " JOIN participants p ON p.event_id=e.id JOIN investors i ON i.id=p.investor_id"),
        recent=query("c.name,c.id,e.date,e.kind,e.cad", "AND e.deal=1 ORDER BY e.date DESC LIMIT 6", join),
        listed=query("c.name,c.id", "AND c.kind='listed' ORDER BY c.amount DESC LIMIT 6"),
    )

# Identity routing is restricted to reviewed names. No fuzzy joins on names or tickers.
def named(text):
    from app.services.pm_index import norm
    names = {k: v["expected"] for k, v in BOOK["profiles"].items()}
    names.update({k: v[0] for k, v in BOOK["websites"].items()})
    positions = []
    for key, name in names.items():
        name = norm(BOOK["profiles"].get(key, {}).get("name", name))
        name = name.removesuffix(" inc").removesuffix(" corp")
        i = (" " + text + " ").find(" " + name + " ")
        if i >= 0:
            positions.append((i, key))
    return [key for _, key in sorted(positions)]


def changes(previous, current):
    """A changed identifier cannot be accepted as an update to a different firm."""
    if previous["id"] != current["id"]:
        raise ValueError("Conflicting identity")
    return {k: [previous.get(k), current.get(k)] for k in
            ("name", "kind", "symbol", "exchange", "sector") if previous.get(k) != current.get(k)}

INVENTORY_URL = "https://open.canada.ca/data/dataset/f5f2db55-31e4-42fb-8c73-23e1c44de9b2"
INVENTORY = json.loads((Path(__file__).parents[1] / "data/pm_projects.json").read_text("utf8"))
# Reviewed legal proponent IDs, never assign multi-party or fuzzy proponent text.
PROPONENTS = {
    "suncor energy inc.": "cc-15625041",
    "enbridge inc.": "cc-2276020",
    "seabridge gold inc.": "cc-4111320",
    "nouveau monde graphite inc.": "sec-0001649752",
}


def inventory(lang, province=None, company=None):
    rows = []
    for key, region, owner, cost, fr, en in INVENTORY:
        cid = PROPONENTS.get((owner or "").strip().casefold())
        if company and (cid != company["id"] or company["name"].casefold() != owner.strip().casefold()):
            continue
        if province and province != region:
            continue
        name, status, sector, place = en if lang == "en" else fr
        rows.append(dict(id=key, name=name, status=status, sector=sector, place=place, region=region,
                         owner=owner, company_id=cid, cost=cost))
    return dict(url=INVENTORY_URL, rows=rows)
