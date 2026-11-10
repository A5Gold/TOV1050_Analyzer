"""Run-list contexts must agree with Exception Generator quick-fill settings."""
import json
from dataclasses import asdict
from pathlib import Path

import pytest

from app.core.tov1050_runs import TOV1050_RUN_PRESETS, all_run_presets, run_presets, task_coverage


def test_presets_preserve_shared_source_and_twenty_two_runs():
    source = json.loads((Path(__file__).resolve().parents[2] / "config" / "tov1050_runs.json").read_text(encoding="utf-8"))
    assert len(TOV1050_RUN_PRESETS) == len(source) == 22
    assert [asdict(item) for item in TOV1050_RUN_PRESETS] == [
        dict(line=row["line"], task_no=row["taskNo"], track=row["track"],
             section=row["section"], station_start=row["stationStart"],
             station_end=row["stationEnd"], task_code=row["taskCode"])
        for row in source
    ]


def test_tks_is_separate_from_mainline_and_down_direction_resolves():
    assert [item.task_no for item in run_presets("TKL", "TKS")] == ["U2", "D2"]
    assert [item.task_no for item in run_presets("TKL", "Mainline")] == ["U1", "D1"]
    assert [item.task_no for item in run_presets("TKL", "TKS", "DOWN")] == ["D2"]


def test_drl_passing_loop_remains_distinct_with_source_dt_track():
    assert [(item.task_no, item.track) for item in run_presets("DRL", "PL")] == [("PL", "DT")]
    assert [item.task_no for item in run_presets("DRL", "UT")] == ["U1"]


def test_partial_and_editable_tasks_are_informational_only():
    coverage = task_coverage("TWL", [" u1 ", "U1", "SPECIAL"])
    assert coverage == {
        "expected_tasks": ["U1", "D1"], "observed_tasks": ["SPECIAL", "U1"],
        "missing_tasks": ["D1"], "additional_tasks": ["SPECIAL"], "complete": False,
    }
    assert "can_save" not in coverage
    assert task_coverage("TWL", ["U1"], track="UT")["complete"] is True


@pytest.mark.parametrize("line", ["EAL", "TML", "LMC", "SIL"])
def test_no_legacy_or_unconfigured_route_is_added(line):
    with pytest.raises(ValueError):
        run_presets(line)


def test_full_run_list_includes_legacy_and_preserves_normal_duplicate_task_codes():
    rows = all_run_presets()
    legacy = all_run_presets(source_system="TOV640")
    assert len(rows) == 47
    assert len(legacy) == 23
    assert len({row["id"] for row in rows}) == len(rows)
    assert [row["taskNo"] for row in legacy if row["taskCode"] == "NS3"] == ["U2", "RAC U"]
    assert {row["track"] for row in legacy if row["line"] == "EAL" and row["taskNo"] in {"D1", "D2", "D3"}} == {"DT"}
    assert next(row for row in legacy if row["taskNo"] == "D4")["stationEnd"] == "HUH"


def test_unconfigured_sil_is_retained_but_not_given_analysis_capability():
    rows = all_run_presets(source_system="TOV1050")
    assert len(rows) == 24
    sil = [row for row in rows if row["line"] == "SIL"]
    assert len(sil) == 2
    assert all(not row["supported"] and row["unsupportedReason"] for row in sil)
    assert len(all_run_presets(source_system="TOV1050", supported_only=True)) == 22
    tks = [row for row in rows if row["sourceLine"] == "TKS"]
    assert all(row["line"] == "TKL" and row["section"] == "TKS" for row in tks)
