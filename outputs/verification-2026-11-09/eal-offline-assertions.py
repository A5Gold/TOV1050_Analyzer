"""Exact offline comparisons of captured real preview/save/export evidence."""
import json
from pathlib import Path
import openpyxl
BASE = Path(__file__).parent
data = json.loads((BASE / 'eal-final-validation.json').read_text(encoding='utf-8'))
checks = []
for scenario in data['scenarios']:
    label = scenario['name']
    preview = scenario['final_preview']
    saved = scenario['save_response']
    def key(row):
        return (row['line_group'], row.get('line_class') or row['line_group'], row['cycle_date'], row['tension_length'])
    expected_records = {key(row): row for row in preview['records']}
    assert {key(row) for row in saved['records']} == set(expected_records)
    for record in saved['records']:
        for field in ['avg_wear_min', 'measurement_sd', 'wear_percentage']:
            assert record[field] == expected_records[key(record)][field], (label, key(record), field)
    workbook_path = BASE / f'eal-final-{label}.xlsx'
    wb = openpyxl.load_workbook(workbook_path, read_only=True, data_only=True)
    rows = list(wb['Cycle Coverage'].values)
    expected_coverage = {row['segment_name']: row for row in preview['segments']}
    assert len(rows) == len(expected_coverage) + 1
    for row in rows[1:]:
        segment = expected_coverage[row[3]]
        expected_values = [
            # Repository's interval payload stores metre coordinates as floats.
            '; '.join(f"{r['track']} {float(r['from_m'])}-{float(r['to_m'])}" for r in segment['uploaded_ranges']),
            '; '.join(segment['expected_tension_lengths']),
            '; '.join(segment['detected_tension_lengths']),
            '; '.join(segment['missing_tension_lengths']),
        ]
        for index, value in enumerate(expected_values, 10):
            assert (row[index] or '') == value, (label, row[3], index, row[index], value)
    # The captured workbook is rebuilt from the same committed disposable DB.
    assert rows == [tuple(row) for row in scenario['export_coverage']]
    wb.close()
    checks.append({'scenario': label, 'record_count': len(expected_records),
                   'coverage_contexts': list(expected_coverage),
                   'metrics_exactly_match_preview': True, 'excel_four_fields_exactly_match_preview': True,
                   'captured_artifact_matches_api_export_coverage': True, 'xlsx': str(workbook_path)})
out = BASE / 'eal-offline-assertions.json'
out.write_text(json.dumps({'checks': checks, 'passed': True}, indent=2, ensure_ascii=False), encoding='utf-8')
print(json.dumps(checks, ensure_ascii=False, indent=2))
