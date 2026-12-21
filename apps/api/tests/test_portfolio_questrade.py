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
