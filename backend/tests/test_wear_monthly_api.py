from contextlib import contextmanager
from io import BytesIO
import json
import sqlite3

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook
import pytest

from app.api.endpoints import wear_monthly as api
from app.core.calculation import wear_monthly_repository as store
from app.core.calculation.wear_monthly_excel import read_sync
from test_wear_monthly import point


@pytest.fixture
def client(tmp_path, monkeypatch):
    path = tmp_path/'monthly.sqlite'
    class Database:
        @contextmanager
        def get_connection(self):
            conn = sqlite3.connect(path)
            try:
                yield conn
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            finally:
                conn.close()
    monkeypatch.setattr(api, 'get_database', Database)
    identity = {k:v for k,v in point('2024-01-01', 12).items() if k not in ('cycle_date','avg_wear_min')}
    roster = [identity, dict(identity, series_id='missing', tension_length='TL2')]
    monkeypatch.setattr(api, 'load_roster', lambda line: roster)
    app = FastAPI()
    app.include_router(api.router, prefix='/api')
    return TestClient(app)


BASE = '/api/calculation/wear/monthly'


def seed(rows):
    with api.connection() as conn:
        return store.save_batch(conn, dict(records=rows), store.revision(conn))


def upload(content):
    return {'file': ('sync.xlsx', content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}


def test_stale_edit_and_matrix_roster_blank(client):
    seed([point('2024-01-12', 12), point('2024-03-12', 11)])
    assert client.post(BASE+'/revise', json=dict(series_id='s', month='2024-01', value=10, expected_revision=0)).status_code == 409
    response = client.get(BASE+'/matrix', params=dict(line_group='TWL'))
    assert response.status_code == 200, response.text
    matrix = response.json()
    assert matrix['months'] == ['2024-01','2024-02','2024-03']
    missing = next(r for r in matrix['rows'] if r['series_id'] == 'missing')
    assert list(missing['values'].values()) == [None,None,None]
    assert client.get(BASE+'/matrix', params=dict(line_group='TWL', from_month='bad')).status_code == 422


def test_matrix_combines_history_and_saved_batches_by_track_and_tl(client):
    seed([dict(point('2024-01-12', 12), series_id='history', track='UP'),
          dict(point('2024-02-12', 11), series_id='history', track='UP')])
    seed([point('2024-02-25', 10), point('2024-03-12', 9)])
    matrix = client.get(BASE+'/matrix', params={'line_group': 'TWL', 'complete': True}).json()
    row, = [row for row in matrix['rows'] if row['values']]
    assert row['values'] == {'2024-01': 12, '2024-02': 10, '2024-03': 9}
    assert row['source_series_by_month'] == {
        '2024-01': ['history'], '2024-02': ['history', 's'], '2024-03': ['s'],
    }
    workbook = client.get(BASE+'/export', params={'kind': 'matrix', 'line_group': 'TWL'})
    assert workbook.is_success
    matrix_sheet = load_workbook(BytesIO(workbook.content))['Matrix Thickness']
    assert matrix_sheet.freeze_panes == 'E2'
    assert matrix_sheet.max_row == 3  # Header, measured TL, and one unmeasured TL.
    assert len(read_sync(workbook.content)[0]) == 4
    changes = [dict(series_id=sid, month='2024-02', delete=True) for sid in row['source_series_by_month']['2024-02']]
    revised = client.post(BASE+'/matrix/revise', json=dict(changes=changes, expected_revision=matrix['revision']))
    assert revised.is_success, revised.text
    result = client.get(BASE+'/matrix', params={'line_group': 'TWL', 'complete': True}).json()
    updated, = [item for item in result['rows'] if item['row_id'] == row['row_id']]
    assert updated['values'] == {'2024-01': 12, '2024-03': 9}


def test_latest_saved_batch_continues_history_and_threshold_fit(client):
    seed([dict(point('2024-01-12', 12), series_id='historical', track='UP', statistics_mode=api.domain.HISTORICAL_MODE),
          dict(point('2024-07-12', 11.9), series_id='historical', track='UP', statistics_mode=api.domain.HISTORICAL_MODE)])
    seed([dict(point('2025-01-12', 11.8), statistics_mode=api.MODE)])
    query = {'compact': True, 'include_annual': False}
    analysis, = client.get(BASE+'/snapshot', params=query).json()['analyses']
    assert analysis['fit']['last_date'] == '2025-01-01'
    assert analysis['fit']['observation_count'] == 3
    assert analysis['ranking_eligible']
    assert any(t['threshold_mm'] == 10.2 and t['status'] == 'future' for t in analysis['thresholds'])

    seed([dict(point('2025-04-12', 13.2), statistics_mode=api.MODE),
          dict(point('2025-07-12', 13.1), statistics_mode=api.MODE)])
    analysis, = client.get(BASE+'/snapshot', params=query).json()['analyses']
    assert analysis['replacements'][-1] == '2025-04-12'
    assert analysis['fit']['origin'] == '2025-04-01'
    assert analysis['fit']['observation_count'] == 2


def test_history_lists_filtered_series_and_returns_only_selected_window(client):
    identity = {**point('2024-01-10', 13.2), 'series_id':'selected', 'tension_length':'TL 1', 'branch':'Mainline'}
    selected = [dict(identity, cycle_date='2024-01-10', avg_wear_min=13.2),
                dict(identity, cycle_date='2024-06-10', avg_wear_min=13.0),
                dict(identity, cycle_date='2025-01-10', avg_wear_min=12.9),
                dict(identity, cycle_date='2025-06-10', avg_wear_min=12.8)]
    other = [dict(identity, series_id='other-track', track='DT', tension_length='TL 2',
                  cycle_date='2025-04-10', avg_wear_min=11.0)]
    seed(selected + other)
    filters = dict(line_groups=['TWL'], track='UT', wire_type='OCS', from_year=2025, to_year=2025)
    listed = client.post(BASE+'/history/series', json=filters)
    assert listed.status_code == 200, listed.text
    assert [row['series_id'] for row in listed.json()['series']] == ['selected']
    result = client.post(BASE+'/history/points', json=dict(filters, series_ids=['selected']))
    assert result.status_code == 200, result.text
    series, = result.json()['series']
    assert [p['cycle_date'] for p in series['points']] == ['2025-01-01', '2025-06-01']
    assert series['fit']['origin'] == '2025-01-01'
    assert series['fit']['last_date'] == '2025-06-01'
    assert series['fit']['slope'] == pytest.approx(-0.1 * 365.25 / 151)
    assert series['points'][0]['wear_percentage'] == pytest.approx(api.domain.wear_percentage(12.9))
    assert client.post(BASE+'/history/points', json=dict(filters, series_ids=[])).status_code == 422


def test_history_fit_starts_at_latest_replacement_with_month_override():
    from app.core.calculation.wear_monthly import history_window

    rows = [point('2024-01-10', 13.2), point('2024-02-10', 12.9),
            point('2025-01-10', 13.2), point('2025-02-10', 13.0)]
    override = dict(point('2025-02-01', 12.95), _month_override=True)
    shown, fit = history_window(rows + [override])
    assert [row['month'] for row in shown] == ['2024-01', '2024-02', '2025-01', '2025-02']
    assert fit['origin'] == '2025-01-01'
    assert fit['last_date'] == '2025-02-01'
    assert fit['slope'] == pytest.approx(-0.25 * 365.25 / 31)


def test_excel_roundtrip_preserves_replacement_and_is_idempotent(client):
    seed([point('2024-03-01', 10.5), point('2024-03-15', 13.2), point('2024-03-28', 13.18)])
    exported = client.get(BASE+'/export', params={'kind':'database'})
    assert exported.status_code == 200, exported.text
    records, _ = read_sync(exported.content)
    assert 13.2 in [r['avg_wear_min'] for r in records]
    # Import into an independent empty temporary database.
    with api.connection() as conn:
        for table in ('wear_monthly_batches','wear_monthly_audit','wear_monthly_revisions','wear_monthly_syncs'):
            conn.execute('DELETE FROM '+table)
        conn.execute('UPDATE wear_monthly_state SET revision=0')
    preview = client.post(BASE+'/sync/preview', files=upload(exported.content))
    assert preview.status_code == 200, preview.text
    data = preview.json()
    applied = client.post(BASE+'/sync/apply', files=upload(exported.content), data=dict(choices='{}', digest=data['digest'], expected_revision=0))
    assert applied.status_code == 200, applied.text
    snapshot = client.get(BASE+'/snapshot').json()
    assert snapshot['monthly_points'][0]['avg_wear_min'] == 13.18
    assert snapshot['analyses'][0]['replacements'] == ['2024-03-15']
    again = client.post(BASE+'/sync/apply', files=upload(exported.content), data=dict(choices='{}', digest=data['digest'], expected_revision=snapshot['revision']))
    assert again.status_code == 200 and again.json()['duplicate']
    assert again.json()['revision'] == snapshot['revision']


def test_sync_older_workbook_keeps_local_edit_and_rejects_stale_revision(client):
    seed([point('2024-01-10', 12)])
    exported = client.get(BASE+'/export', params={'kind':'database'}).content
    client.post(BASE+'/revise', json=dict(series_id='s', month='2024-01', value=11, expected_revision=1))
    preview = client.post(BASE+'/sync/preview', files=upload(exported)).json()
    assert preview['automatic_choices'] == {'s|2024-01': 'local'}
    assert not preview['conflicts']
    request = dict(choices='{}', digest=preview['digest'], expected_revision=1)
    assert client.post(BASE+'/sync/apply', files=upload(exported), data=request).status_code == 409
    request['expected_revision'] = 2
    response = client.post(BASE+'/sync/apply', files=upload(exported), data=request)
    assert response.status_code == 200 and response.json()['duplicate']
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 11


def test_sync_newer_month_wins_and_keeps_its_update_time(client):
    from app.core.calculation.wear_monthly_excel import workbook_bytes
    seed([point('2024-01-10', 12)])
    incoming = dict(point('2024-01-10', 11), saved_at='2025-01-01T00:00:00+00:00',
                    last_updated='2099-01-01T00:00:00+00:00')
    workbook = workbook_bytes(kind='database', snapshot={'records': [incoming], 'revision': 0},
                              monthly=[], analyses=[], annual=[])
    preview = client.post(BASE+'/sync/preview', files=upload(workbook)).json()
    assert preview['automatic_choices'] == {'s|2024-01': 'incoming'}
    applied = client.post(BASE+'/sync/apply', files=upload(workbook),
                          data=dict(choices='{}', digest=preview['digest'], expected_revision=1))
    assert applied.status_code == 200, applied.text
    exported = client.get(BASE+'/export').content
    rows, _ = read_sync(exported)
    assert next(row for row in rows if row.get('_month_override'))['last_updated'] == incoming['last_updated']
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 11


def test_formula_rejected_and_matrix_export_is_real_xlsx(client):
    seed([point('2024-01-10',12)])
    content = client.get(BASE+'/export', params={'kind':'database'}).content
    book = load_workbook(BytesIO(content))
    book['Source Records']['A2'] = '=1+1'
    buf = BytesIO(); book.save(buf)
    assert client.post(BASE+'/sync/preview', files=upload(buf.getvalue())).status_code == 422
    response = client.get(BASE+'/export', params=dict(kind='matrix', line_group='TWL'))
    assert response.status_code == 200, response.text
    book = load_workbook(BytesIO(response.content))
    assert [sheet.title for sheet in book if sheet.sheet_state == 'visible'] == ['Matrix Thickness']
    assert client.post(BASE+'/sync/preview', files=upload(response.content)).status_code == 200
    assert book['Matrix Thickness']['F3'].value is None or book['Matrix Thickness']['F2'].value is None
    book['Matrix Thickness']['E2'] = 11.5
    modified = BytesIO()
    book.save(modified)
    assert client.post(BASE+'/sync/preview', files=upload(modified.getvalue())).status_code == 422


def test_annual_null_not_zero_and_roster_denominator(client):
    seed([point('2023-01-10',12), point('2023-07-10',11), point('2024-01-10',13.2)])
    snapshot = client.get(BASE+'/snapshot').json()
    a,b = snapshot['annual']
    assert a['year'] == 2023 and a['valid_mm'] == 1 and a['total'] == 2
    assert b['year'] == 2024 and b['mm_per_year'] is None


def test_save_rebuilds_preview_and_rejects_stale_digest(client, monkeypatch):
    stored = dict(point('2024-01-10', 12), series_id='stored', tension_length='TL3')
    seed([point('2024-01-10',12), stored])
    missing = api.load_roster('TWL')[1]
    outside = dict(missing, series_id='outside', tension_length='TL4')
    payload = dict(records=[point('2024-01-20',11)], roster=[*api.load_roster('TWL'), stored, outside],
                   missing_line=[missing, stored], cycle_date='2024-01-20',
                   preview_digest='verified', can_save=True, sources=[])
    monkeypatch.setattr(api, 'build_batch', lambda *args: payload)
    form = dict(line_group='TWL',cycle_date='2024-01-20')
    files = {'files':('report.xlsx',b'fixture')}
    preview = client.post(BASE+'/preview', files=files, data=form).json()
    assert [r['series_id'] for r in preview['missing_line']] == ['missing']
    assert client.post(BASE+'/save',files=files,data=dict(form,preview_digest='changed',expected_revision=1)).status_code == 409
    assert client.post(BASE+'/save',files=files,data=dict(form,preview_digest='verified',expected_revision=0)).status_code == 409
    response = client.post(BASE+'/save',files=files,data=dict(form,preview_digest='verified',expected_revision=1))
    assert response.status_code == 200, response.text
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 11


def test_deleted_month_not_propagated_by_sync(client):
    seed([point('2024-01-10',12)])
    client.post(BASE+'/revise',json=dict(series_id='s',month='2024-01',delete=True,expected_revision=1))
    exported = client.get(BASE+'/export',params={'kind':'database'}).content
    client.post(BASE+'/revise',json=dict(series_id='s',month='2024-01',value=11,expected_revision=2))
    plan = client.post(BASE+'/sync/preview',files=upload(exported)).json()
    assert plan['ignored_deleted_months'] == 1 and not plan['conflicts']
    applied = client.post(BASE+'/sync/apply',files=upload(exported),data=dict(choices='{}',digest=plan['digest'],expected_revision=3))
    assert applied.status_code == 200 and applied.json()['duplicate']
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 11


def test_sync_requires_dependent_replacement_evidence(client):
    seed([point('2024-03-15',13.2), point('2024-04-15',13)])
    exported = client.get(BASE+'/export',params={'kind':'database'}).content
    with api.connection() as conn:
        for table in ('wear_monthly_batches','wear_monthly_audit','wear_monthly_revisions','wear_monthly_syncs'):
            conn.execute('DELETE FROM '+table)
        conn.execute('UPDATE wear_monthly_state SET revision=0')
    seed([point('2024-03-01',10)])
    plan = client.post(BASE+'/sync/preview',files=upload(exported)).json()
    choices = {c['key']:'local' for c in plan['conflicts']}
    response = client.post(BASE+'/sync/apply',files=upload(exported),data=dict(choices=json.dumps(choices),digest=plan['digest'],expected_revision=1))
    assert response.status_code == 422
    assert client.get(BASE+'/snapshot').json()['revision'] == 1


def test_explicit_sync_can_restore_local_deleted_replacement(client):
    seed([point('2024-03-15',13.2),point('2024-04-15',13)])
    exported = client.get(BASE+'/export',params={'kind':'database'}).content
    client.post(BASE+'/revise',json=dict(series_id='s',month='2024-03',delete=True,expected_revision=1))
    plan = client.post(BASE+'/sync/preview',files=upload(exported)).json()
    choices = {c['key']:'incoming' for c in plan['conflicts']}
    response = client.post(BASE+'/sync/apply',files=upload(exported),data=dict(choices=json.dumps(choices),digest=plan['digest'],expected_revision=2))
    assert response.status_code == 200, response.text
    snapshot = client.get(BASE+'/snapshot').json()
    assert [p['month'] for p in snapshot['monthly_points']] == ['2024-03','2024-04']
    assert snapshot['analyses'][0]['replacements'] == ['2024-03-15']


def test_revision_preview_is_read_only_and_matches_apply(client):
    seed([point('2024-01-10',12),point('2024-02-10',11)])
    body=dict(series_id='s',month='2024-02',value=10,expected_revision=1)
    response=client.post(BASE+'/revise/preview',json=body)
    assert response.status_code == 200, response.text
    after=response.json()['after']
    assert after['fit']['mm_per_year'] > response.json()['before']['fit']['mm_per_year']
    assert client.get(BASE+'/snapshot').json()['revision'] == 1
    assert client.post(BASE+'/revise',json=body).status_code == 200
    assert client.get(BASE+'/snapshot').json()['analyses'][0]['fit'] == after['fit']
    assert client.post(BASE+'/revise',json=dict(body,value=True,expected_revision=2)).status_code == 422
    assert client.post(BASE+'/revise/preview',json=body).status_code == 409


def test_deleted_batch_requires_explicit_reactivation(client, monkeypatch):
    seed([point('2024-01-10',12)])
    client.post(BASE+'/revise',json=dict(series_id='s',month='2024-01',delete=True,expected_revision=1))
    payload=dict(records=[point('2024-01-20',11)],roster=api.load_roster('TWL'),missing_line=[],cycle_date='2024-01-20',
                 preview_digest='restore',can_save=True,sources=[])
    monkeypatch.setattr(api,'build_batch',lambda *args:payload)
    form=dict(line_group='TWL',cycle_date='2024-01-20')
    files={'files':('report.xlsx',b'fixture')}
    preview=client.post(BASE+'/preview',files=files,data=form).json()
    assert preview['reactivation_needed'][0]['new_value'] == 11
    save=dict(form,preview_digest='restore',expected_revision=2)
    assert client.post(BASE+'/save',files=files,data=save).status_code == 409
    response=client.post(BASE+'/save',files=files,data=dict(save,reactivate_deleted='true'))
    assert response.status_code == 200, response.text
    assert response.json()['reactivated'] == 1
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 11


def test_same_day_replacement_conflict_visible_before_save(client, monkeypatch):
    seed([point('2024-01-10',10.5)])
    payload=dict(records=[point('2024-01-10',13.2)],roster=api.load_roster('TWL'),missing_line=[],cycle_date='2024-01-10',
                 preview_digest='ambiguous',can_save=True,sources=[])
    monkeypatch.setattr(api,'build_batch',lambda *args:payload)
    form=dict(line_group='TWL',cycle_date='2024-01-10')
    files={'files':('report.xlsx',b'fixture')}
    preview=client.post(BASE+'/preview',files=files,data=form).json()
    assert not preview['can_save'] and preview['save_impact'][0]['ambiguous_chronology']
    assert preview['diagnostics']
    assert client.post(BASE+'/save',files=files,data=dict(form,preview_digest='ambiguous',expected_revision=1)).status_code == 422


def test_incompatible_modes_cannot_double_count_physical_rank_or_annual(client):
    seed([point('2024-01-10',12),point('2024-07-10',11)])
    other=[dict(point('2024-01-10',12),series_id='raw',statistics_mode='cleaned_raw'),
           dict(point('2024-07-10',11),series_id='raw',statistics_mode='cleaned_raw')]
    seed(other)
    snapshot=client.get(BASE+'/snapshot').json()
    assert all(not a['ranking_eligible'] and not a['thickness_eligible'] for a in snapshot['analyses'])
    assert snapshot['annual'][0]['total'] == 2
    assert snapshot['annual'][0]['valid_mm'] == 0
