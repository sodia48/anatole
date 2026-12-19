from __future__ import annotations

import pandas as pd
import pytest

import app.services.etf_history as history
from app.services.etf_history import (
    build_history_snapshot,
    normalize_history_frame,
)


def test_history_frame_is_normalized_and_sorted() -> None:
    index = pd.to_datetime(
        [
            "2026-07-22",
            "2026-07-21",
        ]
    )
    frame = pd.DataFrame(
        {
            "Open": [51.0, 50.0],
            "High": [52.0, 51.0],
            "Low": [50.5, 49.5],
            "Close": [51.5, 50.5],
            "Volume": [1200, 1000],
        },
        index=index,
    )

    points = normalize_history_frame(frame)

    assert len(points) == 2
    assert points[0].close == 50.5
    assert points[1].close == 51.5
    assert points[1].volume == 1200


def test_history_performance_is_calculated() -> None:
    index = pd.to_datetime(
        [
            "2026-01-02",
            "2026-07-22",
        ]
    )
    frame = pd.DataFrame(
        {
            "Open": [100.0, 109.0],
            "High": [102.0, 112.0],
            "Low": [99.0, 108.0],
            "Close": [100.0, 110.0],
            "Volume": [1000, 1500],
        },
        index=index,
    )
    points = normalize_history_frame(frame)
    snapshot = build_history_snapshot(
        ticker="XIU",
        normalized_symbol="XIU.TO",
        selected_range="ytd",
        points=points,
    )

    assert snapshot.status == "available"
    assert snapshot.change == 10.0
    assert snapshot.change_percent == 10.0
    assert snapshot.period_high == 112.0
    assert snapshot.period_low == 99.0


@pytest.mark.parametrize("failure", ["empty", "timeout"])
async def test_last_good_prices_survive_failed_refresh_and_recover(monkeypatch, failure):
    now = 0.0
    monkeypatch.setattr(history, "monotonic", lambda: now)
    service = history.EtfHistoryService()
    calls = 0

    def fetch(symbol, spec):
        nonlocal calls
        calls += 1
        if calls == 2:
            if failure == "timeout":
                raise TimeoutError
            return pd.DataFrame(), "", None
        frame = pd.DataFrame(
            {"Open": [100], "High": [105], "Low": [99], "Close": [100 + calls]},
            index=pd.to_datetime(["2025-05-05"]),
        )
        return frame, "CAD", "TOR"

    monkeypatch.setattr(history, "_fetch_history_sync", fetch)
    valid = await service.snapshot("XIU", "max", native_currency=True)
    assert valid.status == "available" and valid.last_close == 101
    saved = await service.snapshot("XIU", "max", native_currency=True, force_refresh=True)
    assert saved.status == "available" and saved.stale and not valid.stale
    assert saved.points == valid.points and saved.generated_at == valid.generated_at
    assert saved.native_currency == "CAD" and saved.exchange == "TOR"
    assert 0 < saved.refresh_after_seconds < valid.refresh_after_seconds
    now += saved.refresh_after_seconds - 1
    assert (await service.snapshot("XIU", "max", native_currency=True)).stale
    assert calls == 2
    now += 1
    recovered = await service.snapshot("XIU", "max", native_currency=True)
    assert calls == 3 and not recovered.stale and recovered.last_close == 103


async def test_empty_first_download_has_no_stale_quote(monkeypatch):
    monkeypatch.setattr(history, "_fetch_history_sync", lambda *args: (pd.DataFrame(), "", None))
    result = await history.EtfHistoryService().snapshot("XIU", "1y")
    assert result.status == "unavailable" and not result.stale and not result.points
