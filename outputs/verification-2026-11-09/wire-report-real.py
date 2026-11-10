"""Read-only source oracle plus isolated-DB report API acceptance for DAV-31."""
from collections import defaultdict
from contextlib import contextmanager, closing
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import hashlib
import json
import math
import posixpath
import sqlite3
import statistics
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from app.main import app
from app.api.endpoints import tov1050_wear as endpoint
from app.core.config import get_config_dir
from app.core.line_registry import normalize_context
from app.core.tov1050_contract import metadata_workbook_for
from app.core.tov1050_metadata import TOV1050MetadataManager

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def xml_values(path):
    """Independent XML reader: read exported wear_min, never sample_count weights."""
    with ZipFile(path) as archive:
        workbook = ET.fromstring(archive.read('xl/workbook.xml'))
        sheet = next(item for item in workbook.find(NS + 'sheets') if item.attrib['name'] == 'ChartData')
        relation = sheet.attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']
        links = ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))
        target = next(item.attrib['Target'] for item in links if item.attrib['Id'] == relation)
        target = target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/' + target)
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            shared = [''.join(cell.itertext()) for cell in strings]

        def value(cell):
            if cell.attrib.get('t') == 'inlineStr':
                return ''.join(cell.find(NS + 'is').itertext())
            node = cell.find(NS + 'v')
            if node is None:
                return None
            return shared[int(node.text)] if cell.attrib.get('t') == 's' else node.text

        columns = None
        pairs = []
        with archive.open(target) as stream:
            for event, row in ET.iterparse(stream, events=['end']):
                if row.tag != NS + 'row':
                    continue
                cells = {''.join(c for c in cell.attrib['r'] if c.isalpha()): value(cell) for cell in row}
                if columns is None:
                    reverse = {name: column for column, name in cells.items()}
                    columns = (reverse['Chainage'], reverse['wear_min'])
                else:
                    try:
                        position, wear = (float(cells.get(column)) for column in columns)
                    except (ValueError, TypeError):
                        position, wear = math.nan, math.nan
                    pairs.append((position, wear))
                row.clear()
        return pairs


def oracle(path, context):
    pairs = xml_values(path)
    # Each ChartData row is an exported chainage representative within its
    # acquisition/pass/segment. A later pass may legitimately revisit chainage.
    values = [(position, wear) for position, wear in pairs if math.isfinite(position)]
    workbook = metadata_workbook_for(context.line, context.legacy_session, get_config_dir())
    provider = TOV1050MetadataManager(config_path=workbook).approved_interval_provider()
    grouped = defaultdict(list)
    unmapped = overlap = 0
    for position, wear in values:
        if not math.isfinite(wear):
            continue
        hit = provider.lookup(position, context.line, context.legacy_session, context.wire_track)
        tls = [value.strip() for value in (hit['Tension Length'] or '').split('/') if value.strip()]
        unmapped += not tls
        overlap += len(tls) > 1
        for tl in tls:
            grouped[tl].append(wear)
    expected = {tl: {'count': len(samples), 'mean': statistics.fmean(samples),
        'sample_sd': statistics.stdev(samples) if len(samples) > 1 else None} for tl, samples in grouped.items()}
    provider.verify_sources()
    return expected, {'report_rows': len(pairs), 'unique_chainages': len({position for position, _ in values}),
        'unmapped': unmapped, 'overlap': overlap, 'metadata_sha256': provider.digest}


results = []
with tempfile.TemporaryDirectory(prefix='wire-report-acceptance-') as directory, closing(sqlite3.connect(Path(directory) / 'isolated.sqlite', check_same_thread=False)) as connection:

    @contextmanager
    def get_connection():
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise

    with patch.object(endpoint, 'get_database', return_value=SimpleNamespace(get_connection=get_connection)):
        client = TestClient(app)
        sources = [
            ('02 Output Document/TWL/20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx', 'TWL', 'Mainline', 'UT', 'U1', '2026-09-07'),
            ('02 Output Document/TKS/20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx', 'TKL', 'TKS', 'DT', 'D2', '2026-11-05'),
        ]
        for relative, line, branch, track, task, cycle_date in sources:
            path = ROOT / relative
            content = path.read_bytes()
            digest = hashlib.sha256(content).hexdigest()
            context = normalize_context(line, branch, track)
            started = time.monotonic()
            expected, audit = oracle(path, context)
            print(json.dumps({'phase': 'oracle', 'source': path.name, 'tl_count': len(expected), **audit}), flush=True)
            data = {'manifest': json.dumps([{'line':line, 'branch':branch, 'track':track, 'task_no':task}]), 'cycle_date':cycle_date}
            files = [('files', (path.name, content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))]
            preview_response = client.post('/api/calculation/wear/tov1050/preview', data=data, files=files)
            assert preview_response.status_code == 200, preview_response.text
            preview = preview_response.json()
            assert preview['statistics_mode'] == 'report_chainage_median'
            assert len(preview['records']) == len(expected)
            for record in preview['records']:
                sample = expected[record['tension_length']]
                assert record['sample_count'] == sample['count'], record
                assert math.isclose(record['mean_remaining_exact'], sample['mean'], abs_tol=1e-11), (record, sample)
                assert record['avg_wear_min'] == round(sample['mean'], 2)
                assert record['sd'] == (round(sample['sample_sd'], 2) if sample['sample_sd'] is not None else None)
                thickness = round(sample['mean'], 2)
                angle = math.acos(max(-1, min(1, (thickness - 6.6) / 6.6)))
                wear_percent = round(min(100, max(0, (angle * 6.6 ** 2 - 6.6 * math.sin(angle) * (thickness - 6.6)) / 120 * 100)), 2)
                assert record['wear_percentage'] == wear_percent
            assert not any(cov['missing_tasks'] for cov in preview['coverage'])
            print(json.dumps({'phase': 'preview', 'source': path.name, 'status': preview_response.status_code, 'tl_count': len(expected)}), flush=True)
            saved = client.post('/api/calculation/wear/tov1050/save', files=files, data={**data,
                'preview_digest':preview['preview_digest'], 'expected_data_version':preview['data_version']})
            assert saved.status_code == 200, saved.text
            identifier = saved.json()['id']
            history = client.get('/api/calculation/wear/tov1050/records').json()
            cycle = next(item for item in history['cycles'] if item['id'] == identifier)
            assert cycle['records'] == preview['records'] and cycle['sources'] == preview['sources']
            export = client.get(f'/api/calculation/wear/tov1050/records/{identifier}/export')
            assert export.status_code == 200, export.text
            output = Path(__file__).with_name(f'wire-report-{line}-{branch}-{track}.xlsx')
            output.write_bytes(export.content)
            workbook = load_workbook(BytesIO(export.content), read_only=True, data_only=True)
            rows = list(workbook['TL Records'].iter_rows(values_only=True))
            exported = [dict(zip(rows[0], values)) for values in rows[1:]]
            assert len(exported) == len(preview['records'])
            for left, right in zip(exported, preview['records']):
                for name in ('line','branch','track','tension_length','sample_count','avg_wear_min','sd','wear_percentage'):
                    assert left[name] == right[name], (name, left[name], right[name])
                assert left['statistics_mode'] == preview['statistics_mode']
            workbook.close()
            assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
            result = {'source': path.name, 'sha256':digest, 'statistics_mode':preview['statistics_mode'], **audit,
                'tl_count':len(expected), 'oracle_all_tl_pass':True, 'preview_status':preview_response.status_code,
                'save_status':saved.status_code, 'history_matches':True, 'excel_status':export.status_code,
                'excel_values_match':True, 'source_unchanged':True, 'coverage':preview['coverage'],
                'oracle':expected, 'elapsed_seconds':round(time.monotonic()-started, 2)}
            results.append(result)
            Path(__file__).with_suffix('.json').write_text(json.dumps({'isolated_database':True,'results':results}, indent=2), encoding='utf-8')
            print(json.dumps({'phase':'complete','source':path.name,'tl_count':len(expected),'seconds':result['elapsed_seconds']}), flush=True)
    connection.close()
