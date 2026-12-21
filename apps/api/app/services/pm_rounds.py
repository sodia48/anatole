"""Reviewed company announcements and public project investments stay separate."""
from datetime import date
import json

from app.services import pm_culture as culture

PUBLIC = "SODEC"
STAGES = {"seed", "pre-seed", "Seed", "Pre-A", "A", "B", "C", "D", "E", "F"}
ALIASES = {"IQ": "Investissement Québec", "Fonds FTQ": "Fonds de solidarité FTQ",
           "Caisse de dépôt et placement du Québec": "La Caisse", "Fondaction CSN": "Fondaction",
           "Banque de développement du Canada": "BDC", "CRCD": "Capital régional et coopératif Desjardins",
           "SoftTech VC": "Uncork Capital", "CDPQ": "La Caisse", "iNovia Capital": "Inovia Capital",
           "Exportation et développement Canada": "Export Development Canada"}


def investor_name(text):
    from app.services.pm_index import norm
    folded = norm(text)
    return next((target for alias, target in ALIASES.items() if norm(alias) == folded), text)


def validate(item, name):
    from app.services.pm_index import money, norm, today
    if date.fromisoformat(item["date"]) > today():
        raise ValueError("Future announcement")
    if item.get("closed_at") and date.fromisoformat(item["closed_at"]) > today():
        raise ValueError("Future closing")
    if item.get("seller"):
        if (not item["exit_source"].startswith("https://") or
                not item["date"] <= item["exit_published"] <= today().isoformat()):
            raise ValueError("Unverified exit")
    if not item["participants"]:
        raise ValueError("Empty announcement")
    if item.get("ipo_closed") and not (
        item["date"] < item["ipo_closed"] <= today().isoformat() and item["ipo_source"].startswith("https://")
    ):
        raise ValueError("Unverified pre-IPO date")
    names = set()
    known = 0
    for part in item["participants"]:
        part["name"] = ALIASES.get(part["name"], part["name"])
        key = norm(part["name"])
        if not key or key in names or key in (norm(name), norm(item.get("seller"))):
            raise ValueError("Check participant identity")
        names.add(key)
        if part.get("amount") is not None:
            if part["currency"] != item["currency"]:
                raise ValueError("Check currency")
            known += round(money(part["amount"])*100)
    if not {norm(x) for x in item.get("leads", ())} <= names:
        raise ValueError("Missing lead")
    if tranches := item.get("tranches"):
        if (sum(t["amount"] for t in tranches) != item["amount"] or
                any(sum(t["parts"]) != t["amount"] or len(t["parts"]) != len(names) for t in tranches) or
                [sum(parts) for parts in zip(*(t["parts"] for t in tranches))] !=
                [p["amount"] for p in item["participants"]]):
            raise ValueError("Unbalanced tranches")
    if item.get("extension") and money(item["extension"]) > money(item["amount"]):
        raise ValueError("Extension exceeds total")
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


def combine_disclosures(rows):
    """Only pool notices with an explicit, reviewed common key, never by name similarity."""
    from app.services.pm_index import norm
    groups = {}
    for row in rows:
        for participant in row["participants"]:
            participant["name"] = ALIASES.get(participant["name"], participant["name"])
        group = row.get("common_id")
        if not group:
            yield row
            continue
        if not row["source_url"].startswith("https://"):
            raise ValueError("Invalid notice URL")
        if group not in groups:
            groups[group] = row
            continue
        first = groups[group]
        for key in ("company", "stage", "currency", "status"):
            if first.get(key) != row.get(key):
                raise ValueError("Incompatible disclosures")
        if first.get("amount") is None:
            first["amount"] = row["amount"]
        if row["amount"] not in (None, first["amount"]):
            raise ValueError("Disputed transaction total")
        first.setdefault("disclosures", []).append([row["source_url"], row["date"], row["retrieved_at"]])
        first["other_sources"] = sorted(set(first.get("other_sources", []) + [row["source_url"]]) - {first["source_url"]})
        known = {norm(p["name"]): p for p in first["participants"]}
        for part in row["participants"]:
            name = norm(part["name"])
            if name not in known:
                first["participants"].append(part)
                known[name] = part
            elif part.get("amount") is not None:
                if known[name].get("amount") not in (None, part["amount"]):
                    raise ValueError("Disputed individual amount")
                known[name].update(part)
    yield from groups.values()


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
        if len(matches) > 1 and row.get("id", "").startswith("prod-"):
            return None, name
        if len(matches) > 1:
            raise ValueError("Ambiguous legal name: " + name)
        cid = "qc-" + culture.key(name.casefold(), "QC")
        company = {k: v for k, v in row.items() if k.startswith("source_") or k in ("retrieved_at", "license_url")}
        company.update(id=cid, province="QC", city=city, name=name, kind=row.get("company_kind", "unknown"), status="unknown")
        if row.get("sector"):
            company.update(sector=row["sector"], sector_en=row["sector_en"])
        if city:
            company.update(sector="Production culturelle", sector_en="Cultural production")
        db.execute("INSERT INTO c(id,name,province,city,region,sector,sector_en,kind,status,incorporated,"
                   "incorporation_year,status_date,sort_name,search,info,valuation_cad) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   company_values(company, fx))
        inserted[key] = cid
        return cid, name

    reconciled = 0
    sales = []
    links = set()
    for row in combine_disclosures(reviewed):
        row.update(source_license="facts-links", published_at=row["date"], verification_status="declared",
                   coverage_status="partial")
        cid, name = resolve(row.pop("company"), row)
        validate(row, name)
        if db.execute("SELECT 1 FROM c WHERE id=? AND incorporated>?", (cid, row["date"])).fetchone():
            raise ValueError("Review company identity " + cid)
        row["announcement_only"] = True
        row["roles"] = {p["name"]: p["role"] for p in row["participants"] if p.get("role")}
        if not row["roles"]:
            del row["roles"]
        if row.get("seller"):
            from app.services.pm_index import slug
            row["seller_id"] = slug(row["seller"])
            sales.append((cid, row["seller_id"], row["date"]))
        stage = row.pop("stage")
        kind = "mixed" if row.get("mixed") else "equity" if stage in STAGES else stage
        identity = culture.key(cid, stage, row["date"])
        proof = (cid, row["source_url"], kind)
        if identity in seen or proof in links:
            raise ValueError("Duplicate round")
        seen.add(identity)
        links.add(proof)
        row.update(id="notice-"+identity, company_id=cid, kind=kind, stage=("seed" if stage == "Seed" else stage) if stage in STAGES else None,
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
    for company_id, seller_id, day in sales:
        if not db.execute(
            "SELECT 1 FROM participants p JOIN events e ON e.id=p.event_id "
            "WHERE p.company_id=? AND p.investor_id=? AND e.date<?", (company_id, seller_id, day)
        ).fetchone():
            raise ValueError("Exit without documented entry")
    return {"exits": len(sales), "merged_notices": len(reviewed)-announcements-reconciled,
            "unresolved": skipped, "linked_support": linked, "reviewed": len(reviewed), "reconciled": reconciled,
            "production": len(events)-announcements}
