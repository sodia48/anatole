from urllib.parse import parse_qs, urlsplit

import pytest
from cryptography.fernet import Fernet

from app.services.portfolio_questrade import Questrade


def test_broker_consent_isolation_rotation_and_disconnect():
    calls = []

    def send(host, path, *, form=None, bearer=None):
        calls.append(path)
        if path == "/oauth2/token":
            refresh = form["grant_type"] == "refresh_token"
            return dict(scope="read_acc", api_server="https://api01.iq.questrade.com/v1/",
                        refresh_token="second" if refresh else "first", expires_in=1,
                        access_token="access")
        if path == "/v1/accounts":
            return {"accounts": [{"number": "12345"}, {"number": "88888"}]}
        if path == "/oauth2/revoke":
            assert form == {"token": "second"}
            return {}
        assert path == "/v1/accounts/12345/positions"
        return {"positions": []}

    args = ("a", "test", "https://example.org/callback", [Fernet.generate_key()])
    with pytest.raises(PermissionError):
        Questrade(*args, send=send).authorize("a", consent=True)
    link = Questrade(*args, enabled=True, send=send)
    with pytest.raises(PermissionError):
        link.authorize("a", consent=False)
    url = urlsplit(link.authorize("a", consent=True))
    state = parse_qs(url.query)["state"][0]
    for owner, value in [("b", state), ("a", "invalid")]:
        with pytest.raises(PermissionError):
            link.callback(owner, value, "code")
    accounts = link.callback("a", state, "code")
    assert "12345" not in str(accounts)
    alias = next(iter(accounts))
    with pytest.raises(PermissionError):
        link.callback("a", state, "code")
    with pytest.raises(PermissionError):
        link.positions("b", [alias])
    with pytest.raises(PermissionError):
        link.positions("a", ["12345"])
    assert link.positions("a", [alias]) == {alias: []}
    assert link.revoke("a") == "confirmed"
    with pytest.raises(PermissionError):
        link.positions("a", [alias])
    assert calls == ["/oauth2/token", "/v1/accounts", "/oauth2/token",
                     "/v1/accounts/12345/positions", "/oauth2/revoke"]


def test_preview_needs_verified_instrument_and_does_not_expose_account():
    position = dict(symbol="RY.TO", symbolId=4242, openQuantity=2.5,
                    currentPrice=100, currentMarketValue=250, averageEntryPrice=None)

    def send(host, path, *, form=None, bearer=None):
        if path == "/oauth2/token":
            return dict(scope="read_acc", api_server="https://api01.iq.questrade.com/v1",
                        refresh_token="sim", expires_in=3600, access_token="test")
        if path == "/v1/accounts":
            return {"accounts": [{"number": "5555555"}]}
        if path == "/oauth2/revoke":
            return {}
        assert path == "/v1/accounts/5555555/positions"
        return {"positions": [position]}

    link = Questrade("user", "app", "https://example.org/callback",
                     [Fernet.generate_key()], enabled=True, send=send)
    url = urlsplit(link.authorize("user", consent=True))
    [alias] = link.callback("user", parse_qs(url.query)["state"][0], "code")
    reference = {4242: ("RY.TO", "CA", "CAD", "stock")}
    with pytest.raises(ValueError):
        link.preview("user", [alias], {})
    [row] = link.preview("user", [alias], reference)
    assert row.symbol == "RY" and row.quantity == 2.5 and row.statement.price == 100
    assert not row.statement.cost_known and row.statement.date is None
    assert "5555555" not in row.model_dump_json()
    position["currentMarketValue"] = 260
    with pytest.raises(ValueError):
        link.preview("user", [alias], reference)
    link.revoke("user")
    with pytest.raises(PermissionError):
        link.preview("user", [alias], reference)


def simulated_link(send):
    return Questrade("owner", "app", "https://example.org/callback",
                     [Fernet.generate_key()], enabled=True, send=send)


def consent(link):
    url = link.authorize("owner", consent=True)
    return parse_qs(urlsplit(url).query)["state"][0]


def token():
    return dict(scope="read_acc", api_server="https://api01.iq.questrade.com/v1/",
                refresh_token="synthetic-refresh", access_token="synthetic-access", expires_in=3600)


@pytest.mark.parametrize("discovery", [None, [], [{"number": None}], [{"number": "1"}, {"number": "1"}]])
def test_discovery_failure_consumes_state_but_allows_new_consent(discovery, caplog):
    replies = iter([discovery, [{"number": "91"}]])
    calls = []

    def send(host, path, **kwargs):
        calls.append(path)
        if path == "/oauth2/token":
            return token()
        if path == "/v1/accounts":
            items = next(replies)
            if items is None:
                raise TimeoutError("synthetic-access")
            return {"accounts": items}
        assert path == "/oauth2/revoke"
        return {}

    link = simulated_link(send)
    state = consent(link)
    with pytest.raises(PermissionError, match="discovery failed"):
        link.callback("owner", state, "code")
    assert link.status == "disconnected" and link._sealed is None
    assert link.revocation == "confirmed"
    with pytest.raises(PermissionError):
        link.callback("owner", state, "retry")
    assert calls == ["/oauth2/token", "/v1/accounts", "/oauth2/revoke"]
    assert len(link.callback("owner", consent(link), "retry")) == 1
    assert "synthetic-" not in caplog.text


@pytest.mark.parametrize("bad", [
    {"api_server": "https://api1.iq.questrade.com.example.org"},
    {"api_server": "http://api1.iq.questrade.com"},
    {"api_server": "https://api1.iq.questrade.com/v1/?debug"},
    {"api_server": "https://api1.iq.questrade.com/other"},
    {"api_server": None}, {"scope": "trade"}, {"expires_in": 0}, {"expires_in": True},
    {"access_token": "invalid token"}, {"refresh_token": ""}, {"token_type": "other"},
])
def test_invalid_grant_never_requests_accounts(bad):
    calls = []

    def send(host, path, **kwargs):
        calls.append(path)
        return {**token(), **bad}

    link = simulated_link(send)
    with pytest.raises(PermissionError):
        link.callback("owner", consent(link), "code")
    assert calls == ["/oauth2/token"]
    assert link._sealed is None and link.status == "disconnected"


def test_expired_and_declined_callbacks_are_single_use(monkeypatch):
    link = simulated_link(lambda *args, **kwargs: pytest.fail("unexpected request"))
    state = consent(link)
    monkeypatch.setattr(link, "_until", 0)
    with pytest.raises(PermissionError):
        link.callback("owner", state, "code")
    state = consent(link)
    for code in ["", "retry"]:
        with pytest.raises(PermissionError):
            link.callback("owner", state, code)


@pytest.mark.parametrize("failure", ["timeout", "rejected"])
def test_local_logout_does_not_claim_provider_revocation(failure, caplog):
    def send(host, path, **kwargs):
        if path == "/oauth2/token":
            return token()
        if path == "/v1/accounts":
            return {"accounts": [{"number": "91"}]}
        assert path == "/oauth2/revoke"
        if failure == "timeout":
            raise TimeoutError("synthetic-refresh")
        return {"error": "declined"}

    link = simulated_link(send)
    accounts = link.callback("owner", consent(link), "code")
    with pytest.raises(PermissionError):
        link.revoke("stranger")
    assert link.status == "authorized"
    assert link.revoke("owner") == "unconfirmed"
    assert link.status == "disconnected" and link._sealed is None
    with pytest.raises(PermissionError):
        link.positions("owner", list(accounts))
    assert "synthetic-" not in caplog.text
