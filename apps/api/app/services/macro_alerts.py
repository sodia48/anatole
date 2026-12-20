"""Durable, account-scoped macro alerts. No HTTP request is needed to run a check."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import threading
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import (
    Boolean, Column, MetaData, String, Table, Text, UniqueConstraint, delete, func,
    insert, select, text, update,
)
from sqlalchemy.exc import IntegrityError

from app.schemas.macro_alerts import MacroRule
from app.schemas.notifications import NotificationPreferences
from app.services.macro_push import MacroPush, supported
from app.services.macro_signals import SignalBook, collect_inputs
from app.services.notifications import NotificationService, notification_service

logger = logging.getLogger(__name__)
TORONTO = ZoneInfo("America/Toronto")
MAX_RULES = 100
POLL_SECONDS = 10
REFRESH_SECONDS = 300
LEASE_SECONDS = 90
LABEL = {
    "yield": "Rendement", "bps": "Variation", "inverse": "Inversion 2–10",
    "normal": "Normalisation 2–10", "policy": "Taux directeur", "spread": "Écart 2–10",
    "change": "Modification du taux", "decision": "Décision monétaire", "issue": "Émission",
    "auction": "Adjudication", "maturity": "Échéance", "budget": "Budget",
    "inflation": "Inflation", "unemployment": "Chômage", "real_gdp_growth": "Croissance du PIB réel",
    "net_debt_gdp": "Dette nette / PIB", "score": "Variation du score", "housing": "Mises en chantier",
    "prices": "Prix des logements neufs",
}
metadata = MetaData()
rules = Table(
    "macro_alert_rules", metadata,
    Column("id", String(36), primary_key=True),
    Column("user_id", String(36), nullable=False, index=True),
    Column("spec", String(256), nullable=False),
    Column("active", Boolean, nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("last_checked_at", String(40)),
    Column("last_notified_at", String(40)),
    Column("next_at", String(40), index=True),
    Column("lease", String(36)),
    Column("state", String(20), nullable=False),
    Column("observation", Text),
    Column("token", String(64)),
    UniqueConstraint("user_id", "spec"),
)
preferences = Table(
    "macro_alert_preferences", metadata,
    Column("user_id", String(36), primary_key=True),
    Column("muted", Text, nullable=False),
)
history = Table(
    "macro_alert_history", metadata,
    Column("id", String(36), primary_key=True),
    Column("user_id", String(36), nullable=False, index=True),
    Column("data", Text, nullable=False),
)
devices = Table(
    "macro_alert_devices", metadata,
    Column("digest", String(64), primary_key=True),
    Column("user_id", String(36), nullable=False, index=True),
    Column("sealed", Text, nullable=False),
    Column("consented_at", String(40), nullable=False),
)


class MacroConflict(Exception):
    pass


def _digest(text_value):
    return hashlib.sha256(text_value.encode()).hexdigest()


def _iso(now):
    return now.astimezone(UTC).isoformat(timespec="microseconds")


def _muted(conn, user):
    raw = conn.scalar(select(preferences.c.muted).where(preferences.c.user_id == user))
    return json.loads(raw or "[]")


class MacroAlertService:
    def __init__(self, notifications: NotificationService = notification_service):
        self.notifications = notifications
        self.push = MacroPush()
        self._schema_lock = threading.Lock()
        self._ready = None
        self._running = False
        self._last_checked = None

    @property
    def accounts(self):
        return self.notifications.account_service

    def health(self):
        return {"running": self._running, "last_checked_at": self._last_checked,
                "refresh_seconds": REFRESH_SECONDS, "push_configured": bool(self.push.public_key)}

    def _prepare(self):
        engine = self.accounts.engine
        with self._schema_lock:
            if self._ready is engine:
                return
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("SELECT pg_advisory_xact_lock(1933360871)"))
                metadata.create_all(conn)
            self._ready = engine

    async def start(self):
        if self._ready is not self.accounts.engine:
            await self.accounts.start()
            await self.notifications.start()
            await asyncio.to_thread(self._prepare)

    def _lock_user(self, conn, user):
        users = self.accounts.users
        return conn.scalar(select(users.c.id).where(users.c.id == user).with_for_update())

    def _global_enabled(self, conn, user):
        prefs = self.notifications.preferences
        raw = conn.scalar(select(prefs.c.payload).where(prefs.c.user_id == user))
        if raw is None:
            return True
        try:
            p = NotificationPreferences.model_validate_json(raw)
            return p.include_alerts and p.in_app_enabled
        except ValueError:
            return False

    def _snapshot(self, user, offset, export):
        events = self.notifications.events
        with self.accounts.engine.connect() as conn:
            entries = conn.execute(select(rules).where(rules.c.user_id == user)
                                   .order_by(rules.c.created_at, rules.c.id)).all()
            feed = select(history.c.id, history.c.data, events.c.created_at, events.c.read_at).join(
                events, events.c.id == history.c.id
            ).where(history.c.user_id == user, events.c.user_id == user)
            items = feed.order_by(events.c.created_at.desc(), history.c.id.desc())
            if not export:
                items = items.limit(50).offset(offset)
            counts = feed.subquery()
            total, seen = conn.execute(select(func.count(), func.count(counts.c.read_at)).select_from(counts)).one()
            return {
                "rules": [
                    dict(json.loads(r.spec), id=r.id, active=r.active, created_at=r.created_at,
                         last_checked_at=r.last_checked_at, last_notified_at=r.last_notified_at,
                         state=r.state, observation=json.loads(r.observation) if r.observation else None)
                    for r in entries
                ],
                "muted": _muted(conn, user), "notifications_enabled": self._global_enabled(conn, user),
                "unread_count": total - seen, "history_count": total,
                "history": [dict(json.loads(r.data), id=r.id, created_at=r.created_at, read_at=r.read_at)
                            for r in conn.execute(items)],
                "push_public_key": self.push.public_key,
                "push_devices": conn.scalar(select(func.count()).select_from(devices).where(devices.c.user_id == user)),
            }

    async def snapshot(self, user, offset=0, *, export=False):
        await self.start()
        return await asyncio.to_thread(self._snapshot, user, offset, export)

    def _write(self, user, op, payload):
        now = _iso(datetime.now(UTC))
        with self.accounts.engine.begin() as conn:
            # Same lock order as account deletion. Never trust a request's user ID alone.
            if not self._lock_user(conn, user):
                raise LookupError
            if op == "read":
                events = self.notifications.events
                mine = select(history.c.id).where(history.c.user_id == user)
                conn.execute(update(events).where(events.c.user_id == user, events.c.id.in_(mine),
                                                   events.c.read_at.is_(None)).values(read_at=now))
                return
            if op in ("subscribe", "unsubscribe"):
                endpoint = payload.endpoint
                if not supported(endpoint):
                    raise ValueError("Unsupported push endpoint")
                digest = _digest(endpoint)
                mine = devices.c.user_id == user
                if op == "unsubscribe":
                    conn.execute(delete(devices).where(mine, devices.c.digest == digest))
                    return
                if not payload.consent or not self.push.public_key:
                    raise ValueError("Web Push unavailable or consent missing")
                if conn.scalar(select(devices.c.digest).where(mine, devices.c.digest == digest)):
                    conn.execute(update(devices).where(mine, devices.c.digest == digest)
                                 .values(sealed=self.push.seal(endpoint), consented_at=now))
                    return
                if conn.scalar(select(func.count()).select_from(devices).where(mine)) >= 5:
                    raise MacroConflict
                conn.execute(insert(devices).values(user_id=user, digest=digest, consented_at=now,
                                                    sealed=self.push.seal(endpoint)))
                return
            mine = rules.c.user_id == user
            if op == "delete":
                if not conn.execute(delete(rules).where(mine, rules.c.id == payload)).rowcount:
                    raise LookupError
                return
            existing = conn.execute(select(rules.c.id, rules.c.spec, rules.c.active).where(mine)).all()
            muted = _muted(conn, user)
            if op == "add":
                extra = {r.model_dump_json(): r for r in payload.rules}
                for row in existing:
                    extra.pop(row.spec, None)
                if len(existing) + len(extra) > MAX_RULES:
                    raise MacroConflict
                for spec, rule in extra.items():
                    off = rule.kind in muted
                    conn.execute(insert(rules).values(id=str(uuid4()), user_id=user, spec=spec, active=True,
                                                      created_at=now, next_at=None if off else now,
                                                      state="muted" if off else "pending"))
                return
            if op == "preferences":
                changed = set(muted) ^ set(payload.muted)
                muted = sorted(set(payload.muted))
                conn.execute(delete(preferences).where(preferences.c.user_id == user))
                conn.execute(insert(preferences).values(user_id=user, muted=json.dumps(muted)))
            elif op == "switch":
                if not any(row.id == payload[0] for row in existing):
                    raise LookupError
            else:
                raise ValueError("Unknown operation")
            for row in existing:
                kind = json.loads(row.spec)["kind"]
                if op == "preferences" and kind not in changed:
                    continue
                if op == "switch" and (row.id != payload[0] or row.active == payload[1]):
                    continue
                active = payload[1] if op == "switch" else row.active
                state = "suspended" if not active else "muted" if kind in muted else "pending"
                conn.execute(update(rules).where(mine, rules.c.id == row.id).values(
                    active=active, state=state, lease=None, next_at=now if state == "pending" else None,
                ))

    async def change(self, user, op, payload=None):
        await self.start()
        try:
            await asyncio.to_thread(self._write, user, op, payload)
        except IntegrityError:
            raise MacroConflict from None
        return await self.snapshot(user)

    def _claim(self, now):
        # Lease commits before any network operation. A killed worker can hold a rule for at most 90 s.
        with self.accounts.engine.begin() as conn:
            due = (rules.c.active.is_(True), rules.c.next_at <= _iso(now))
            ids = conn.scalars(select(rules.c.id).where(*due).order_by(rules.c.next_at, rules.c.id)
                               .limit(250).with_for_update(skip_locked=True)).all()
            if not ids:
                return []
            return conn.execute(update(rules).where(*due, rules.c.id.in_(ids))
                                .values(lease=str(uuid4()), next_at=_iso(now + timedelta(seconds=LEASE_SECONDS)))
                                .returning(rules.c.user_id, rules.c.id, rules.c.spec, rules.c.lease)).all()

    def _notify(self, conn, user, rule, observation, now):
        event_id = str(uuid4())
        label = " ".join(s for s in (LABEL[rule.kind], rule.tenor, rule.region) if s)
        message = f"{observation['date']} · {observation['x']} {observation['unit']}"
        if observation["tag"]:
            message += " · " + observation["tag"]
        conn.execute(insert(self.notifications.events).values(
            id=event_id, user_id=user, kind="alert", title=label, message=message, severity="attention",
            route="/canada/observatoire?view=alerts", dedupe_key="macro:" + event_id, created_at=now,
        ))
        conn.execute(insert(history).values(id=event_id, user_id=user,
                                            data=json.dumps({**rule.model_dump(), **observation})))

    def _commit(self, user, checked, now):
        # Re-read consent, state and lease after collection. A paused/deleted rule cannot publish.
        with self.accounts.engine.begin() as conn:
            if not self._lock_user(conn, user):
                return []
            current = conn.execute(select(rules).where(rules.c.user_id == user, rules.c.id.in_(checked),
                                                       rules.c.active.is_(True)).with_for_update()).all()
            enabled = self._global_enabled(conn, user)
            muted = _muted(conn, user)
            channels = set()
            for row in current:
                lease, rule, (obs, token) = checked[row.id]
                if lease != row.lease or rule.kind in muted:
                    continue
                state = "muted" if not enabled else "unavailable" if obs is None else "triggered" if token else "waiting"
                delay = REFRESH_SECONDS if obs else 60
                values = dict(last_checked_at=_iso(now), next_at=_iso(now + timedelta(seconds=delay)),
                              lease=None, state=state)
                if obs is not None and enabled:
                    key = _digest(token) if token else None
                    values.update(observation=json.dumps(obs), token=key)
                    if key and row.token != key:
                        self._notify(conn, user, rule, obs, _iso(now))
                        values["last_notified_at"] = _iso(now)
                        channels.add(rule.kind)
                conn.execute(update(rules).where(rules.c.user_id == user, rules.c.id == row.id).values(**values))
            if not channels or not self.push.public_key:
                return []
            return [(user, d, channels) for d in conn.scalars(select(devices.c.digest).where(devices.c.user_id == user))]

    def _deliver(self, user, digest, channels):
        with self.accounts.engine.connect() as conn:
            if not self._global_enabled(conn, user) or not channels.difference(_muted(conn, user)):
                return
            mine = (devices.c.user_id == user, devices.c.digest == digest)
            sealed = conn.scalar(select(devices.c.sealed).where(*mine))
        if not sealed:
            return
        result = self.push.deliver(sealed)
        if result in (404, 410):
            with self.accounts.engine.begin() as conn:
                conn.execute(delete(devices).where(*mine, devices.c.sealed == sealed))
        elif not 200 <= result < 300:
            logger.warning("macro_push_not_accepted status=%s", result)

    async def tick(self, *, now=None, loader=collect_inputs):
        await self.start()
        claimed = await asyncio.to_thread(self._claim, now or datetime.now(UTC))
        if not claimed:
            self._last_checked = _iso(now or datetime.now(UTC))
            return 0
        records = [(row, MacroRule.model_validate_json(row.spec)) for row in claimed]
        data = await loader({rule.kind for _, rule in records})
        stamp = now or datetime.now(UTC)
        book = SignalBook(data, stamp.astimezone(TORONTO).date())
        groups = defaultdict(dict)
        for row, rule in records:
            groups[row.user_id][row.id] = (row.lease, rule, book.evaluate(rule))
        jobs = []
        for user, group in groups.items():
            jobs.extend(await asyncio.to_thread(self._commit, user, group, stamp))
        self._last_checked = _iso(stamp)
        for i in range(0, len(jobs), 4):
            await asyncio.gather(*(asyncio.to_thread(self._deliver, *job) for job in jobs[i:i + 4]))
        return len(records)

    async def run_forever(self):
        self._running = True
        try:
            while True:
                try:
                    await self.tick()
                except Exception as exc:
                    logger.warning("macro_alert_worker_failed error=%s", type(exc).__name__)
                await asyncio.sleep(POLL_SECONDS)
        finally:
            self._running = False


macro_alert_service = MacroAlertService()
