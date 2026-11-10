"""Real TCP/Vite verification, never TestClient; all database writes are isolated."""
from __future__ import annotations
from contextlib import ExitStack
from io import BytesIO
from pathlib import Path
import argparse
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import time
import uuid

import httpx
from openpyxl import load_workbook

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]
URL = 'http://127.0.0.1:5192'
OWNER = 'wire-http-' + uuid.uuid4().hex
MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
args = argparse.ArgumentParser()
args.add_argument('phase', choices=['long', 'eal'])
PHASE = args.parse_args().phase
OUT = BASE / f'wire-network-http-{PHASE}.json'
DB = BASE / f'wire-network-isolated-{PHASE}-{uuid.uuid4().hex}.db'
evidence = {'phase': PHASE, 'transport': 'HTTP via real Vite proxy to Uvicorn',
            'isolated_database': str(DB), 'owner': OWNER, 'steps': [], 'passed': False}


def checkpoint():
    OUT.write_text(json.dumps(evidence, indent=2, ensure_ascii=False), encoding='utf-8')


def rss(pid):
    if os.name != 'nt':
        return None
    class Counters(ctypes.Structure):
        _fields_ = [('cb', wintypes.DWORD), ('faults', wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in ('peak_working', 'working', 'peak_paged', 'paged',
                                               'peak_nonpaged', 'nonpaged', 'pagefile', 'peak_pagefile')]
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x410, False, pid)
    if not handle:
        return None
    try:
        counters = Counters(); counters.cb = ctypes.sizeof(counters)
        ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
        if ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            return round(counters.working / 1024 ** 2, 2)
    finally:
        kernel.CloseHandle(handle)


def wait(job, step, prefix='/api/calculation/wear/jobs'):
    started = time.monotonic()
    samples = step.setdefault('samples', [])
    while True:
        before = time.monotonic()
        response = client.get(f'{prefix}/{job["job_id"]}', params={'client_session_id': OWNER})
        response.raise_for_status()
        job = response.json()
        health_started = time.monotonic()
        health = client.get('/api/health')
        health.raise_for_status()
        log_text = (BASE / f'wire-network-{PHASE}-backend.log').read_text(encoding='utf-8')
        match = re.search(r'Started server process \[(\d+)\]', log_text)
        worker_pid = int(match.group(1)) if match else server.pid
        samples.append({'at_seconds': round(time.monotonic() - started, 3),
                        'poll_seconds': round(health_started - before, 3),
                        'health_seconds': round(time.monotonic() - health_started, 3),
                        'backend_pid': worker_pid, 'rss_mb': rss(worker_pid),
                        **{key: job.get(key) for key in ('status', 'stage', 'processed', 'total', 'elapsed_seconds')}})
        checkpoint()
        if job['status'] not in ('queued', 'running', 'cancelling'):
            step['terminal'] = job
            assert job['status'] == 'ready', job
            return job
        assert time.monotonic() - started < 2400, 'Verification deadline exceeded'
        time.sleep(3)


def submit(fields, paths=()):
    with ExitStack() as stack:
        files = [('files', (p.name, stack.enter_context(p.open('rb')), MIME)) for p in paths]
        # Empty multipart is represented as normal form data, accepted by request.form().
        started = time.monotonic()
        response = client.post('/api/calculation/wear/jobs', data={**fields, 'client_session_id': OWNER}, files=files)
        assert response.status_code == 202, response.text
        step = {'operation': fields['operation'], 'system': fields['system'],
                'submission_seconds': round(time.monotonic() - started, 3), 'job': response.json()}
        evidence['steps'].append(step)
        checkpoint()
    assert step['submission_seconds'] < 30, step
    wait(step['job'], step)
    result = client.get(f'/api/calculation/wear/jobs/{step["job"]["job_id"]}/result', params={'client_session_id': OWNER})
    result.raise_for_status()
    step['result'] = result.json()
    checkpoint()
    return step


def download(step, filename):
    response = client.get(f'/api/calculation/wear/jobs/{step["job"]["job_id"]}/download', params={'client_session_id': OWNER})
    response.raise_for_status()
    (BASE / filename).write_bytes(response.content)
    workbook = load_workbook(BytesIO(response.content), read_only=True, data_only=True)
    step['download'] = {'status': response.status_code, 'filename': filename,
                        'sheet_rows': {s.title: s.max_row for s in workbook}}
    return workbook


def record_key(row):
    return row['line_group'], row.get('line_class') or row['line_group'], row['cycle_date'], row['tension_length']


for port in (8000, 5192):
    with socket.socket() as check:
        assert check.connect_ex(('127.0.0.1', port)) != 0, f'Port {port} already belongs to another process'

flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
env = {**os.environ, 'DB_PATH': str(DB), 'PYTHONDONTWRITEBYTECODE': '1', 'NODE_USE_SYSTEM_CA': '1'}
server = vite = None
with ExitStack() as stack:
    backend_log = stack.enter_context((BASE / f'wire-network-{PHASE}-backend.log').open('w', encoding='utf-8'))
    vite_log = stack.enter_context((BASE / f'wire-network-{PHASE}-vite.log').open('w', encoding='utf-8'))
    client = stack.enter_context(httpx.Client(base_url=URL, timeout=30, trust_env=False))
    try:
        server = subprocess.Popen([sys.executable, '-u', str(BASE / 'wire-network-server.py')], cwd=ROOT,
                                  env=env, stdout=backend_log, stderr=subprocess.STDOUT, creationflags=flags)
        vite = subprocess.Popen(['node', str(ROOT / 'frontend/node_modules/vite/bin/vite.js'), '--host',
                                 '127.0.0.1', '--port', '5192', '--strictPort'], cwd=ROOT / 'frontend',
                                env=env, stdout=vite_log, stderr=subprocess.STDOUT, creationflags=flags)
        evidence['backend_pid'], evidence['vite_pid'] = server.pid, vite.pid
        deadline = time.monotonic() + 90
        while True:
            assert server.poll() is None and vite.poll() is None, 'Server exited during startup'
            try:
                if client.get('/api/health').status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            assert time.monotonic() < deadline, 'Startup timeout'
            time.sleep(1)
        if PHASE == 'long':
            started = time.monotonic()
            response = client.post('/api/verification/long-job', json={'client_session_id': OWNER, 'seconds': 310})
            response.raise_for_status()
            step = {'operation': 'controlled_310_second_job', 'submission_seconds': round(time.monotonic() - started, 3), 'job': response.json()}
            evidence['steps'].append(step)
            final = wait(step['job'], step, '/api/jobs')
            assert final['elapsed_seconds'] >= 310
            step['result'] = client.get(f'/api/jobs/{final["job_id"]}/result', params={'client_session_id': OWNER}).json()
        else:
            paths = sorted((ROOT / '02 Output Document/EAL').glob('*.xlsx'))
            assert len(paths) == 12
            hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
            evidence['source_sha256'] = hashes
            fields = {'system': 'tov640', 'line_group': 'EAL', 'cycle_date': '2026-10-07'}
            preview_step = submit({**fields, 'operation': 'preview'}, paths)
            preview = preview_step['result']
            assert len(preview['records']) == 136 and len(preview['segments']) == 7
            assert preview['can_save'] and not preview['conflicts']
            baseline = json.loads((BASE / 'eal-final-validation.json').read_text(encoding='utf-8'))['scenarios'][0]['final_preview']
            expected = {record_key(r): r for r in baseline['records']}
            assert {record_key(r) for r in preview['records']} == set(expected)
            for row in preview['records']:
                for metric in ('avg_wear_min', 'measurement_sd', 'wear_percentage'):
                    assert row[metric] == expected[record_key(row)][metric]
            evidence['baseline_metrics_match'] = True
            save_step = submit({**fields, 'operation': 'save', 'expected_preview_digest': preview['preview_digest'],
                                'expected_data_version': str(preview['expected_data_version'])}, paths)
            saved = save_step['result']
            expected = {record_key(r): r for r in preview['records']}
            for row in saved['records']:
                for metric in ('avg_wear_min', 'measurement_sd', 'wear_percentage'):
                    assert row[metric] == expected[record_key(row)][metric]
            coverage = {r['segment_name']: r for r in preview['segments']}
            for row in saved['segments']:
                for field in ('uploaded_ranges', 'expected_tension_lengths', 'detected_tension_lengths', 'missing_tension_lengths'):
                    assert row[field] == coverage[row['segment_name']][field]
            export_step = submit({**fields, 'operation': 'export_saved'})
            workbook = download(export_step, 'wire-network-eal-all.xlsx')
            rows = list(workbook['Cycle Coverage'].values)
            assert len(rows) == 8 and workbook['Wear Records'].max_row == 137
            for row in rows[1:]:
                segment = coverage[row[3]]
                values = ['; '.join(f"{r['track']} {float(r['from_m'])}-{float(r['to_m'])}" for r in segment['uploaded_ranges'])] + [
                    '; '.join(segment[f]) for f in ('expected_tension_lengths', 'detected_tension_lengths', 'missing_tension_lengths')]
                assert [(value or '') for value in row[10:14]] == values
            workbook.close()
            evidence['saved_metrics_and_excel_coverage_match'] = True
            assert hashes == {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
            evidence['sources_unchanged'] = True
        evidence['max_health_seconds'] = max(s['health_seconds'] for step in evidence['steps'] for s in step['samples'])
        evidence['max_poll_seconds'] = max(s['poll_seconds'] for step in evidence['steps'] for s in step['samples'])
        evidence['passed'] = True
        print(json.dumps({'phase': PHASE, 'passed': True, 'max_health_seconds': evidence['max_health_seconds']}), flush=True)
    except Exception as exc:
        evidence['error'] = repr(exc)
        raise
    finally:
        for process in (vite, server):
            if process is not None and process.poll() is None:
                if os.name == 'nt':
                    # Windows venv python.exe is a launcher; stop its owned tree too.
                    subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
                else:
                    process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill(); process.wait(timeout=10)
        evidence['services_stopped'] = all(p is None or p.poll() is not None for p in (server, vite))
        checkpoint()
