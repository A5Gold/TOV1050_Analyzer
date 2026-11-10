"""Cross-namespace identities, projections and filtered report exports."""
from datetime import date
from io import BytesIO
import json

from fastapi.testclient import TestClient
from openpyxl import load_workbook
import pytest

from app.core.database import DatabaseManager
from app.core.calculation.tov1050_wear_repository import save_cycle
from app.core.calculation.wear_cycle_analytics import build_dashboard, build_projection, build_remaining_life
from app.core.calculation.wear_unified_model import (
    adapt_tov1050_record, build_unified_excel, build_unified_workbench,
    list_unified_records, series_identity, version_fields,
)


def _payload(day="2025-01-01", thickness=12.0, *, branch="Mainline", track="UT", mode="report_chainage_median", line="TWL"):
    return {"cycle_date": day, "statistics_mode": mode, "algorithm_version": "report-v1",
        "preview_digest": f"{day}:{branch}:{track}:{mode}", "can_save": True,
        "records": [{"line": line, "branch": branch, "track": track,
            "direction": "UP" if track == "UT" else "DOWN", "tension_length": "A",
            "from_m": 0, "to_m": 100, "avg_wear_min": thickness, "wear_percentage": 20 + (12-thickness),
            "sd": .2, "sample_count": 10,
            "physical_intervals": [{"track": track, "from_m": 0, "to_m": 100, "closed": "both"}]}],
        "sources": [{"line": line, "branch": branch, "track": track, "filename": "input.xlsx", "sha256": "a"*64,
                     "acquisition_date": day, "acquisition_date_from": "2024-12-30", "acquisition_date_to": day,
                     "provenance": {"metadata_sha256": "b"*64}}]}


@pytest.fixture
def database(tmp_path):
    DatabaseManager.reset_instance()
    db = DatabaseManager(str(tmp_path / "unified.db"))
    yield db
    db.close()
    DatabaseManager.reset_instance()


def test_series_identity_separates_direction_branch_mode_and_physical_geometry():
    payload = _payload()
    row = adapt_tov1050_record(payload["records"][0], payload)
    assert row["acquisition_date_from"] == "2024-12-30"
    assert row["editable"] is False
    assert row["matrix_key"] == row["series_id"]
    for changes in ({"track": "DT"}, {"branch": "TKS"}, {"statistics_mode": "full_raw"},
                    {"physical_intervals": [{"track": "UT", "from_m": 10, "to_m": 100, "closed": "both"}]},
                    {"geometry": {"original_thickness_mm": 14}}):
        assert series_identity({**row, **changes}) != row["series_id"]
    assert series_identity({**row, "cycle_date": "2026-01-01", "metadata_fingerprints": ["changed-sha"],
                            "source_lineage": ["other-file"]}) == row["series_id"]


def test_all_five_read_models_keep_same_named_tl_distinct_and_do_not_fit_raw_to_report(database):
    with database.get_connection() as conn:
        for index, payload in enumerate([
            _payload(), _payload("2026-01-01", 11),
            _payload("2026-01-01", 12, track="DT"),
            _payload("2024-01-01", 13, mode="full_raw"),
            _payload("2026-01-01", 10, line="TKL", branch="TKS"),
        ]):
            save_cycle(conn, payload, index)
        records = list_unified_records(conn)
        assert len(records) == 5
        assert len({r["series_id"] for r in records}) == 4
        dashboard = build_dashboard(records, "TWL")
        assert len(dashboard["top_current_wear"]) == 3
        eligible = dashboard["top_max_rate"]
        assert len(eligible) == 1
        assert eligible[0]["observation_count"] == 2
        assert eligible[0]["statistics_mode"] == "report_chainage_median"
        assert eligible[0]["wear_rate_mm_per_year"] == pytest.approx(1, abs=.01)
        projected = build_projection(records, 10.2, date(2026, 1, 1))
        assert len(projected["line_groups"]["TWL"]["insufficient_data"]) == 2
        remaining = build_remaining_life(records, 10.2, date(2026, 1, 1))
        assert len(remaining["rows"]) == 4
        assert {r["line_group"] for r in remaining["rows"]} == {"TWL", "TKL"}
        workbench = build_unified_workbench(conn, "TWL", date_from="2026-01-01")
        assert len(workbench["columns"]) == 2
        assert len(workbench["matrix_rows"][0]["values"]) == 2
        assert len(workbench["records"]) == 2
        assert all(r["namespace"] == "tov1050" and not r["editable"] for r in workbench["records"])
        assert {r["observation_count"] for r in workbench["latest_summary"]} == {1, 2}
        assert workbench["data_versions"] == {"tov640": 0, "tov1050": 5}


def test_export_applies_same_date_and_qualified_tl_filters_and_retains_provenance(database):
    with database.get_connection() as conn:
        save_cycle(conn, _payload(), 0)
        save_cycle(conn, _payload("2026-01-01", 11), 1)
        save_cycle(conn, _payload("2026-01-01", 12, track="DT"), 2)
        selected = list_unified_records(conn)[0]["series_id"]
        content = build_unified_excel(conn, line_group="TWL", selected_tension_length=selected, date_from="2026-01-01")
        book = load_workbook(BytesIO(content), read_only=True)
        values = list(book["Wire Wear"].values)
        assert len(values) == 2
        row = dict(zip(values[0], values[1]))
        assert row["cycle_date"] == "2026-01-01"
        assert row["track"] == "UT"
        assert row["statistics_mode"] == "report_chainage_median"
        assert row["series_id"] == selected
        assert json.loads(row["physical_intervals"])[0]["closed"] == "both"
        assert "Export Info" in book.sheetnames
        book.close()


def test_vector_version_changes_for_either_repository_without_max_masking(database):
    from app.core.calculation.wear_cycle_repository import bump_data_version
    with database.get_connection() as conn:
        save_cycle(conn, _payload(), 0)
        original = version_fields(conn)
        bump_data_version(conn)
        conn.commit()
        changed = version_fields(conn)
        assert original["data_versions"] == {"tov640": 0, "tov1050": 1}
        assert changed["data_versions"] == {"tov640": 1, "tov1050": 1}
        assert changed["unified_data_version"] != original["unified_data_version"]


def test_constant_report_history_has_no_invented_wear_rate_or_lifetime():
    first, second = _payload(), _payload("2026-01-01", 12)
    records = [adapt_tov1050_record(p["records"][0], p) for p in (first, second)]
    result = build_remaining_life(records, 10.2, date(2026, 1, 1))
    assert result["rows"][0]["trend_status"] == "non_positive_rate"
    assert result["rows"][0]["remaining_days"] is None
    assert result["rows"][0]["curve"] == []


def test_http_workbench_all_analytics_export_and_namespace_guard(database, monkeypatch):
    from app.main import app
    from app.api.endpoints import wear_records
    monkeypatch.setattr(wear_records, "get_database", lambda: database)
    with database.get_connection() as conn:
        save_cycle(conn, _payload(), 0)
    client = TestClient(app)
    workbench = client.get("/api/calculation/wear-records/workbench?line_group=TWL")
    assert workbench.status_code == 200, workbench.text
    row = workbench.json()["records"][0]
    assert row["namespace"] == "tov1050"
    assert row["editable"] is False
    dashboard = client.get("/api/calculation/wear-records/dashboard?line_group=TWL")
    assert dashboard.status_code == 200
    assert dashboard.json()["line_groups"]["TWL"]["top_current_wear"][0]["series_id"] == row["series_id"]
    projection = client.get("/api/calculation/wear-records/projection").json()
    assert len(projection["line_groups"]["TWL"]["insufficient_data"]) == 1
    remaining = client.get("/api/calculation/wear-records/remaining-life").json()
    assert remaining["rows"][0]["trend_status"] == "insufficient_data"
    export = client.get("/api/calculation/wear-records/export.xlsx?line_group=TWL")
    assert export.status_code == 200
    assert export.content[:2] == b"PK"
    rejected = client.post("/api/calculation/wear-records/changes", json={"operations": [{"kind": "delete_cell",
        "key": {"namespace": "tov1050", "line_group": "EAL", "line_class": "EAL", "cycle_date": "2025-01-01", "tension_length": "A"}}]})
    assert rejected.status_code == 422
    assert "read-only" in rejected.json()["detail"]


def test_legacy_proof_is_not_inferred_for_old_records_or_combined_with_manual_edits(database):
    from dataclasses import replace
    from decimal import Decimal
    from datetime import datetime, timezone
    from app.core.calculation.wear_cycle_repository import save_analysis_cycle
    from app.core.calculation.wear_cycle_types import AggregatedWearRecord, BusinessKey, CyclePreview, PhysicalInterval, SegmentCoverage
    record = AggregatedWearRecord(BusinessKey("EAL", date(2025, 1, 1), "28", "EAL"),
        "UP", Decimal(0), Decimal(100), 12, 20, .1, False, (), ("old.xlsx",),
        (PhysicalInterval("UP", Decimal(0), Decimal(100)),))
    segment = SegmentCoverage("U1", True, 100, (), ("old.xlsx",), (date(2025, 1, 1),))
    preview = CyclePreview("EAL", date(2025, 1, 1), (record,), (segment,), (), (), (), True,
                           datetime.now(timezone.utc), "EAL")
    with database.get_connection() as conn:
        save_analysis_cycle(conn, preview)
        next_record = replace(record, key=replace(record.key, cycle_date=date(2026, 1, 1)), avg_wear_min=11)
        next_preview = replace(preview, cycle_date=date(2026, 1, 1), records=(next_record,))
        save_analysis_cycle(conn, next_preview, statistics_mode="report_chainage_median", algorithm_version="report-v1")
        rows = list_unified_records(conn)
        assert [row["statistics_mode"] for row in rows] == ["legacy_unknown", "report_chainage_median"]
        life = build_remaining_life(rows, 10.2, date(2026, 1, 1))
        assert len(life["rows"]) == 2
        assert all(row["trend_status"] == "insufficient_data" for row in life["rows"])
        workbench = build_unified_workbench(conn, "EAL", line_class="EAL")
        assert len(workbench["latest_summary"]) == 2
        assert all(row["observation_count"] == 1 for row in workbench["latest_summary"])
        assert len({column["matrix_key"] for column in workbench["columns"]}) == 2
        lmc_record = replace(record, key=replace(record.key, line_class="LMC"))
        lmc_preview = replace(preview, line_class="LMC", records=(lmc_record,))
        save_analysis_cycle(conn, lmc_preview)
        parent = build_unified_workbench(conn, "EAL")
        assert len(parent["records"]) == 3
        assert len(parent["columns"]) == 3
        assert {row["line_class"] for row in parent["records"]} == {"EAL", "LMC"}
        assert len({column["matrix_key"] for column in parent["columns"]}) == 3
        lmc_only = build_unified_workbench(conn, "EAL", line_class="LMC")
        assert len(lmc_only["records"]) == 1
        assert lmc_only["records"][0]["matrix_key"] == "28"
        conn.execute("UPDATE wire_wear_cycle_records SET updated_at='2026-01-02' WHERE cycle_date='2026-01-01'")
        conn.commit()
        changed = list_unified_records(conn, line_class="EAL")
        assert changed[1]["statistics_mode"] == "manual_override:report_chainage_median"


def test_sync_provenance_row_is_removed_before_unknown_sync_data_can_be_read(database):
    from app.core.calculation.wear_cycle_io import SyncAction, _apply_action
    key = ("EAL", "EAL", "2026-01-01", "28")
    record = {"line_group": "EAL", "line_class": "EAL", "cycle_date": key[2],
              "tension_length": "28", "track": "UP", "from_m": 0, "to_m": 100,
              "avg_wear_min": 12, "wear_percentage": 20,
              "created_at": "2026-01-01T00:00:00+00:00", "updated_at": "2026-01-01T00:00:00+00:00"}
    with database.get_connection() as conn:
        _apply_action(conn, SyncAction(key, "create", record=record), {}, "package-1")
        record_id = conn.execute("SELECT record_id FROM wire_wear_cycle_records").fetchone()[0]
        conn.execute("CREATE TABLE wire_wear_record_provenance (record_id INTEGER PRIMARY KEY, statistics_mode TEXT NOT NULL, algorithm_version TEXT NOT NULL)")
        conn.execute("INSERT INTO wire_wear_record_provenance VALUES (?, 'report_chainage_median', 'v1')", (record_id,))
        assert list_unified_records(conn)[0]["statistics_mode"] == "report_chainage_median"
        # Even a conflict resolution with equal timestamps cannot preserve a
        # proof that the incoming package does not contain.
        _apply_action(conn, SyncAction(key, "update", record={**record, "avg_wear_min": 11}), {}, "package-2")
        assert conn.execute("SELECT COUNT(*) FROM wire_wear_record_provenance").fetchone()[0] == 0
        row = list_unified_records(conn)[0]
        assert row["statistics_mode"] == "legacy_unknown"
        assert row["avg_wear_min"] == 11


from app.core.line_registry import LINE_CATALOG

REPORT_CONTEXTS = [(line, branch["branch"]) for line, catalog in LINE_CATALOG.items()
                   if catalog["source_system"] == "TOV1050" for branch in catalog["branches"]]


@pytest.mark.parametrize("line,branch", REPORT_CONTEXTS)
def test_catalog_parent_and_branch_available_across_all_read_apis(database, monkeypatch, line, branch):
    from app.main import app
    from app.api.endpoints import wear_records
    monkeypatch.setattr(wear_records, "get_database", lambda: database)
    with database.get_connection() as conn:
        for version, (parent, scope) in enumerate(REPORT_CONTEXTS):
            payload = _payload(line=parent, branch=scope)
            payload["preview_digest"] = f"{parent}:{scope}:2025-01-01"
            save_cycle(conn, payload, version)
    client = TestClient(app)
    base = "/api/calculation/wear-records"
    parent_records = client.get(f"{base}/workbench", params={"line_group": line})
    assert parent_records.status_code == 200, parent_records.text
    expected_branches = {scope for parent, scope in REPORT_CONTEXTS if parent == line}
    assert {row["branch"] for row in parent_records.json()["records"]} == expected_branches
    scoped = client.get(f"{base}/workbench", params={"line_group": line, "line_class": branch})
    assert scoped.status_code == 200, scoped.text
    body = scoped.json()
    assert len(body["records"]) == 1
    record = body["records"][0]
    assert (record["line_group"], record["branch"], record["tension_length"]) == (line, branch, "A")
    assert record["editable"] is False
    assert len(body["columns"]) == 1
    assert body["matrix_rows"][0]["values"] == {record["series_id"]: 12}
    assert body["latest_summary"][0]["trend_status"] == "insufficient_data"
    dashboard = client.get(f"{base}/dashboard", params={"line_group": line})
    assert dashboard.status_code == 200
    assert {row["branch"] for row in dashboard.json()["line_groups"][line]["top_current_wear"]} == expected_branches
    assert dashboard.json()["line_groups"][line]["top_max_rate"] == []
    projection = client.get(f"{base}/projection")
    assert projection.status_code == 200
    projected = projection.json()["line_groups"][line]["insufficient_data"]
    assert {row["branch"] for row in projected} == expected_branches
    life = client.get(f"{base}/remaining-life")
    assert life.status_code == 200
    life_rows = [row for row in life.json()["rows"] if row["line_group"] == line]
    assert {row["branch"] for row in life_rows} == expected_branches
    assert all(row["remaining_days"] is None and row["trend_status"] == "insufficient_data" for row in life_rows)
    exported = client.get(f"{base}/export.xlsx", params={"line_group": line, "line_class": branch})
    assert exported.status_code == 200
    book = load_workbook(BytesIO(exported.content), read_only=True)
    values = list(book["Wire Wear"].values)
    assert len(values) == 2
    excel_row = dict(zip(values[0], values[1]))
    assert (excel_row["line_group"], excel_row["branch"], excel_row["series_id"]) == (line, branch, record["series_id"])
    book.close()
