"""Read-only real EAL report/API validation against a temporary SQLite database."""
from __future__ import annotations
import hashlib
import io
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time
import sqlite3
from contextlib import closing
from collections import defaultdict

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
OUT = Path(__file__).with_suffix('.json')
REPORTS = sorted((ROOT / '02 Output Document' / 'EAL').glob('*.xlsx'))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    import openpyxl
    from fastapi.testclient import TestClient
    from app.core.database import DatabaseManager
    from app.main import app
    from app.api.endpoints import calculation, wear_records
    from app.core.calculation.wear_cycle_metadata import build_measurement_resolution_index, load_line_metadata
    from app.core.calculation.excel_parser import parse_exception_report

    result = json.loads(OUT.read_text(encoding='utf-8')) if OUT.exists() else {'source_count': len(REPORTS), 'inventory': [], 'scenarios': [], 'errors': []}
    result['cleanup_limitation'] = {
        'path': r'C:\Users\chusiukd\AppData\Local\Temp\eal-report-api-8nww4y_h',
        'initial_failure': 'TemporaryDirectory cleanup PermissionError WinError 32: isolated.db used by another process after TestClient worker-held SQLite connection.',
        'cleanup_attempt_result': 'exec_command CreateProcess Rejected: rejected: blocked by policy; no further reason supplied. This was tool execution policy, not an automatic approval review rejection.',
        'action': 'No delete retry. Retain old isolated temporary folder; subsequent validation uses contextlib.closing for each endpoint connection.',
    }
    before = {str(path): digest(path) for path in REPORTS}
    payload = {path.name: path.read_bytes() for path in REPORTS}

    def checkpoint():
        OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False, default=str), encoding='utf-8')

    # Workbook extraction is read-only. No source files or official DB are written.
    for path in REPORTS:
        if any(item['filename'] == path.name and item['sha256'] == before[str(path)] for item in result['inventory']):
            continue
        started = time.perf_counter()
        book = openpyxl.load_workbook(path, read_only=True, data_only=True)
        info = {'filename': path.name, 'sha256': before[str(path)], 'worksheets': book.sheetnames}
        try:
            rows = book['ChartData'].iter_rows(values_only=True)
            header = next(rows)
            columns = {str(value).strip().lower(): index for index, value in enumerate(header) if value is not None}
            identities = defaultdict(set)
            positions = []
            count = valid = 0
            for row in rows:
                count += 1
                for key in ('line', 'track', 'section', 'task_no', 'task_run_date', 'station_start', 'station_end'):
                    index = columns.get(key)
                    if index is not None and index < len(row) and row[index] is not None:
                        identities[key].add(str(row[index]))
                value = row[columns['chainage']]
                try:
                    if math.isfinite(float(value)):
                        positions.append(float(value))
                except (TypeError, ValueError):
                    pass
                wear = row[columns['wear_min']] if 'wear_min' in columns else None
                try:
                    valid += int(math.isfinite(float(wear)))
                except (TypeError, ValueError):
                    pass
            info.update(rows=count, valid_wear_min_rows=valid, chainage_range=[min(positions), max(positions)] if positions else None,
                        identity={key: sorted(values) for key, values in identities.items()})
        finally:
            book.close()
        info['seconds'] = round(time.perf_counter() - started, 3)
        result['inventory'].append(info)
        checkpoint()
        print('INVENTORY', path.name, info.get('rows'), info.get('chainage_range'), flush=True)

    def uploads(names):
        return [('files', (name, payload[name], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) for name in names]

    # Each scenario uses a fresh DB so one test cannot change another preview's version or keys.
    groups = [
        ('single_mainline_u1', [next(name for name in payload if '_U1_HUH-' in name)]),
        ('all_eal_reports', list(payload)),
        ('discontinuous_mainline_u1_u3', [next(name for name in payload if '_U1_HUH-' in name), next(name for name in payload if '_U3_' in name)]),
        ('same_direction_u1_u2_u3', [name for name in payload if any(token in name for token in ('_U1_HUH-', '_U2_', '_U3_'))]),
    ]
    for label, names in groups:
        if any(item['name'] == label and 'seconds' in item for item in result['scenarios']):
            continue
        scenario = {'name': label, 'files': names, 'cycle_date': '2026-10-07'}
        result['scenarios'].append(scenario)
        with tempfile.TemporaryDirectory(prefix='eal-report-api-') as temp:
            os.environ['TOV640_TEST_DB_PATH'] = str(Path(temp) / 'isolated.db')
            DatabaseManager.reset_instance()
            manager = DatabaseManager(os.environ['TOV640_TEST_DB_PATH'])
            manager.close()
            class IsolatedDatabase:
                def get_connection(self):
                    connection = sqlite3.connect(os.environ['TOV640_TEST_DB_PATH'])
                    connection.row_factory = sqlite3.Row
                    connection.execute('PRAGMA foreign_keys=ON')
                    return closing(connection)
            isolated = IsolatedDatabase()
            calculation.get_database = lambda: isolated
            wear_records.get_database = lambda: isolated
            started = time.perf_counter()
            try:
                with TestClient(app) as client:
                    response = client.post('/api/calculation/wear', data={'line_group': 'EAL', 'cycle_date': '2026-10-07'}, files=uploads(names))
                    scenario['preview_status'] = response.status_code
                    if response.status_code != 200:
                        scenario['error'] = response.json()
                        print('PREVIEW ERROR', label, scenario['error'], flush=True)
                        continue
                    preview = response.json()
                    scenario.update(records=len(preview['records']), can_save=preview['can_save'],
                                    blocking_reasons=preview['blocking_reasons'], unresolved=preview['unresolved'],
                                    conflicts=len(preview['conflicts']), coverage=preview['segments'])
                    assert 'segment_missing' not in preview['blocking_reasons']
                    assert all(segment['source_file_names'] for segment in preview['segments'])
                    assert all(set(segment['source_file_names']).issubset(names) for segment in preview['segments'])
                    if label == 'discontinuous_mainline_u1_u3':
                        scenario['discontinuous_ranges_preserved'] = any(len(segment.get('uploaded_ranges', [])) == 2 for segment in preview['segments'])
                        assert scenario['discontinuous_ranges_preserved']
                    if preview['can_save']:
                        saved = client.post('/api/calculation/wear-records/cycles', data={
                            'line_group': 'EAL', 'cycle_date': '2026-10-07', 'expected_preview_digest': preview['preview_digest'],
                            'expected_data_version': str(preview['expected_data_version']), 'accepted_conflict_ids': '[]',
                        }, files=uploads(names))
                        scenario['save_status'] = saved.status_code
                        scenario['save_response'] = saved.json()
                        if saved.status_code == 200:
                            exported = client.get('/api/calculation/wear-records/export.xlsx', params={'line_group': 'EAL', 'cycle_date': '2026-10-07'})
                            scenario['export_status'] = exported.status_code
                            if exported.status_code == 200:
                                workbook = openpyxl.load_workbook(io.BytesIO(exported.content), read_only=True, data_only=True)
                                scenario['export_sheets'] = {sheet.title: sheet.max_row for sheet in workbook}
                                workbook.close()
                    print('SCENARIO', label, scenario['preview_status'], scenario.get('records'), scenario.get('can_save'), scenario.get('save_status'), flush=True)
            except Exception as exc:
                scenario['exception'] = repr(exc)
                result['errors'].append({'scenario': label, 'exception': repr(exc)})
                print('EXCEPTION', label, repr(exc), flush=True)
            finally:
                scenario['seconds'] = round(time.perf_counter() - started, 3)
                DatabaseManager.reset_instance()
                os.environ.pop('TOV640_TEST_DB_PATH', None)
                checkpoint()
    result['sources_unchanged'] = all(digest(path) == before[str(path)] for path in REPORTS)
    checkpoint()
    print('DONE unchanged=', result['sources_unchanged'], flush=True)


if __name__ == '__main__':
    main()
