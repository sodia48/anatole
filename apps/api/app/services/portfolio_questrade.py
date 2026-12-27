"""Questrade server-side connector. No route or job is registered in production.

One instance per authenticated, server-owned consent session. Discard it on
logout. The deployment must supply a private keyring and validated redirect
URI before exposing any route. Never serialize the instance or log callbacks.
"""
import http.client
import json
import math
import re
import secrets
import time
from threading import RLock
from urllib.parse import urlencode

from cryptography.fernet import Fernet, MultiFernet

from app.schemas.workspace import PortfolioPositionInput

LOGIN = "login.questrade.com"


def request(host, path, *, form=None, bearer=None):
    # No redirects or access-log middleware. POST secrets only in the body.
    conn = http.client.HTTPSConnection(host, timeout=12)
    try:
        headers = {"Cache-Control": "no-store"}
        if form:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        if bearer:
            headers["Authorization"] = "Bearer " + bearer
        conn.request("POST" if form else "GET", path, urlencode(form) if form else None, headers)
        response = conn.getresponse()
        raw = response.read(2_000_001)
        if not 200 <= response.status < 300 or len(raw) > 2_000_000:
            raise PermissionError
        return json.loads(raw) if raw else {}
    except Exception:
        raise PermissionError("Broker unavailable") from None
    finally:
        conn.close()


class Questrade:
    def __init__(self, owner, client, redirect, keys, *, enabled=False, send=request):
        if not owner or not client or not re.fullmatch(r"https://[\w.-]+/[\w/-]+", redirect):
            raise ValueError("Invalid configuration")
        self._owner = owner
        self._client = client
        self._redirect = redirect
        self._box = MultiFernet([Fernet(k) for k in keys])
        self._send = send
        self._enabled = enabled
        self._lock = RLock()
        self._state = self._sealed = None
        self._until = 0
        self.status = "disconnected"
        self.revocation = "not_requested"

    def _check(self, owner):
        if not self._enabled or owner != self._owner:
            raise PermissionError

    def authorize(self, owner, *, consent):
        with self._lock:
            self._check(owner)
            if consent is not True or self._sealed:
                raise PermissionError
            self._state = secrets.token_urlsafe(32)
            self._until = time.monotonic() + 300
            return "https://" + LOGIN + "/oauth2/authorize?" + urlencode({
                "response_type": "code", "client_id": self._client, "state": self._state,
                "redirect_uri": self._redirect, "scope": "read_acc",
            })

    def _store(self, record):
        self._sealed = self._box.encrypt(json.dumps(record).encode())

    def _token(self, form, record):
        # Validate the whole response before storing anything or using its host.
        try:
            data = self._send(LOGIN, "/oauth2/token", form=form)
            host = re.fullmatch(r"https://(api[0-9]+\.iq\.questrade\.com)(?:/v1)?/?",
                                data["api_server"])
            ttl = data["expires_in"]
            tokens = data["access_token"], data["refresh_token"]
            if (not host or data.get("scope", record.get("scope")) != "read_acc"
                    or data.get("token_type", "Bearer").lower() != "bearer"
                    or type(ttl) is not int or not 0 < ttl <= 86400
                    or any(not re.fullmatch(r"[!-~]{1,8192}", value) for value in tokens)):
                raise PermissionError
            return dict(record, access=tokens[0], refresh=tokens[1], host=host[1],
                        until=time.monotonic() + ttl - 30, scope="read_acc")
        except Exception:
            raise PermissionError("Broker unavailable") from None

    def _retire(self, refresh):
        self.revocation = "unconfirmed"
        try:
            response = self._send(LOGIN, "/oauth2/revoke", form={"token": refresh})
            if response == {}:
                self.revocation = "confirmed"
        except Exception:
            # Always disconnect locally. No credential or provider error is logged.
            pass
        return self.revocation

    def callback(self, owner, state, code):
        with self._lock:
            self._check(owner)
            if (not self._state or not isinstance(state, str) or not state.isascii()
                    or not secrets.compare_digest(state, self._state)):
                raise PermissionError
            self._state = None
            if (time.monotonic() >= self._until or not isinstance(code, str)
                    or not code.strip() or len(code) > 8192):
                raise PermissionError
            r = self._token({"grant_type": "authorization_code", "code": code,
                             "client_id": self._client, "redirect_uri": self._redirect}, {})
            try:
                accounts = self._send(r["host"], "/v1/accounts", bearer=r["access"])["accounts"]
                if not isinstance(accounts, list) or not accounts:
                    raise PermissionError
                numbers = [str(item["number"]) for item in accounts]
                if (len(set(numbers)) != len(numbers)
                        or any(not re.fullmatch("[0-9]{1,32}", n) for n in numbers)):
                    raise PermissionError
                r["accounts"] = {secrets.token_urlsafe(16): n for n in numbers}
                self._store(r)
            except Exception:
                self._retire(r["refresh"])
                raise PermissionError("Account discovery failed") from None
            self.revocation = "not_requested"
            self.status = "authorized"
            return {alias: f"Account {i}" for i, alias in enumerate(r["accounts"], 1)}

    def positions(self, owner, selected):
        with self._lock:
            self._check(owner)
            if not self._sealed or self.status != "authorized":
                raise PermissionError
            record = json.loads(self._box.decrypt(self._sealed))
            if not selected or not set(selected).issubset(record["accounts"]):
                raise PermissionError
            try:
                if time.monotonic() >= record["until"]:
                    record = self._token({"grant_type": "refresh_token",
                                          "refresh_token": record["refresh"]}, record)
                    self._store(record)
                return {alias: self._send(record["host"], "/v1/accounts/" + record["accounts"][alias]
                        + "/positions", bearer=record["access"])["positions"] for alias in set(selected)}
            except PermissionError:
                self.status = "expired"
                raise

    def preview(self, owner, selected, listings):
        """Convert only verified listings. No symbol lookup or extra OAuth scope.

        A trusted instrument directory must supply (ticker, market, currency, kind)
        for each symbolId. Missing information invalidates the entire preview.
        """
        rows = []
        seen = set()
        with self._lock:
            chosen = tuple(dict.fromkeys(selected))
            accounts = self.positions(owner, chosen)
            all_accounts = json.loads(self._box.decrypt(self._sealed))["accounts"]
            for alias in all_accounts:
                if alias not in accounts:
                    continue
                for item in accounts[alias]:
                    listing = listings.get(item.get("symbolId"))
                    if not listing or len(rows) >= 100:
                        raise ValueError("Incomplete statement")
                    symbol, market, currency, kind = listing
                    if (symbol != item.get("symbol") or kind not in {"stock", "fund"}
                            or not re.fullmatch(r"[A-Z0-9][A-Z0-9.-]{0,23}", symbol)
                            or (symbol.endswith((".TO", ".V")) and market != "CA")):
                        raise ValueError("Unverified listing")
                    qty, price = item.get("openQuantity"), item.get("currentPrice")
                    value, cost = item.get("currentMarketValue"), item.get("averageEntryPrice")
                    for amount in (qty, price, value, cost):
                        if amount is not None and (type(amount) not in (float, int)
                                                   or not math.isfinite(amount) or amount < 0):
                            raise ValueError("Unsupported position")
                    if not qty or (value is not None and (price is None or abs(price * qty - value) > .011)):
                        raise ValueError("Incomplete statement")
                    row = PortfolioPositionInput(
                        account=f"Questrade · P{alias}", symbol=symbol, market=market, quantity=qty,
                        average_cost=cost if cost is not None else 0,
                        statement=dict(broker="Questrade", currency=currency, kind=kind,
                                       price=price, cost_known=cost is not None),
                    )
                    key = (alias, row.market, row.symbol)
                    if key in seen:
                        raise ValueError("Duplicate listing")
                    seen.add(key)
                    rows.append(row)
        return rows

    def revoke(self, owner):
        with self._lock:
            self._check(owner)
            sealed, self._sealed, self._state = self._sealed, None, None
            self.status = "disconnected"
            if sealed:
                record = json.loads(self._box.decrypt(sealed))
                return self._retire(record["refresh"])
            return self.revocation
