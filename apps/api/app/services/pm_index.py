"""Read-only public market index. Built off the request path and atomically published."""

from __future__ import annotations

from app.services import pm_intelligence as intelligence

import bisect
import hashlib
import itertools
import json
import math
import os
import re
import sqlite3
import sys
import tempfile
import threading
import unicodedata
from contextlib import closing
from datetime import date, datetime, timedelta, UTC
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from zoneinfo import ZoneInfo

DATA = Path(__file__).resolve().parents[1] / "data"
TORONTO = ZoneInfo("America/Toronto")


def _workspace():
    """Reuse only our own crash remnants on the same Render revision.

    The open directory descriptor holds a Linux flock until process exit.
    Another live worker owns a different slot, even during rolling restarts.
    """
    service = os.getenv("RENDER_SERVICE_ID")
    revision = os.getenv("RENDER_GIT_COMMIT")
    if service and revision and sys.platform == "linux":
        import fcntl

        key = hashlib.sha256(f"{service}:{revision}".encode()).hexdigest()[:24]
        for slot in itertools.count():
            root = Path(tempfile.gettempdir()) / f"anatole-public-pm-{key}-{slot}"
            root.mkdir(mode=0o700, exist_ok=True)
            fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                info = os.fstat(fd)
                if info.st_uid != os.geteuid() or info.st_mode & 0o077:
                    raise PermissionError("Unsafe private market workspace")
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                os.close(fd)
                continue
            except BaseException:
                os.close(fd)
                raise
            return root, fd
    files = tempfile.TemporaryDirectory(prefix="anatole-public-pm-", ignore_cleanup_errors=True)
    return Path(files.name), files


ROOT, _lease = _workspace()
INDEX = ROOT / "markets.sqlite"
_pending = INDEX.exists()
BUILD = threading.Lock()
# Process-local acknowledgement of a checked checkpoint. A scratch lease or a
# valid SQLite file alone cannot attest to the freshness of its inputs.
verified = None
blocked = None
generation = 0


def acknowledge(manifest, *, review=None):
    global verified, generation, blocked
    verified = manifest
    blocked = review
    generation += 1


def describe(meta, day):
    manifest = meta.pop("manifest", None)
    if meta.get("initializing"):
        return "initializing"
    if (meta.get("initializing") is False and verified and manifest == verified
            and verified["day"] == day.isoformat()):
        return "complete"
    if blocked:
        meta["index_blocked"] = blocked
    return "stale"


FINANCING = {"equity", "debt", "pe", "growth", "mixed"}
HISTORICAL = {"fund", "succession", "investment", "infrastructure", "hybrid", "follow", "guarantee", "property"}
DEALS = FINANCING | HISTORICAL | {"production", "merger", "acquisition"}
REGIONS = set("AB BC MB NB NL NS NT NU ON PE QC SK YT".split())
SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,149}")
STOP = re.compile(r"[^a-z0-9]+")
_ASCII = str.maketrans({ord(a): b for a, b in zip("éèêëçàâäîïôöùûüÿ", "eeeecaaaiioouuuy")})


_ASCII.update(str.maketrans("’‐‑–—", "     "))


def norm(text):
    x = str(text or "").lower()
    if not x.isascii():
        x = unicodedata.normalize("NFKD", x.translate(_ASCII)).encode("ascii", "ignore").decode()
    return STOP.sub(" ", x).strip()


def slug(name):
    return "inv-" + norm(name).replace(" ", "-")[:92] + "-" + hashlib.sha256(name.encode()).hexdigest()[:6]


def iso_now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def today():
    return datetime.now(TORONTO).date()


def valid_day(value):
    if not value:
        return None
    return date.fromisoformat(value).isoformat()


def money(n):
    if n is None:
        return None
    if isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) or not 0 < n < 1e15:
        raise ValueError("Invalid reported amount")
    return n


CROSS_RATES = json.loads((DATA / "pm_cross_fx.json").read_text("utf8"))["rates"]


class FX:
    def __init__(self, rates):
        self.rates = rates
        self.days = sorted(rates)

    def cad(self, value, currency, stamp):
        if value is None or currency == "CAD":
            return value, None, None
        rates = self.rates if currency == "USD" else CROSS_RATES.get(currency, {})
        days = self.days if currency == "USD" else sorted(rates)
        i = bisect.bisect_right(days, stamp) - 1
        if i < 0:
            return None, None, None
        key = days[i]
        if (date.fromisoformat(stamp) - date.fromisoformat(key)).days > 5:
            return None, None, None
        rate = rates[key]
        if not 0.1 < rate < 10:
            raise ValueError("Invalid FX")
        return (
            float(
                (Decimal(str(value)) * Decimal(str(rate))).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
            ),
            key,
            rate,
        )


SCHEMA = """
CREATE TABLE c (
 id TEXT PRIMARY KEY, name TEXT, province TEXT, city TEXT, region TEXT, sector TEXT, sector_en TEXT,
 kind TEXT, status TEXT, incorporated TEXT, incorporation_year INT, status_date TEXT, sort_name TEXT,
 search TEXT, info TEXT, amount REAL, aid REAL, valuation_cad REAL, investor_count INT DEFAULT 0,
 last_activity TEXT, radar TEXT, enriched INTEGER DEFAULT 0
);
CREATE TABLE alias (external_id TEXT PRIMARY KEY, id TEXT);
CREATE TABLE events(
 id TEXT PRIMARY KEY, company_id TEXT, date TEXT, kind TEXT, stage TEXT, status TEXT, amount REAL,
 currency TEXT, cad REAL, funding INTEGER, deal INTEGER, info TEXT);
CREATE TABLE support (
 id TEXT PRIMARY KEY, company_id TEXT, date TEXT, kind TEXT, status TEXT, amount REAL, currency TEXT, cad REAL, info TEXT);
CREATE TABLE investors(id TEXT PRIMARY KEY,name TEXT,info TEXT);
CREATE TABLE participants(event_id TEXT, company_id TEXT, investor_id TEXT, amount REAL,currency TEXT,cad REAL,
 PRIMARY KEY (event_id,investor_id));
CREATE TABLE meta (value TEXT);
"""
INDEXES = """
CREATE INDEX ci ON c(sort_name);
CREATE INDEX cp ON c(province);

CREATE INDEX cst ON c(sector);
CREATE INDEX ck ON c(kind);
CREATE INDEX cd ON c(incorporation_year DESC,incorporated DESC);
CREATE INDEX cr ON c(radar) WHERE radar IS NOT NULL;
CREATE INDEX cf ON c(amount DESC) WHERE amount IS NOT NULL;
CREATE INDEX ev1 ON events(company_id,date);
CREATE INDEX ev2 ON events(date,kind);
CREATE INDEX seller ON events(json_extract(info,'$.seller_id')) WHERE json_extract(info,'$.seller_id') IS NOT NULL;
CREATE INDEX su1 ON support(company_id,date);
CREATE INDEX su2 ON support(date DESC,id);
CREATE INDEX su3 ON support(cad DESC,id);
CREATE INDEX sr1 ON support(json_extract(info,'$.province'),date DESC,id,cad,company_id);
CREATE TABLE regions AS SELECT province, count(*) companies FROM c WHERE province IS NOT NULL GROUP BY province;
CREATE TABLE transitions AS SELECT province,incorporated date,0 closed,COUNT(*) n FROM c
 WHERE incorporation_year IS NOT NULL AND incorporated IS NOT NULL GROUP BY province,incorporated
 UNION ALL SELECT province,status_date,1,COUNT(*) FROM c
 WHERE status='dissolved' AND status_date IS NOT NULL GROUP BY province,status_date;
CREATE INDEX multiple_sellers ON events(id) WHERE json_extract(info,'$.exit_ids') IS NOT NULL;
CREATE INDEX pinv ON participants(investor_id,company_id);
CREATE INDEX pc ON participants(company_id);
CREATE VIRTUAL TABLE lookup USING fts5(search,content='c',content_rowid='rowid',tokenize='unicode61 remove_diacritics 2');
INSERT INTO lookup(lookup) VALUES('rebuild');
"""


_ENCODER = json.JSONEncoder(ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def encode(v):
    return _ENCODER.encode(v)


def origin(row):
    if not (
        SLUG.fullmatch(row["id"])
        and row.get("source_name")
        and row.get("source_license")
        and row.get("source_url", "").startswith("https://")
        and row.get("retrieved_at")
    ):
        raise ValueError("Missing source or invalid identifier")
    if row.get("published_at"):
        valid_day(row["published_at"][:10])


def compact(row):
    if row.get("source_key"):
        for key in _SOURCE:
            row.pop(key, None)
        for key in list(row):
            if row[key] in (None, "", []):
                row.pop(key)


_COLUMNS = ("id", "name", "province", "city", "region", "sector", "sector_en", "kind", "status")
_DIRECT = frozenset((*_COLUMNS, "incorporated", "incorporation_year", "status_date"))
_SOURCE = frozenset(("source_name", "source_url", "source_license", "retrieved_at", "published_at",
                     "license_url", "effective_date"))
_COMPACT = _DIRECT | _SOURCE


def company_values(r, fx, sort_name=None):
    origin(r)
    if r.get("kind", "unknown") not in ("unknown", "cooperative", "nonprofit", "private", "listed"):
        raise ValueError("Invalid company type")
    if not r["name"].strip() or r.get("province") and r["province"] not in REGIONS:
        raise ValueError("Invalid jurisdiction")
    day = valid_day(r.get("incorporated"))
    year = r.get("incorporation_year") or (
        int(day[:4]) if day and r.get("date_basis") != "anniversary" else None
    )
    val = money(r.get("valuation"))
    value = fx.cad(val, r.get("valuation_currency"), valid_day(r.get("valuation_date")))[0] if val else None
    terms = [
        r["name"],
        *(r.get("aliases") or []),
        r.get("city"),
        r.get("province"),
        r.get("region"),
        r.get("sector"),
        r.get("sector_en"),
        r.get("subsector"),
        r.get("subsector_en"),
        r.get("registry_number"),
        r.get("symbol"),
        r.get("ticker"),
        r.get("secondary"),
    ]
    # Keep insertion order and all non-column metadata, including new fields.
    info = ({k: v for k, v in r.items() if k not in _COMPACT and v not in (None, "", [])}
            if r.get("source_key") else {k: v for k, v in r.items() if k not in _DIRECT})
    return (
        *map(r.get, _COLUMNS),
        day,
        year,
        valid_day(r.get("status_date")),
        norm(r["name"]) if sort_name is None else sort_name,
        " ".join(str(x) for x in terms if x),
        encode(info),
        value,
    )


def add_events(conn, rows, fx, references):
    canonical = {}

    def lookup(external):
        if external not in canonical:
            match = conn.execute("SELECT id FROM alias WHERE external_id=?", (external,)).fetchone()
            canonical[external] = match[0] if match else external
        return canonical[external]

    seen, curated = set(), {}
    for item in rows:
        r = dict(item)
        origin(r)
        cid = lookup(r["company_id"])
        day = valid_day(r["date"])
        if not day or not conn.execute("SELECT 1 FROM c WHERE id=?", (cid,)).fetchone():
            raise ValueError("Missing company or event date")
        price, currency, kind = money(r.get("amount")), r.get("currency"), r["kind"]
        if price and not re.fullmatch("[A-Z]{3}", currency or ""):
            raise ValueError("Missing currency")
        status = r["status"]
        if status not in ("announced", "closed", "sold", "cancelled", "unconfirmed", "committed"):
            raise ValueError("Bad transaction status")
        cad, fx_day, rate = fx.cad(price, currency, day)
        # A primary source may have more than one notice. Never double count a
        # notice, amendment or regulatory sale with a matching issuer round.
        fingerprint = (cid, r["round_id"]) if r.get("round_id") else (
            cid, kind, day, currency, price, r.get("stage"), r.get("target")
        )
        if (price and fingerprint in seen) or r["id"] in seen:
            continue
        seen.update([fingerprint, r["id"]])
        if kind in FINANCING and not r.get("round_id") and not r.get("placement"):
            if r.get("source_license") == "sec-edgar":
                if any(
                    abs((date.fromisoformat(day) - d).days) <= 120 and k == kind
                    for d, k in curated.get(cid, ())
                ):
                    continue
            else:
                curated.setdefault(cid, []).append((date.fromisoformat(day), kind))
        if fx_day:
            r.update(fx_date=fx_day, fx_rate=rate)
        participants = r.pop("participants", [])
        # A disclosed stake may have no corresponding round amount (or rate).
        for part in participants:
            if isinstance(part, dict) and part.get("amount") and part.get("currency") != "CAD":
                _, value_date, value_rate = fx.cad(part["amount"], part.get("currency"), day)
                if value_date:
                    r.setdefault("stake_fx", {})[part["name"]] = dict(fx_date=value_date, fx_rate=value_rate)
        ok = status not in ("cancelled", "unconfirmed")
        keys = ("id", "company_id", "date", "kind", "stage", "status", "amount", "currency")
        r["company_id"] = cid
        conn.execute(
            "INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                *(r.pop(k, None) for k in keys),
                cad,
                int(ok and kind in FINANCING),
                int(ok and kind in DEALS),
                encode(r),
            ),
        )
        if not ok:
            continue
        attach_participants(conn, item, cid, day, participants, fx)


def investor_metadata():
    families = json.loads((DATA / "pm_families.json").read_text(encoding="utf8"))
    origins = json.loads((DATA / "pm_origins.json").read_text(encoding="utf8"))
    # Family membership never supplies an undocumented domicile.
    return {name: {"origin": origins.get(name), "family": families.get(name) or origins.get(name, {}).get("family")}
            for name in families.keys() | origins.keys()}


INVESTOR_METADATA = investor_metadata()


def attach_participants(conn, item, cid, day, participants, fx):
    for x in participants:
        name = x["name"] if isinstance(x, dict) else x
        specific = money(x.get("amount")) if isinstance(x, dict) else None
        denom = x.get("currency") if specific else None
        if not name or (specific and not denom):
            raise ValueError("Incomplete participant")
        info = {
            k: item.get(k)
            for k in ("source_name", "source_url", "source_license", "retrieved_at", "published_at")
        }
        info.update(INVESTOR_METADATA.get(name, {}))
        conn.execute("INSERT OR IGNORE INTO investors VALUES(?,?,?)", (slug(name), name, encode(info)))
        conn.execute(
            "INSERT OR IGNORE INTO participants VALUES(?,?,?,?,?,?)",
            (item["id"], cid, slug(name), specific, denom, fx.cad(specific, denom, day)[0]),
        )


def audit(db):
    """Reconcile linked operations without scanning the entire corporate registry."""
    broken = db.execute("""
        SELECT 1 FROM participants p LEFT JOIN investors i ON i.id=p.investor_id
        LEFT JOIN events e ON e.id=p.event_id LEFT JOIN c ON c.id=p.company_id
        WHERE c.id IS NULL OR i.id IS NULL OR e.id IS NULL OR e.company_id!=p.company_id
        OR e.deal!=1 OR (p.amount IS NOT NULL AND (p.amount<=0 OR p.currency IS NULL)) LIMIT 1
    """).fetchone()
    excessive = db.execute("""
        SELECT 1 FROM participants p JOIN events e ON e.id=p.event_id
        GROUP BY p.event_id HAVING sum(p.cad)>max(e.cad)+0.01 LIMIT 1
    """).fetchone()
    if broken or excessive:
        raise ValueError("Inconsistent investment ledger")
    result = db.execute("""
        SELECT count(DISTINCT p.event_id),count(*),count(p.amount),count(DISTINCT p.company_id),
               count(DISTINCT p.investor_id),count(p.cad)
        FROM participants p JOIN events e ON e.id=p.event_id WHERE e.kind!='production'
    """).fetchone()
    return dict(zip(("linked", "participations", "priced", "beneficiaries", "investors", "converted"), result))


def load_index(conn, companies, events, support, rates, sources, production=None, manifest=None):
    fx = FX(rates)
    conn.executescript(SCHEMA)
    def rows():
        # Keep the priority map only during directory insertion. Only join
        # approved, unique (legal name or confirmed alias, jurisdiction) keys.
        # A collision within a registry retains its own legal identifier.
        keys = {}
        for item in intelligence.companies(companies):
            folded = norm(item["name"])
            province = item.get("province")
            priority = item.get("editorial") or item["id"].startswith("sec-")
            if priority or item.get("aliases"):
                codes = {(province, folded)}
                codes.update((province, norm(x)) for x in item.get("aliases") or () if x)
                matches = {keys[k] for k in codes if keys.get(k)}
                match = next(iter(matches)) if len(matches) == 1 else None
            else:
                # A single legal name cannot produce a multi-alias collision.
                match = keys.get((province, folded))
            if match:
                existing, lic = match
                if lic != item["source_license"] and (priority or item.get("province")):
                    conn.execute("INSERT OR IGNORE INTO alias VALUES(?,?)", (item["id"], existing))
                    continue
            if priority:
                for k in codes:
                    keys[k] = (item["id"], item["source_license"]) if k not in keys else None
            yield company_values(item, fx, folded)

    conn.executemany(
        "INSERT INTO c(id,name,province,city,region,sector,sector_en,kind,status,incorporated,"
        "incorporation_year,status_date,sort_name,search,info,valuation_cad) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        rows(),
    )
    add_events(conn, events, fx, sources)

    def subsidies():
        for item in support:
            r = dict(item)
            origin(r)
            day = valid_day(r.get("date"))
            price = money(r.get("amount"))
            if not day or not price or r.get("currency") != "CAD":
                raise ValueError("Invalid contribution")
            compact(r)
            yield (
                *(
                    r.pop(k, None)
                    for k in ("id", "company_id", "date", "kind", "status", "amount", "currency")
                ),
                price,
                encode(r),
            )

    conn.executemany(
        "INSERT INTO support VALUES(?1,COALESCE((SELECT id FROM alias WHERE external_id=?2),?2),?3,?4,?5,?6,?7,?8,?9)",
        subsidies(),
    )
    if production:
        from app.services.pm_rounds import populate
        from app.services import pm_nsff
        ingestion = populate(conn, fx, production, sources)
        from app.services import pm_history
        ingestion["historical"] = pm_history.publish(conn, fx)
        # Search reviewed trade names on the linked legal issuer without
        # coalescing two different entities solely because a name matches.
        conn.execute("""UPDATE c SET search=c.search||' '||a.names FROM
            (SELECT company_id,group_concat(DISTINCT json_extract(info,'$.announced_name')) names
             FROM events WHERE id LIKE 'pmh-%' AND json_extract(info,'$.announced_name') IS NOT NULL
             GROUP BY company_id) a WHERE a.company_id=c.id""")
        portfolio = pm_nsff.portfolio(pm_nsff.snapshot(production))
        conn.execute("CREATE TABLE fiscal (payload TEXT NOT NULL)")
        conn.execute("INSERT INTO fiscal VALUES(?)", (encode(portfolio),))
        ingestion["fiscal_entries"] = sum(len(y["items"]) for y in portfolio["years"])
    conn.executescript(INDEXES)
    if conn.execute(
        "SELECT 1 FROM support s LEFT JOIN c ON c.id=s.company_id WHERE c.id IS NULL LIMIT 1"
    ).fetchone():
        raise ValueError("Beneficiary missing")
    conn.execute("""UPDATE c SET enriched=1,aid=a.total,last_activity=a.latest FROM
      (SELECT company_id, SUM(cad) total, MAX(date) latest FROM support GROUP BY company_id) a
      WHERE c.id=a.company_id""")
    conn.execute(
        """UPDATE c SET enriched=1,amount=e.raised,last_activity=MAX(COALESCE(c.last_activity,''),e.latest),
        investor_count=(SELECT COUNT(DISTINCT investor_id) FROM participants p WHERE p.company_id=c.id),
        radar=CASE WHEN e.completed=1 THEN 'completed' WHEN c.kind IN ('listed','cooperative','nonprofit')
          OR json_extract(c.info,'$.exchange')='OTC' THEN NULL
          WHEN e.confirmed=1 THEN 'confirmed' WHEN e.filed=1 THEN 'filed'
          WHEN e.preparation=1 THEN 'preparation' WHEN c.kind='private' AND e.big=1 AND e.latest>=? THEN 'signals'
          WHEN c.kind='private' THEN 'watch' END
      FROM (SELECT company_id,SUM(CASE WHEN funding=1 THEN cad END) raised, MAX(date) latest,
      MAX(kind='ipo_completed') completed,MAX(kind='ipo_confirmed') confirmed,MAX(kind='ipo_filing') filed,
      MAX(kind='ipo_statement') preparation,MAX(funding=1 AND cad>=10000000 AND date>=?) big
      FROM events WHERE status NOT IN ('cancelled','unconfirmed') GROUP BY company_id) e
      WHERE c.id=e.company_id""",
        ((today() - timedelta(days=730)).isoformat(),) * 2,
    )
    conn.execute("CREATE INDEX ca ON c(last_activity DESC,sort_name)")
    conn.execute("CREATE INDEX c_support ON c(aid DESC) WHERE aid IS NOT NULL")
    conn.execute("CREATE INDEX c_enrich ON c(enriched DESC,last_activity DESC,sort_name)")
    conn.executemany("UPDATE c SET enriched=1 WHERE id=? AND json_extract(info,'$.reviewed') IS NOT NULL",
                     [(key,) for key in intelligence.BOOK["profiles"]])
    counts = {
        k: conn.execute("SELECT count(*) FROM " + v).fetchone()[0]
        for k, v in {
            "companies": "c",
            "private": "c WHERE kind='private'",
            "enriched": "c WHERE enriched=1",
            "investors": "investors",
            "deals": "events WHERE deal=1",
            "support": "support",
            "radar": "c WHERE radar IS NOT NULL AND radar!='completed'",
        }.items()
    }
    if production:
        counts["ingestion"] = ingestion
        counts["non_production"] = audit(conn)
    counts["earliest"] = conn.execute("SELECT MIN(date) FROM events WHERE deal=1").fetchone()[0]
    counts["regions"] = [
        r[0] for r in conn.execute("SELECT DISTINCT province FROM c WHERE province IS NOT NULL ORDER BY 1")
    ]
    counts["stages"] = [
        r[0] for r in conn.execute("SELECT DISTINCT stage FROM events WHERE stage IS NOT NULL ORDER BY 1")
    ]
    counts["updated_at"] = iso_now()
    counts["initializing"] = not bool(sources)
    for key in ("sector", "sector_en"):
        counts[key] = [
            x[0]
            for x in conn.execute(
                "SELECT DISTINCT " + key + " FROM c WHERE " + key + " IS NOT NULL ORDER BY 1"
            )
        ]

    counts["sources"] = {
        k: {
            key: x[key]
            for key in (
                "source_name",
                "source_url",
                "source_license",
                "license_url",
                "retrieved_at",
                "published_at",
                "rows",
            )
            if key in x
        }
        for k, x in sources.items()
    }
    if manifest is not None:
        counts["manifest"] = manifest
    conn.execute("INSERT INTO meta VALUES(?)", (encode(counts),))
    conn.commit()
    return counts


def build(path=INDEX, *, deals_path=None, directory=None, fx_path=None, production=None, manifest=None):
    global _pending
    from app.services import private_deals as deals, pm_culture
    from itertools import chain

    doc = json.loads((DATA / "pm_editorial.json").read_text(encoding="utf-8"))
    source = deals_path or deals.BUNDLE
    fx = json.loads((fx_path or DATA / "pm_fx.json").read_text(encoding="utf-8"))
    dest = path.with_suffix(".part")
    if not BUILD.acquire(blocking=False):
        return None
    conn = None
    try:
        if directory is None and path.is_file():
            # Warm-up is never allowed to replace a published snapshot.
            raise ValueError("Cannot replace a published index with a partial directory")
        dest.unlink(missing_ok=True)
        conn = sqlite3.connect(dest)
        conn.executescript(
            "PRAGMA cache_size=-4096; PRAGMA temp_store=FILE; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;"
        )
        counts = load_index(
            conn,
            chain(
                doc["companies"],
                intelligence.BOOK["companies"],
                deals.iter_companies(source),
                directory.iter_companies() if directory else [],
            ),
            chain(doc["events"], intelligence.filings(deals.iter_events(source), FX(fx["rates"]))),
            directory.iter_support() if directory else [],
            fx["rates"],
            directory.manifest()["sources"] if directory else {},
            (production or json.loads(pm_culture.SEED.read_text("utf8"))) if directory else None,
            manifest,
        )
        if not counts["deals"] or (directory and not counts["support"]):
            raise ValueError("Incomplete private market inputs")
        if directory:
            from app.services.pm_reference import current
            current()  # Validate the entire reference registry before publication.
        if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("Invalid private index")
        if manifest is not None:
            from app.services import pm_manifest

            if pm_manifest.create(source, fx_path, production) != manifest:
                raise ValueError("Private market inputs changed during build")
        conn.close()
        conn = None
        os.replace(dest, path)
        if path == INDEX:
            _pending = False
        return counts
    finally:
        try:
            if conn:
                conn.close()
            dest.unlink(missing_ok=True)
        finally:
            BUILD.release()


def restore():
    """Never serve a recovered database before validation in the worker thread."""
    global _pending
    with BUILD:
        if not _pending:
            return None
        try:
            with closing(_open(INDEX)) as db:
                if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    return None
                (record,) = db.execute("SELECT value FROM meta LIMIT 2").fetchall()
                counts = json.loads(record[0])
                if counts["initializing"] is not False:
                    return None
                for key, source in (
                    ("companies", "c"), ("support", "support"), ("deals", "events WHERE deal=1")
                ):
                    if not counts[key] or db.execute("SELECT count(*) FROM " + source).fetchone()[0] != counts[key]:
                        return None
                if counts.get("manifest") and not db.execute("SELECT 1 FROM lookup_idx LIMIT 1").fetchone():
                    return None
                if not db.execute("SELECT 1 FROM lookup LIMIT 1").fetchone():
                    return None
        except (sqlite3.Error, ValueError, KeyError, TypeError, OSError):
            return None
        _pending = False
        return counts


def connect(path=None):
    path = path or INDEX
    if (path == INDEX and _pending) or not path.is_file():
        raise FileNotFoundError
    return _open(path)


def _open(path):
    conn = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only=ON")
    conn.execute("PRAGMA cache_size=-2048")
    conn.execute("PRAGMA mmap_size=2097152")
    return conn
