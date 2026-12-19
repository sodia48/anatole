"""Verify the application route rather than only calling the deterministic formatter."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import funds


@pytest.mark.parametrize(("lang", "code", "text"), [
    ("fr", "RBF266", "Les frais de gestion"),
    ("en", "RBF266", "Management fees"),
    ("fr", "RBF000000", "Série inconnue"),
])
def test_mutual_series_chat(lang, code, text, monkeypatch):
    async def unexpected(*args, **kwargs):
        pytest.fail("A mutual fund code should not trigger ETF price collection")

    monkeypatch.setattr(funds.etf_history_service, "snapshot", unexpected)
    result = TestClient(app).post("/api/v1/assistant/chat", json={
        "message": "Explique les frais" if lang == "fr" else "Explain the fees",
        "context": {"surface": "other", "route": "/etf", "language": lang,
                    "metadata": {"view": "fund:" + code}},
    })
    assert result.status_code == 200
    body = result.json()
    assert body["intent"] == "fund_analysis"
    assert text in body["answer"] and "Ã" not in body["answer"]
    assert not body["context"]["portfolio_scope"]["authorized"]
    if code == "RBF266":
        assert "RBF607" in body["answer"]
        assert body["sources"][0]["detail"] == funds.store.base[code].source_url
    else:
        assert not body["sources"]
