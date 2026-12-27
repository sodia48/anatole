from datetime import UTC, datetime

import pytest


@pytest.fixture
def regular_session(monkeypatch, request):
    """Generate candles, quotes and evaluations at one known open instant."""
    from app.services import alerts

    class SessionClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 4, 16, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(request.module, "datetime", SessionClock)
    monkeypatch.setattr(alerts, "datetime", SessionClock)
