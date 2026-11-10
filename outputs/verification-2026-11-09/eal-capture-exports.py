"""Capture review exports read-only from validation's disposable committed DBs."""
import json, os, sqlite3, sys, time
from contextlib import closing
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from app.core.calculation.wear_cycle_io import build_excel_report
from app.api.endpoints.wear_records import _cycle_metadata_fingerprints
OUT = Path(__file__).parent
seen = set()
deadline = time.monotonic() + 2400
while len(seen) < 4 and time.monotonic() < deadline:
    for db in Path(os.environ['TEMP']).glob('eal-report-final-*/isolated.db'):
        if str(db) in seen:
            continue
        try:
            with closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)) as conn:
                conn.row_factory = sqlite3.Row
                rows = conn.execute('SELECT source_file_names FROM wire_wear_cycle_segments').fetchall()
                names = {n for row in rows for n in json.loads(row['source_file_names'])}
                if not names:
                    continue
                label = 'all_eal_reports' if len(names) == 12 else {1:'single_mainline_u1', 2:'discontinuous_mainline_u1_u3', 3:'same_direction_u1_u2_u3'}[len(names)]
                content = build_excel_report(conn, line_group='EAL', cycle_date='2026-10-07', metadata_fingerprint=_cycle_metadata_fingerprints())
                target = OUT / f'eal-final-{label}.xlsx'
                target.write_bytes(content)
                seen.add(str(db))
                print('CAPTURED', label, len(content), flush=True)
        except (sqlite3.Error, OSError, KeyError) as exc:
            pass
    time.sleep(1)
print('CAPTURE DONE', len(seen), flush=True)
