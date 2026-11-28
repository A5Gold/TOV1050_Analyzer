from __future__ import annotations

import pandas as pd
import pytest
from openpyxl import Workbook

from app.core.analyzers import ExceptionDetector
from app.core.tov1050_metadata import TOV1050MetadataManager


LS_HEADERS = ["Line", "Track", "FromM", "ToM", "Low Height L1"]


def _write_workbook(path, ls_rows):
    book = Workbook()
    threshold = book.active
    threshold.title = "threshold"
    threshold.append(
        [
            "Class",
            "Track Type",
            "Exc Type",
            "Low Height L1",
            "Low Height L2",
            "Low Height L3",
        ]
    )
    threshold.append(["Mainline", "both", "Low Height", 4500, 4600, 4700])
    ls = book.create_sheet("Location Specific Low Height")
    ls.append(LS_HEADERS)
    for row in ls_rows:
        ls.append(row)
    book.save(path)
    return TOV1050MetadataManager(path)


def test_location_specific_lookup_is_directional_and_includes_both_endpoints(tmp_path):
    manager = _write_workbook(
        tmp_path / "KTL metadata.xlsx",
        [
            ["KTL", "UT", 100, 200, 3870],
            ["KTL", "DT", 100, 200, 3890],
        ],
    )

    ut = manager.get_location_specific_low_height("KTL", "UT", pd.Series([99, 100, 200, 201]))
    dt = manager.get_location_specific_low_height("KTL", "DN", pd.Series([100, 200]))

    assert pd.isna(ut.iloc[[0, 3]]).all()
    assert ut.iloc[[1, 2]].tolist() == [3870, 3870]
    assert dt.tolist() == [3890, 3890]


@pytest.mark.parametrize("threshold", [3870, 3875, 3880, 3882, 3890])
def test_location_specific_l1_override_disables_l2_but_preserves_baseline_outside(tmp_path, threshold):
    manager = _write_workbook(
        tmp_path / "KTL metadata.xlsx",
        [["KTL", "UT", 100, 200, threshold]],
    )
    detector = ExceptionDetector(manager)
    thresholds = manager.get_all_thresholds()
    frame = pd.DataFrame(
        {
            "Chainage": [100, 125, 150, 175, 201],
            "height1": [threshold, threshold + 50, 4701, 4701, 4500],
            "height_min": [threshold, threshold + 50, 4701, 4701, 4500],
            "Class": ["Mainline"] * 5,
            "Track Type": ["Tangent"] * 5,
        }
    )

    result = detector._detect_scalar(
        frame,
        "height",
        "Low Height",
        thresholds,
        "min",
        "20261125",
        "UT",
        "KTL",
        "Mainline",
    )

    assert result["level"].tolist() == ["L1", "L1"]
    assert result["Threshold Value"].tolist() == [threshold, 4500]


def test_location_specific_threshold_sheet_rejects_conflicting_overlaps(tmp_path):
    manager = _write_workbook(
        tmp_path / "KTL metadata.xlsx",
        [
            ["KTL", "UT", 100, 200, 3870],
            ["KTL", "UT", 150, 250, 3880],
        ],
    )

    with pytest.raises(ValueError, match="overlap|重疊|conflict"):
        manager.get_location_specific_low_height("KTL", "UT", pd.Series([175]))


def test_other_exception_thresholds_are_not_location_overridden(tmp_path):
    manager = _write_workbook(
        tmp_path / "KTL metadata.xlsx",
        [["KTL", "UT", 100, 200, 3870]],
    )
    detector = ExceptionDetector(manager)
    thresholds = pd.DataFrame(
        [
            {
                "Class": "Mainline",
                "Track Type": "both",
                "Exc Type": "High Height",
                "High Height L1": 5500,
                "High Height L2": 5400,
            }
        ]
    )
    frame = pd.DataFrame(
        {
            "Chainage": [150],
            "height1": [5600],
            "height_min": [5600],
            "height_max": [5600],
            "Class": ["Mainline"],
            "Track Type": ["Tangent"],
        }
    )

    result = detector._detect_scalar(
        frame,
        "height",
        "High Height",
        thresholds,
        "max",
        "20261125",
        "UT",
        "KTL",
        "Mainline",
    )

    assert result.iloc[0]["level"] == "L1"
    assert result.iloc[0]["Threshold Value"] == 5500


def test_malformed_location_specific_range_is_rejected(tmp_path):
    manager = _write_workbook(
        tmp_path / "KTL metadata.xlsx",
        [["KTL", "UT", 200, 100, 3870]],
    )

    with pytest.raises(ValueError, match="invalid|range|FromM"):
        manager.get_location_specific_low_height("KTL", "UT", pd.Series([150]))
