"""Public identities and dated observations. Never use the ETF quote service for Fundserv codes."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
import unicodedata
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator, model_validator

from app.data.etf_catalog import ETF_CATALOG, US_ETF_LISTINGS, WEALTHSIMPLE_ETF_SOURCES
from app.services.fund_performance import calendar_changes, clip, curve, published_growth, year_curve
from app.services.etf_history import etf_history_service
from app.services.etf_holdings import etf_holdings_service
from app.services.fund_metrics import metrics, overlap

DATA = Path(__file__).resolve().parents[1] / "data"
MANAGED = json.loads((DATA / "wealthsimple_managed.json").read_text(encoding="utf8"))
Pct = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
Money = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Measured = Literal["nav", "mer_pct", "management_fee_pct", "risk", "returns"]
DATES = {"nav": "nav_date", "mer_pct": "mer_date", "management_fee_pct": "management_fee_date",
         "risk": "risk_date", "returns": "returns_date"}
FRESH_DAYS = {"nav": 4, "mer_pct": 400, "management_fee_pct": 400, "risk": 400, "returns": 45}
log = logging.getLogger(__name__)


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    date: date
    value: float = Field(gt=0)


class Weight(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=160)
    weight_pct: Pct
    id: str | None = None


class Series(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    _permitted: frozenset[str] | None = PrivateAttr(default=None)
    manager: str = Field(min_length=1)
    name: str = Field(min_length=1)
    series: str = Field(min_length=1)
    code: str = Field(pattern=r"^[A-Z]{2,6}[0-9]{1,8}[A-Z]?$")
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    category: str
    source_url: str
    as_of: date
    nav: float | None = Field(default=None, gt=0)
    nav_date: date | None = None
    nav_history: list[Observation] | None = None
    mer_pct: Pct | None = None
    management_fee_pct: Pct | None = None
    mer_date: date | None = None
    management_fee_date: date | None = None
    risk_date: date | None = None
    field_sources: dict[Measured, str] | None = None
    assets: Money | None = None
    assets_date: date | None = None
    minimum: Money | None = None
    risk: Literal["low", "low_medium", "medium", "medium_high", "high"] | None = None
    benchmark: str | None = None
    distributions: str | None = None
    conditions_fr: str | None = None
    conditions_en: str | None = None
    returns: dict[Literal["ytd", "1y", "3y", "5y", "10y"], float] | None = None
    returns_date: date | None = None
    calendar_returns: dict[str, float] | None = None
    benchmark_calendar_returns: dict[str, float] | None = None
    benchmark_currency: str | None = None
    etf_code: str | None = None
    etf_calendar_returns: dict[str, float] | None = None
    holdings: list[Weight] | None = None
    holdings_date: date | None = None
    sectors: list[Weight] | None = None
    geography: list[Weight] | None = None
    alias: str | None = None

    @field_validator("source_url")
    @classmethod
    def official_url(cls, value):
        u = urlsplit(value)
        if (u.scheme != "https" or not u.hostname or u.username or u.password or u.query
                or u.port not in (None, 443) or "\\" in value or any(c.isspace() for c in value)):
            raise ValueError("Expected a public HTTPS reference")
        return value

    @model_validator(mode="after")
    def valid_dates(self):
        today = datetime.now(UTC).date()
        for field in ("mer_pct", "management_fee_pct", "risk"):
            dated = DATES[field]
            if getattr(self, field) is not None and getattr(self, dated) is None:
                setattr(self, dated, self.as_of)  # Older files only recorded the document date.
            if getattr(self, dated) and (getattr(self, field) is None or getattr(self, dated) > self.as_of):
                raise ValueError("Invalid field date")
        if any(day and day > self.as_of for day in (self.nav_date, self.returns_date, self.assets_date, self.holdings_date)):
            raise ValueError("Observation newer than its source")
        if self.returns == {}:
            raise ValueError("No reported returns")
        for key, link in (self.field_sources or {}).items():
            u = urlsplit(self.official_url(link))
            allowed = {urlsplit(self.source_url).hostname}
            if self.manager == "RBC":
                allowed.add("www.rbcgam.com")
            if (getattr(self, key) is None or u.hostname not in allowed or u.query or u.fragment):
                raise ValueError("Unverified field source")
        if self.benchmark_calendar_returns and (not self.benchmark or self.benchmark_currency != self.currency):
            raise ValueError("Index name and compatible currency required")
        if bool(self.etf_calendar_returns) != bool(self.etf_code) or (
                self.etf_code and ETF.get(self.etf_code, {}).get("currency") != self.currency):
            raise ValueError("Unknown or incompatible ETF")
        for d in (self.as_of, self.nav_date, self.assets_date, self.returns_date, self.holdings_date):
            if d and d > today:
                raise ValueError("Observation dated in the future")
        for value, d in ((self.nav, self.nav_date), (self.assets, self.assets_date),
                         (self.returns, self.returns_date)):
            if (value is None) != (d is None):
                raise ValueError("Value and valuation date must be supplied together")
        for group in (self.holdings, self.sectors, self.geography):
            if group and (not self.holdings_date or sum(w.weight_pct for w in group) > 100.1):
                raise ValueError("Invalid portfolio disclosure")
        if self.nav_history:
            days = [p.date for p in self.nav_history]
            if days != sorted(set(days)) or days[-1] > self.as_of:
                raise ValueError("Invalid NAV history")
            if self.nav_date and (self.nav_date < days[-1] or (
                    self.nav_date == days[-1] and self.nav != self.nav_history[-1].value)):
                raise ValueError("Inconsistent NAV")
        annual = (self.calendar_returns, self.benchmark_calendar_returns, self.etf_calendar_returns)
        if any(not -100 <= value < 1e10 for values in (self.returns, *annual)
               for value in (values or {}).values()):
            raise ValueError("Invalid reported return")
        for y in (year for values in annual for year in (values or {})):
            if len(y) != 4 or not y.isdigit() or int(y) >= today.year:
                raise ValueError("Not a completed calendar year")
        return self


def _read(path: Path) -> dict[str, Series]:
    return parse_records(json.loads(path.read_text(encoding="utf-8-sig")))


def parse_records(records) -> dict[str, Series]:
    if not isinstance(records, list) or not records:
        raise ValueError("Empty feed")
    result = {}
    for row in records:
        item = Series.model_validate(row)
        if item.code in result:
            raise ValueError("Duplicate series code")
        result[item.code] = item
    return result


def merge_series(old: Series, item: Series) -> Series:
    if any(getattr(old, k) != getattr(item, k)
           for k in ("manager", "name", "series", "currency", "category", "code")):
        raise ValueError("Fund identifier reassigned")
    if urlsplit(old.source_url).hostname != urlsplit(item.source_url).hostname:
        raise ValueError("Unverified source")
    if item.as_of < old.as_of:
        raise ValueError("Regressive feed")
    values = old.model_dump(exclude_none=True)
    patch = item.model_dump(exclude_none=True)
    sources = dict(old.field_sources or {})
    for key in DATES:
        if key in patch:
            sources[key] = (item.field_sources or {}).get(key, item.source_url)
        elif key in values and key not in sources:
            sources[key] = old.source_url
    if sources:
        patch["field_sources"] = sources
    for d in (*DATES.values(), "assets_date", "holdings_date"):
        if d in patch and d in values and patch[d] < values[d]:
            raise ValueError("Regressive valuation")
    if patch.get("holdings_date") != old.holdings_date and "holdings_date" in patch:
        for k in ("holdings", "sectors", "geography"):
            values.pop(k, None)
    # Years are independent observations. Trailing returns, by contrast,
    # belong to a single reporting date and must be replaced together.
    for key, label in (("calendar_returns", None), ("benchmark_calendar_returns", "benchmark"),
                       ("etf_calendar_returns", "etf_code")):
        if label and label in patch and patch[label] != values.get(label):
            values.pop(key, None)
        if key in patch:
            patch[key] = {**(values.get(key) or {}), **patch[key]}
    history = {p.date: p for p in old.nav_history or []}
    if old.nav_date:
        history[old.nav_date] = Observation(date=old.nav_date, value=old.nav)
    history.update({p.date: p for p in item.nav_history or []})
    if item.nav_date:
        history[item.nav_date] = Observation(date=item.nav_date, value=item.nav)
    if history:
        patch["nav_history"] = [history[t] for t in sorted(history)]
        latest = history[max(history)]
        patch.update(nav=latest.value, nav_date=latest.date)
        if latest.date != old.nav_date and not item.nav_date:
            sources["nav"] = item.source_url
            patch["field_sources"] = sources
    return Series.model_validate({**values, **patch})


class SeriesStore:
    """One publication source per process. Never substitute a file for a failed database."""
    def __init__(self, identities: Path, feed: Path | None = None, *, database: str | None = None):
        self.base = _read(identities)
        self.database = database
        self.feed = None if database else feed
        self.expires = {}
        self._lock = threading.Lock()
        self._next = 0.0
        self._version = None
        self.rows = self.base
        self.stale = False
        self.source_status = "pending" if database or feed else "not_configured"

    def snapshot(self):
        if self.database:
            return self._database_snapshot()
        if not self.feed:
            return self.rows, self.stale
        with self._lock:
            if time.monotonic() >= self._next:
                self._next = time.monotonic() + 300
                try:
                    version = self.feed.stat().st_mtime_ns
                    if version != self._version:
                        updated = self.rows.copy()
                        for code, item in _read(self.feed).items():
                            updated[code] = merge_series(self.rows[code], item)
                        self.rows, self._version = updated, version
                    self.stale = False
                    self.source_status = "ok"
                except (OSError, ValueError, TypeError, KeyError) as exc:
                    self.source_status = ("missing" if isinstance(exc, FileNotFoundError)
                                          else "unreadable" if isinstance(exc, OSError) else "invalid")
                    log.warning("funds_refresh_failed source=file status=%s", self.source_status)
                    self.stale = True
        return self.rows, self.stale

    def _database_snapshot(self):
        from app.services.fund_storage import load_publication
        with self._lock:
            today = datetime.now(UTC).date()
            if time.monotonic() >= self._next:
                try:
                    rows = self.base.copy()
                    expires = {}
                    for payload, deadline, allowed in load_publication(self.database):
                        item = Series.model_validate(payload)
                        rows[item.code] = merge_series(self.base[item.code], item)
                        rows[item.code]._permitted = frozenset(allowed)
                        expires[item.code] = deadline
                    self.rows, self.expires, self.stale = rows, expires, False
                    self.source_status = "ok" if expires else "no_active_rows"
                except Exception as exc:
                    log.warning("funds_refresh_failed source=postgres error=%s", type(exc).__name__)
                    self.source_status = "unavailable"
                    self.stale = True
                self._next = time.monotonic() + (30 if self.stale else 300)
            # Cached data must not outlive its publication rights, even during an outage.
            expired = [k for k, until in self.expires.items() if until < today]
            if expired:
                self.rows = {**self.rows, **{k: self.base[k] for k in expired}}
                for k in expired:
                    del self.expires[k]
            return self.rows, self.stale


def _key(value: str):
    return "".join(c for c in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(c))


def _etf(item):
    code = item["ticker"]
    return dict(kind="etf", code=code, name=item["name"], category=item["category"],
                manager=item["provider"], exposure=item["exposure"],
                currency="USD" if code in US_ETF_LISTINGS else "CAD",
                source_url=WEALTHSIMPLE_ETF_SOURCES.get(code) or US_ETF_LISTINGS.get(code))


ETF = {item["ticker"]: _etf(item) for item in ETF_CATALOG}
_feed = os.getenv("FUNDS_APPROVED_FILE")
store = SeriesStore(DATA / "funds_directory.json", Path(_feed) if _feed else None,
                    database=os.getenv("FUNDS_DATABASE_URL") or None)
if ETF.keys() & store.base.keys():
    raise ValueError("Ambiguous fund identifier")


_REFERENCE_ONLY = {"Fidelity", "Mackenzie", "CI"}


def coverage(row: Series, today: date, stale: bool):
    result = {}
    for key, attr in DATES.items():
        stamp = getattr(row, attr)
        if stamp is None:
            pending = key not in row._permitted if row._permitted is not None else row == store.base[row.code]
            result[key] = {"status": "rights_pending" if pending else "not_supplied"}
            continue
        expired = (today - stamp).days > FRESH_DAYS[key]
        info = {"status": "stale" if stale or expired else "available", "as_of": stamp.isoformat()}
        if row.manager not in _REFERENCE_ONLY:
            info["source_url"] = (row.field_sources or {}).get(key, row.source_url)
        result[key] = info
    return result


def coverage_summary():
    rows, stale = store.snapshot()
    today = datetime.now(UTC).date()
    fields = [coverage(r, today, stale) for r in rows.values()]
    counts = {k: {state: sum(field[k]["status"] == state for field in fields)
                  for state in ("available", "stale", "not_supplied", "rights_pending")} for k in DATES}
    complete = bool(rows) and not stale and all(v["available"] == len(rows) for v in counts.values())
    return dict(series=len(rows), fields=counts, stale=stale, complete=complete, source_status=store.source_status,
                dated=today.isoformat(), status="complete" if complete else
                "partial" if any(v["available"] or v["stale"] for v in counts.values()) else "empty")


def _public(row: Series, *, full=False, stale=False):
    exclude = {"field_sources"}
    if not full:
        exclude.update({"holdings", "nav_history", "geography", "sectors"})
    fields = row.model_dump(mode="json", exclude_none=True, exclude=exclude)
    fields["coverage"] = coverage(row, datetime.now(UTC).date(), stale)
    if row.manager in _REFERENCE_ONLY:
        fields.pop("source_url", None)
        fields["source_name"] = f"{row.manager} · {row.code}"
    return dict(kind="mutual", document_only=row == store.base[row.code], **fields)


# A validated feed publishes a new dict, so the projection never mutates a live snapshot.
_projection = (None, None, None, [])


def directory(*, kind="all", q="", manager="", category="", currency="", max_mer=None,
              risk="", offset=0, limit=12, sort="name", selected=()):
    global _projection
    rows, stale = store.snapshot()
    cached_rows, cached_day, cached_stale, projection = _projection
    today = datetime.now(UTC).date()
    if rows is not cached_rows or today != cached_day or cached_stale != stale:
        projection = [_public(r, stale=stale) for r in rows.values()]
        _projection = (rows, today, stale, projection)
    items = [dict(item) for item in ETF.values()] + [dict(item) for item in projection]
    scope = [r for r in items if kind == "all" or r["kind"] == kind]
    needle = _key(q.strip())
    def keep(r):
        return (not manager or manager == r["manager"]) and (not category or category == r["category"]) and (
            not currency or currency == r["currency"]) and (not risk or risk == r.get("risk")) and (
            max_mer is None or r.get("mer_pct", 101) <= max_mer) and (
            not needle or needle in _key(" ".join(r.get(k, "") for k in (
                "code", "manager", "name", "series", "category", "exposure", "alias"))))
    matched = [r for r in scope if keep(r)]
    matched.sort(key=lambda r: (r.get("mer_pct", 101) if sort == "mer" else "",
                                _key(r["name"] if sort != "code" else r["code"]), r.get("series", "")))
    index = {r["code"]: r for r in items}
    return dict(items=matched[offset:offset+limit], total=len(matched), etfs=len(ETF),
                mutual_funds=len({(x.manager, x.name) for x in rows.values()}), series=len(rows),
                categories=sorted({r["category"] for r in scope}),
                managers=[dict(name=m, etfs=sum(r["kind"] == "etf" and r["manager"] == m for r in scope),
                               series=sum(r["kind"] == "mutual" and r["manager"] == m for r in scope))
                          for m in sorted({r["manager"] for r in scope})],
                selected=[index[c] for c in selected if c in index], stale=stale)


def _nav_levels(row: Series, window: str):
    levels = {p.date: p.value for p in row.nav_history or []}
    if row.nav_date:
        levels[row.nav_date] = row.nav
    return clip(levels, window)


async def _data(code: str, window: str, snapshot):
    if code not in ETF:
        items, stale = snapshot
        row = items[code]
        out = dict(_public(row, full=True, stale=stale), basis="nav", stale=stale or bool(
            row.nav_date and datetime.now(UTC).date() - row.nav_date > timedelta(days=4)))
        out["siblings"] = [dict(code=v.code, series=v.series, currency=v.currency, mer_pct=v.mer_pct)
                           for v in items.values() if v.name == row.name and v.manager == row.manager]
        out.pop("nav_history", None)
        values = [dict(date=d.isoformat(), value=v) for d, v in _nav_levels(row, window).items()]
        return out, values
    data = {**ETF[code], "basis": "price"}
    hist, comp = await asyncio.gather(
        asyncio.wait_for(etf_history_service.snapshot(code, "1y" if window == "ytd" else window, native_currency=True), 12),
        asyncio.wait_for(etf_holdings_service.snapshot(code, limit=25), 12), return_exceptions=True)
    points = []
    if not isinstance(hist, BaseException) and hist.status == "available" and hist.native_currency:
        data.update(currency=hist.native_currency, history_source=hist.source_name,
                    stale=hist.stale, basis="total_return" if hist.return_basis == "total" else "price")
        observed = clip({p.timestamp.date(): p.close for p in hist.points if p.close > 0}, window)
        data["calendar_returns"] = calendar_changes(observed, datetime.now(UTC).date())
        points = [dict(date=d.isoformat(), value=v) for d, v in observed.items()]
    if not isinstance(comp, BaseException) and comp.status != "unavailable":
        data.update(source_url=WEALTHSIMPLE_ETF_SOURCES.get(code) or comp.source_url or data.get("source_url"),
                    source_name=("Wealthsimple" if code in WEALTHSIMPLE_ETF_SOURCES else comp.source_name),
                    composition_source=comp.source_name, composition_url=comp.source_url,
                    holdings_date=comp.composition_as_of, stale=comp.stale or data.get("stale", False),
                    holdings=[dict(name=h.name, weight_pct=h.weight_percent, id=h.symbol)
                              for h in comp.holdings],
                    sectors=[dict(name=r.label, weight_pct=r.weight_percent) for r in comp.sectors],
                    geography=[dict(name=r.label, weight_pct=r.weight_percent) for r in comp.regions])
    return data, points


async def analyse(code, window="1y", other=None, rate=None):
    lookup = [code] + ([other] if other and other != code else [])
    snapshot = await asyncio.to_thread(store.snapshot) if any(c not in ETF for c in lookup) else None
    datasets = await asyncio.gather(*(_data(i, window, snapshot) for i in lookup))
    fund, points = datasets[0]
    benchmark, reference = datasets[1] if len(datasets) > 1 else ({}, None)
    result = metrics(points, currency=fund["currency"], basis=fund["basis"],
                     risk_free_pct=rate, benchmark=reference, benchmark_currency=benchmark.get("currency"),
                     benchmark_basis=benchmark.get("basis"))
    common = None
    if benchmark:
        common = overlap(fund.get("holdings", []), benchmark.get("holdings", []),
                         left_date=str(fund.get("holdings_date") or ""),
                         right_date=str(benchmark.get("holdings_date") or ""))
    series = {code: {date.fromisoformat(p["date"]): p["value"] for p in points}}
    line = curve(series, fund["currency"], fund["basis"], [{"code": code}], window=window)
    annual = year_curve([fund], window) if fund["kind"] == "mutual" else None
    return dict(fund=fund, benchmark=benchmark.get("code"), metrics=result, overlap=common, points=points,
                curves=[x for x in (line, annual) if x])


def explain_series(code: str, language: str, question: str):
    """No LLM or security lookup. Resolve a Fundserv identifier against the local catalogue."""
    items, stale = store.snapshot()
    item = items.get(code)
    en = language == "en"
    if not item:
        return ("Funds" if en else "Fonds", "Unknown series." if en else "Série inconnue.", "")
    unknown = "N/A" if en else "N/D"
    fee = f"{item.mer_pct:g} %" if item.mer_pct is not None else unknown
    nav = f"{item.nav:g} {item.currency} ({item.nav_date})" if item.nav else unknown
    fees = (f"MER {fee}. Management fees are included in the MER. Published net returns already reflect fund expenses."
            if en else f"RFG {fee}. Les frais de gestion font partie du RFG. Les rendements nets publiés intègrent déjà les frais du fonds.")
    value = (f"NAV {nav}. A valuation per unit is different from an intraday exchange quote." if en else
             f"VL {nav}. La valeur liquidative par part se distingue du cours de séance d’un ETF.")
    peers = ", ".join(f"{r.series} ({r.code}, {r.currency})" for r in items.values()
                      if (r.manager, r.name) == (item.manager, item.name))
    section = (f"Tracked series for this fund — {peers}. " if en else f"Séries suivies pour ce fonds — {peers}. ")
    section += (item.conditions_en if en else item.conditions_fr) or (
        "Check eligibility in Fund Facts." if en else "Vérifiez l’admissibilité dans l’aperçu du fonds.")
    blocks = [section, fees, value]
    if any(term in _key(question) for term in ("frais", "fees", "mer ", "rfg", "cost")):
        blocks = [fees, section, value]
    elif any(term in _key(question) for term in ("valeur", "liquid", "nav", "vl", "prix")):
        blocks = [value, section, fees]
    if stale:
        blocks.append("Last saved data. Update unavailable." if en else "Dernières données conservées. Mise à jour indisponible.")
    title = f"{item.name} · {item.series} · {item.code}"
    return title, "\n\n".join([title, *blocks, str(item.as_of)]), (
        f"{item.manager} · {item.code} · {item.as_of}" if item.manager in _REFERENCE_ONLY else item.source_url)


async def comparison(codes: list[str], window: str):
    """Independent observed price, NAV and published total-return groups."""
    async def history(code):
        try:
            snapshot = await asyncio.wait_for(etf_history_service.snapshot(
                code, "1y" if window == "ytd" else window, native_currency=True), 12)
            if (snapshot.status != "available" or snapshot.return_basis != "price"
                    or not snapshot.native_currency or snapshot.stale):
                return None
            values = clip({p.timestamp.date(): p.close for p in snapshot.points if p.close > 0}, window)
            return snapshot.native_currency, values
        except Exception:
            return None

    records, stale = await asyncio.to_thread(store.snapshot) if any(c not in ETF for c in codes) else ({}, False)
    funds = [dict(ETF[c]) if c in ETF else _public(records[c], stale=stale) for c in codes]
    etfs = [r for r in funds if r["kind"] == "etf"]
    series = [r for r in funds if r["kind"] == "mutual"]
    curves = []
    navs = {}
    for item in series:
        row = records[item["code"]]
        if row.holdings:
            item["holdings"] = [h.model_dump() for h in row.holdings[:10]]
        navs[row.code] = _nav_levels(row, window)
    if series and len({r["currency"] for r in series}) == 1:
        curves.append(curve(navs, series[0]["currency"], "nav", series, window=window))
        curves.append(year_curve(series, window))
    coherent = len({(r.get("returns_date"), r["currency"]) for r in series}) == 1
    for item in series:
        item["published_return"] = (item.get("returns", {}).get(window)
                                    if coherent and item.get("returns_date") else None)
        item["published_cumulative"] = published_growth(item["published_return"], window)
    prices = await asyncio.gather(*(history(r["code"]) for r in etfs))
    if etfs and all(prices) and len({h[0] for h in prices}) == 1:
        observed = {item["code"]: h[1] for item, h in zip(etfs, prices)}
        curves.append(curve(observed, prices[0][0], "price", etfs, window=window))
        for item in etfs:
            item["calendar_returns"] = calendar_changes(observed[item["code"]], datetime.now(UTC).date())
    return {"items": funds, "stale": stale, "curves": [x for x in curves if x]}
