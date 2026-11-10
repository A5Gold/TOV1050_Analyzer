"""Full real all-EAL API validation; subset verification reuses parsed sources only."""
from __future__ import annotations
import hashlib, io, json, os, sqlite3, sys, tempfile, time
from contextlib import closing, nullcontext
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
OUT = Path(__file__).with_suffix('.json')

def main():
    import openpyxl
    from fastapi.testclient import TestClient
    from app.core.database import DatabaseManager
    from app.main import app
    from app.api.endpoints import calculation, wear_records

    paths = sorted((ROOT / '02 Output Document/EAL').glob('*.xlsx'))
    payload = {p.name: p.read_bytes() for p in paths}
    hashes = {p.name: hashlib.sha256(payload[p.name]).hexdigest() for p in paths}
    result = json.loads(OUT.read_text(encoding='utf-8')) if OUT.exists() else {'source_sha256': hashes, 'scenarios': [], 'source_count': len(paths)}
    assert result['source_sha256'] == hashes
    result['cleanup_limitation'] = {
        'retained_path': r'C:\Users\chusiukd\AppData\Local\Temp\eal-report-api-8nww4y_h',
        'reason': 'Earlier SQLite lock cleanup failed; later deletion command was rejected by tool execution policy. No delete retry.'}
    cache = {}
    real_parser = calculation._parse_complete_cycle_source
    reuse = False
    def capturing_parser(filename, content, line_group, metadata=()):
        if reuse and filename in cache:
            return cache[filename]
        print('PARSING', filename, flush=True)
        source = real_parser(filename, content, line_group, metadata)
        cache[filename] = source
        print('PARSED', filename, len(source.measurements), flush=True)
        return source
    calculation._parse_complete_cycle_source = capturing_parser
    def checkpoint():
        OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False, default=str), encoding='utf-8')
    def uploads(names):
        return [('files', (name, payload[name], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) for name in names]
    u1 = next(n for n in payload if '_U1_HUH-' in n)
    u2 = next(n for n in payload if '_U2_' in n)
    u3 = next(n for n in payload if '_U3_' in n)
    groups = [('all_eal_reports', list(payload)), ('single_mainline_u1', [u1]),
              ('discontinuous_mainline_u1_u3', [u1, u3]), ('same_direction_u1_u2_u3', [u1, u2, u3])]
    for label, names in groups:
        if any(s['name'] == label and s.get('passed') for s in result['scenarios']):
            continue
        reuse = label != 'all_eal_reports'
        scenario = {'name': label, 'files': names, 'verification_mode': 'API with cached parsed sources' if reuse else 'full real workbook API preview/save/export'}
        result['scenarios'].append(scenario)
        started = time.perf_counter()
        # Keep disposable evidence DBs to avoid Windows concurrent cleanup races.
        with nullcontext(tempfile.mkdtemp(prefix='eal-report-final-')) as temp:
            scenario['retained_isolated_db'] = str(Path(temp) / 'isolated.db')
            db_path = str(Path(temp) / 'isolated.db')
            os.environ['TOV640_TEST_DB_PATH'] = db_path
            DatabaseManager.reset_instance()
            manager = DatabaseManager(db_path)
            manager.close()
            class IsolatedDatabase:
                def get_connection(self):
                    conn = sqlite3.connect(db_path)
                    conn.row_factory = sqlite3.Row
                    conn.execute('PRAGMA foreign_keys=ON')
                    return closing(conn)
            isolated = IsolatedDatabase()
            calculation.get_database = lambda: isolated
            wear_records.get_database = lambda: isolated
            try:
                with TestClient(app) as client:
                    data = {'line_group': 'EAL', 'cycle_date': '2026-10-07'}
                    preview_response = client.post('/api/calculation/wear', data=data, files=uploads(names))
                    scenario['preview_status'] = preview_response.status_code
                    scenario['initial_preview'] = preview_response.json()
                    checkpoint()
                    assert preview_response.status_code == 200, preview_response.text
                    preview = preview_response.json()
                    accepted = [c['conflict_id'] for c in preview['conflicts'] if not c['is_accepted']]
                    scenario['explicit_test_conflict_acceptance'] = accepted
                    if accepted:
                        # Acceptance applies only to this disposable verification DB.
                        print('ACCEPTING TEST CONFLICTS', label, len(accepted), flush=True)
                        data['accepted_conflict_ids'] = json.dumps(accepted)
                        accepted_response = client.post('/api/calculation/wear', data=data, files=uploads(names))
                        scenario['accepted_preview_status'] = accepted_response.status_code
                        assert accepted_response.status_code == 200, accepted_response.text
                        preview = accepted_response.json()
                    scenario['final_preview'] = preview
                    assert preview['can_save'], preview['blocking_reasons']
                    assert 'segment_missing' not in preview['blocking_reasons']
                    assert all(s['source_file_names'] for s in preview['segments'])
                    if label == 'discontinuous_mainline_u1_u3':
                        assert any(len(s['uploaded_ranges']) == 2 for s in preview['segments'])
                    checkpoint()
                    print('PREVIEW OK', label, len(preview['records']), len(preview['conflicts']), flush=True)
                    save_data = {**data, 'expected_preview_digest': preview['preview_digest'], 'expected_data_version': str(preview['expected_data_version'])}
                    saved = client.post('/api/calculation/wear-records/cycles', data=save_data, files=uploads(names))
                    scenario['save_status'] = saved.status_code
                    scenario['save_response'] = saved.json()
                    checkpoint()
                    assert saved.status_code == 200, saved.text
                    persisted = saved.json()['segments']
                    fields = ['uploaded_ranges', 'expected_tension_lengths', 'detected_tension_lengths', 'missing_tension_lengths']
                    expected = {s['segment_name']: s for s in preview['segments']}
                    for segment in persisted:
                        for field in fields:
                            assert segment[field] == expected[segment['segment_name']][field], (segment['segment_name'], field)
                    scenario['coverage_persistence_matches_preview'] = True
                    exported = client.get('/api/calculation/wear-records/export.xlsx', params={'line_group': 'EAL', 'cycle_date': '2026-10-07'})
                    scenario['export_status'] = exported.status_code
                    assert exported.status_code == 200, exported.text
                    artifact = Path(__file__).parent / f'eal-final-{label}.xlsx'
                    artifact.write_bytes(exported.content)
                    scenario['xlsx_artifact'] = str(artifact)
                    wb = openpyxl.load_workbook(io.BytesIO(exported.content), read_only=True, data_only=True)
                    scenario['export_sheets'] = {s.title: s.max_row for s in wb}
                    coverage = list(wb['Cycle Coverage'].values)
                    scenario['export_coverage'] = coverage
                    assert len(coverage) == len(preview['segments']) + 1
                    assert {r[3] for r in coverage[1:]} == set(expected)
                    assert all(r[10] is not None and r[11] is not None for r in coverage[1:])
                    wb.close()
                    scenario['passed'] = True
            except Exception as exc:
                scenario['exception'] = repr(exc)
                print('FAILED', label, repr(exc), flush=True)
            finally:
                scenario['seconds'] = round(time.perf_counter() - started, 3)
                DatabaseManager.reset_instance()
                os.environ.pop('TOV640_TEST_DB_PATH', None)
                checkpoint()
        print('SCENARIO DONE', label, scenario.get('passed'), scenario['seconds'], flush=True)
        if not cache or (label == 'all_eal_reports' and scenario.get('preview_status') != 200):
            break
    result['sources_unchanged'] = all(hashlib.sha256(p.read_bytes()).hexdigest() == hashes[p.name] for p in paths)
    checkpoint()
    print('DONE', result['sources_unchanged'], flush=True)

if __name__ == '__main__':
    main()
