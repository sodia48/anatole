"""Reviewed company announcements and public project investments stay separate."""
from datetime import date
import json

from app.services import pm_culture as culture

PUBLIC = "SODEC"
STAGES = {"Seed", "Pre-A", "A", "B", "C", "D", "E", "F"}
ALIASES = {"CDPQ": "La Caisse", "iNovia Capital": "Inovia Capital",
           "Exportation et développement Canada": "Export Development Canada"}


def validate(item, name):
    from app.services.pm_index import money, norm, today
    if date.fromisoformat(item["date"]) > today():
        raise ValueError("Future announcement")
    names = set()
    known = 0
    for part in item["participants"]:
        part["name"] = ALIASES.get(part["name"], part["name"])
        key = norm(part["name"])
        if not key or key in names or key == norm(name):
            raise ValueError("Check participant identity")
        names.add(key)
        if part.get("amount") is not None:
            if part["currency"] != item["currency"]:
                raise ValueError("Check currency")
            known += round(money(part["amount"])*100)
    if item["amount"] is not None and known > round(money(item["amount"])*100):
        raise ValueError("Allocation exceeds transaction")


def reconcile(db, row, fx):
    """Only join a reviewed filing identifier. Keep sale and publication dates distinct."""
    from app.services.pm_index import attach_participants, encode
    key = row["placement_id"]
    result = db.execute(
        "SELECT date,info FROM events WHERE id=? AND company_id=? AND kind=? AND currency=? AND deal=1",
        (key, row["company_id"], row["kind"], row["currency"]),
    ).fetchone()
    if not result:
        raise ValueError("Unverified filing")
    day, payload = result
    info = json.loads(payload)
    if info["source_license"] != "sec-edgar" or day > row["date"] or info.get("announcement_date"):
        raise ValueError("Review filing linkage")
    info["announcement_date"] = row["date"]
    info["other_sources"] = list(dict.fromkeys([
        *info.get("other_sources", []), row["source_url"], *row.get("other_sources", [])
    ]))
    db.execute("UPDATE events SET stage=?,info=? WHERE id=?", (row["stage"], encode(info), key))
    attach_participants(db, dict(row, id=key), row["company_id"], day, row["participants"], fx)


def populate(db, fx, bundle, sources):
    from app.services.pm_index import DATA, add_events, company_values, norm
    db.execute("CREATE INDEX reconciliation ON c(sort_name,province)")
    inserted = {}
    reviewed = json.loads((DATA / "pm_rounds.json").read_text("utf8"))
    events = []
    seen = set()

    def resolve(name, row, city=None):
        if name.startswith(("org-", "ca-", "cc-", "sec-")):
            found = db.execute("SELECT name FROM c WHERE id=?", (name,)).fetchone()
            if not found:
                alias = db.execute("SELECT id FROM alias WHERE external_id=?", (name,)).fetchone()
                if alias:
                    return resolve(alias[0], row)
                raise ValueError("Missing reviewed company: " + name)
            return name, found[0]
        key = norm(name)
        if key in inserted:
            return inserted[key], name
        matches = db.execute("SELECT id,name FROM c INDEXED BY reconciliation WHERE sort_name=? AND province='QC'",
                             (key,)).fetchall()
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1 and row["id"].startswith("prod-"):
            return None, name
        if len(matches) > 1:
            raise ValueError("Ambiguous legal name: " + name)
        cid = "qc-" + culture.key(name.casefold(), "QC")
        company = {k: v for k, v in row.items() if k.startswith("source_") or k in ("retrieved_at", "license_url")}
        company.update(id=cid, province="QC", city=city, name=name, kind="unknown", status="unknown")
        if city:
            company.update(sector="Production culturelle", sector_en="Cultural production")
        db.execute("INSERT INTO c(id,name,province,city,region,sector,sector_en,kind,status,incorporated,"
                   "incorporation_year,status_date,sort_name,search,info,valuation_cad) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   company_values(company, fx))
        inserted[key] = cid
        return cid, name

    reconciled = 0
    for row in reviewed:
        row.update(source_license="facts-links", published_at=row["date"], verification_status="declared",
                   coverage_status="partial")
        cid, name = resolve(row.pop("company"), row)
        validate(row, name)
        stage = row.pop("stage")
        kind = "equity" if stage in STAGES else stage
        identity = culture.key(cid, stage, row["date"])
        if identity in seen:
            raise ValueError("Duplicate round")
        seen.add(identity)
        row.update(id="notice-"+identity, company_id=cid, kind=kind, stage=stage if stage in STAGES else None,
                   status=row.get("status","announced"), round_id=identity)
        if row.get("placement_id"):
            reconcile(db, row, fx)
            reconciled += 1
            continue
        # A near match is a review signal only. Reject the candidate snapshot.
        if db.execute(
            "SELECT 1 FROM events WHERE company_id=? AND deal=1 AND (date=? OR "
            "(json_extract(info,'$.source_license')='sec-edgar' AND abs(julianday(date)-julianday(?))<=120))",
            (cid, row["date"], row["date"]),
        ).fetchone():
            raise ValueError("Review existing transaction " + cid)
        events.append(row)

    announcements = len(events)
    # A SODEC investment concerns the production, not equity in the recipient.
    # Its specific commitment is never a company-wide fundraising total.
    known = {}
    for cid, name, stamp, amount in db.execute(
        "SELECT c.id,c.name,s.date,s.amount FROM support s JOIN c ON s.company_id=c.id "
        "WHERE s.kind='other' AND json_extract(s.info,'$.agency')='SODEC'"
    ):
        known.setdefault((norm(name), stamp, amount), set()).add(cid)
    skipped = linked = 0
    for row in culture.records(bundle):
        name, city = row.pop("name"), row.pop("city")
        ids = known.get((norm(name), row["date"], row["amount"]), set())
        if len(ids) == 1:
            cid = next(iter(ids))
            row["also_support"] = True

        else:
            cid, _ = resolve(name, row, city)
        if not cid or len(ids) > 1 or db.execute(
            "SELECT 1 FROM c WHERE id=? AND incorporated>?", (cid, row["date"])
        ).fetchone():
            skipped += 1
            continue
        linked += int(bool(ids))
        amount = row.pop("amount")
        row.update(kind="production", company_id=cid, status="committed", amount=None, currency="CAD",
                   title="Engagement dans une production culturelle, hors capital de l’entreprise",
                   title_en="Cultural production commitment, not company equity", round_id=row["id"],
                   participants=[dict(name=PUBLIC, amount=amount, currency="CAD")],
                   verification_status="reported", coverage_status="partial")
        events.append(row)
    db.execute("DROP INDEX reconciliation")
    add_events(db, events, fx, sources)
    return {"unresolved": skipped, "linked_support": linked, "reviewed": len(reviewed), "reconciled": reconciled,
            "production": len(events)-announcements}
