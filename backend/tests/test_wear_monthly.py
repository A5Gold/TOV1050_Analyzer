from app.core.calculation.wear_monthly import monthly_points, analyze, annual_summary
import pytest

def point(d, h, **kw):
    return dict(series_id='s', line_group='TWL', branch='MAIN', track='UT', tension_length='TL1', physical_intervals=[[0, 100]], statistics_mode='report_median', cycle_date=d, avg_wear_min=h, wire_type='OCS', **kw)

def test_new_cycle_wins_and_order():
    rows = [point('2024-03-01', 10.5), point('2024-03-15', 13.2), point('2024-03-28', 13.18)]
    assert monthly_points(rows)[0]['avg_wear_min'] == 13.18
    assert monthly_points(rows) == monthly_points(rows[::-1])
    assert analyze(rows)['replacements'] == ['2024-03-15']

def test_platform_and_half_up():
    a = analyze([point('2024-01-10', 13.195), point('2024-02-10', 13.2), point('2024-03-10', 13), point('2024-04-10', 13.2)])
    assert a['replacements'] == ['2024-01-10', '2024-04-10']
    assert len(a['current_points']) == 1

def test_same_day_ambiguous():
    a = analyze([point('2024-03-01', 10.5), point('2024-03-01', 13.2)])
    assert a['fit']['status'] == 'ambiguous_chronology'
    assert a['warnings']

def test_annual_not_truncated_by_later_replacement():
    rows = [point('2024-01-10', 12), point('2024-07-10', 11), point('2025-01-10', 13.2)]
    assert annual_summary(rows, 2024, 2025)[0]['fit']['mm_per_year'] > 0

def test_ols_sd_and_pp_last_fit():
    rows = [point('2024-01-10', 12), point('2024-07-10', 11.8), point('2025-01-10', 11)]
    a = analyze(rows)
    f = a['fit']
    import math
    xs = [0, 182 / 365.25, 366 / 365.25]
    ys = [12, 11.8, 11]
    assert f['residual_sd'] == pytest.approx(math.sqrt(sum(((y - f['intercept'] - f['slope'] * x) ** 2 for x, y in zip(xs, ys)))))
    assert f['pp_per_year'] > 0
    assert all((t['year'] == int(t['crossing_date'][:4]) and t['crossing_date'].endswith('Z') for t in a['thresholds'] if t['crossing_date']))

def test_constant_invalid_identity():
    assert analyze([point('2024-01-01', 12), point('2024-02-01', 12)])['fit']['mm_per_year'] is None
    with pytest.raises(ValueError):
        monthly_points([point('2024-01-01', float('nan'))])
    bad = point('2024-02-01', 11)
    bad['statistics_mode'] = 'raw'
    with pytest.raises(ValueError):
        analyze([point('2024-01-01', 12), bad])

def test_geometry_known_examples_and_pp_fit_anchor():
    from app.core.calculation.wear_monthly import wear_percentage
    assert wear_percentage(11) - wear_percentage(12) == pytest.approx(7.3337400863)
    assert wear_percentage(9) - wear_percentage(10) == pytest.approx(9.8666893259)
    a = analyze([point('2024-01-01', 12), point('2024-04-01', 11.9), point('2025-01-01', 11)])
    f = a['fit']
    x = 366 / 365.25
    h = f['intercept'] + f['slope'] * x
    assert f['pp_per_year'] == pytest.approx(wear_percentage(h - f['mm_per_year']) - wear_percentage(h))
    assert f['pp_per_year'] != pytest.approx(wear_percentage(11 - f['mm_per_year']) - wear_percentage(11))

def test_annual_year_local_last_replacement():
    rows = [point('2024-01-10', 10), point('2024-03-10', 13.2), point('2024-09-10', 13), point('2025-01-10', 13.2)]
    a = annual_summary(rows, 2024, 2024)[0]
    assert [p['month'] for p in a['current_points']] == ['2024-03', '2024-09']
    assert a['fit']['residual_sd'] is None

def test_coverage_warning_and_unknown_classification():
    rows = [point('2024-01-10', 12, observed_intervals=[[0, 50]]), point('2024-02-10', 11, observed_intervals=[[0, 100]])]
    a = analyze(rows)
    assert '量測範圍不同，速率可能受覆蓋差異影響' in a['warnings']
    rows[0]['wire_type'] = 'UNKNOWN'
    assert not analyze(rows)['ranking_eligible']

def test_same_date_permutation_deterministic():
    rows = [point('2024-03-01', 10.5), point('2024-03-01', 13.2)]
    assert monthly_points(rows) == monthly_points(rows[::-1])

@pytest.mark.parametrize('intervals', [
    [{'from_m':10,'to_m':10,'closed':'neither'},{'from_m':10,'to_m':20,'closed':'neither'}],
    [{'from_m':10,'to_m':10,'closed':'both'}],
    [{'from_m':20,'to_m':10,'closed':'both'}],
    [{'from_m':10,'to_m':20,'closed':'invalid'}],
])
def test_invalid_atomic_geometry_rejected(intervals):
    from app.core.calculation.wear_monthly import validate_records
    row=point('2024-01-01',12);row['physical_intervals']=intervals
    with pytest.raises(ValueError):validate_records([row])

def test_wide_endpoint_atoms_validate_monthly_and_save(tmp_path):
    import json
    import sqlite3
    from pathlib import Path
    from app.core.calculation.wear_monthly import validate_records
    from app.core.calculation.wear_monthly_repository import init_schema,save_batch,snapshot
    # Real verified TKS geometry; this representative fallback keeps CI independent
    # of the local report/audit artifact.
    row=point('2026-11-11',12)
    row.update(line_group='TKL',branch='TKS',track='DT',tension_length='582',physical_intervals=[
        {'track':'DT','from_m':63824.0,'to_m':63824.0,'closed':'both'},
        {'track':'DT','from_m':63824.0,'to_m':63895.0,'closed':'neither'},
        {'track':'DT','from_m':63895.0,'to_m':63895.0,'closed':'both'},
    ])
    artifact=Path(__file__).resolve().parents[2]/'outputs/wear-monthly-tks-verified-2026-11-11.json'
    records=json.loads(artifact.read_text(encoding='utf-8-sig'))['records'] if artifact.exists() else [row]
    assert validate_records(records)
    assert len(monthly_points(records))==len({r['series_id'] for r in records})
    conn=sqlite3.connect(tmp_path/'wide-atoms.sqlite');init_schema(conn)
    assert save_batch(conn,{'records':records},0)['revision']==1
    assert len(snapshot(conn)['records'])==len(records)
    assert monthly_points(snapshot(conn)['records'])

def test_ingest_observed_from_to_coverage_warning():
    rows=[point('2024-01-10',12,observed_from_m=10.0,observed_to_m=50.0),point('2024-02-10',11,observed_from_m=10.0,observed_to_m=100.0)]
    assert '量測範圍不同，速率可能受覆蓋差異影響' in analyze(rows)['warnings']
    rows[1]['observed_to_m']=50.0
    assert '量測範圍不同，速率可能受覆蓋差異影響' not in analyze(rows)['warnings']
