"""Wear must validate actual report scope before engineering interpretation."""
import io
import os
import sys

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from app.api.endpoints import calculation
from app.main import app


def report_bytes(*, line="TKL", branch="TKS", track="DT", chart_line=None,
                 summary=True, metadata=True):
    workbook = Workbook()
    workbook.active.title = "Wire Wear"
    workbook.active.append(["ID", "Run Date", "Tension Length"])
    if summary:
        sheet = workbook.create_sheet("Summary")
        sheet.append(["line", "branch", "track", "Section"])
        sheet.append([line, branch, track, branch])
    if metadata:
        sheet = workbook.create_sheet("_Metadata")
        sheet.append(["key", "value"])
        for key, value in {"line": line, "branch": branch, "track": track}.items():
            sheet.append([key, value])
    sheet = workbook.create_sheet("ChartData")
    sheet.append(["task_run_date", "line", "branch", "track", "Section", "task_no",
                  "Chainage", "Tension Length", "wear_min"])
    sheet.append(["2026-11-05", chart_line or line, branch, track, branch, "D2", 65867.8, "590", 12.695])
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_tks_report_rejects_eal_before_metadata_or_chart_parser(monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail("mismatched report must not load engineering metadata or ChartData")

    monkeypatch.setattr(calculation, "_metadata_manager", unexpected)
    monkeypatch.setattr(calculation, "parse_exception_report", unexpected)
    with TestClient(app) as client:
        response = client.post("/api/calculation/wear", data={"line_group": "EAL"},
                               files={"files": ("20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx", report_bytes())})
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "actual TKL/TKS/DT" in detail
    assert "selected line group EAL" in detail
    assert "TOV1050 Exception Report workflow" in detail
    assert "measurement track must" not in detail


@pytest.mark.parametrize("endpoint", ["wear", "upload"])
def test_legacy_wear_endpoints_reject_mismatched_selected_line(endpoint):
    with TestClient(app) as client:
        response = client.post(f"/api/calculation/{endpoint}", data={"line": "EAL"},
                               files={"files": ("report.xlsx", report_bytes())})
    assert response.status_code == 422
    assert "actual TKL/TKS/DT" in str(response.json()["detail"])


def test_tks_legacy_line_alias_retains_parent_and_branch():
    with pytest.raises(calculation.MetadataValidationError, match="actual TKL/TKS/DT"):
        calculation._preflight_complete_cycle_report(
            "20261105_TKS_DT_TKS_LHP_TKO_Exception_Report.xlsx",
            report_bytes(line="TKS"), "EAL")


def test_mismatched_filename_is_not_accepted_as_selected_route():
    with pytest.raises(calculation.MetadataValidationError, match="incompatible line"):
        calculation._preflight_complete_cycle_report(
            "20261105_EAL_DN_Mainline_Exception_Report.xlsx", report_bytes(), "EAL")


def test_summary_metadata_conflict_is_reported_as_context_error():
    content = report_bytes(chart_line="EAL")
    # Preflight intentionally never decodes ChartData; full parsing checks it.
    calculation._preflight_complete_cycle_report("report.xlsx", content, "TKL")
    with pytest.raises(calculation.MetadataValidationError, match="context"):
        calculation._parse_complete_cycle_source("report.xlsx", content, "EAL")


def test_chart_only_identity_is_checked_before_dt_validation():
    content = report_bytes(summary=False, metadata=False)
    with pytest.raises(calculation.MetadataValidationError, match="actual TKL/TKS/DT"):
        calculation._parse_complete_cycle_source("report.xlsx", content, "EAL")


@pytest.mark.parametrize("line,track", [("EAL", "UP"), ("TML", "DN")])
def test_legacy_report_context_remains_accepted(line, track):
    content = report_bytes(line=line, branch="Mainline", track=track)
    calculation._preflight_complete_cycle_report("report.xlsx", content, line)


def test_cycle_preflight_keeps_different_source_directions_and_eal_branches_separate():
    for branch in ("Mainline", "LMC"):
        for track in ("UP", "DN"):
            content = report_bytes(line="EAL", branch=branch, track=track)
            # A cycle may combine directions/branches; compatibility is per file.
            calculation._preflight_complete_cycle_report("report.xlsx", content, "EAL")


def test_legacy_lmc_selection_normalizes_parent_without_losing_branch():
    calculation._preflight_complete_cycle_report(
        "report.xlsx", report_bytes(line="EAL", branch="LMC", track="DN"), "LMC")
    with pytest.raises(calculation.MetadataValidationError, match="incompatible branch"):
        calculation._preflight_complete_cycle_report(
            "report.xlsx", report_bytes(line="EAL", branch="Mainline", track="DN"), "LMC")


def test_preflight_detects_summary_metadata_disagreement():
    workbook = Workbook()
    workbook.active.title = "Wire Wear"
    workbook.create_sheet("ChartData")
    summary = workbook.create_sheet("Summary")
    summary.append(["line", "track"])
    summary.append(["TKL", "DT"])
    metadata = workbook.create_sheet("_Metadata")
    metadata.append(["line", "EAL"])
    output = io.BytesIO()
    workbook.save(output)
    with pytest.raises(calculation.MetadataValidationError, match="incompatible line"):
        calculation._preflight_complete_cycle_report("report.xlsx", output.getvalue(), "EAL")
