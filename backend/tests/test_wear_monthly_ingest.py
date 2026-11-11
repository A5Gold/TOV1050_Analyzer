from io import BytesIO
from decimal import Decimal

import pandas as pd
import pytest
from fastapi import UploadFile
from openpyxl import Workbook

from app.core.calculation import wear_monthly_ingest as ingest


def test_exact_chainage_min_and_invalid_values():
    assert ingest.exact_min([(100, 12), (100.0, 11), (100.1, 10),
                             (float("nan"), 3), (101, float("inf"))]) == [(100, 11), (100.1, 10)]


def test_full_tl_classification_positive_overlap_and_ocs_evidence():
    intervals = [dict(from_m=100, to_m=200)]
    assert ingest.classify_intervals(intervals, [(199, 210, "ORCR")]) == "ORCR"
    assert ingest.classify_intervals(intervals, [(200, 210, "ORCR")]) == "unknown"
    assert ingest.classify_intervals(intervals, [(100, 150, "OCS"), (150, 200, "OCS")]) == "OCS"
    assert ingest.classify_intervals(intervals, [(100, 149, "OCS"), (150, 200, "OCS")]) == "unknown"
    assert ingest.classify_intervals(intervals, [(100, 200, "OCS"), (150, 151, "ORCR")]) == "ORCR"


def test_wide_boundary_point_atoms_use_explicit_ocs_evidence():
    intervals = [dict(from_m=100, to_m=100), dict(from_m=100, to_m=200), dict(from_m=200, to_m=200)]
    assert ingest.classify_intervals(intervals, [(100, 200, "OCS"), (200, 210, "ORCR")]) == "OCS"
    assert ingest.classify_intervals(intervals, [(100.1, 200, "OCS")]) == "unknown"


def test_sil_unready():
    with pytest.raises(ValueError, match="尚未就緒"):
        ingest.load_roster("SIL")


def test_batch_exact_min_does_not_mix_directions_and_preserves_identity(monkeypatch):
    roster = []
    for track in ["UT", "DT"]:
        row = ingest._identity("TWL", "Mainline", track, "TL1",
                               [dict(track=track, from_m=100, to_m=200, closed="both")])
        row.update(wire_type="OCS", metadata_fingerprint="meta")
        roster.append(row)
    monkeypatch.setattr(ingest, "load_roster", lambda line: roster)
    sources = [dict(filename=f"{track}.xlsx", line="TWL", branch="Mainline", track=track,
                    direction="UP" if track == "UT" else "DOWN", section="",
                    declared_chart_data_mode="chainage_median") for track in ["UT", "UT", "DT"]]
    monkeypatch.setattr(ingest, "identify_reports", lambda *args: (sources, "2026-11-11"))
    frames = iter([[(100, 12), (100.1, 10)], [(100, 11)], [(100, 8)]])
    monkeypatch.setattr(ingest, "load_report", lambda *args: (
        pd.DataFrame(next(frames), columns=["Chainage", "wear_min"]),
        dict(declared_chart_data_mode="chainage_median")))
    uploads = [UploadFile(filename=f"{i}.xlsx", file=BytesIO(str(i).encode())) for i in range(3)]
    result = ingest.build_batch(uploads, "TWL", "2026-11-11")
    actual = {row["track"]: row for row in result["records"]}
    assert actual["UT"]["avg_wear_min"] == 10.5
    assert actual["DT"]["avg_wear_min"] == 8
    assert actual["UT"]["series_id"] == roster[0]["series_id"]
    assert actual["UT"]["physical_intervals"] == roster[0]["physical_intervals"]
    assert len(actual["UT"]["source_lineage"]) == 2
    assert result["missing_inside"]["status"] == "unknown"
    assert result["can_save"]
    assert all(upload.file.tell() == 0 for upload in uploads)


def test_identity_changes_for_scope_and_mode_geometry():
    interval = [dict(track="UT", from_m=1, to_m=2, closed="both")]
    first = ingest._identity("TKL", "Mainline", "UT", "same", interval)
    second = ingest._identity("TKL", "TKS", "UT", "same", interval)
    assert first["series_id"] != second["series_id"]


def test_boundary_workbook_uses_cr_not_class_and_preserves_direction(tmp_path):
    path = tmp_path / "TWL metadata.xlsx"
    book = Workbook()
    sheet = book.active
    sheet.title = "Exception Boundarys"
    sheet.append(["Line", "Class", "C/R", "UP Track FromM", "UP Track ToM", "DN Track FromM", "DN Track ToM"])
    sheet.append(["TWL", "ORCR", "OCS", 0, 100, 300, 200])
    sheet.append(["TWL", "Tunnel", "ORCR", 90, 110, 400, 300])
    book.save(path)
    assert ingest._boundaries(path, "TWL", "Mainline", "UT") == [(0, 100, "OCS"), (90, 110, "ORCR")]
    assert ingest._boundaries(path, "TWL", "Mainline", "DT") == [(200, 300, "OCS"), (300, 400, "ORCR")]


def test_interval_selection_preserves_open_shared_endpoints():
    points = [(100, 10), (101, 11), (102, 12)]
    interval = dict(from_m=100, to_m=102, closed="neither")
    assert ingest._interval_points(points, [100, 101, 102], [interval, interval]) == [(101, 11)]


def test_legacy_chart_tl_hint_is_preserved_and_ambiguous_row_is_diagnostic():
    from app.core.calculation.wear_cycle_types import MetadataInterval
    intervals = [MetadataInterval(tension_length=tl, track="UP", from_m=Decimal(100),
                 to_m=Decimal(200), sheet_name="EAL UP", section=section,
                 source_tension_lengths=(tl,)) for tl, section in [("EA001", "Mainline"), ("EA002", "RAC")]]
    index = ingest.build_measurement_resolution_index("EAL", intervals)
    book = Workbook()
    sheet = book.active
    sheet.title = "ChartData"
    sheet.append(["Chainage", "wear_min", "Tension Length", "Section"])
    sheet.append([150, 12, "EA001", "Mainline"])
    sheet.append([150, 11, "EA002", "RAC"])
    sheet.append([151, 10, None, None])
    output = BytesIO()
    book.save(output)
    output.seek(0)
    upload = UploadFile(filename="test.xlsx", file=output)
    source = dict(line="EAL", track="UP", filename="test.xlsx", section="")
    frame = pd.DataFrame([(150, 12, 2), (150, 11, 3), (151, 10, 4)],
                         columns=["Chainage", "wear_min", "source_row_number"])
    groups, errors = ingest._legacy_tl_points(upload, source, frame, index)
    assert groups == {"EA001": [(150, 12)], "EA002": [(150, 11)]}
    assert len(errors) == 1 and errors[0]["source_row"] == 4
    assert errors[0]["code"] == "legacy_tl_resolution"
    assert upload.file.tell() == 0


def test_roster_cache_invalidates_on_source_digest_and_returns_independent_rows(tmp_path, monkeypatch):
    path = tmp_path / "TWL metadata.xlsx"
    path.write_bytes(b"version-one")
    monkeypatch.setattr(ingest, "get_config_dir", lambda: tmp_path)
    calls = []
    monkeypatch.setattr(ingest, "_load_roster", lambda line: calls.append(line) or [{"version": path.read_text()}])
    ingest._cached_roster.cache_clear()
    first = ingest.load_roster("TWL")
    first[0]["version"] = "caller mutation"
    assert ingest.load_roster("TWL") == [{"version": "version-one"}]
    assert len(calls) == 1
    path.write_bytes(b"version-two")
    assert ingest.load_roster("TWL") == [{"version": "version-two"}]
    assert len(calls) == 2
    ingest._cached_roster.cache_clear()
