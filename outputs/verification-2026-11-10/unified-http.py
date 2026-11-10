"""Real multipart/background HTTP acceptance; originals and production DB stay read-only."""
from contextlib import ExitStack
from io import BytesIO
from pathlib import Path
import argparse
import hashlib
import json
import math
import os
import socket
import subprocess
import sys
import time
import uuid

import httpx
from openpyxl import load_workbook

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]
OLD = ROOT / 'outputs/verification-2026-11-09'
parser = argparse.ArgumentParser()
parser.add_argument('phase', choices=['eal', 'tov1050'])
parser.add_argument('--keep-services', action='store_true')
parser.add_argument('--resume-preview', action='store_true')
parser.add_argument('--direct-port', type=int)
args = parser.parse_args()
DB = BASE / f'unified-{args.phase}-{uuid.uuid4().hex}.db'
OUT = BASE / f'unified-http-{args.phase}.json'
OWNER = f'unified-http-{uuid.uuid4().hex}'
evidence = {'phase': args.phase, 'isolated_database': str(DB), 'transport': 'real Vite to Uvicorn HTTP',
            'steps': [], 'checks': [], 'passed': False}
if args.resume_preview:
    evidence = json.loads(OUT.read_text(encoding='utf-8'))
    evidence['previous_harness_error'] = evidence.pop('error', None)
    evidence['resume_reason'] = 'Independent workbook check confirmed latest EAL measurement date is 2026-10-08, despite filename 20261005'
    DB = Path(evidence['isolated_database'])
if args.direct_port:
    evidence['transport'] = 'real Uvicorn TCP HTTP; Vite proxy validated separately by EAL phase'

def checkpoint():
    OUT.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')

def submit(operation, line, paths=(), **fields):
    with ExitStack() as stack:
        files = [('files', (p.name, stack.enter_context(p.open('rb')), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) for p in paths]
        started = time.monotonic()
        response = client.post('/api/calculation/wear/jobs', data={'system': 'unified', 'operation': operation,
                               'line_group': line, 'client_session_id': OWNER, **fields}, files=files)
        assert response.status_code == 202, response.text
        step = {'operation': operation, 'line': line, 'submitted_seconds': round(time.monotonic() - started, 3),
                'job': response.json(), 'samples': []}
        evidence['steps'].append(step)
        checkpoint()
    assert step['submitted_seconds'] < 30
    started = time.monotonic()
    job_id = step['job']['job_id']
    while True:
        before = time.monotonic()
        status = client.get(f'/api/calculation/wear/jobs/{job_id}', params={'client_session_id': OWNER})
        status.raise_for_status()
        job = status.json()
        health_started = time.monotonic()
        client.get('/api/health').raise_for_status()
        step['samples'].append({'poll_seconds': round(health_started - before, 3),
            'health_seconds': round(time.monotonic() - health_started, 3), 'status': job['status'], 'stage': job.get('stage')})
        checkpoint()
        if job['status'] not in ('queued', 'running', 'cancelling'):
            assert job['status'] == 'ready', job
            break
        assert time.monotonic() - started < 2400
        time.sleep(3)
    step['work_seconds'] = round(time.monotonic() - started, 3)
    result = client.get(f'/api/calculation/wear/jobs/{job_id}/result', params={'client_session_id': OWNER})
    result.raise_for_status()
    step['result'] = result.json()
    checkpoint()
    print(json.dumps({'line': line, 'operation': operation, 'seconds': step['work_seconds']}), flush=True)
    return step

def get(path, **query):
    response = client.get('/api/calculation/wear-records/' + path, params=query)
    response.raise_for_status()
    return response.json()

def restart_backend():
    """Load finished adapter changes between independent preview/save requests."""
    global server
    subprocess.run(['taskkill', '/PID', str(server.pid), '/T', '/F'], stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, creationflags=flags)
    server.wait(timeout=15)
    server = subprocess.Popen([sys.executable, '-u', str(BASE / 'unified-server.py')], cwd=ROOT, env=env,
                stdout=backend_log, stderr=subprocess.STDOUT, creationflags=flags)
    evidence['backend_pid'] = server.pid
    started = time.monotonic()
    while True:
        assert server.poll() is None, 'Backend exited during restart'
        try:
            if client.get('/api/health').status_code == 200:
                break
        except httpx.HTTPError:
            pass
        assert time.monotonic() - started < 90
        time.sleep(1)

def verify_line(line, paths, expected_date, oracle=None):
    hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
    # Deliberately omit cycle_date and all run presets/manifest.
    cached = next((step for step in evidence['steps'] if step['operation'] == 'preview' and step['line'] == line and step.get('result')), None) if args.resume_preview else None
    preview = cached['result'] if cached else submit('preview', line, paths)['result']
    assert preview['cycle_date'] == expected_date, preview.get('cycle_date')
    assert preview['can_save'] and preview['records']
    if oracle:
        expected = oracle['oracle']
        assert len(preview['records']) == len(expected)
        for row in preview['records']:
            sample = expected[row['tension_length']]
            assert row['avg_wear_min'] == round(sample['mean'], 2), (row, sample)
            sd = row.get('measurement_sd', row.get('sd'))
            assert sd == (round(sample['sample_sd'], 2) if sample['sample_sd'] is not None else None)
    elif line == 'EAL':
        baseline = json.loads((OLD / 'eal-final-validation.json').read_text(encoding='utf-8'))['scenarios'][0]['final_preview']['records']
        key = lambda r: (r.get('line_class') or r['line_group'], r['tension_length'])
        expected = {key(r): r for r in baseline}
        assert len(preview['records']) == len(expected) == 136
        for row in preview['records']:
            for metric in ('avg_wear_min', 'measurement_sd', 'wear_percentage'):
                assert row[metric] == expected[key(row)][metric], (metric, row)
    restart_backend()
    saved = submit('save', line, paths, expected_preview_digest=preview['preview_digest'],
                   preview_digest=preview['preview_digest'], expected_data_version=str(preview['expected_data_version']))['result']
    workbench = get('workbench', line_group=line, **({'line_class': 'ALL'} if line == 'EAL' else {}))
    dashboard = get('dashboard', line_group=line)
    projection = get('projection', threshold_mm=10.2)
    life = get('remaining-life', threshold_mm=10.2)
    visible_records = workbench['records']
    assert len(visible_records) == len(preview['records']), (line, len(visible_records), len(preview['records']))
    rankings = dashboard['line_groups'][line]['top_current_wear']
    assert len(rankings) == min(5, len(preview['records']))
    life_rows = [row for row in life['rows'] if row['line_group'] == line]
    assert len(life_rows) == len(preview['records'])
    assert all(row['trend_status'] in ('insufficient_data', 'already_at_threshold') for row in life_rows)
    assert all(row.get('remaining_days') is None for row in life_rows if row['trend_status'] == 'insufficient_data')
    pg = projection['line_groups'][line]
    projected_count = sum(len(pg[key]) for key in ('already_at_threshold', 'insufficient_data', 'non_positive_rate', 'outside_horizon'))
    projected_count += sum(len(bucket['records']) for bucket in pg['year_buckets'])
    assert projected_count == len(preview['records']), (projected_count, len(preview['records']))
    check = {'line': line, 'cycle_date': expected_date, 'tl_count': len(preview['records']), 'saved': saved,
             'workbench': workbench, 'dashboard': dashboard, 'projection': projection, 'remaining_life': life,
             'baseline_metrics_match': True, 'source_sha256': hashes}
    response = client.get('/api/calculation/wear-records/export.xlsx', params={'line_group': line, **({'line_class': 'ALL'} if line == 'EAL' else {})})
    response.raise_for_status()
    output = BASE / f'unified-{line}.xlsx'
    output.write_bytes(response.content)
    workbook = load_workbook(BytesIO(response.content), read_only=True, data_only=True)
    check['export_sheets'] = {s.title: s.max_row for s in workbook}
    sheet_name = 'Wire Wear' if 'Wire Wear' in workbook.sheetnames else 'Wear Records'
    rows = list(workbook[sheet_name].values)
    assert len(rows) - 1 == len(preview['records']), (sheet_name, len(rows) - 1, len(preview['records']))
    if line != 'EAL':
        exported = [dict(zip(rows[0], values)) for values in rows[1:]]
        expected_rows = {(row.get('branch'), row['track'], row['tension_length']): row for row in preview['records']}
        for row in exported:
            expected = expected_rows[(row.get('branch'), row['track'], row['tension_length'])]
            for metric in ('avg_wear_min', 'wear_percentage', 'measurement_sd'):
                assert row[metric] == expected[metric], (metric, row, expected)
        identity = visible_records[0]['series_id']
        filtered = get('workbench', line_group=line, selected_tension_length=identity)
        assert len(filtered['records']) == 1
        response = client.get('/api/calculation/wear-records/export.xlsx', params={'line_group': line, 'selected_tension_length': identity})
        response.raise_for_status()
        subset = load_workbook(BytesIO(response.content), read_only=True, data_only=True)
        assert subset['Wire Wear'].max_row == 2
        subset.close()
        check['identity_filter_export_matches'] = True
    workbook.close()
    assert hashes == {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
    check['sources_unchanged'] = True
    evidence['checks'].append(check)
    checkpoint()

flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
for port in ((args.direct_port,) if args.direct_port else (8000, 5192)):
    with socket.socket() as sock:
        assert sock.connect_ex(('127.0.0.1', port)) != 0, f'Port {port} already occupied'
server = vite = None
with ExitStack() as stack:
    backend_log = stack.enter_context((BASE / f'unified-{args.phase}-backend.log').open('w', encoding='utf-8'))
    vite_log = stack.enter_context((BASE / f'unified-{args.phase}-vite.log').open('w', encoding='utf-8'))
    client = stack.enter_context(httpx.Client(base_url=f'http://127.0.0.1:{args.direct_port or 5192}', timeout=30, trust_env=False))
    try:
        env = {**os.environ, 'DB_PATH': str(DB), 'NODE_USE_SYSTEM_CA': '1', 'PYTHONDONTWRITEBYTECODE': '1', 'VERIFY_PORT': str(args.direct_port or 8000)}
        server = subprocess.Popen([sys.executable, '-u', str(BASE / 'unified-server.py')], cwd=ROOT, env=env,
                    stdout=backend_log, stderr=subprocess.STDOUT, creationflags=flags)
        vite = None if args.direct_port else subprocess.Popen(['node', str(ROOT / 'frontend/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5192', '--strictPort'],
                    cwd=ROOT / 'frontend', env=env, stdout=vite_log, stderr=subprocess.STDOUT, creationflags=flags)
        evidence.update(backend_pid=server.pid, vite_pid=vite.pid if vite else None)
        started = time.monotonic()
        while True:
            assert server.poll() is None and (vite is None or vite.poll() is None), 'Service exited'
            try:
                if client.get('/api/health').status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            assert time.monotonic() - started < 90
            time.sleep(1)
        if args.phase == 'eal':
            paths = sorted((ROOT / '02 Output Document/EAL').glob('*.xlsx'))
            assert len(paths) == 12
            verify_line('EAL', paths, '2026-10-08')
        else:
            oracles = json.loads((OLD / 'wire-report-real.json').read_text(encoding='utf-8'))['results']
            for line, folder, filename, expected_date in [
                ('TWL', 'TWL', '20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx', '2026-09-07'),
                ('TKL', 'TKS', '20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx', '2026-11-05')]:
                source = ROOT / '02 Output Document' / folder / filename
                oracle = next(item for item in oracles if item['source'] == filename)
                assert hashlib.sha256(source.read_bytes()).hexdigest() == oracle['sha256']
                verify_line(line, [source], expected_date, oracle)
        evidence['passed'] = True
        print(json.dumps({'phase': args.phase, 'passed': True}), flush=True)
    except BaseException as exc:
        evidence['error'] = repr(exc)
        raise
    finally:
        if not (args.keep_services and evidence['passed']):
            for process in (vite, server):
                if process and process.poll() is None:
                    subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
                    process.wait(timeout=15)
        evidence['services_stopped'] = all(p is None or p.poll() is not None for p in (vite, server))
        checkpoint()
