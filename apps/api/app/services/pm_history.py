"""Historical facts, reviewed offline. No network or live writes from request handlers."""
import csv
import hashlib
import json
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from app.services.pm_index import DATA, REGIONS, SLUG, encode, money, norm, slug, today
from app.services.pm_rounds import STAGES

LEDGER = DATA / "pm_history.jsonl"
FAMILIES = DATA / "pm_families.json"
KINDS = {"fund", "succession", "investment", "infrastructure", "hybrid", "follow",
         "guarantee", "property", "equity", "pe", "debt", "growth", "acquisition", "mixed", "merger"}
DENOMS = {"CAD", "USD", "EUR", "GBP", "JPY", "AUD", "INR"}
JSON_COLUMNS = {"participants", "sources", "joint", "aliases", "own_funds", "departures"}
AMOUNTS = {"amount", "initial", "valuation", "approximate_usd", "floor_cad", "fund_size_cad",
           "ceiling_gbp", "ceiling_dollars", "unresolved_dollars", "enterprise_value_usd"}
FIELDS = JSON_COLUMNS | AMOUNTS | {
    "id", "legacy_id", "company", "date", "category", "stage", "issuer_id", "announced_name",
    "country", "province", "asset_province", "sector", "sector_en", "currency", "stake_percent", "valuation_currency",
    "scope", "follow_on", "effective_date", "closed_at", "secondary_included", "status", "reviewed", "rights",
}


def records(path=None):
    path = LEDGER if path is None else Path(path)
    with path.open(encoding="utf-8-sig", newline="") as src:
        if path.suffix == ".json":
            yield from json.load(src)
        elif path.suffix == ".csv":
            for row in csv.DictReader(src):
                yield {k: json.loads(v) if k in JSON_COLUMNS | AMOUNTS | {"secondary_included", "stake_percent", "follow_on"} else v
                       for k, v in row.items() if v}
        elif path.suffix == ".jsonl":
            for line in src:
                yield json.loads(line)
        else:
            raise ValueError("CSV, JSON or JSON Lines required")


def day(value):
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value or value > today().isoformat():
        raise ValueError("Invalid date")
    return value


def check_amount(r):
    for key in AMOUNTS & r.keys():
        if money(r[key]) is None:
            raise ValueError("Omit missing amounts")
    if (("amount" in r) != ("currency" in r) or r.get("currency", "CAD") not in DENOMS
            or "amount" in r and "unresolved_dollars" in r):
        raise ValueError("Missing or invalid denomination")


def validate(rows):
    keys, events, proofs, legacy = set(), set(), set(), set()
    for r in rows:
        if r.keys() - FIELDS or not isinstance(r.get("participants"), list):
            raise ValueError("Unexpected fields or missing participants")
        if "legacy_id" in r:
            if r["legacy_id"] in legacy or not r["legacy_id"]:
                raise ValueError("Repeated original identifier")
            legacy.add(r["legacy_id"])
        if "stake_percent" in r and not 0 < (money(r["stake_percent"]) or 0) <= 100:
            raise ValueError("Invalid stake")
        if any(not isinstance(r[k], bool) for k in {"secondary_included", "follow_on"} & r.keys()):
            raise ValueError("Invalid transaction flag")
        key, name, stamp = r["id"], norm(r["company"]), day(r["date"])
        if (not name or not SLUG.fullmatch(key) or not key.startswith("pmh-") or key in keys
                or (name, stamp) in events or stamp < "2016-12-20" or day(r["reviewed"]) < stamp):
            raise ValueError("Duplicate or invalid event " + key)
        keys.add(key)
        events.add((name, stamp))
        if (r["rights"] != "facts-links" or r["category"] not in KINDS | STAGES
                or r["status"] not in {"announced", "committed", "closed", "cancelled"}
                or "asset_province" in r and r["asset_province"] not in REGIONS
                or "province" in r and (r["province"] not in REGIONS or r.get("country") != "CA")):
            raise ValueError("Check rights, geography, classification or status")
        for field in ("closed_at", "effective_date"):
            if field in r and day(r[field]) > r["reviewed"]:
                raise ValueError("Unverified date")
        if not isinstance(r["sources"], list) or not r["sources"]:
            raise ValueError("Missing evidence")
        for link in r["sources"]:
            url = urlsplit(link)
            token = (name, url.netloc.lower(), url.path, url.query)
            if url.scheme != "https" or not url.hostname or url.username or token in proofs:
                raise ValueError("Invalid or overlapping source " + key)
            proofs.add(token)
        check_amount(r)
        if "initial" in r and r["initial"] >= r.get("amount", 0):
            raise ValueError("Initial closing is not incremental")
        if "valuation" in r and r.get("valuation_currency") not in DENOMS:
            raise ValueError("Missing valuation currency")
        names, total = set(), 0
        for participant in r["participants"]:
            if participant.keys() - {"name", "role", "currency", "amount", "unresolved_dollars"}:
                raise ValueError("Unexpected participant field")
            check_amount(participant)
            who = norm(participant["name"])
            if (not who or who == name or who in names or participant["role"] not in
                    {"participant", "lead", "mandate", "credit", "preferred"}):
                raise ValueError("Bad participant " + key)
            names.add(who)
            if "amount" in participant:
                if r.get("currency", participant["currency"]) != participant["currency"]:
                    raise ValueError("Currency conflict")
                total += round(participant["amount"] * 100)
        if "joint" in r:
            joint = r["joint"]
            if set(joint) != {"members", "amount", "currency"} or "currency" not in r:
                raise ValueError("Missing joint amount or currency")
            check_amount(joint)
            members = {norm(x) for x in joint["members"]}
            if (len(members) < 2 or not members <= names or joint["currency"] != r["currency"]
                    or any(norm(x["name"]) in members and "amount" in x for x in r["participants"])):
                raise ValueError("Joint amount must stay unallocated")
            total += round(joint["amount"] * 100)
        if not names or ("amount" in r and total > round(r["amount"] * 100)):
            raise ValueError("Allocation exceeds financing " + key)
        yield r


def _ledger_digest(path):
    """Hash the exact ledger bytes with CRLF normalized, including split CRLF."""
    checksum = hashlib.sha256()
    carry = b""
    with path.open("rb") as stream:
        while block := stream.read(64 * 1024):
            block = carry + block
            carry = b"\r" if block.endswith(b"\r") else b""
            if carry:
                block = block[:-1]
            checksum.update(block.replace(b"\r\n", b"\n"))
    checksum.update(carry)
    return checksum.hexdigest()


def _project(db, fx, prior):
    from app.services.pm_index import company_values

    registry = {}
    for entry in validate(records()):
        r = dict(entry)
        key, name, stamp = r["id"], r["company"], r["date"]
        urls = r.pop("sources")
        origin = dict(source_url=urls[0], source_name=urlsplit(urls[0]).hostname,
                      source_license=r.pop("rights"), retrieved_at=r.pop("reviewed"), published_at=stamp)
        identity = (norm(name), r.get("province"), r.get("country"))
        cid = r.pop("issuer_id", None) or registry.get(identity)
        if not cid:
            cid = "hist-" + hashlib.sha256(encode(identity).encode()).hexdigest()[:20]
            company = {k: r[k] for k in ("country", "province", "sector", "sector_en", "aliases") if k in r}
            company.update(origin, id=cid, name=name, kind="unknown", status="unknown")
            db.execute("INSERT INTO c(id,name,province,city,region,sector,sector_en,kind,status,incorporated,"
                       "incorporation_year,status_date,sort_name,search,info,valuation_cad) "
                       "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", company_values(company, fx))
        else:
            linked = db.execute("SELECT id FROM alias WHERE external_id=?", (cid,)).fetchone()
            if linked:
                cid = linked[0]
            issuer = db.execute("SELECT name,incorporated FROM c WHERE id=?", (cid,)).fetchone()
            if not issuer or (issuer[1] and issuer[1] > stamp) or registry.get(identity, cid) != cid:
                raise ValueError("Review issuer " + name)
        registry[identity] = cid
        if db.execute("SELECT 1 FROM events WHERE rowid<=? AND company_id=? AND deal=1 AND (date=? OR "
                      "(json_extract(info,'$.source_license')='sec-edgar' AND abs(julianday(date)-julianday(?))<=120))",
                      (prior, cid, stamp, stamp)).fetchone():
            raise ValueError("Review competing announcement " + name)
        r.pop("company")
        category = r.pop("category")
        if category in STAGES:
            r["stage"] = category
            category = "equity"
        r.update(origin, company_id=cid, announcement_only=True, other_sources=urls[1:],
                 kind=category, round_id=key, verification_status="declared", coverage_status="partial",
                 roles={x["name"]: x["role"] for x in r["participants"] if x["role"] != "participant"},
                 leads=[x["name"] for x in r["participants"] if x["role"] == "lead"])
        uncertain = {x["name"]: x["unresolved_dollars"] for x in r["participants"] if "unresolved_dollars" in x}
        if uncertain:
            r["uncertain_stakes"] = uncertain
        if r.get("unresolved_dollars"):
            dollars = f"{r['unresolved_dollars']:,}"
            r.update(title=dollars.replace(",", " ") + " $ · devise non confirmée, hors agrégats",
                     title_en="$" + dollars + " · currency unconfirmed, excluded from totals")
        if r.get("secondary_included"):
            r.update(title="Capital secondaire inclus · hors levées",
                     title_en="Includes secondary capital · excluded from funding totals")
        if r.get("scope") == "first_close":
            r.update(title="Première clôture · montant du tour annoncé",
                     title_en="First closing · announced round size")
        if r.get("announced_name") and not r.get("title"):
            r.update(title=r["announced_name"], title_en=r["announced_name"])
        if r.get("departures"):
            r["exit_ids"] = [slug(n) for n in r["departures"]]
        if not r["leads"]:
            del r["leads"]
        if r["status"] == "cancelled":
            r["cancelled_category"] = r["kind"]
        yield r


def publish(db, fx):
    from app.services.pm_index import add_events

    if _ledger_digest(LEDGER) != LEDGER.with_suffix(".sha256").read_text().strip():
        raise ValueError("History snapshot checksum mismatch")

    # Keep the caller's transaction open. A failure late in the stream must not
    # leave an imported prefix. Index builds also discard the unpublished .part.
    nested = db.in_transaction
    db.execute("SAVEPOINT pm_history" if nested else "BEGIN")
    try:
        # The old list checked collisions against the pre-import table only.
        # events has an implicit rowid and the private build is append-only.
        prior = db.execute("SELECT coalesce(max(rowid),0) FROM events").fetchone()[0]
        add_events(db, _project(db, fx, prior), fx, {})
        db.execute("UPDATE events SET funding=0 WHERE id LIKE 'pmh-%' AND json_extract(info,'$.secondary_included')=1")
        count = db.execute("SELECT count(*) FROM events WHERE rowid>?", (prior,)).fetchone()[0]
        if nested:
            db.execute("RELEASE pm_history")
        return count
    except BaseException:
        # SQLite can roll back an entire transaction on a write failure.
        if db.in_transaction:
            if nested:
                db.execute("ROLLBACK TO pm_history")
                db.execute("RELEASE pm_history")
            else:
                db.rollback()
        raise
