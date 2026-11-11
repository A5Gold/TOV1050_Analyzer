import sqlite3
import pytest
from app.core.calculation.wear_monthly_repository import init_schema, revision, save_batch, snapshot, revise_month, RevisionConflict
from test_wear_monthly import point
from app.core.calculation.wear_monthly import monthly_points

def test_store_cas_idempotence_override_tombstone():
    c = sqlite3.connect(':memory:')
    init_schema(c)
    payload = {'preview_digest': 'abc', 'records': [point('2024-03-01', 10.5), point('2024-03-15', 13.2), point('2024-03-28', 13.18)]}
    save_batch(c, payload, 0)
    assert revision(c) == 1
    assert save_batch(c, payload, 1)['duplicate']
    assert revision(c) == 1
    with pytest.raises(RevisionConflict):
        revise_month(c, 's', '2024-03', 12, 0)
    revise_month(c, 's', '2024-03', 12, 1)
    assert monthly_points(snapshot(c)['records'])[0]['avg_wear_min'] == 12
    assert len(snapshot(c)['records']) >= 3
    revise_month(c, 's', '2024-03', None, 2, delete=True)
    assert monthly_points(snapshot(c)['records']) == []
    assert len(snapshot(c)['batches']) == 1

def test_invalid_batch_rolls_back():
    c = sqlite3.connect(':memory:')
    init_schema(c)
    with pytest.raises(ValueError):
        save_batch(c, {'records': [point('2024-01-01', float('inf'))]}, 0)
    assert revision(c) == 0 and snapshot(c)['records'] == []

def test_override_preserves_evidence_and_does_not_create_event():
    c = sqlite3.connect(':memory:')
    init_schema(c)
    save_batch(c, {'records': [point('2024-01-10', 12), point('2024-02-10', 11)]}, 0)
    revise_month(c, 's', '2024-02', 13.2, 1)
    from app.core.calculation.wear_monthly import analyze
    assert analyze(snapshot(c)['records'])['replacements'] == []
    assert monthly_points(snapshot(c)['records'])[-1]['avg_wear_min'] == 13.2

def test_deleted_replacement_does_not_restore_old_cycle():
    c = sqlite3.connect(':memory:')
    init_schema(c)
    save_batch(c, {'records': [point('2024-01-10', 10), point('2024-02-10', 13.2), point('2024-03-10', 13)]}, 0)
    revise_month(c, 's', '2024-02', None, 1, delete=True)
    from app.core.calculation.wear_monthly import analyze
    a = analyze(snapshot(c)['records'])
    assert a['replacements'] == ['2024-02-10']
    assert [r['month'] for r in a['current_points']] == ['2024-03']

def test_reopen_and_transaction_failure(tmp_path):
    path = tmp_path / 'records.sqlite'
    c = sqlite3.connect(path)
    init_schema(c)
    save_batch(c, {'records': [point('2024-01-10', 12)]}, 0)
    c.close()
    c = sqlite3.connect(path)
    init_schema(c)
    assert revision(c) == 1
    c.execute("CREATE TRIGGER fail_audit BEFORE INSERT ON wear_monthly_audit BEGIN SELECT RAISE(ABORT,'test failure'); END")
    with pytest.raises(sqlite3.IntegrityError):
        revise_month(c, 's', '2024-01', 11, 1)
    assert revision(c) == 1
    assert monthly_points(snapshot(c)['records'])[0]['avg_wear_min'] == 12

def test_sync_single_revision_controls_evidence_and_idempotence():
    from app.core.calculation.wear_monthly_repository import apply_sync
    c=sqlite3.connect(':memory:');init_schema(c)
    payload={'digest':'sync1','records':[point('2024-03-01',10),point('2024-03-15',13.2),point('2024-03-28',13.18)]}
    changes=[dict(series_id='s',month='2024-03',value=13.1,delete=False)]
    result=apply_sync(c,payload,changes,0)
    assert result['revision']==1 and revision(c)==1
    assert monthly_points(snapshot(c)['records'])[0]['avg_wear_min']==13.1
    assert apply_sync(c,payload,changes,1)['duplicate']
    assert revision(c)==1
    from app.core.calculation.wear_monthly import analyze
    assert analyze(snapshot(c)['records'])['replacements']==['2024-03-15']

def test_sync_failure_rolls_back_sources_and_revision():
    from app.core.calculation.wear_monthly_repository import apply_sync
    c=sqlite3.connect(':memory:');init_schema(c)
    with pytest.raises(ValueError):apply_sync(c,{'records':[point('2024-03-01',12)]},[dict(series_id='unknown',month='2024-03',value=11)],0)
    assert revision(c)==0 and snapshot(c)['records']==[]
    with pytest.raises(ValueError):apply_sync(c,{'records':[dict(point('2024-03-01',12),_month_override=True)]},[],0)
    assert revision(c)==0
