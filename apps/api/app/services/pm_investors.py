"""Participant-level filters. Group rollups count rounds, never allocate round proceeds."""

from statistics import median

from app.services.pm_index import norm

COUNTRY = "json_extract(i.info,'$.origin.country')"
TYPE = "json_extract(i.info,'$.origin.type')"
FAMILY = "json_extract(i.info,'$.family')"
AREA = ("CASE " + COUNTRY + " WHEN 'CA' THEN 'CA' WHEN 'US' THEN 'US' WHEN '' THEN 'unknown' "
        "ELSE CASE WHEN " + COUNTRY + " IS NULL THEN 'unknown' ELSE 'other' END END")
ASSET = "json_extract(e.info,'$.asset_province')"
RECIPIENT = ("coalesce(json_extract(e.info,'$.country'),json_extract(c.info,'$.country'),"
             "CASE WHEN coalesce(json_extract(e.info,'$.province'),c.province) IS NOT NULL THEN 'CA' END)")
MARKET = ("CASE WHEN e.kind='production' THEN 'production' WHEN " + ASSET + " IS NOT NULL OR "
          + RECIPIENT + "='CA' THEN 'canada' WHEN " + RECIPIENT + " IS NULL THEN 'unknown' ELSE 'abroad' END")
QUARTER = "(CAST(substr(e.date,6,2) AS INT)+2)/3"
JOINS = (" FROM participants p JOIN investors i ON i.id=p.investor_id "
         "JOIN events e ON e.id=p.event_id JOIN c ON c.id=e.company_id ")


def criteria(q, directory=False):
    f = q.f
    parts, args = [], []
    columns = [(f.market, MARKET), (f.province, q.at_event("province")), (f.sector, q.at_event("sector")),
               (f.stage, "e.stage"), (f.instrument, "e.kind"), (f.asset, ASSET)]
    if directory:
        columns.extend([(f.origin, AREA), (f.country, COUNTRY), (f.investor_type, TYPE)])
        if f.q:
            from app.services.pm_rounds import investor_name
            parts.append("fold(i.name) LIKE ?")
            args.append("%" + norm(investor_name(f.q)) + "%")
    for value, column in columns:
        if value == "_":
            parts.append(column + " IS NULL")
        elif value:
            parts.append(column + "=?")
            args.append(value)
    if f.business:
        parts.append("fold(c.name) LIKE ?")
        args.append("%" + norm(f.business) + "%")
    if f.city:
        parts.append("fold(" + q.at_event("city") + ") LIKE ?")
        args.append(norm(f.city) + "%")
    if f.partner:
        parts.append("e.id IN (SELECT event_id FROM participants WHERE investor_id=?)")
        args.append(f.partner)
        if directory:
            parts.append("i.id<>?")
            args.append(f.partner)
    if f.share:
        parts.append({"known": "p.amount IS NOT NULL", "unknown": "p.amount IS NULL",
                      "unconverted": "p.amount IS NOT NULL AND p.cad IS NULL"}[f.share])
    return "".join(" AND " + x for x in parts), args


def dates(q):
    sql, args = " AND e.date BETWEEN ? AND ?", [q.low, q.end]
    if q.f.quarter:
        sql += " AND " + QUARTER + "=?"
        args.append(q.f.quarter)
    return sql, args


def directory_meta(q, where, args):
    # Only the participant's own amount is eligible. Exclude ambiguous intra-family
    # overlaps even if a filter removes one of the matching vehicles.
    rows = q.all(
        "WITH stakes AS (SELECT " + AREA + " area,p.investor_id,p.event_id,"
        "CASE WHEN e.kind NOT IN ('production','guarantee') AND p.amount IS NOT NULL AND ("
        + FAMILY + " IS NULL OR NOT EXISTS (SELECT 1 FROM participants s JOIN investors v ON v.id=s.investor_id "
        "WHERE s.event_id=p.event_id AND s.investor_id<>p.investor_id AND s.amount IS NOT NULL "
        "AND json_extract(v.info,'$.family')=" + FAMILY + ")) THEN p.cad END documented"
        + JOINS + "WHERE " + where + ") SELECT area,count(DISTINCT investor_id) investors,"
        "count(DISTINCT event_id) deals,sum(documented) amount,count(documented) priced "
        "FROM stakes GROUP BY area ORDER BY area", args)
    options = q.all("SELECT DISTINCT " + COUNTRY + " country," + TYPE + " type FROM investors i")
    return dict(partner_name=partner_name(q), origins=rows, countries=sorted({r["country"] for r in options if r["country"]}),
                types=sorted({r["type"] for r in options if r["type"]}))


def partner_name(q):
    if q.f.partner:
        hit = q.all("SELECT name FROM investors WHERE id=?", [q.f.partner])
        if hit:
            return hit[0]["name"]
    return None


def profile(q, key):
    match = q.all("SELECT * FROM investors WHERE id=?", [key])
    if not match:
        return None
    x = q.read(match[0])
    f = q.f
    members = [dict(id=key, name=x["name"])]
    if x.get("family"):
        members = q.all("SELECT id,name FROM investors i WHERE " + FAMILY + "=? ORDER BY name", [x["family"]])
    x["members"] = members
    group = f.scope == "group" and len(members) > 1
    keys = [m["id"] for m in members] if group else [key]
    marks = ",".join("?" for _ in keys)
    x["scope"] = "group" if group else "entity"
    if group:
        base = (" FROM (SELECT event_id,company_id,CASE WHEN count(amount)=1 THEN max(amount) END amount,"
                "CASE WHEN count(amount)=1 THEN max(cad) END cad,count(amount)>1 ambiguous "
                "FROM participants WHERE investor_id IN (" + marks + ") GROUP BY event_id,company_id) p "
                "JOIN events e ON e.id=p.event_id JOIN c ON c.id=p.company_id WHERE 1")
    else:
        base = (" FROM participants p JOIN events e ON e.id=p.event_id JOIN c ON c.id=p.company_id "
                "WHERE p.investor_id=?")
    x["available"] = q.count("SELECT count(*)" + base, keys)
    conditions, extra = criteria(q)
    base += conditions
    args = keys + extra
    x["years"] = q.all("SELECT substr(e.date,1,4) year,count(*) count" + base +
                       " GROUP BY 1 ORDER BY 1 DESC", args)
    period, window = dates(q)
    x["quarters"] = q.all("SELECT substr(e.date,1,4) year," + QUARTER + " quarter,count(*) count" + base +
                          " AND e.date BETWEEN ? AND ? GROUP BY 1,2 ORDER BY 1 DESC,2", args + window[:2])
    base += period
    args += window
    x.update(q.all(
        "SELECT COUNT(*) count, COUNT(DISTINCT p.company_id) beneficiaries, COUNT(p.amount) known,"
        "COUNT(p.cad) converted,SUM(p.cad) amount,MIN(e.date) first,MAX(e.date) last,"
        "MAX(json_extract(e.info,'$.retrieved_at')) verified" + base, args)[0])
    province = q.at_event("province")
    for field, column in (("regions", province), ("sectors", q.at_event("sector")),
                          ("categories", "e.kind"), ("stages", "e.stage")):
        groups = q.all("SELECT " + column + " name,COUNT(*) count" + base +
                       " GROUP BY 1 ORDER BY 2 DESC,1", args)
        if field == "stages":
            x[field] = [dict(stage=g["name"], count=g["count"]) for g in groups if g["name"]]
        elif field == "categories":
            x[field] = groups
        else:
            x[field] = [g["name"] for g in groups if g["name"]]
            x[field + "_counts"] = [g for g in groups if g["name"]]
    # Sales are a separate date series, not investments. Keep seller evidence.
    x["exits"] = q.all(
        "SELECT e.company_id,c.name,e.date,coalesce(json_extract(e.info,'$.exit_source'),"
        "json_extract(e.info,'$.source_url')) source_url,coalesce(json_extract(e.info,'$.exit_published'),"
        "e.date) published_at FROM events e JOIN c ON c.id=e.company_id "
        "WHERE e.id IN (SELECT id FROM events WHERE json_extract(info,'$.seller_id') IN (" + marks + ") "
        "UNION ALL SELECT id FROM events WHERE json_extract(info,'$.exit_ids') IS NOT NULL "
        "AND EXISTS (SELECT 1 FROM json_each(events.info,'$.exit_ids') WHERE value IN (" + marks + "))) "
        + period + " ORDER BY e.date DESC", keys + keys + window)
    values = [r[0] for r in q.db.execute("SELECT p.cad" + base + " AND p.cad IS NOT NULL", args)]
    if len(values) >= 3:
        x["median"] = median(values)
    sort = {"company": "c.sort_name", "province": province, "instrument": "e.kind", "amount": "e.cad",
            "share": "p.cad", "status": "e.status"}.get(f.sort, "e.date")
    order = sort + (" ASC" if f.direction == "asc" else " DESC") + " NULLS LAST,e.date DESC,e.id"
    rows = q.all("SELECT " + q.event_fields() + "," + MARKET + " market," + RECIPIENT + " beneficiary_country,"
                 + ("p.ambiguous" if group else "0") + " ambiguous" + base + " ORDER BY " + order +
                 " LIMIT ? OFFSET ?", [*args, f.limit, (f.page-1)*f.limit])
    events = q.enrich([q.read(row) for row in rows])
    for event in events:
        for participant in event["participants"]:
            participant["selected"] = participant["id"] in keys
    holdings = [dict(id=row["company_id"], name=row["company"], province=row["province"], sector=row["sector"])
                for row in {x["company_id"]: x for x in events}.values()]
    partners = q.all(
        "SELECT i.id,i.name,COUNT(DISTINCT p.event_id) count FROM investors i JOIN participants p "
        "ON p.investor_id=i.id WHERE p.event_id IN (SELECT e.id" + base + ") "
        "AND i.id NOT IN (" + marks + ") GROUP BY i.id ORDER BY count DESC,i.name", args + keys)
    return dict(meta=q.meta, investor=x, partner_name=partner_name(q), page=f.page, limit=f.limit, events=events, companies=holdings,
                partners=partners)
