"""Raw upload, recomputed save and context isolation with a temporary database."""
from contextlib import contextmanager
import io
import json
import sqlite3
from types import SimpleNamespace

import pandas as pd
import pytest
from openpyxl import Workbook, load_workbook
from fastapi.testclient import TestClient

from app.main import app
from app.api.endpoints import tov1050_wear as endpoint
from app.core.tov1050_data_ingestion import RAW_TO_CANONICAL
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider


def csv_bytes(values=(10, 11, 12), offset=0):
    headers = list(RAW_TO_CANONICAL)
    lines = [','.join(headers)]
    for n, wear in enumerate([13.2] * 100 + list(values) + [13.2] * 100):
        row = {h: '13.2' for h in headers}
        row.update({'Line': 'RED LINE', 'Km': str((n - 100 + offset) / 1000)})
        row['WearWire1 [mm]'] = str(wear)
        lines.append(','.join(row[h] for h in headers))
    return ('\n'.join(lines) + '\n').encode()


@pytest.fixture
def setup_api(tmp_path, monkeypatch):
    conn = sqlite3.connect(tmp_path / 'isolated.db', check_same_thread=False)
    @contextmanager
    def connection():
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
    monkeypatch.setattr(endpoint, 'get_database', lambda: SimpleNamespace(get_connection=connection))
    metadata_path = tmp_path / 'metadata.xlsx'
    metadata_path.write_bytes(b'approved metadata')
    atoms = pd.DataFrame({
        'Overlap FromM': [0, 1], 'Overlap ToM': [1, 3],
        'Tension Length': ['A', 'A / B'], 'Overlap': ['N', 'Y'],
        'Interval Closed': ['both', 'both'],
        'Landmark FromM': [None, None], 'Landmark ToM': [None, None], 'Landmark': [None, None],
    })
    def manager(**_):
        value = SimpleNamespace(config_path=metadata_path,
                                _wide_context=TOV1050MetadataManager._wide_context,
                                _load_sheet=lambda _: atoms)
        value.approved_interval_provider = lambda: WideExcelEnrichmentProvider(value, {'TWL UT', 'TWL DT', 'TKS DT'})
        return value
    monkeypatch.setattr(endpoint, 'TOV1050MetadataManager', manager)
    yield TestClient(app), conn, metadata_path
    conn.close()


def request(client, path='preview', files=None, manifest=None, **extra):
    files = files or [('20260907_TWL_UT.csv', csv_bytes())]
    manifest = manifest or [{'line': 'TWL', 'branch': 'Mainline', 'track': 'UT', 'task_no': 'U1'}] * len(files)
    return client.post('/api/calculation/wear/tov1050/' + path,
                       files=[('files', (name, content, 'text/csv')) for name, content in files],
                       data={'cycle_date': '2026-09-07', 'manifest': json.dumps(manifest), **extra})


def test_full_raw_preview_save_history_and_duplicate_context(setup_api):
    client, conn, _ = setup_api
    response = request(client)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview['statistics_mode'] == 'full_raw'
    assert preview['can_save']
    assert preview['coverage'][0]['missing_tasks'] == []
    assert preview['coverage'][0]['missing_tension_lengths'] == []
    assert preview['coverage'][0]['track'] == 'UT'
    assert preview['sources'][0]['cleaning']['retained_row_count'] == 3
    assert preview['sources'][0]['audit']['expanded_tl_samples'] == 5
    assert [(r['tension_length'], r['sample_count'], r['avg_wear_min']) for r in preview['records']] == [('A', 3, 11), ('B', 2, 11.5)]
    saved = request(client, 'save', preview_digest=preview['preview_digest'], expected_data_version=0)
    assert saved.status_code == 200, saved.text
    history = client.get('/api/calculation/wear/tov1050/records').json()
    assert history['data_version'] == 1
    assert history['cycles'][0]['records'] == preview['records']
    assert history['cycles'][0]['sources'][0]['sha256'] == preview['sources'][0]['sha256']
    assert request(client, 'save', preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 409
    assert request(client, 'save', preview_digest=preview['preview_digest'], expected_data_version=1).status_code == 409
    assert conn.execute('SELECT COUNT(*) FROM tov1050_wear_cycles').fetchone()[0] == 1


def test_background_worker_rebuild_save_version_and_saved_export(setup_api, tmp_path, monkeypatch):
    from app.api.endpoints import analysis
    from app.core.background_jobs import JobManager
    client, conn, _ = setup_api
    manager = JobManager(tmp_path / 'wire-jobs')
    monkeypatch.setattr(analysis, 'JOBS', manager)
    owner = {'client_session_id': 'wire-worker'}
    base = '/api/calculation/wear/jobs'

    def run(operation, **extra):
        data = {**owner, 'system': 'tov1050', 'operation': operation,
                'cycle_date': '2026-09-07', 'manifest': json.dumps([
                    {'line': 'TWL', 'branch': 'Mainline', 'track': 'UT', 'task_no': 'U1'}]), **extra}
        files = [] if operation == 'export_saved' else [('files', ('20260907_TWL_UT.csv', csv_bytes()))]
        response = client.post(base, data=data, files=files)
        assert response.status_code == 202, response.text
        job_id = response.json()['job_id']
        manager.jobs[job_id].future.result(timeout=5)
        return job_id, client.get(f'{base}/{job_id}/result', params=owner)

    try:
        _, response = run('preview')
        assert response.status_code == 200, response.text
        preview = response.json()
        _, stale = run('save', preview_digest='wrong', expected_data_version='0')
        assert stale.status_code == 409
        assert conn.execute('SELECT COUNT(*) FROM sqlite_master WHERE name = "tov1050_wear_cycles"').fetchone()[0] == 0
        job_id, saved = run('save', preview_digest=preview['preview_digest'], expected_data_version='0')
        assert saved.status_code == 200, saved.text
        assert manager.jobs[job_id].committed
        assert conn.execute('SELECT COUNT(*) FROM tov1050_wear_cycles').fetchone()[0] == 1
        _, changed = run('save', preview_digest=preview['preview_digest'], expected_data_version='0')
        assert changed.status_code == 409
        cycle_id = conn.execute('SELECT id FROM tov1050_wear_cycles').fetchone()[0]
        export_job, exported = run('export_saved', cycle_id=str(cycle_id))
        assert exported.status_code == 200
        downloaded = client.get(f'{base}/{export_job}/download', params=owner)
        workbook = load_workbook(io.BytesIO(downloaded.content), read_only=True)
        assert workbook['TL Records'].max_row == len(preview['records']) + 1
        workbook.close()
    finally:
        manager.close()


def test_multifile_weighted_raw_statistics_and_duplicate_source(setup_api):
    client, _, _ = setup_api
    files = [('first.csv', csv_bytes((10, 11, 12))), ('second.csv', csv_bytes((13,), offset=1))]
    result = request(client, files=files).json()
    first = result['records'][0]
    assert first['sample_count'] == 4
    assert first['avg_wear_min'] == 11.5
    assert first['sd'] == 1.29
    assert request(client, files=[files[0], files[0]]).status_code == 422
    reversed_result = request(client, files=list(reversed(files))).json()
    assert result['preview_digest'] == reversed_result['preview_digest']


def test_save_rebuild_detects_data_context_and_metadata_drift(setup_api):
    client, _, metadata_path = setup_api
    preview = request(client).json()
    assert request(client, 'save', preview_digest='incorrect', expected_data_version=0).status_code == 409
    assert request(client, 'save', files=[('20260907_TWL_UT.csv', csv_bytes((10, 11, 11)))],
                   preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 409
    metadata_path.write_bytes(b'changed approved metadata')
    assert request(client, 'save', preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 409
    assert client.get('/api/calculation/wear/tov1050/records').json()['cycles'] == []


def test_context_track_branch_report_and_limits(setup_api, monkeypatch):
    client, _, _ = setup_api
    bad = [{'line': 'TKL', 'branch': 'TKS', 'track': 'DT', 'task_no': 'D2'}]
    assert request(client, manifest=bad).status_code == 422  # filename TWL UT conflicts
    response = request(client, files=[('20261105_TKL_DT.csv', csv_bytes())], manifest=bad)
    assert response.status_code == 200, response.text
    assert response.json()['records'][0]['branch'] == 'TKS'
    assert response.json()['sources'][0]['provenance']['metadata_source_sheet'] == 'TKS DT'
    assert request(client, files=[('20261105_TKL_DT_TKS_LHP_TKO.csv', csv_bytes())],
                   manifest=[{'line': 'TKL', 'branch': 'Mainline', 'track': 'DT', 'task_no': 'D1'}]).status_code == 422
    assert request(client, files=[('report.xlsx', b'not raw')]).status_code == 422
    assert request(client, manifest=[{'line': 'TWL', 'branch': 'Mainline', 'track': 'DT', 'task_no': 'U1'}]).status_code == 422
    monkeypatch.setattr(endpoint, 'MAX_FILE_BYTES', 5)
    assert request(client).status_code == 413


def test_no_tl_samples_cannot_save(setup_api):
    client, _, _ = setup_api
    files = [('unmapped.csv', csv_bytes(offset=100))]
    preview = request(client, files=files).json()
    assert not preview['can_save']
    assert preview['sources'][0]['audit']['unmapped_rows'] == 3
    assert request(client, 'save', files=files, preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 422


def report_bytes(rows=((0, 10, 100), (1, 12, 1), (2, 11, 50)), *, mode='chainage_median', line='TWL', branch='Mainline', track='UT'):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = 'ChartData'
    sheet.append(['Chainage', 'wear_min', 'sample_count', 'line', 'branch', 'track'])
    for position, wear, count in rows:
        sheet.append([position, wear, count, line, branch, track])
    metadata = workbook.create_sheet('_Metadata')
    metadata.append(['key', 'value'])
    metadata.append(['chart_data_mode', mode])
    metadata.append(['line', line])
    metadata.append(['branch', branch])
    metadata.append(['track', track])
    # Detector inputs remain raw although the exported chart is representative.
    metadata.append(['detection_data_mode', 'raw'])
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_report_equal_chainage_weight_save_and_excel_exports(setup_api):
    client, _, _ = setup_api
    files = [('20260907_TWL_UT_MAINLINE_Exception_Report.xlsx', report_bytes())]
    response = request(client, files=files)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview['statistics_mode'] == 'report_chainage_median'
    assert preview['records'][0]['mean_remaining_exact'] == 11  # not weighted by sample_count
    assert preview['records'][0]['sample_count'] == 3
    assert preview['records'][0]['sd'] == 1
    assert preview['sources'][0]['provenance']['declared_chart_data_mode'] == 'chainage_median'
    assert preview['coverage'][0]['expected_tension_lengths'] == ['A', 'B']
    assert preview['coverage'][0]['uploaded_ranges'] == [{'from_m': 0, 'to_m': 2}]
    exported = request(client, 'export', files=files)
    assert exported.status_code == 200, exported.text
    workbook = load_workbook(io.BytesIO(exported.content), read_only=True, data_only=True)
    assert workbook.sheetnames == ['TL Records', 'Sources', 'Coverage', 'Audit']
    headers, first = list(workbook['TL Records'].values)[:2]
    assert first[headers.index('sample_count')] == 3
    assert first[headers.index('statistics_mode')] == 'report_chainage_median'
    workbook.close()
    saved = request(client, 'save', files=files, preview_digest=preview['preview_digest'], expected_data_version=0)
    assert saved.status_code == 200, saved.text
    saved_export = client.get(f"/api/calculation/wear/tov1050/records/{saved.json()['id']}/export")
    assert saved_export.status_code == 200
    assert client.get('/api/calculation/wear/tov1050/records/999/export').status_code == 404
    history = client.get('/api/calculation/wear/tov1050/records').json()['cycles'][0]
    assert history['records'] == preview['records']
    assert history['statistics_mode'] == 'report_chainage_median'


def test_report_multifile_overlap_deduplicates_and_conflicts_do_not_save(setup_api):
    client, _, _ = setup_api
    first = ('first.xlsx', report_bytes(((0, 10, 99), (1, 12, 1))))
    second = ('second.xlsx', report_bytes(((1, 12, 1), (2, 11, 1))))
    result = request(client, files=[first, second]).json()
    assert result['records'][0]['sample_count'] == 3
    assert result['records'][0]['mean_remaining_exact'] == 11
    assert result['audit']['duplicate_representative_rows'] == 1
    reverse = request(client, files=[second, first]).json()
    assert reverse['preview_digest'] == result['preview_digest']
    conflict = ('conflict.xlsx', report_bytes(((1, 10, 1),)))
    response = request(client, files=[first, conflict])
    assert response.status_code == 422
    assert 'conflicting representative wear at Chainage 1' in response.text
    assert client.get('/api/calculation/wear/tov1050/records').json()['cycles'] == []


@pytest.mark.parametrize('mode', ['min_max_envelope', 'raw', 'downsampled'])
def test_report_rejects_other_chart_modes(setup_api, mode):
    client, _, _ = setup_api
    response = request(client, files=[('report.xlsx', report_bytes(mode=mode))])
    assert response.status_code == 422
    assert 'not chainage median' in response.text


def test_report_context_invalid_wear_and_mode_mixing(setup_api):
    client, _, _ = setup_api
    response = request(client, files=[('report.xlsx', report_bytes(track='DT'))])
    assert response.status_code == 422
    assert 'incompatible direction' in response.text
    response = request(client, files=[('report.xlsx', report_bytes(rows=((0, None, 1), (2, None, 1))))])
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview['coverage'][0]['missing_tension_lengths'] == ['A', 'B']
    assert preview['coverage'][0]['uploaded_ranges'] == [{'from_m': 0, 'to_m': 2}]
    assert not preview['can_save']
    response = request(client, files=[('report.xlsx', report_bytes()), ('raw.csv', csv_bytes())])
    assert response.status_code == 422
    assert 'cannot be mixed' in response.text


def test_tl_coverage_discontinuous_ranges_and_exact_open_boundaries():
    from app.core.line_registry import normalize_context
    context = normalize_context('TWL', 'Mainline', 'UT')
    provider = SimpleNamespace(context=lambda *_: {'atoms': [
        {'from_m': 0, 'to_m': 1, 'closed': 'both', 'active_tension_lengths': ['A']},
        {'from_m': 2, 'to_m': 3, 'closed': 'both', 'active_tension_lengths': ['UNUPLOADED']},
        {'from_m': 5, 'to_m': 6, 'closed': 'neither', 'active_tension_lengths': ['OPEN']},
    ]})
    entries = [{'context': context, 'provider': provider, 'task': 'U1',
                'frame': pd.DataFrame({'Chainage': positions})} for positions in [[0, 1], [5]]]
    coverage = endpoint._coverage(entries, [dict(line='TWL', branch='Mainline', track='UT', tension_length='A')])[0]
    assert coverage['uploaded_ranges'] == [{'from_m': 0, 'to_m': 1}, {'from_m': 5, 'to_m': 5}]
    assert coverage['expected_tension_lengths'] == ['A']
    assert coverage['complete']


def test_report_pass_and_segment_representatives_keep_equal_weight():
    from app.core.calculation.tov1050_wear_report import merge_report_frames
    frame = pd.DataFrame({'Chainage': [16749.2, 16749.2], 'wear_min': [12.599, 12.608],
                          'task_run_date': ['20260907'] * 2, 'task_no': ['U1'] * 2,
                          'pass_id': [0, 0], 'segment_id': [9, 10], 'group_id': [483, 484]})
    merged, duplicates = merge_report_frames([{'frame': frame, 'sha256': 'abc', 'filename': 'report.xlsx'}])
    assert duplicates == 0
    assert sorted(merged['wear_min'].tolist()) == [12.599, 12.608]


def test_preview_export_confirms_digest_and_version(setup_api):
    client, _, metadata_path = setup_api
    files = [('report.xlsx', report_bytes())]
    preview = request(client, files=files).json()
    assert request(client, 'export', files=files, preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 200
    assert request(client, 'export', files=files, preview_digest='stale', expected_data_version=0).status_code == 409
    assert request(client, 'export', files=files, preview_digest=preview['preview_digest'], expected_data_version=999).status_code == 409
    metadata_path.write_bytes(b'new metadata revision')
    assert request(client, 'export', files=files, preview_digest=preview['preview_digest'], expected_data_version=0).status_code == 409


def test_explicit_blank_representative_wear_is_not_rebuilt_from_channel_medians(setup_api):
    client, _, _ = setup_api
    workbook = load_workbook(io.BytesIO(report_bytes(rows=((0, None, 1), (1, 12, 1)))))
    sheet = workbook['ChartData']
    sheet.cell(1, 7, 'wear1')
    sheet.cell(2, 7, 10)
    sheet.cell(3, 7, 9)
    output = io.BytesIO()
    workbook.save(output)
    response = request(client, files=[('report.xlsx', output.getvalue())])
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview['records'][0]['sample_count'] == 1
    assert preview['records'][0]['avg_wear_min'] == 12
    assert preview['sources'][0]['audit']['invalid_wear_rows'] == 1


def unified_report_bytes(*, task='U1', dates=('2026-09-07', '2026-09-08'), track='UT', branch='Mainline'):
    workbook = load_workbook(io.BytesIO(report_bytes(track=track, branch=branch)))
    wire = workbook.create_sheet('Wire Wear')
    wire.append(['Run Date', 'Line', 'Track', 'Section', 'Task No'])
    for when in dates:
        wire.append([when, 'TWL', track, branch, task])
    chart = workbook['ChartData']
    chart.cell(1, 7, 'task_run_date'); chart.cell(1, 8, 'task_no')
    for n in range(2, chart.max_row + 1):
        chart.cell(n, 7, dates[(n - 2) % len(dates)] if dates else None)
        chart.cell(n, 8, task)
    output = io.BytesIO(); workbook.save(output)
    return output.getvalue()


def test_unified_report_auto_identity_optional_date_and_save(setup_api):
    from starlette.datastructures import UploadFile
    from app.api.endpoints.wear_unified import execute
    client, conn, _ = setup_api
    content = unified_report_bytes()
    def run(operation, **fields):
        upload = UploadFile(io.BytesIO(content), filename='renamed_report.xlsx')
        return execute(operation, {'line_group': 'TWL', **fields}, [upload])
    result = run('preview')
    assert result['cycle_date'] == '2026-09-08'
    assert result['namespace'] == 'tov1050'
    assert result['sources'][0]['task_no'] == 'U1'
    assert result['sources'][0]['acquisition_date_from'] == '2026-09-07'
    assert result['sources'][0]['acquisition_date_to'] == '2026-09-08'
    assert result['records'][0]['physical_intervals']
    assert result['records'][0]['series_id']
    assert run('preview', cycle_date='2026-10-01')['cycle_date'] == '2026-10-01'
    saved = run('save', expected_preview_digest=result['preview_digest'], expected_data_version='0')
    assert saved['cycle_id'] == 1
    assert saved['wire_wear_data_version'] == 1
    assert saved['records'][0]['namespace'] == 'tov1050'
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as stale:
        run('save', expected_preview_digest=result['preview_digest'], expected_data_version='0')
    assert stale.value.status_code == 409


def test_unified_identity_rejects_line_direction_conflicts_and_csv(setup_api):
    from starlette.datastructures import UploadFile
    from app.api.endpoints.wear_unified import execute
    from fastapi import HTTPException
    for fields, filename, data in [
        ({'line_group': 'TKL'}, 'renamed.xlsx', unified_report_bytes()),
        ({'line_group': 'TWL'}, '20260907_TWL_DT_MAINLINE_Report.xlsx', unified_report_bytes()),
        ({'line_group': 'TWL'}, 'raw.csv', csv_bytes()),
    ]:
        with pytest.raises(HTTPException) as invalid:
            execute('preview', fields, [UploadFile(io.BytesIO(data), filename=filename)])
        assert invalid.value.status_code == 422


def test_unified_missing_dates_needs_explicit_date_and_repeated_task_keeps_scope():
    from starlette.datastructures import UploadFile
    from app.core.calculation.wear_report_identity import identify_reports
    from fastapi import HTTPException
    content = unified_report_bytes(dates=())
    with pytest.raises(HTTPException, match='Uploaded reports have no valid measurement date'):
        identify_reports([UploadFile(io.BytesIO(content), filename='renamed.xlsx')], 'TWL')
    sources, when = identify_reports([UploadFile(io.BytesIO(content), filename='renamed.xlsx')], 'TWL', '2026-10-01')
    assert when == '2026-10-01'
    assert sources[0]['acquisition_date'] is None
    # A task may repeat in different directions. Scope, never task, distinguishes them.
    up = UploadFile(io.BytesIO(unified_report_bytes(task='D2')), filename='up.xlsx')
    down = UploadFile(io.BytesIO(unified_report_bytes(task='D2', track='DT')), filename='down.xlsx')
    sources, _ = identify_reports([up, down], 'TWL')
    assert [(s['task_no'], s['direction']) for s in sources] == [('D2', 'UP'), ('D2', 'DOWN')]


def test_unified_chartdata_only_report_needs_no_preset_or_task(setup_api):
    from starlette.datastructures import UploadFile
    from app.api.endpoints.wear_unified import execute
    result = execute('preview', {'line_group': 'TWL', 'cycle_date': '2026-09-07'},
        [UploadFile(io.BytesIO(report_bytes()), filename='renamed.xlsx')])
    assert result['can_save']
    assert result['sources'][0]['task_no'] == 'REPORT_UNSPECIFIED'
    assert result['cycle_date'] == '2026-09-07'


def test_unified_export_saved_legacy_id_is_not_tov1050_id(monkeypatch):
    from app.api.endpoints.wear_unified import execute
    from app.core.calculation import wear_unified_model
    from app.core import database
    from contextlib import contextmanager
    from fastapi import HTTPException
    captured = []
    @contextmanager
    def connection():
        yield object()
    monkeypatch.setattr(database, 'get_database', lambda: SimpleNamespace(get_connection=connection))
    monkeypatch.setattr(wear_unified_model, 'build_unified_excel', lambda conn, **kw: captured.append(kw) or b'xlsx')
    response = execute('export_saved', {'line_group': 'EAL', 'cycle_date': '2026-10-07', 'cycle_id': '3'}, [])
    assert response.body == b'xlsx'
    assert captured[0]['cycle_id'] is None
    assert captured[0]['cycle_date'] == '2026-10-07'
    with pytest.raises(HTTPException) as invalid:
        execute('export_saved', {'line_group': 'EAL', 'namespace': 'tov1050'}, [])
    assert invalid.value.status_code == 422


def test_unified_legacy_preview_uses_existing_parser_and_unsaved_export(monkeypatch):
    from app.api.endpoints.wear_unified import execute
    from app.api.endpoints import calculation
    from app.core.calculation.wear_report_identity import capture_legacy_identity
    from app.core.report_context import ReportContext
    from datetime import date
    calls = []
    async def preview(**kw):
        calls.append(kw)
        capture_legacy_identity('EAL_U1.xlsx', 'EAL', ReportContext(branch='Mainline',track='UP',direction='UP'),
            'Mainline', [SimpleNamespace(acquisition_date=date(2026,10,7), task_no='U1')], 100, 200)
        return {'line_group':'EAL','cycle_date':'2026-10-07', 'records':[{'line_group':'EAL',
            'tension_length':'1','track':'UP','from_m':100,'to_m':200,'avg_wear_min':12,'wear_percentage':5}],
            'segments':[],'can_save':True,'preview_digest':'digest','expected_data_version':0}
    monkeypatch.setattr(calculation, 'upload_wear', preview)
    result = execute('preview', {'line_group':'EAL'}, [])
    assert calls[0]['cycle_date'] is None
    assert result['sources'][0]['from_m'] == 100
    response = execute('export', {'line_group':'EAL'}, [])
    workbook = load_workbook(io.BytesIO(response.body), read_only=True)
    header, row = list(workbook['TL Records'].values)[:2]
    assert row[header.index('line_group')] == 'EAL'
    assert row[header.index('avg_wear_min')] == 12
    workbook.close()


@pytest.mark.parametrize(('relative','line','branch','task','when'), [
    ('TWL/20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx','TWL','Mainline','U1','2026-09-07'),
    ('TKS/20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx','TKL','TKS','D2','2026-11-05'),
])
def test_real_unified_report_identity_and_date(relative,line,branch,task,when):
    from pathlib import Path
    from starlette.datastructures import UploadFile
    from app.core.calculation.wear_report_identity import identify_reports
    path = Path(__file__).resolve().parents[2] / '02 Output Document' / relative
    if not path.exists():
        pytest.skip('Local engineering reference workbook unavailable')
    import hashlib
    before = hashlib.sha256(path.read_bytes()).hexdigest()
    with path.open('rb') as source:
        identities, date_value = identify_reports([UploadFile(source,filename=path.name)],line)
    assert date_value == when
    assert identities[0]['line'] == line
    assert identities[0]['branch'] == branch
    assert identities[0]['task_no'] == task
    assert identities[0]['from_m'] < identities[0]['to_m']
    assert hashlib.sha256(path.read_bytes()).hexdigest() == before
