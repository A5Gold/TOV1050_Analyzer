from __future__ import annotations

import pytest
import uuid
from fastapi.testclient import TestClient


def _client(tmp_path, monkeypatch):
    monkeypatch.setenv("TOV640_TEST_DB_PATH", str(tmp_path / "master-list.db"))
    from app.core.database import DatabaseManager
    DatabaseManager.reset_instance()
    from app.main import app
    return TestClient(app), DatabaseManager


def _row(identifier, **values):
    return {
        "Line": values.pop("line", "EAL"),
        "Track": values.pop("track", "UP"),
        "Section": values.pop("section", "Mainline"),
        "Run Date": values.pop("date", "2026/09/21"),
        "ID": identifier,
        "FromM": 1,
        "ToM": 2,
        "Exception Type": "Stagger Left",
        "Level": "L1",
        **values,
    }


def test_master_list_accepts_mixed_directions_and_defaults_missing_level(tmp_path, monkeypatch):
    client, manager = _client(tmp_path, monkeypatch)
    try:
        before = client.get("/api/database/repeated-records").json()["total"]
        first = f"eal-up-{uuid.uuid4().hex}"
        second = f"eal-down-{uuid.uuid4().hex}"
        response = client.post("/api/database/repeated-records/import", json={
            "master_list": True,
            "records": [
                _row(first),
                _row(second, line="TML", track="DN", level=None),
            ],
        })
        assert response.status_code == 200, response.text
        assert response.json()["created_count"] == 2
        assert response.json()["defaulted_level_count"] == 1
    finally:
        manager.reset_instance()


def test_master_list_rejects_conflicting_line_before_write(tmp_path, monkeypatch):
    client, manager = _client(tmp_path, monkeypatch)
    try:
        before = client.get("/api/database/repeated-records").json()["total"]
        response = client.post("/api/database/repeated-records/import", json={
            "master_list": True,
            "line": "EAL",
            "records": [_row("eal"), _row("tml", line="TML")],
        })
        assert response.status_code == 422
        assert "第 3 列" in response.json()["detail"]
        assert client.get("/api/database/repeated-records").json()["total"] == before
    finally:
        manager.reset_instance()


@pytest.mark.parametrize("line,track,section", [
    ("LAR AEL UT", "", ""),
    ("TKS", "UT", "TKS"),
    ("EAL", "S1", "LOW"),
])
def test_master_list_normalizes_legacy_contexts(tmp_path, monkeypatch, line, track, section):
    client, manager = _client(tmp_path, monkeypatch)
    try:
        response = client.post("/api/database/repeated-records/import", json={
            "master_list": True,
            "records": [_row(f"{line}-row", line=line, track=track, section=section)],
        })
        assert response.status_code == 200, response.text
    finally:
        manager.reset_instance()
