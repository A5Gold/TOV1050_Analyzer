"""Raw-sample TL averaging contract, independent of report median curves."""
import hashlib
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from app.core.calculation.tov1050_wear import calculate_tov1050_wear
from app.core.calculation.wear_calculator import calculate_wear_percentage
from app.core.line_registry import normalize_context
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider


@pytest.fixture
def wide_provider(tmp_path):
    path = tmp_path / "TWL metadata.xlsx"
    path.write_bytes(b"test source metadata")
    atoms = pd.DataFrame({
        "Overlap FromM": [0, 1, 2, 4, 8],
        "Overlap ToM": [1, 2, 3, 5, 8],
        "Tension Length": ["A", "A / B", "A", "C", "D"],
        "Overlap": ["N", "Y", "N", "N", "N"],
        "Interval Closed": ["both", "both", "neither", "left", "both"],
        "Landmark FromM": [None] * 5,
        "Landmark ToM": [None] * 5,
        "Landmark": [None] * 5,
    })
    manager = SimpleNamespace(config_path=path,
                              _wide_context=TOV1050MetadataManager._wide_context,
                              _load_sheet=lambda _: atoms)
    return WideExcelEnrichmentProvider(manager, {"TWL UT", "TWL DT", "TKS DT", "DRL PL"})


def calculate(frame, provider, **kwargs):
    return calculate_tov1050_wear(
        frame, provider=provider, context=kwargs.pop("context", normalize_context("TWL", "Mainline", "UT")),
        task_no="U1", source_sha256=hashlib.sha256(b"source CSV").hexdigest(), **kwargs,
    )


def test_all_active_tls_same_chainage_observations_and_sample_sd(wide_provider):
    frame = pd.DataFrame({"Chainage": [0, 1, 1, 1.5, 2, 2.5, 3],
                          "wear1": [10, 11, 12, 13, 11, 12, 13],
                          "wear2": [13.2] * 7,
                          "source_row_number": [102, 103, 104, 105, 106, 107, 108]})
    result = calculate(frame, wide_provider)
    records = {row["tension_length"]: row for row in result["records"]}
    a = records["A"]
    b = records["B"]
    assert a["sample_count"] == 6  # two A atoms share 1m; no double count
    assert b["sample_count"] == 4
    assert a["avg_wear_min"] == round(np.mean([10, 11, 12, 13, 11, 12]), 2)
    assert a["sd"] == round(np.std([10, 11, 12, 13, 11, 12], ddof=1), 2)
    assert a["wear_sum"] == 69
    assert a["mean_remaining_exact"] == 11.5
    assert a["wear_percentage"] == calculate_wear_percentage(11.5)
    assert result["audit"] == {"input_rows": 7, "invalid_chainage_rows": 0,
                                "invalid_wear_rows": 0, "unmapped_rows": 1,
                                "accepted_rows": 6, "expanded_tl_samples": 10,
                                "overlap_rows": 4}
    assert a["metadata_source_rows"] == [2, 3, 4]
    assert result["provenance"]["statistics_mode"] == "full_raw"
    assert result["provenance"]["source_row_identity"] == "source_row_number"
    assert frame.columns.tolist() == ["Chainage", "wear1", "wear2", "source_row_number"]


def test_exact_closure_singletons_gaps_and_invalid_rows(wide_provider):
    result = calculate(pd.DataFrame({"Chainage": [4, 5, 8, 9, np.nan, 0, 0],
                                     "wear_min": [12, 12, 12, 12, 12, np.inf, np.nan]}), wide_provider)
    assert {r["tension_length"] for r in result["records"]} == {"C", "D"}
    assert all(r["sample_count"] == 1 and r["sd"] is None for r in result["records"])
    assert result["audit"]["invalid_chainage_rows"] == 1
    assert result["audit"]["invalid_wear_rows"] == 2
    assert result["audit"]["unmapped_rows"] == 2


def test_shared_geometry_and_context_do_not_merge_branches_or_directions(wide_provider):
    frame = pd.DataFrame({"Chainage": [1], "wear_min": [12.695]})
    for line, branch, track, sheet in [("TWL", "Mainline", "DT", "TWL DT"),
                                       ("TKL", "TKS", "DT", "TKS DT"),
                                       ("DRL", "PL", "DT", "DRL PL")]:
        result = calculate(frame, wide_provider, context=normalize_context(line, branch, track))
        assert result["records"][0]["line"] == line
        assert result["records"][0]["branch"] == branch
        assert result["records"][0]["track"] == track
        assert result["provenance"]["metadata_source_sheet"] == sheet
        assert result["provenance"]["geometry"]["area_mm2"] == 120


def test_source_row_identity_stable_and_distinguishes_same_chainage_samples(wide_provider):
    frame = pd.DataFrame({"Chainage": [0, 0], "wear_min": [11, 13], "source_row_number": [102, 103]})
    first = calculate(frame, wide_provider)["records"][0]
    assert first["sample_count"] == 2
    assert calculate(frame, wide_provider)["records"][0]["measurement_identity_digest"] == first["measurement_identity_digest"]
    assert calculate(frame.iloc[:1], wide_provider)["records"][0]["measurement_identity_digest"] != first["measurement_identity_digest"]
    frame["source_row_number"] = [102, 102]
    with pytest.raises(ValueError, match="unique positive"):
        calculate(frame, wide_provider)


def test_median_input_and_legacy_context_rejected(wide_provider):
    frame = pd.DataFrame({"Chainage": [0], "wear_min": [12]})
    frame.attrs["chart_data_mode"] = "chainage_median"
    with pytest.raises(ValueError, match="full raw"):
        calculate(frame, wide_provider)
    frame.attrs.clear()
    with pytest.raises(ValueError, match="TOV1050 parent line"):
        calculate(frame, wide_provider, context=normalize_context("EAL", "Mainline", "UP"))


def test_metadata_sha_drift_rejected_before_and_after(wide_provider, monkeypatch):
    frame = pd.DataFrame({"Chainage": [0], "wear_min": [12]})
    original = wide_provider.context
    def changed_after_read(*args):
        context = original(*args)
        wide_provider.path.write_bytes(b"changed during calculation")
        return context
    monkeypatch.setattr(wide_provider, "context", changed_after_read)
    with pytest.raises(ValueError, match="changed during analysis"):
        calculate(frame, wide_provider)
    with pytest.raises(ValueError, match="changed during analysis"):
        calculate(frame, wide_provider)


def test_unrounded_statistics_allow_combining_sources(wide_provider):
    result = calculate(pd.DataFrame({"Chainage": [0, 0], "wear_min": [12.001, 12.002]}), wide_provider)
    row = result["records"][0]
    assert row["avg_wear_min"] == 12.0
    assert row["mean_remaining_exact"] == pytest.approx(12.0015)
    assert row["wear_sum"] == pytest.approx(24.003)
    assert row["m2"] == pytest.approx(0.0000005)


def test_finite_only_legacy_validation_and_unrepresentable_statistics(wide_provider):
    frame = pd.DataFrame({"Chainage": [0, 0, 0], "wear_min": [-1, 0, 14]})
    result = calculate(frame, wide_provider)
    assert result["records"][0]["sample_count"] == 3
    assert result["records"][0]["mean_remaining_exact"] == pytest.approx(13 / 3)
    with pytest.raises(ValueError, match="statistics must be finite"):
        calculate(pd.DataFrame({"Chainage": [0], "wear_min": [1e308]}), wide_provider)
