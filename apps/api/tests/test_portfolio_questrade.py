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
    link.revoke("a")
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
