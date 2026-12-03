from io import BytesIO
from decimal import Decimal

import pandas as pd
import pytest
from fastapi import HTTPException, UploadFile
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


def test_legacy_ocs_rows_with_0_1m_export_precision_remain_contiguous():
    intervals = [dict(from_m=99_942, to_m=111_012)]
    assert ingest.classify_intervals(intervals, [(99_942, 111_011.9, "OCS"),
                                                 (111_012, 111_740.9, "OCS")]) == "OCS"
    assert ingest.classify_intervals(intervals, [(99_942, 111_011.8, "OCS"),
                                                 (111_012, 111_740.9, "OCS")]) == "unknown"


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
                    observed_sections=[dict(section="Mainline", first_m=100, last_m=last, from_m=100, to_m=last)],
                    declared_chart_data_mode="chainage_median") for track, last in [("UT", 100.1), ("UT", 100), ("DT", 100)]]
    monkeypatch.setattr(ingest, "identify_reports", lambda *args, **kwargs: (sources, "2026-11-11"))
    frames = iter([[(100, 12), (100.1, 10)], [(100, 11)], [(100, 8)]])
    monkeypatch.setattr(ingest, "load_report", lambda *args, **kwargs: (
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
    assert result["missing_inside"] == {"status": "inferred_from_observed_chainage", "records": []}
    assert result["can_save"]
    assert all(upload.file.tell() == 0 for upload in uploads)


def test_partial_report_lists_only_track_and_observed_chainage_candidates(monkeypatch):
    roster = []
    for track, start, end in [("DT", 100, 200), ("DT", 210, 230), ("UT", 100, 200), ("DT", 900, 1000)]:
        row = ingest._identity("TWL", "Mainline", track, f"{track}-{start}",
                               [dict(track=track, from_m=start, to_m=end, closed="both")])
        row.update(wire_type="OCS", metadata_fingerprint="meta")
        roster.append(row)
    monkeypatch.setattr(ingest, "load_roster", lambda line: roster)
    source = dict(filename="DT.xlsx", line="TWL", branch="Mainline", track="DT", direction="DOWN",
                  observed_sections=[dict(section="Mainline", first_m=250, last_m=150, from_m=150, to_m=250)],
                  section="Mainline", from_m=150, to_m=250, declared_chart_data_mode="chainage_median")
    monkeypatch.setattr(ingest, "identify_reports", lambda *args, **kwargs: ([source], "2026-11-11"))
    monkeypatch.setattr(ingest, "load_report", lambda *args, **kwargs: (
        pd.DataFrame([(160, 12), (240, 11)], columns=["Chainage", "wear_min"]),
        dict(declared_chart_data_mode="chainage_median")))
    upload = UploadFile(filename="DT.xlsx", file=BytesIO(b"test"))
    result = ingest.build_batch([upload], "TWL", None)
    assert {row["tension_length"] for row in result["missing_line"]} == {"DT-210"}
    assert result["missing_inside"]["records"] == result["missing_line"]
    assert result["observed_ranges"][0]["sources"][0]["first_m"] == 250
    assert result["can_save"]


def test_identity_changes_for_scope_and_mode_geometry():
    interval = [dict(track="UT", from_m=1, to_m=2, closed="both")]
    first = ingest._identity("TKL", "Mainline", "UT", "same", interval)
    second = ingest._identity("TKL", "TKS", "UT", "same", interval)
    assert first["series_id"] != second["series_id"]


def test_observed_inter_file_gap_checks_metadata_even_if_tl_is_partly_measured():
    def evidence(name, first, last):
        return dict(filename=name, section="Mainline", first_m=first, last_m=last,
                    from_m=min(first, last), to_m=max(first, last))

    def identity(tl, start, end, section="Mainline"):
        return ingest._identity("TML", "Mainline", "UP", tl,
                                [dict(track="UP", from_m=start, to_m=end, closed="both")], section)

    files = {("Mainline", "UP", "MAINLINE"): [
        evidence("last.xlsx", 250, 200), evidence("first.xlsx", 100, 150),
        evidence("middle.xlsx", 140, 160),
    ]}
    present = identity("12", 150, 165)
    roster = [present, identity("13", 170, 180), identity("14", 155, 160),
              identity("T3", 170, 180), identity("X36", 170, 180), identity("X15", 170, 180),
              identity("99", 170, 180, "RAC"), identity("15", 200, 200)]
    observed, missing = ingest._observed_coverage(files, roster, {present['series_id']})
    assert observed[0]['gaps'] == [dict(from_m=160, to_m=200, tension_lengths=['12', '13', 'T3', 'X36'])]
    assert [row['tension_length'] for row in missing] == ['14', '15']


def test_branch_overlap_uses_mainline_intervals_and_stores_one_tl(monkeypatch):
    def make_identity(branch, start, end, kind, closed='both'):
        identity = ingest._identity('TKL', branch, 'UT', '123', [
            dict(track='UT', from_m=start, to_m=end, closed=closed)
        ])
        return dict(identity, wire_type=kind, metadata_fingerprint=branch)

    metadata = [
        make_identity('TKS', 130, 220, 'OCS'),
        make_identity('Mainline', 125, 190, 'OCS', 'left'),
        make_identity('Mainline', 130, 220, 'ORCR'),
    ]
    monkeypatch.setattr(ingest, 'load_roster', lambda line: metadata)

    def report(branch):
        return dict(filename=branch + '.xlsx', line='TKL', track='UT', direction='UP', branch=branch,
                    section=branch, declared_chart_data_mode='chainage_median', observed_sections=[])

    def read(_, filename, *args, **kwargs):
        values = ([(130, 7), (160, 7), (190, 10), (220, 8)] if filename.startswith('TKS')
                  else [(130, 13), (220, 12)])
        return pd.DataFrame(values, columns=['Chainage', 'wear_min']), {}

    monkeypatch.setattr(ingest, 'load_report', read)
    monkeypatch.setattr(ingest, 'identify_reports', lambda files, *a, **kw:
                        ([report(file.filename[:-5]) for file in files], '2026-12-01'))

    def build(*branches):
        return ingest.build_batch([UploadFile(filename=b + '.xlsx', file=BytesIO(b.encode()))
                                   for b in branches], 'TKL', None)

    batch = build('Mainline', 'TKS')
    ocs, orcr = batch['records']
    assert ocs['wire_type'] == 'OCS' and ocs['sample_count'] == 3
    assert ocs['avg_wear_min'] == pytest.approx((13 + 10 + 8) / 3)
    assert len(ocs['source_lineage']) == 2 and ocs['branch'] == '' and 'section' not in ocs
    assert orcr['wire_type'] == 'ORCR' and orcr['avg_wear_min'] == 12.5
    assert orcr['series_id'] != ocs['series_id']
    branch, = build('TKS')['records']
    assert branch['series_id'] == ocs['series_id']
    assert branch['sample_count'] == 2 and branch['avg_wear_min'] == 9


def test_monthly_batch_date_uses_measurement_date_and_never_filename():
    book = Workbook()
    chart = book.active
    chart.title = "ChartData"
    chart.append(["line", "track", "Section", "task_run_date", "Chainage", "wear_min"])
    chart.append(["EAL", "DN", "Mainline", "20261008", 100, 12])
    filename = "20261005_EAL_DN_Mainline_Exception_Report.xlsx"

    def identify():
        file = BytesIO()
        book.save(file)
        file.seek(0)
        return ingest.identify_reports([UploadFile(filename=filename, file=file)], "EAL", monthly=True)

    sources, cycle_date = identify()
    assert cycle_date == sources[0]["acquisition_date"] == "2026-10-08"
    chart["D2"] = None
    with pytest.raises(HTTPException, match="no valid measurement date"):
        identify()


def test_monthly_batch_date_uses_latest_report_across_months_unless_overridden():
    def report(run_date):
        book = Workbook()
        sheet = book.active
        sheet.title = "ChartData"
        sheet.append(["line", "track", "Section", "task_run_date", "Chainage"])
        sheet.append(["TML", "UP", "Mainline", run_date, 200])
        sheet.append(["TML", "UP", "Mainline", run_date, 100])
        data = BytesIO()
        book.save(data)
        return UploadFile(filename="20261115_TML_U1_WKS-TAW_Exception_Report.xlsx", file=data)

    uploads = [report("20260930"), report("20261002")]
    sources, selected = ingest.identify_reports(uploads, "TML", monthly=True)
    assert [source["acquisition_date"] for source in sources] == ["2026-09-30", "2026-10-02"]
    assert [source["observed_sections"][0]["first_m"] for source in sources] == [200, 200]
    assert selected == "2026-10-02"
    _, selected = ingest.identify_reports(uploads, "TML", "2026-11-01", monthly=True)
    assert selected == "2026-11-01"


def test_monthly_datac_uses_exported_rows_and_preserves_legacy_series(monkeypatch):
    def report(mode, thickness):
        book = Workbook()
        chart = book.active
        chart.title = "ChartData"
        chart.append(["line", "track", "Section", "task_run_date", "Chainage", "wear_min", "Tension Length"])
        chart.append(["EAL", "DN", "Mainline", "20261008", 100, thickness, "70"])
        chart.append(["EAL", "DN", "Mainline", "20261008", 100.25, thickness + 0.25, "70"])
        metadata = book.create_sheet("_Metadata")
        metadata.append(["key", "value"])
        metadata.append(["export_data_mode", mode])
        file = BytesIO()
        book.save(file)
        file.seek(0)
        return UploadFile(filename="20261008_EAL_DN_Mainline_Exception_Report.xlsx", file=file)

    from app.core.calculation.wear_cycle_types import MetadataInterval
    intervals = [dict(track="DN", from_m=100, to_m=101, closed="both")]
    legacy = ingest._identity("EAL", "Mainline", "DN", "70", intervals, "Mainline")
    legacy.update(wire_type="OCS", metadata_fingerprint="meta")
    monkeypatch.setattr(ingest, "load_roster", lambda line: [legacy])
    monkeypatch.setattr(ingest, "load_line_metadata", lambda *args: [
        MetadataInterval("70", "DN", Decimal(100), Decimal(101), "EAL DN"),
    ])
    result = ingest.build_batch([report("tov640_cleaned_raw", 11), report("chainage_median", 12)], "EAL", None)

    assert result["can_save"]
    by_mode = {row["statistics_mode"]: row for row in result["records"]}
    assert by_mode["tov640_cleaned_raw"]["avg_wear_min"] == 11.125
    assert by_mode["tov640_cleaned_raw"]["sample_count"] == 2
    assert by_mode["report_chainage_median"]["series_id"] == legacy["series_id"]
    assert by_mode["report_chainage_median"]["avg_wear_min"] == 12.125


@pytest.mark.parametrize("identity", ["X15", "HX02", "LX4", "MX11", "EM1", "PT1", "CT1", "MP24", "KX1", "W1-1"])
def test_siding_prefixes_are_excluded_from_checklist(identity):
    assert not ingest.include_in_run_checklist(identity)
    assert ingest.include_in_run_checklist("X36")
    assert ingest.include_in_run_checklist("T3")


def test_eal_lmc_transition_uses_mainline_source_row_outside_branch_boundary():
    from app.core.calculation.wear_cycle_types import MetadataInterval

    def interval(tl, section, start, end, physical_end, signature):
        return MetadataInterval(tl, "DN", Decimal(start), Decimal(physical_end), section,
                                section=section, source_tension_lengths=signature,
                                source_from_m=Decimal(start), source_to_m=Decimal(end))

    index = ingest.build_measurement_resolution_index("EAL", [
        interval("70", "Mainline", "130093", "130125.9", "130109.45", ("70", "X32")),
        interval("L02", "LMC", "130126", "130152.9", "130139.45", ("L02", "70")),
    ])
    frame = pd.DataFrame([(130125.75, 12.0, 2, ("LMC", None)),
                          (130129, 11.0, 3, ("LMC", "L02, 70"))],
                         columns=["Chainage", "wear_min", "source_row_number", "legacy_scope"])
    groups, errors = ingest._legacy_tl_points(
        dict(line="EAL", track="DN", filename="LMC.xlsx"), frame, index,
        [(130129, 137461, "OCS")],
    )
    assert errors == []
    assert groups == {("Mainline", "70", True): [(130125.75, 12.0)],
                      ("LMC", "L02", False): [(130129, 11.0)]}


def test_monthly_import_prioritizes_actual_export_mode_over_screen_chart_mode():
    book = Workbook()
    book.active.title = "ChartData"
    book.active.append(["line", "track", "Section", "task_run_date", "Chainage", "wear_min"])
    book.active.append(["EAL", "DN", "Mainline", "20260727", 100, 12])
    metadata = book.create_sheet("_Metadata")
    metadata.append(["key", "value"])
    metadata.append(["chart_data_mode", "chainage_median"])
    metadata.append(["export_data_mode", "cleaned_raw"])
    file = BytesIO()
    book.save(file)
    file.seek(0)
    filename = "20260727_EAL_DN_Mainline_Exception_Report.xlsx"
    upload = UploadFile(filename=filename, file=file)

    reports, _ = ingest.identify_reports([upload], "EAL")
    assert reports[0]["declared_chart_data_mode"] == "chainage_median"
    reports, _ = ingest.identify_reports([upload], "EAL", monthly=True)
    assert reports[0]["declared_chart_data_mode"] == "cleaned_raw"
    context = ingest.normalize_context("EAL", "Mainline", "DN")
    with pytest.raises(ValueError, match="ChartDataMonthly"):
        ingest.load_report(file, filename, context, monthly=True)

    from app.core.chainage_reduction import reduce_chainage
    raw = pd.DataFrame({"line": ["EAL"] * 3, "track": ["DN"] * 3,
        "Section": ["Mainline"] * 3, "task_run_date": ["20260727"] * 3,
        "Chainage": [100, 100, 101], "wear1": [11, 12, 13], "wear2": [12, 11, 13]})
    expected, metadata = reduce_chainage(raw)
    book = Workbook()
    book.active.title = "ChartData"
    book.active.append(list(raw.columns))
    for values in raw.itertuples(index=False, name=None):
        book.active.append(values)
    evidence = book.create_sheet("_Metadata")
    for key, value in {**metadata, "chart_data_mode": "chainage_median", "export_data_mode": "cleaned_raw",
                      "chart_row_count": 3, "detection_points": 3, "representative_points": 2}.items():
        evidence.append([key, str(value)])
    verified = BytesIO()
    book.save(verified)
    actual, provenance = ingest.load_report(verified, filename, context, monthly=True)
    assert actual["wear_min"].tolist() == expected["wear_min"].tolist()
    assert provenance["representative_reconstruction"] == metadata["aggregation_version"]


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
    source = dict(line="EAL", track="UP", filename="test.xlsx", section="")
    context = ingest.normalize_context("EAL", "Mainline", "UP")
    frame, _ = ingest.load_report(output, "test.xlsx", context, include_legacy_scope=True)
    groups, errors = ingest._legacy_tl_points(source, frame, index)
    assert groups == {"EA001": [(150, 12)], "EA002": [(150, 11)]}
    assert len(errors) == 1 and errors[0]["source_row"] == 4
    assert errors[0]["code"] == "legacy_tl_resolution"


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


def test_drl_ut_and_passing_loop_do_not_share_a_wear_series(monkeypatch):
    roster = []
    for branch in ('UT', 'PL'):
        row = ingest._identity('DRL', branch, 'UT', '1', [
            dict(track='UT', from_m=100, to_m=200, closed='both')
        ])
        roster.append(dict(row, wire_type='OCS', metadata_fingerprint='meta'))
    monkeypatch.setattr(ingest, 'load_roster', lambda line: roster)
    sources = [dict(filename=branch + '.xlsx', line='DRL', branch=branch, track=track,
                    direction=track, section=section, declared_chart_data_mode='chainage_median',
                    observed_sections=[dict(section=section, first_m=100, last_m=180, from_m=100, to_m=180)])
               for branch, track, section in [('UT', 'UT', 'Mainline'), ('PL', 'DT', 'PL')]]
    monkeypatch.setattr(ingest, 'identify_reports', lambda *args, **kwargs: (sources, '2026-09-19'))

    def read(_, filename, *args, **kwargs):
        thickness = 11 if filename == 'PL.xlsx' else 12
        return pd.DataFrame([(100, thickness), (180, thickness)], columns=['Chainage', 'wear_min']), {}

    monkeypatch.setattr(ingest, 'load_report', read)
    uploads = [UploadFile(filename=row['filename'], file=BytesIO(row['filename'].encode())) for row in sources]
    result = ingest.build_batch(uploads, 'DRL', None)
    assert {r['branch']: r['avg_wear_min'] for r in result['records']} == {'UT': 12, 'PL': 11}
    assert {r['series_id'] for r in result['records']} == {r['series_id'] for r in roster}
    assert {r['branch']: r['measured_sections'] for r in result['records']} == {
        'UT': ['Mainline'], 'PL': ['PL'],
    }


def test_batch_excludes_point_only_metadata_but_keeps_real_intervals(monkeypatch):
    roster = []
    for tl, end in [('25', 150), ('26', 100), ('254', 150), ('255', 100)]:
        row = ingest._identity('ISL', 'Mainline', 'UT', tl, [
            dict(track='UT', from_m=100, to_m=end, closed='both')
        ])
        roster.append(dict(row, wire_type='OCS', metadata_fingerprint='meta'))
    monkeypatch.setattr(ingest, 'load_roster', lambda line: roster)
    source = dict(filename='ISL.xlsx', line='ISL', branch='Mainline', track='UT', direction='UT',
                  section='Mainline', declared_chart_data_mode='chainage_median',
                  observed_sections=[dict(section='Mainline', first_m=100, last_m=140, from_m=100, to_m=140)])
    monkeypatch.setattr(ingest, 'identify_reports', lambda *args, **kwargs: ([source], '2026-08-27'))
    monkeypatch.setattr(ingest, 'load_report', lambda *args, **kwargs: (
        pd.DataFrame([(100, 12), (140, 11)], columns=['Chainage', 'wear_min']), {}))
    batch = ingest.build_batch([UploadFile(filename='ISL.xlsx', file=BytesIO(b'x'))], 'ISL', None)
    assert batch['can_save']
    assert [row['tension_length'] for row in batch['records']] == ['25']
    assert [(row['code'], row['tension_length']) for row in batch['diagnostics']] == [('point_only_metadata', '26')]
