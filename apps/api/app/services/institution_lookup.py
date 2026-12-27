"""Small, process-local indexes of public filings only. No network or DB writes."""
from collections import OrderedDict, defaultdict
import hashlib
from itertools import chain
import json
from threading import Lock

from sqlalchemy import func, inspect, select

from app.services.institution_directory import BASE, normal
from app.services.institution_funds import current

MAX_BYTES = 4 * 1024 * 1024
MAX_ROWS = 24000
MAX_REPORTS = 1024


class PublicLookup:
    """One generation per store. No cross-engine cache or persisted query text."""

    def __init__(self):
        self.lock = Lock()
        self.migrated = False
        self.generation = self.index = None
        self.pages = OrderedDict()
        self.page_lock = Lock()

    def page(self, key, load):
        # The publication stamp changes in the transaction replacing a period.
        token = hashlib.sha256(repr(key).encode()).digest()
        with self.page_lock:
            if token in self.pages:
                self.pages.move_to_end(token)
                return self.pages[token]
        rows = tuple(load())
        with self.page_lock:
            self.pages[token] = rows
            if len(self.pages) > 32:
                self.pages.popitem(last=False)
        return rows


def _terms(row):
    yield ("cusip", row["cusip"])
    yield ("isin", row["isin"])
    yield ("name", normal(row.get("issuer") or ""))


def _index(reports):
    # Group identical identities across periods before normalizing issuers.
    # Row ordinals retain duplicate lots and the stable order of ties.
    groups = defaultdict(list)
    for i, doc in enumerate(reports):
        for j, row in enumerate(doc["rows"]):
            groups[row["cusip"], row["isin"], row.get("issuer")].append((i, j))
    postings = defaultdict(list)
    for group in groups.values():
        i, j = group[0]
        for term in _terms(reports[i]["rows"][j]):
            postings[term].append(group)
    return reports, dict(postings)


def _result(reports, pairs):
    headers = {}
    funds = []
    for i, j in pairs:
        if i not in headers:
            headers[i] = {k: v for k, v in reports[i].items() if k != "rows"}
        funds.append({**headers[i], **reports[i]["rows"][j]})
    funds.sort(key=lambda r: r["observed"], reverse=True)
    return funds, len({d["series"] for d in reports}), len(reports)


def _stream(docs, terms):
    # Oversize archive: retain matches and version keys, not all historical
    # holdings. An amendment without the requested security cancels older hits.
    winners, first = {}, {}
    for doc in docs:
        if not doc:
            continue
        key = doc["series"], doc["observed"]
        rank = doc["filed"], doc["accession"]
        first[key] = min(rank, first.get(key, rank))
        if key not in winners or rank >= winners[key][0]:
            matches = [row for row in doc["rows"] if not terms.isdisjoint(_terms(row))]
            winners[key] = rank, dict(doc, rows=matches)
    reports = [winners[k][1] for k in sorted(winners, key=first.get)]
    return _result(reports, ((i, j) for i, doc in enumerate(reports) for j in range(len(doc["rows"]))))


def _generation(conn, table):
    # Append-only storage. Each amendment has its own immutable accession.
    digest = hashlib.sha256()
    keys = select(table.c.accession).order_by(table.c.accession).execution_options(yield_per=512)
    for key in conn.scalars(keys):
        digest.update(key.encode() + b"\0")
    return digest.digest()


def fund_matches(store, needle, fund_ids, unrestricted):
    terms = {("cusip", code) for code in fund_ids}
    if unrestricted:
        terms.update((("cusip", needle), ("isin", needle), ("name", normal(needle))))
    cache = store.public_lookup
    # Single flight per store, with an independent read snapshot. No waiting
    # reader holds a pool connection while the next generation is built.
    with cache.lock, store.engine.connect() as conn:
        if conn.dialect.name == "postgresql":
            conn = conn.execution_options(isolation_level="REPEATABLE READ")
        if not cache.migrated:
            cache.migrated = inspect(conn).has_table(store.nport.name)
        generation = _generation(conn, store.nport) if cache.migrated else b"seed"
        if cache.generation != generation:
            cache.index = cache.generation = None
            docs = list(BASE)
            if cache.migrated:
                size, rows = 0, sum(len(d["rows"]) for d in docs)
                payloads = select(store.nport.c.payload)
                # Avoid a server round-trip per small batch for a compact
                # archive. Bound both bytes and rows in the same PG snapshot.
                if conn.dialect.name == "postgresql":
                    count, total = conn.execute(select(
                        func.count(), func.sum(func.octet_length(store.nport.c.payload)),
                    )).one()
                    if count > MAX_REPORTS or (total or 0) > MAX_BYTES:
                        payloads = payloads.execution_options(yield_per=4)
                raw = conn.scalars(payloads)
                for payload in raw:
                    doc = json.loads(payload)
                    if not doc:
                        continue
                    size += len(payload.encode())
                    rows += len(doc["rows"])
                    if size > MAX_BYTES or rows > MAX_ROWS or len(docs) >= MAX_REPORTS:
                        return _stream(chain(docs, (doc,), map(json.loads, raw)), terms)
                    docs.append(doc)
            cache.index = _index(current(docs))
            cache.generation = generation
        reports, postings = cache.index
    pairs = sorted({pair for term in terms for group in postings.get(term, ()) for pair in group})
    return _result(reports, pairs)
