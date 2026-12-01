from pathlib import Path
import pytest
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_capabilities import TensionLengthInterval, sweep_approved_intervals, MetadataCapabilityError

CONFIG = Path(__file__).resolve().parents[2] / "config"


def test_approved_wide_metadata_keeps_points_and_reports_listed_tl_scopes():
    manager = TOV1050MetadataManager(CONFIG / "ISL metadata.xlsx")
    points = manager.get_bracket_points("ISL", "Mainline", "UT")
    cr = points[points.tension_length == "CR289"]
    assert len(cr) == 31
    assert (cr.chainage_m.min(), cr.chainage_m.max()) == (99731, 99991)
    assert cr.source_excel_row.notna().all()
    assert cr.source_workbook.str.endswith("TOV1050 TL-BK No.xlsx").all()
    capabilities = manager.get_capabilities("ISL", "Mainline", "UT")
    assert capabilities["overlap_state"] == "listed_tl_set"
    assert capabilities["enrichment_source"] == "wide_excel"
    assert capabilities["capabilities"]["bracket_points"]["status"] == "available"
    assert capabilities["capabilities"]["tension_length_intervals"]["status"] == "partial"
    assert capabilities["capabilities"]["tension_length_intervals"]["count"] > 0
    for method in (manager.get_tension_length_lookup, manager.get_tension_length_source_rows):
        with pytest.raises(MetadataCapabilityError, match="ISL metadata.xlsx/ISL/Mainline/UT"):
            method("ISL", "UT", "Mainline")


def test_legacy_point_only_fixture_does_not_imply_physical_intervals(tmp_path):
    import json
    from openpyxl import Workbook
    from app.core.tov1050_approved_intervals import ApprovedIntervalProvider
    path = tmp_path / "ISL metadata.xlsx"
    book = Workbook()
    book.active.title = "Exception Boundarys"
    sheet = book.create_sheet("ISL UT")
    sheet.append(["Track Type", "Track Type FromM", "Track Type ToM", None,
                  "Bracket FromM", "Tension Length", "Bracket"])
    sheet.append(["Tangent", 0, 100, None, 10, "1", "1-001"])
    sheet.append([None, None, None, None, 90, "1", "1-002"])
    provenance = book.create_sheet("__provenance__")
    provenance.append(["source_sheet", "source_row", "classification", "components_json"])
    for row, position, bracket in ((2, 10, "1-001"), (3, 90, "1-002")):
        provenance.append(["ISL UT", row, "normal", json.dumps([
            {"from_m": position, "candidate_bracket": bracket}])])
    book.save(path)
    manager = TOV1050MetadataManager(path)
    points = manager.get_bracket_points("ISL", "Mainline", "UT")
    assert points.chainage_m.tolist() == [10, 90]
    assert isinstance(manager.approved_interval_provider(), ApprovedIntervalProvider)
    for position in (10, 50, 90):
        evidence = manager.enrichment_evidence(position, "ISL", "Mainline", "UT")
        assert evidence["Tension Length"] is None
        assert evidence["Overlap"] is None
    for method in (manager.get_tension_length_lookup, manager.get_tension_length_source_rows):
        with pytest.raises(MetadataCapabilityError, match="missing approved TensionLengthInterval"):
            method("ISL", "UT", "Mainline")


def test_legal_colocation_and_landmarks_preserve_multiplicity():
    manager = TOV1050MetadataManager(CONFIG / "LAR_AEL metadata.xlsx")
    points = manager.get_bracket_points("AEL", "Mainline", "UT")
    at = points[points.chainage_m == 24540]
    assert {"303-013", "307-001"}.issubset(set(at.bracket))
    assert set(points.classification) <= {"normal", "termination"}
    landmarks = manager.get_landmark_points("AEL", "Mainline", "UT")
    assert not set(landmarks.classification) - {"landmark"}


def tl(start, end, name):
    return TensionLengthInterval(start, end, name, "test-approved", f"engineering:{name}")


def test_sweep_preserves_contact_triple_overlap_unknown_and_single_point():
    atoms = sweep_approved_intervals([tl(0, 2, "A"), tl(2, 4, "B"), tl(2, 3, "C"), tl(2, 2, "D"), tl(5, 6, "E"), tl(1, 3, "F")])
    contact = next(x for x in atoms if x.from_m == x.to_m == 2)
    assert contact.active_tension_lengths == ("A", "B", "C", "D", "F")
    assert contact.closed == "both"
    span = next(x for x in atoms if (x.from_m, x.to_m) == (2, 3))
    assert span.active_tension_lengths == ("B", "C", "F")
    assert span.closed == "neither"
    gap = next(x for x in atoms if (x.from_m, x.to_m) == (4, 5))
    assert gap.state == "unknown" and gap.active_tension_lengths == ()
    assert atoms[0].state == "known_non_overlap"
    with pytest.raises(ValueError, match="approval"):
        TensionLengthInterval(0, 1, "A", "", "source")


def test_tks_isolated_from_mainline():
    tks = TOV1050MetadataManager(CONFIG / "TKS metadata.xlsx")
    assert not tks.get_bracket_points("TKL", "TKS", "DT").empty
    with pytest.raises(ValueError, match="not found"):
        tks.get_bracket_points("TKL", "Mainline", "DT")


@pytest.mark.parametrize("route", ["/wear", "/upload"])
def test_wear_consumers_reject_unapproved_tov1050_geometry(monkeypatch, route):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.endpoints import calculation
    from app.core.calculation.excel_parser import ChartDataRecord
    record = ChartDataRecord("2026-10-23", "AEL", "UT", "Mainline", "", "SHO", "AWE", "303", 24540, 11, "Curve", None)
    monkeypatch.setattr(calculation, "parse_exception_report", lambda _, **kwargs: ([], [record]))
    monkeypatch.setattr(calculation, "get_config_dir", lambda: CONFIG)
    app = FastAPI()
    app.include_router(calculation.router)
    response = TestClient(app).post("/calculation"+route, data={"line":"AEL"}, files={"files":("report.xlsx",b"parser-mocked","application/octet-stream")})
    assert response.status_code == 422
    detail = response.json()["detail"]
    message = detail["message"] if isinstance(detail, dict) else detail
    assert "LAR_AEL metadata.xlsx/AEL/Mainline/UT" in message
    assert "missing approved TensionLengthInterval" in message


def test_required_drl_missing_direction_stops_before_detector(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.endpoints import analysis
    monkeypatch.setattr(analysis,"CONFIG_DIR",CONFIG)
    def forbidden(*args, **kwargs):
        raise AssertionError("Detector must not run for a missing direction sheet")
    monkeypatch.setattr(analysis.ExceptionDetector, "analyze", forbidden)
    app=FastAPI()
    app.include_router(analysis.router)
    sample=CONFIG.parent / "docs/TOV1050_Migration/Raw data/AEL/20260822_AEL_UT_SHO_AWE.csv"
    response=TestClient(app).post("/analyze",json=dict(file_path=str(sample),line="DRL",track="DT",section="Mainline",date_str="20261023"))
    assert response.status_code == 400
    assert "Failed to load sheet 'DRL DT'" in response.json()["detail"]


@pytest.fixture
def drl_route_manager(tmp_path):
    from openpyxl import Workbook

    workbook = Workbook()
    boundaries = workbook.active
    boundaries.title = 'Exception Boundarys'
    boundaries.append(['Line', 'Class', 'UT Track FromM', 'UT Track ToM', 'PL Track FromM', 'PL Track ToM'])
    boundaries.append(['DRL', 'Open', 41000, 45000, 41000, 41999])
    boundaries.append(['DRL', 'Tunnel', 46000, 47000, 42000, 45000])
    header = ['Landmark FromM', 'Landmark ToM', 'Landmark', 'Overlap FromM', 'Overlap ToM',
              'Overlap', 'Tension Length', 'Track Type', 'Track Type FromM', 'Track Type ToM', 'Interval Closed']
    mainline = workbook.create_sheet('DRL UT')
    mainline.append(header)
    mainline.append([41000, 45000, 'Mainline landmark', 41000, 45000, 'N', '482', 'Tangent', 41000, 45000, 'both'])
    passing_loop = workbook.create_sheet('DRL PL')
    passing_loop.append(header)
    passing_loop.append([42000, 44000, 'PL landmark', 41900, 42100, 'N', '481', 'Curve', 42000, 42500, 'both'])
    passing_loop.append([None, None, None, None, None, None, None, 'Curve', 42501, 44000, None])
    path = tmp_path / 'DRL metadata.xlsx'
    workbook.save(path)
    return TOV1050MetadataManager(path)


def test_drl_passing_loop_switches_all_sources_at_its_outer_limits(drl_route_manager):
    import pandas as pd
    from app.core.analyzers import ExceptionDetector
    from app.core.chainage_reduction import annotate_raw_samples

    manager = drl_route_manager
    detector = ExceptionDetector(manager)
    points = pd.DataFrame({'Chainage': [41999.8, 42000, 43000, 44000, 44000.2]})
    coverage = manager.require_measurement_coverage(points.Chainage, 'DRL', 'PL', 'UT')
    assert all(entry['uncovered_rows'] == 0 for entry in coverage.values())
    detector._map_class_info(points, 'DRL', 'UT', 'PL')
    detector._map_track_info(points, 'DRL', 'PL', 'UT')
    assert points['Class'].tolist() == ['Open', 'Tunnel', 'Tunnel', 'Tunnel', 'Open']
    assert points['Track Type'].tolist() == ['Tangent', 'Curve', 'Curve', 'Curve', 'Tangent']
    assert points['Tension Length'].fillna('').tolist() == ['482', '481', '', '', '482']
    assert points['Landmark'].tolist() == ['Mainline landmark', 'PL landmark', 'PL landmark', 'PL landmark', 'Mainline landmark']
    assert points['metadata_segment_id'].tolist() == [0, 1, 1, 1, 2]
    assert annotate_raw_samples(points.drop(columns=['Tension Length', 'Overlap', 'Landmark']))['segment_id'].tolist() == [0, 1, 1, 1, 2]
    assert [manager.enrichment_evidence(pos, 'DRL', 'PL', 'UT')['source_sheet'] for pos in points.Chainage] == [
        'DRL UT', 'DRL PL', 'DRL PL', 'DRL PL', 'DRL UT',
    ]
    boundaries = manager.get_boundaries_for_plot('DRL', 'UT', 'PL')
    assert boundaries.loc[boundaries.FromM.lt(46000)].values.tolist() == [
        ['Open', 41000, 42000], ['Tunnel', 42000, 44000], ['Open', 44000, 45000],
    ]


def test_drl_passing_loop_reports_internal_gaps_and_outside_mainline_gaps(drl_route_manager):
    import pandas as pd

    manager = drl_route_manager
    with pytest.raises(MetadataCapabilityError, match=r'track_intervals sheet=DRL PL: 1/1.*42500\.2'):
        manager.require_measurement_coverage(pd.Series([42500.2]), 'DRL', 'PL', 'UT')
    with pytest.raises(MetadataCapabilityError, match=r'track_intervals_mainline sheet=DRL UT: 1/1.*47000\.0'):
        manager.require_measurement_coverage(pd.Series([47000.0]), 'DRL', 'PL', 'UT')
