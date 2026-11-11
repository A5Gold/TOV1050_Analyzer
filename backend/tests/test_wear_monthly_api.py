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


def test_sync_explicit_conflict_and_stale_revision(client):
    seed([point('2024-01-10', 12)])
    exported = client.get(BASE+'/export', params={'kind':'database'}).content
    client.post(BASE+'/revise', json=dict(series_id='s', month='2024-01', value=11, expected_revision=1))
    preview = client.post(BASE+'/sync/preview', files=upload(exported)).json()
    key = preview['conflicts'][0]['key']
    assert client.post(BASE+'/sync/apply', files=upload(exported), data=dict(choices='{}',digest=preview['digest'],expected_revision=2)).status_code == 422
    assert client.post(BASE+'/sync/apply', files=upload(exported), data=dict(choices=json.dumps({key:'incoming'}),digest=preview['digest'],expected_revision=1)).status_code == 409
    response = client.post(BASE+'/sync/apply', files=upload(exported), data=dict(choices=json.dumps({key:'incoming'}),digest=preview['digest'],expected_revision=2))
    assert response.status_code == 200, response.text
    assert client.get(BASE+'/snapshot').json()['monthly_points'][0]['avg_wear_min'] == 12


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
    assert book['Matrix Thickness']['F3'].value is None or book['Matrix Thickness']['F2'].value is None


def test_annual_null_not_zero_and_roster_denominator(client):
    seed([point('2023-01-10',12), point('2023-07-10',11), point('2024-01-10',13.2)])
    snapshot = client.get(BASE+'/snapshot').json()
    a,b = snapshot['annual']
    assert a['year'] == 2023 and a['valid_mm'] == 1 and a['total'] == 2
    assert b['year'] == 2024 and b['mm_per_year'] is None


def test_save_rebuilds_preview_and_rejects_stale_digest(client, monkeypatch):
    seed([point('2024-01-10',12)])
    payload = dict(records=[point('2024-01-20',11)], roster=api.load_roster('TWL'), cycle_date='2024-01-20',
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
    payload=dict(records=[point('2024-01-20',11)],roster=api.load_roster('TWL'),cycle_date='2024-01-20',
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
    payload=dict(records=[point('2024-01-10',13.2)],roster=api.load_roster('TWL'),cycle_date='2024-01-10',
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
