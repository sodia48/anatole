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
from urllib.parse import urlencode, urlsplit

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
        return json.loads(raw) if raw and path != "/oauth2/revoke" else {}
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
        data = self._send(LOGIN, "/oauth2/token", form=form)
        url = urlsplit(data.get("api_server", ""))
        if (data.get("scope", record.get("scope")) != "read_acc" or url.scheme != "https"
                or not re.fullmatch(r"api\d+\.iq\.questrade\.com", url.netloc)
                or url.path.rstrip("/") not in ("", "/v1") or url.query or url.fragment
                or not data.get("refresh_token") or not data.get("access_token")):
            raise PermissionError
        record.update(access=data["access_token"], refresh=data["refresh_token"], host=url.netloc,
                      until=time.monotonic() + int(data["expires_in"]) - 30, scope="read_acc")
        self._store(record)
        return record

    def callback(self, owner, state, code):
        with self._lock:
            self._check(owner)
            if (not self._state or not state or not secrets.compare_digest(state, self._state)
                    or time.monotonic() > self._until or not code):
                raise PermissionError
            self._state = None
            r = self._token({"grant_type": "authorization_code", "code": code,
                             "client_id": self._client, "redirect_uri": self._redirect}, {})
            accounts = self._send(r["host"], "/v1/accounts", bearer=r["access"])["accounts"]
            r["accounts"] = {secrets.token_urlsafe(16): str(a["number"]) for a in accounts
                             if str(a["number"]).isascii() and str(a["number"]).isdigit()}
            self._store(r)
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
            for index, alias in enumerate(all_accounts, 1):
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
                        account=f"Questrade · A{index}", symbol=symbol, market=market, quantity=qty,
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
                self._send(LOGIN, "/oauth2/revoke", form={"token": record["refresh"]})
