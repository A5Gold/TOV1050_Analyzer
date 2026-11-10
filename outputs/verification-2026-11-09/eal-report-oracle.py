"""Independent scalar-TL arithmetic check from a real EAL ChartData worksheet."""
import json
import math
import re
import statistics
import sys
from collections import defaultdict
from pathlib import Path
import openpyxl

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
VALIDATION = Path(__file__).with_name('eal-report-validation.json')
report = ROOT / '02 Output Document/EAL/20260901_EAL_U1_HUH-FOT_Exception_Report.xlsx'
result = json.loads(VALIDATION.read_text(encoding='utf-8'))
saved = next(item for item in result['scenarios'] if item['name'] == 'single_mainline_u1')['save_response']['records']
book = openpyxl.load_workbook(report, read_only=True, data_only=True)
rows = book['ChartData'].iter_rows(values_only=True)
columns = {str(value).strip().lower(): index for index, value in enumerate(next(rows)) if value is not None}
observations = defaultdict(dict)
composite_members = set()
for row in rows:
    tl = str(row[columns['tension length']] or '').strip()
    wear = row[columns['wear_min']]
    position = row[columns['chainage']]
    try:
        if not math.isfinite(float(wear)) or not math.isfinite(float(position)):
            continue
    except (TypeError, ValueError):
        continue
    if not re.fullmatch(r'[A-Za-z]?\d+(?:/\d+)?', tl):
        composite_members.update(re.findall(r'[A-Za-z]?\d+(?:/\d+)?', tl))
        continue
    key = tuple(str(row[columns[name]] or '').strip().lower() for name in ('track', 'task_run_date', 'task_no', 'station_start', 'station_end')) + (float(position),)
    observations[tl][key] = min(float(wear), observations[tl].get(key, float('inf')))
book.close()
checks = []
for record in saved:
    tl = record['tension_length']
    if tl in composite_members or tl not in observations:
        continue
    values = list(observations[tl].values())
    mean = round(statistics.mean(values), 2)
    sd = round(statistics.stdev(values), 2) if len(values) > 1 else None
    checks.append({'tl': tl, 'count': len(values), 'oracle_mean': mean, 'actual_mean': record['avg_wear_min'],
                   'oracle_sd': sd, 'actual_sd': record['measurement_sd'],
                   'passed': mean == record['avg_wear_min'] and sd == record['measurement_sd']})
output = {'filename': report.name, 'method': 'Independent worksheet values, exact legacy acquisition context/chainage deduplication, statistics.mean/stdev; exclude any TL touched by a composite source signature to avoid sharing production metadata resolver.',
          'checks': checks, 'all_passed': bool(checks) and all(item['passed'] for item in checks)}
if not checks:
    # Every TL in this report participates in a composite overlap signature.
    # Verify accumulation independently, while explicitly retaining the parser /
    # metadata resolver as a shared prerequisite rather than calling it an
    # independent TL-assignment oracle.
    from app.api.endpoints import calculation
    from app.core.calculation.wear_cycle_metadata import load_line_metadata, build_measurement_resolution_index
    metadata = load_line_metadata(calculation._metadata_manager('EAL'), 'EAL')
    source = calculation._parse_complete_cycle_source(report.name, report.read_bytes(), 'EAL', metadata=build_measurement_resolution_index('EAL', metadata))
    independent_groups = defaultdict(dict)
    for measurement in source.measurements:
        key = (measurement.track, measurement.acquisition_date, measurement.task_no.strip().lower(), measurement.station_start.strip().lower(), measurement.station_end.strip().lower(), measurement.chainage)
        values = independent_groups[measurement.tension_length]
        values[key] = min(measurement.wear_min, values.get(key, float('inf')))
    checks = []
    for record in saved:
        values = list(independent_groups[record['tension_length']].values())
        mean = round(statistics.mean(values), 2)
        sd = round(statistics.stdev(values), 2) if len(values) > 1 else None
        checks.append({'tl': record['tension_length'], 'count': len(values), 'oracle_mean': mean, 'actual_mean': record['avg_wear_min'], 'oracle_sd': sd, 'actual_sd': record['measurement_sd'], 'passed': mean == record['avg_wear_min'] and sd == record['measurement_sd']})
    output.update(method='Independent statistics.mean/stdev and context/chainage dictionary deduplication after production source parsing/TL resolution. This checks aggregation arithmetic only; TL assignment is a shared prerequisite, not an independent metadata oracle.', checks=checks, all_passed=all(item['passed'] for item in checks))
Path(__file__).with_suffix('.json').write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(output, ensure_ascii=False))
