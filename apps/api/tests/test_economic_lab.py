import asyncio
import io
import json
from datetime import date
from types import SimpleNamespace
from zipfile import BadZipFile

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.api.routes import economic_lab as routes
from app.main import app
from app.services import economic_lab as lab


def test_public_snapshot_and_map():
    series = lab._seed()
    assert set(series) == {*lab.VECTORS, "Insolvencies"}
    for row in series.values():
        assert row["history"][-1] == [row["date"], row["latest"]]
        assert row["url"].startswith("https://")
        assert sorted(dict(row["history"]).items()) == list(map(tuple, row["history"]))
    data = json.loads((lab.DATA / "canada_boundaries.json").read_text())
    assert len(data["paths"]) == 13
    assert all("M" in path for path in data["paths"].values())
    response = TestClient(app).get("/api/v1/canada/boundaries")
    assert response.json() == data


def test_osb_seed_is_monthly_and_complete_including_bilingual_months():
    observations = lab._seed()["Insolvencies"]["history"]
    assert len(observations) >= 478
    for i, (day, count) in enumerate(observations):
        assert day == date(1987 + i // 12, 1 + i % 12, 1).isoformat()
        assert count >= 0
    assert observations[0] == ["1987-01-01", 705]
    assert dict(observations)["2026-10-01"] == 377


def test_osb_no_interpolation_duplicate_periods_or_personal_counts():
    book = Workbook()
    sheet = book.active
    sheet.append(["Title", None, "Jan/janv 2023", "Feb/fév  2023", " Mar 2023", date(2023, 7, 2),
                  "Aug/août 2023", "Bad 2023", "Sep/Sept 2098", "Oct/oct 2023", "Nov/nov 2023"])
    sheet.append(["Canada/Canada", "Consumer Insolvencies", 500])
    sheet.append([None, "   Business Insolvencies/Insolvabilité des entreprises", 1, 2, 0, 7, 8, 9, 10, 1.1, -5])

    def history():
        payload = io.BytesIO()
        book.save(payload)
        return dict(lab.parse_osb(payload.getvalue(), None)["Insolvencies"]["history"])

    assert history() == {"2023-01-01": 1, "2023-02-01": 2, "2023-03-01": 0, "2023-07-01": 7, "2023-08-01": 8}
    sheet["H1"] = date(2023, 2, 1)
    with pytest.raises(ValueError, match="conflicting"):
        history()


def test_failed_refresh_keeps_last_observations(monkeypatch):
    async def failure(*args, **kwargs):
        raise TimeoutError

    async def run():
        monkeypatch.setattr(lab, "_refresh", failure)
        a = await lab.business_cycle()
        tasks = set(lab._tasks.values())
        b = await lab.business_cycle()
        assert a["series"] == b["series"] and len(a["series"]) == 9
        assert set(lab._tasks.values()) == tasks
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        lab._tasks.clear()

    asyncio.run(run())


def test_filters_incorrect_series_restricted_dates_and_invalid_workbooks():
    assert not lab.parse_statcan([{"status": "SUCCESS", "object": {
        "productId": 36100104, "vectorId": 62305752, "vectorDataPoint": [
            {"refPer": "2024-02-01", "value": 10},
            {"refPer": "2024-01-01", "value": 100, "securityLevelCode": 2},
            {"refPer": "2120-01-01", "value": 1},
        ]}}])
    with pytest.raises(BadZipFile):
        lab.parse_osb(io.BytesIO().getvalue(), None)


def test_market_history_excludes_demo_and_invalid_prices(monkeypatch):
    async def strict(tickers, **kwargs):
        assert tickers == ["RY.TO"] and kwargs["exact_symbols"]
        return {"RY.TO": [SimpleNamespace(time=1727820000, close=10.1),
                          SimpleNamespace(time=1727920000, close=-5)]}

    service = SimpleNamespace(demo_mode=True, get_history_many_strict=strict)
    monkeypatch.setattr(routes, "market_data_service", service)
    c = TestClient(app)
    path = "/api/v1/canada/macro-prices?ticker="
    assert c.get(path + "bad%20value").status_code == 422
    assert c.get(path + "RY.TO").json()["history"] == []
    service.demo_mode = False
    result = c.get(path + "RY.TO").json()
    assert result["history"] == [["2024-10-01", 10.1]]
