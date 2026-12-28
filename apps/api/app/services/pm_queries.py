"""Indexed, read-only public projections for Private Markets. No external queries."""

from calendar import monthrange
from datetime import date, timedelta
import json
from statistics import median

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services import pm_index, pm_intelligence, pm_investors, pm_reference
from app.services.pm_index import SLUG, norm, today
from app.services.pm_sources import methodology
from app.services.pm_transaction_values import disclosed_value


# Keep the historical Canadian-link filter for investor clients. For national
# financing metrics a Canadian beneficiary is required, independently of the fund.
TARGET = ("CASE WHEN e.kind='production' THEN 'production' WHEN " + pm_investors.RECIPIENT
          + "='CA' THEN 'target' WHEN " + pm_investors.ASSET + " IS NOT NULL THEN 'asset' WHEN "
          + pm_investors.RECIPIENT + " IS NULL THEN 'unknown' ELSE 'abroad' END")


class Filters(BaseModel):
    model_config = ConfigDict(str_max_length=140, allow_inf_nan=False)
    lang: str = Field("fr", pattern="^(fr|en)$")
    period: str = Field("MAX", pattern=r"^(1M|3M|6M|YTD|1Y|3Y|5Y|10Y|20[0-9]{2}|MAX)$")
    q: str = ""
    province: str = ""
    project_region: str = Field("", pattern=r"^(?:[A-Z]{2})?$")
    region: str = ""
    city: str = ""
    sector: str = ""
    subsector: str = ""
    kind: str = ""
    status: str = ""
    stage: str = ""
    radar: str = ""
    investor: str = ""
    market: str = Field("", pattern="^(canada|abroad|unknown|production|target|asset|all)?$")
    scope: str = Field("entity", pattern="^(entity|group)$")
    direction: str = Field("desc", pattern="^(asc|desc)$")
    origin: str = Field("", pattern="^(CA|US|other|unknown)?$")
    country: str = Field("", pattern="^([A-Z]{2})?$")
    asset: str = Field("", pattern="^([A-Z]{2})?$")
    investor_type: str = ""
    partner: str = ""
    business: str = ""
    instrument: str = ""
    quarter: int | None = Field(None, ge=1, le=4)
    share: str = Field("", pattern="^(known|unknown|unconverted)?$")
    aid: str = ""
    since: date | None = None
    until: date | None = None
    universe: str = Field("", pattern="^(funding|ma)?$")
    year: int | None = Field(None, ge=1500, le=2200)
    min_investors: int | None = Field(None, ge=0, le=100000)
    min_amount: float | None = Field(None, ge=0)
    min_total: float | None = Field(None, ge=0)
    min_valuation: float | None = Field(None, ge=0)
    max_amount: float | None = Field(None, ge=0)
    ids: str = Field("", max_length=760)
    sort: str = ""
    page: int = Field(1, ge=1, le=1000000)
    limit: int = Field(20, ge=1, le=50)

    @field_validator("until", "since", mode="before")
    @classmethod
    def civil_day(cls, value):
        if value is None or type(value) is date:
            return value
        if not isinstance(value, str) or value != date.fromisoformat(value).isoformat():
            raise ValueError("Expected YYYY-MM-DD")
        return value

    @field_validator("ids")
    @classmethod
    def valid_ids(cls, v):
        if v and (len(v.split(",")) > 5 or not all(SLUG.fullmatch(x) for x in v.split(","))):
            raise ValueError("Maximum five company IDs")
        return v


def start_on(period, now):
    if period.isdigit():
        return date(int(period), 1, 1)
    if period == "MAX":
        return None
    if period == "YTD":
        return now.replace(month=1, day=1)
    year, m = divmod(
        now.year * 12 + now.month - 1 - int(period[:-1]) * (12 if period.endswith("Y") else 1), 12
    )
    return date(year, m + 1, min(now.day, monthrange(year, m + 1)[1]))


def fields(row, lang, sources):
    record = dict(row)
    raw = json.loads(record.pop("info", "{}"))
    if key := raw.get("source_key"):
        source = sources[key]
        raw.update(
            {
                k: source.get(k)
                for k in ("source_name", "source_url", "source_license", "published_at", "retrieved_at")
            }
        )
    if "company_id" in record and "sector" in record:
        for field in ("sector", "sector_en", "province"):
            if field in raw and not (raw.get(field) or "").strip():
                raw.pop(field)
    record.update(raw)
    if value := disclosed_value(record):
        record["transaction_value"] = value
    if record.get("date") and not record.get("announcement_only"):
        record.setdefault("effective_date", record["date"])
    for k in list(record):
        if k.endswith("_en"):
            en = record.pop(k)
            if lang == "en" and en:
                record[k[:-3]] = en
    record["quality"] = record.get("verification_status") or (
        "declared" if record.get("source_license") in {"facts-links", "sec-edgar"} else "verified"
    )
    if record["quality"] == "reported":
        record["quality"] = "declared"
    for k in ("search", "sort_name", "valuation_cad"):
        record.pop(k, None)
    if "symbol" in record:
        record.setdefault("ticker", record["symbol"])
    return record


def ids(keys):
    return ",".join("?" for _ in keys)


class Markets:
    def __init__(self, conn, filters, *, references=None):
        self._references = references
        self.db = conn
        self.db.create_function("fold", 1, norm, deterministic=True)
        self.f = filters
        self.lang = filters.lang
        self.now = today()
        anchor = min(self.now, filters.until) if filters.until else self.now
        self.end = anchor.isoformat()
        data = json.loads(conn.execute("SELECT value FROM meta").fetchone()[0])
        data["index_state"] = pm_index.describe(data, self.now)
        self.sources = data.pop("sources")
        dates = [d for d in (start_on(filters.period, anchor), filters.since) if d]
        self.start = max(dates).isoformat() if dates else data["earliest"]
        self.low = max(dates).isoformat() if dates else "0001-01-01"
        if filters.period.isdigit():
            self.end = min(self.end, filters.period + "-12-31")
        labels = data.pop("sector_en")
        fr = data.pop("sector")
        self.meta = dict(
            data,
            as_of=self.end,
            start=self.start,
            end=self.end,
            period=filters.period,
            funding_filters=True, scope_version=6,
            selection=dict(market=filters.market or "all", universe=filters.universe, status=filters.status),
            sectors=labels if self.lang == "en" else fr,
        )
        self.sector = "NULLIF(TRIM(c.sector),'')"
        if self.lang == "en":
            self.sector = "coalesce(NULLIF(TRIM(c.sector_en),'')," + self.sector + ")"

    def all(self, sql, args=()):
        return [dict(x) for x in self.db.execute(sql, args)]

    def count(self, sql, args=()):
        return self.db.execute(sql, args).fetchone()[0]

    def read(self, row):
        return fields(row, self.lang, self.sources)

    def at_event(self, name):
        """Historical location and classification, falling back to the current filing."""
        assert name in ("province", "city", "sector", "region")
        if name == "sector":
            en = "NULLIF(TRIM(json_extract(e.info,'$.sector_en')),'')," if self.lang == "en" else ""
            return "COALESCE(" + en + "NULLIF(TRIM(json_extract(e.info,'$.sector')),'')," + self.sector + ")"
        return f"COALESCE(NULLIF(json_extract(e.info,'$.{name}'),''),c.{name})"

    def corporate(self, events=False, support=False, entity=True):
        f = self.f
        where, params = [], []

        def add(expr, val):
            where.append(expr)
            params.append(val)

        if events and not support:
            if f.market and f.market != "all":
                add((pm_investors.MARKET if f.market == "canada" else TARGET) + "=?", f.market)
            if f.universe == "funding":
                where.append("e.funding=1")
            elif f.universe == "ma":
                where.append("e.deal=1 AND e.kind IN ('acquisition','merger')")
        for k in ("province", "city", "region", "sector", "subsector"):
            v = getattr(f, k)
            if v:
                label = self.sector if k == "sector" else "c." + k
                if events and k != "subsector":
                    label = self.at_event(k)
                if k == "subsector":
                    label = "json_extract(c.info,'$.subsector" + ("_en" if self.lang == "en" else "") + "')"
                if k in ("city", "region", "subsector"):
                    if k == "city" and not events:
                        add(
                            "c.rowid IN (SELECT rowid FROM lookup WHERE lookup MATCH ?)",
                            " AND ".join('"' + x + '"*' for x in norm(v).split()) or '""',
                        )
                    add("fold(" + label + ") LIKE ?", norm(v) + "%")
                elif k == "province" and events and v == "_":
                    where.append(label + " IS NULL")
                elif k == "sector":
                    if v == "_":
                        where.append("NULLIF(TRIM(" + label + "), '') IS NULL")
                    elif norm(v) in ("ai", "ia", "artificial intelligence", "intelligence artificielle"):
                        add(
                            (self.at_event("sector") if events else self.sector) + "=?",
                            "Artificial intelligence" if self.lang == "en" else "Intelligence artificielle",
                        )
                    else:
                        add(label + "=?", v)
                else:
                    add(label + "=?", v.upper())
        if f.q:
            words = norm(f.q).split()[:9]
            if len(words) == 1 and words[0] in ("ia", "ai"):
                add(
                    (self.at_event("sector") if events else self.sector) + "=?",
                    "Artificial intelligence" if self.lang == "en" else "Intelligence artificielle",
                )
            elif words:
                add(
                    "c.rowid IN (SELECT rowid FROM lookup WHERE lookup MATCH ?)",
                    " AND ".join('"' + word + '"*' for word in words),
                )
            else:
                where.append("0")
        if f.year:
            add("c.incorporation_year=?", f.year)
        for col, name in (
            ("c.amount", "min_total"),
            ("c.valuation_cad", "min_valuation"),
            ("c.investor_count", "min_investors"),
        ):
            if getattr(f, name) is not None:
                add(col + ">=?", getattr(f, name))
        if f.aid in ("yes", "no"):
            # An award may have no disclosed amount or no verified CAD equivalent.
            exists = "EXISTS (SELECT 1 FROM support s WHERE s.company_id=c.id)"
            where.append(exists if f.aid == "yes" else "NOT " + exists)
        if f.radar:
            add("c.radar=?", f.radar)
        if entity and f.investor:
            from app.services.pm_rounds import investor_name
            select = (
                "e.id IN (SELECT p.event_id" if events and not support else "c.id IN (SELECT p.company_id"
            )
            add(
                select + " FROM participants p JOIN investors i ON i.id=p.investor_id WHERE i.id=?)"
                if f.investor.startswith("inv-")
                else select
                + " FROM participants p JOIN investors i ON i.id=p.investor_id WHERE fold(i.name) LIKE ?)",
                f.investor if f.investor.startswith("inv-") else "%" + norm(investor_name(f.investor)) + "%",
            )
        if f.kind:
            add(("e" if events else "c") + ".kind=?", f.kind)
        if f.status:
            add(("e" if events else "c") + ".status=?", f.status)
        requested = (
            f.stage or f.min_amount is not None or f.max_amount is not None or f.since or f.period != "MAX"
        )
        if events or requested:
            inner = []
            if events or f.period != "MAX" or f.since:
                inner.append("e.date BETWEEN ? AND ?")
                params.extend([self.low, self.end])
            for col, op, k in (
                ("e.stage", "=", "stage"),
                ("e.cad", ">=", "min_amount"),
                ("e.cad", "<=", "max_amount"),
            ):
                v = getattr(f, k)
                if v is not None and v != "" and not (support and k == "stage"):
                    inner.append(col + op + "?")
                    params.append(v)
            guard = " AND ".join(inner) or "1"
            where.append(
                guard
                if events
                else "c.id IN (SELECT e.company_id FROM events e WHERE e.funding=1 AND " + guard + ")"
            )
        return (" AND ".join(where) or "1"), params

    def page(self, query, args, order, fetch=None, limit=None):
        n = limit or self.f.limit
        total = self.count("SELECT count(*) " + query, args)
        values = self.all(
            "SELECT " + (fetch or "c.*") + " " + query + " ORDER BY " + order + " LIMIT ? OFFSET ?",
            [*args, n, (self.f.page - 1) * n],
        )
        return {
            "meta": self.meta,
            "items": [self.read(x) for x in values],
            "total": total,
            "page": self.f.page,
            "limit": n,
        }

    def companies(self, view="companies", limit=None):
        f = self.f
        guard, args = self.corporate()
        if view == "radar":
            guard += " AND c.radar IS NOT NULL"
        if view == "compare":
            args = list(dict.fromkeys(f.ids.split(","))) if f.ids else []
            guard = "c.id IN (" + ids(args) + ")" if args else "0"
        order = {
            "name": "c.sort_name",
            "activity": "c.last_activity DESC,c.sort_name",
            "funding": "c.amount DESC",
            "incorporated": "c.incorporation_year DESC,c.incorporated DESC",
        }.get(f.sort, "c.enriched DESC,c.last_activity DESC,c.sort_name")
        out = self.page(
            ("FROM c INDEXED BY cr WHERE " if view == "radar" else "FROM c WHERE ") + guard,
            args,
            order,
            limit=limit,
        )
        for company in out["items"]:
            key = company["id"]
            if view == "radar":
                company["signals"] = self.events_for(key, signals=True)
            if view == "compare":
                company["investors"] = self.partners(key)
        if view == "compare":
            out["items"].sort(key=lambda item: args.index(item["id"]))
        return out

    def agreement_term(self, item):
        """Display a reviewed end date only for the exact edition and award."""
        if item.get("source_key") != "g" or item.get("title"):
            return
        terms = pm_intelligence.BOOK.get("agreement_terms", {})
        row = terms.get("agreements", {}).get(item["id"])
        if not row or self.end < terms["reviewed"]:
            return
        if not (
            item.get("source_license") == terms["license"] == "OGL-Canada-2.0"
            and item.get("source_url") == terms["dataset"]
            and self.sources.get("g", {}).get("license_url") == terms["license_url"]
            and item.get("published_at") == terms["directory_publication"]
            and item.get("company_id") == row["company_id"]
            and item.get("reference") == row["reference"]
            and item.get("date") == row["start"] and isinstance(row["end"], str) and row["start"] <= row["end"]
            and item.get("kind") == row["kind"] and item.get("status") == "committed"
            and item.get("currency") == "CAD" and item.get("amount") == row["amount_cents"] / 100
        ):
            return
        try:
            end = date.fromisoformat(row["end"])
        except (TypeError, ValueError):
            return
        months = ("janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc."
                  if self.lang == "fr" else "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec")
        month = months.split()[end.month - 1]
        item["agreement_end_date"] = row["end"]
        item["agreement_end_reviewed"] = terms["reviewed"]
        item["title"] = (f"Fin prévue de l’accord le {end.day} {month} {end.year} · Versement non confirmé"
                         if self.lang == "fr" else
                         f"Scheduled agreement end on {month} {end.day}, {end.year} · Payment unconfirmed")

    def enrich(self, items, *, support=False):
        # Participant IDs belong to the events table, never the support table.
        if support:
            for item in items:
                self.agreement_term(item)
                item["participants"] = []
            return items
        if items:
            by_id = {x["id"]: x for x in items}
            for x in items:
                x["participants"] = []
            for row in self.all(
                "SELECT p.event_id,i.id,i.name,p.amount,p.currency,p.cad FROM participants p "
                "JOIN investors i ON i.id=p.investor_id WHERE p.event_id IN ("
                + ids(items)
                + ") ORDER BY i.name",
                list(by_id),
            ):
                event = by_id[row.pop("event_id")]
                row.update(event.get("stake_fx", {}).get(row["name"], {}))
                if value := event.get("uncertain_stakes", {}).get(row["name"]):
                    row["unresolved_dollars"] = value
                event["participants"].append(row)
        return items

    def events_for(self, cid, signals=False, aid=False, inv=False):
        target = (
            "e.company_id=?" if not inv else "e.id IN (SELECT event_id FROM participants WHERE investor_id=?)"
        )
        if signals:
            target += " AND (e.kind LIKE 'ipo_%' OR e.kind='leadership' OR (e.funding=1 AND e.cad>=10000000))"
        return self.enrich(
            [
                self.read(r)
                for r in self.all(
                    "SELECT "
                    + self.event_fields()
                    + " FROM "
                    + ("support" if aid else "events")
                    + " e JOIN c ON c.id=e.company_id WHERE "
                    + target
                    + " ORDER BY e.date DESC LIMIT 100",
                    [cid],
                )
            ],
            support=aid,
        )

    def event_fields(self):
        return ("e.*,c.name company," + self.at_event("province") + " province,"
                + self.at_event("sector") + " sector")

    def partners(self, key):
        return [
            self.read(i)
            for i in self.all(
                "SELECT DISTINCT i.* FROM participants p JOIN investors i ON i.id=p.investor_id "
                "WHERE p.company_id=? ORDER BY name",
                [key],
            )
        ]

    def company(self, key):
        record = self.all(
            "SELECT * FROM c WHERE id=COALESCE((SELECT id FROM alias WHERE external_id=?),?)", [key, key]
        )
        if not record:
            return None
        from app.services.pm_intelligence import detail

        item = self.read(record[0])
        industry = detail(self, item, record[0].get("sector_en"))
        key = item["id"]
        similar = []
        if record[0].get("sector") not in (None, "Autre", "Other"):
            similar = [
                self.read(c)
                for c in self.all(
                    "SELECT * FROM c WHERE sector=? AND id<>? "
                    "ORDER BY province=? DESC, last_activity DESC LIMIT 6",
                    [record[0]["sector"], key, item.get("province")],
                )
            ]
        return dict(
            meta=self.meta,
            company=item,
            industry=industry,
            events=self.events_for(key),
            support=self.events_for(key, aid=True),
            investors=self.partners(key),
            similar=similar,
        )

    def investor(self, key):
        return pm_investors.profile(self, key)

    def investors(self, limit=None, scope=None):
        period, args = pm_investors.dates(self)
        conditions, extra = pm_investors.criteria(self, directory=True)
        where = "1" + period + conditions
        args += extra
        if scope:
            where, args = scope
        n = limit or self.f.limit
        start = 0 if limit else (self.f.page - 1) * n
        total = self.count(
            "SELECT COUNT(DISTINCT p.investor_id) FROM investors i JOIN participants p ON p.investor_id=i.id "
            "JOIN events e ON e.id=p.event_id JOIN c ON c.id=e.company_id WHERE " + where, args)
        rows = self.all(
            "SELECT i.*,COUNT(DISTINCT p.event_id) count,SUM(p.cad) amount, COUNT(p.amount) known, "
            "COUNT(p.cad) converted,COUNT(DISTINCT p.company_id) beneficiaries,MIN(e.date) first, MAX(e.date) last, "
            "MAX(json_extract(e.info,'$.retrieved_at')) verified, GROUP_CONCAT(DISTINCT "
            + self.at_event("sector")
            + ") sectors, GROUP_CONCAT(DISTINCT "
            + self.at_event("province")
            + ") regions FROM investors i "
            "JOIN participants p ON p.investor_id=i.id JOIN events e ON e.id=p.event_id JOIN c ON c.id=e.company_id "
            "WHERE "
            + where
            + " GROUP BY i.id ORDER BY "
            + ("i.name" if self.f.sort == "name" else "count DESC,i.name") + ",i.id LIMIT ? OFFSET ?",
            [*args,n,start],
        )
        out = []
        for r in rows:
            for k in ("regions", "sectors"):
                r[k] = r[k].split(",") if r[k] else []
            out.append(self.read(r))
        result = dict(meta=self.meta, items=out, page=self.f.page, total=total, limit=n)
        if not scope:
            result.update(pm_investors.directory_meta(self, where, args))
        if (not scope and not start
                and not any((self.f.market, self.f.origin, self.f.country, self.f.partner, self.f.share,
                             self.f.investor_type, self.f.instrument, self.f.stage, self.f.quarter, self.f.asset, self.f.business))
                and self.meta.get("ingestion", {}).get("fiscal_entries")
                and not any((self.f.province, self.f.city, self.f.sector, self.f.since))
                and self.f.period == "MAX"
                and (not self.f.q or norm(self.f.q) in ("invest nova scotia", "nova scotia", "nova scotia first fund", "nsff", "innovacorp"))):
            result["fiscal"] = json.loads(self.db.execute("SELECT payload FROM fiscal").fetchone()[0])
        return result

    def rollup(self, base, args, group):
        return self.all(
            "SELECT "
            + group
            + " name,SUM(e.cad) amount,COUNT(*) count "
            + base
            + " GROUP BY 1 ORDER BY amount DESC,name",
            args,
        )

    def time_series(self, base, args):
        return self.all(
            "SELECT substr(e.date,1,7) date,SUM(e.cad) amount,COUNT(*) count "
            + base
            + " GROUP BY 1 ORDER BY 1",
            args,
        )

    def projection(self, view):
        aid = view == "support"
        if aid and self.low == "0001-01-01":
            self.meta["start"] = self.count("SELECT MIN(date) FROM support")
        guard, args = self.corporate(events=True, support=aid)
        base = "FROM " + ("support" if aid else "events") + " e JOIN c ON c.id=e.company_id WHERE " + guard
        flow = base + " AND e.funding=1"
        if view == "overview":
            other = Markets(self.db, self.f.model_copy(update={"market": ""}))
            across, values = other.corporate(events=True)
            bridge = "FROM events e JOIN c ON c.id=e.company_id WHERE " + across + " AND e.funding=1"
            missing = ("CASE WHEN json_extract(e.info,'$.unresolved_dollars') IS NOT NULL OR "
                       "json_extract(e.info,'$.unresolved_currency') THEN 'currency' "
                       "WHEN e.amount IS NOT NULL THEN 'fx' ELSE 'missing' END")
            amounts = [r[0] for r in self.db.execute("SELECT e.cad " + flow + " AND e.cad IS NOT NULL", args)]
            count = self.count("SELECT COUNT(*) " + flow, args)
            top = self.all(
                "SELECT "
                + self.event_fields()
                + " "
                + flow
                + " AND e.cad IS NOT NULL ORDER BY e.cad DESC,e.id LIMIT 10",
                args,
            )
            return dict(
                meta=self.meta,
                count=count,
                amount=sum(amounts) if amounts else None,
                priced=len(amounts),
                median=median(amounts) if amounts else None,
                average=sum(amounts) / len(amounts) if amounts else None,
                top=self.enrich([self.read(x) for x in top]),
                references=json.loads(self._references or pm_reference.visible()),
                bridge=self.rollup(bridge, values, TARGET),
                funding_gaps=self.rollup(flow + " AND e.cad IS NULL", args, missing),
                excluded=self.rollup(base + " AND e.funding=0 AND e.deal=1", args,
                    "CASE WHEN json_extract(e.info,'$.secondary_included') THEN 'secondary' ELSE e.kind END"),
                funding_status=self.all(
                    "SELECT e.status name,COUNT(*) count,COUNT(e.cad) priced,SUM(e.cad) amount "
                    + flow + " GROUP BY e.status ORDER BY count DESC,e.status", args,
                ),
                funding_market=self.rollup(flow, args, pm_investors.MARKET),
                combinations=self.all(
                    "SELECT e.kind name,COUNT(*) count " + base
                    + " AND e.deal=1 AND e.kind IN ('acquisition','merger') GROUP BY e.kind ORDER BY e.kind",
                    args,
                ),
                investors=self.investors(10, scope=(guard + " AND e.funding=1", args))["items"],
                sectors=self.rollup(flow, args, self.at_event("sector")),
                regions=self.rollup(flow, args, self.at_event("province")),
                history=self.time_series(flow, args),
            )
        if view == "network":
            rows = self.all(
                "SELECT i.id source,c.id target,i.name investor,c.name company,count(*) count "
                + base.replace(
                    " WHERE ",
                    " JOIN participants p ON p.event_id=e.id JOIN investors i ON i.id=p.investor_id WHERE ",
                    1,
                )
                + " GROUP BY i.id,c.id ORDER BY count DESC,i.name LIMIT 120",
                args,
            )
            nodes = {}
            for r in rows:
                for kind, col in (("company", "target"), ("investor", "source")):
                    nodes[r[col]] = dict(id=r[col], name=r.pop(kind), kind=kind)
            return {"meta": self.meta, "nodes": list(nodes.values()), "edges": rows}
        if view == "map":
            registered = {
                r["province"]: r
                for r in self.all(
                    """SELECT r.province, r.companies,
                a.created,a.dissolved FROM regions r LEFT JOIN
                (SELECT province, SUM(CASE WHEN closed=0 AND date BETWEEN ? AND ? THEN n END) created,
                SUM(CASE WHEN closed=1 AND date BETWEEN ? AND ? THEN n END) dissolved
                FROM transitions GROUP BY province) a ON r.province=a.province""",
                    [self.low, self.end, self.low, self.end],
                )
            }
            portions = {row["name"]: row for row in self.rollup(flow, args, self.at_event("province"))}
            regions = []
            from app.services.pm_index import REGIONS

            for code in sorted(REGIONS):
                rec = portions.get(code, {"name": code, "count": 0, "amount": None})
                local = (
                    flow.replace("events e JOIN c", "events e CROSS JOIN c")
                    + " AND "
                    + self.at_event("province")
                    + "=?"
                )
                rec.update(registered.get(code, {}))
                rec["sectors"] = self.rollup(local, args + [code], self.at_event("sector"))
                rec["municipalities"] = self.all(
                    "SELECT "
                    + self.at_event("city")
                    + " name,"
                    + self.at_event("region")
                    + " region,COUNT(*) count,SUM(e.cad) amount "
                    + local
                    + " AND "
                    + self.at_event("city")
                    + " IS NOT NULL GROUP BY 1,2 ORDER BY amount DESC LIMIT 50",
                    args + [code],
                )
                regions.append(rec)
            from app.services.pm_intelligence import inventory
            return dict(meta=self.meta, regions=regions, unlocated=portions.get(None),
                        inventory=inventory(self.lang, self.f.project_region or self.f.province or 'Multi'))
        if view == "deals":
            base += " AND e.deal=1"
        order = "e.cad DESC,e.id" if self.f.sort == "amount" else "e.date DESC,e.id"
        if aid and not any(
            (
                self.f.city,
                self.f.region,
                self.f.sector,
                self.f.subsector,
                self.f.q,
                self.f.year,
                self.f.investor,
                self.f.aid,
                self.f.radar,
                self.f.min_total is not None,
                self.f.min_valuation is not None,
                self.f.min_investors is not None,
            )
        ):
            # Page only the awards. Resolve company names after limiting the rows,
            # keeping six-digit award sets out of random-access company joins.
            guard = guard.replace(self.at_event("province"), "json_extract(e.info,'$.province')")
            subset = "FROM support e WHERE " + guard
            by_size = "FROM support e INDEXED BY su3 WHERE " + guard
            full = guard == "e.date BETWEEN ? AND ?" and self.low == "0001-01-01"
            total = self.meta["support"] if full else self.count("SELECT COUNT(*) " + subset, args)
            rows = self.all(
                "SELECT "
                + self.event_fields()
                + " FROM (SELECT * "
                + subset
                + " ORDER BY "
                + order
                + " LIMIT ? OFFSET ?) e JOIN c ON c.id=e.company_id ORDER BY "
                + order,
                [*args, self.f.limit, (self.f.page - 1) * self.f.limit],
            )
            out = dict(
                meta=self.meta,
                items=[self.read(x) for x in rows],
                total=total,
                page=self.f.page,
                limit=self.f.limit,
            )
            for item in out["items"]:
                self.agreement_term(item)
            if full:
                ranked = self.all(
                    "SELECT id,aid amount,(SELECT count(*) FROM support e WHERE e.company_id=c.id) count "
                    "FROM c WHERE aid IS NOT NULL ORDER BY aid DESC LIMIT 10"
                )
            else:
                ranked = self.all(
                    "SELECT company_id id,SUM(cad) amount,count(*) count "
                    + subset
                    + " GROUP BY company_id ORDER BY amount DESC LIMIT 10",
                    args,
                )
            for record in ranked:
                record["name"] = self.count("SELECT name FROM c WHERE id=?", [record["id"]])
            out["ranking"] = ranked
            out["projects"] = self.all(
                "SELECT company_id id,coalesce(json_extract(info,'$.program"
                + ("_en" if self.lang == "en" else "")
                + "'),json_extract(info,'$.program')) name,cad amount,1 count "
                + by_size
                + " ORDER BY e.cad DESC,e.id LIMIT 10",
                args,
            )

            return out
        out = self.page(base, args, order, self.event_fields())
        self.enrich(out["items"], support=aid)
        if aid:
            out["ranking"] = self.all(
                "SELECT c.id,c.name,sum(e.cad) amount,count(*) count "
                + base
                + " GROUP BY c.id ORDER BY amount DESC LIMIT 10",
                args,
            )
            out["projects"] = self.all(
                "SELECT c.id,coalesce(json_extract(e.info,'$.program"
                + ("_en" if self.lang == "en" else "")
                + "'),c.name) name,e.cad amount,1 count "
                + base
                + " ORDER BY e.cad DESC,e.id LIMIT 10",
                args,
            )
        else:
            out["history"] = self.time_series(flow, args)
        if view == "news":
            out["digest"] = []
            for period, days in (("day", 1), ("week", 7), ("month", 30)):
                extra = flow + " AND e.date>=?"
                par = args + [(self.now - timedelta(days=days - 1)).isoformat()]
                sectors = self.rollup(extra, par, self.at_event("sector"))
                agg = self.all("SELECT COUNT(*) count, SUM(e.cad) amount " + extra, par)[0]
                out["digest"].append(
                    {"period": period, "sector": sectors[0]["name"] if sectors else None, **agg}
                )
        return out

    def execute(self, view, key=None):
        if key:
            return self.company(key) if view == "companies" else self.investor(key)
        if view in {"companies", "radar", "compare"}:
            return self.companies(view)
        if view == "investors":
            return self.investors()
        if view == "method":
            return dict(meta=self.meta, **methodology(self.lang, self.sources))
        if view in {"deals", "news", "network", "map", "overview", "support"}:
            return self.projection(view)
        return None
