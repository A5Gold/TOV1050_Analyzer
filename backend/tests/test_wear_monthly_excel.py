from io import BytesIO
from openpyxl import load_workbook
import pytest
from app.core.calculation.wear_monthly_excel import workbook_bytes, read_sync
from test_wear_monthly import point

def export(kind='database', **kw):
    snapshot=dict(revision=1,records=[point('2024-01-10',12)],batches=[dict(batch_id=1,preview_digest='digest',sources=[dict(name='report.xlsx',digest='filehash',details='x'*70000)])])
    return workbook_bytes(kind=kind,snapshot=snapshot,monthly=[],analyses=[],annual=[],**kw)

def test_batch_report_only_contains_requested_columns():
    row = dict(point('2024-01-10', 12.1234567890123), measured_sections=['=1+1'], extra='audit',
               observed_from_m=11234.123456789, observed_to_m=11345.123456789,
               wear_percentage=4.567890123456, sample_count=300)
    book = load_workbook(BytesIO(export('batch', batch={'records': [row]})))
    assert book.sheetnames == ['Batch TL Detail']
    sheet = book.active
    assert [cell.value for cell in sheet[1]] == [
        'line_group', 'branch', 'track', 'tension_length', 'section', 'wire_type',
        'metadata_fingerprint', 'cycle_date', 'month', 'avg_wear_min', 'sample_count',
        'observed_from_m', 'observed_to_m', 'coverage_status', 'wear_percentage',
    ]
    assert sheet['E2'].value == '=1+1' and sheet['E2'].data_type == 's'
    assert sheet['I2'].value == '2024-01'
    for cell, expected in {'J2': 12.123, 'L2': 11234.123, 'M2': 11345.123, 'O2': 4.568}.items():
        assert sheet[cell].value == expected
        assert sheet[cell].number_format == '0.000'
    assert sheet['K2'].value == 300 and sheet['K2'].number_format == 'General'


def test_annual_detail_and_large_record_roundtrip():
    content=export('analysis',annual_details=[{'year':2024,'series_id':'s','fit':{'mm_per_year':1}}])
    assert 'Annual TL Detail' in load_workbook(BytesIO(content)).sheetnames
    row=point('2024-01-10',12,source_lineage={'long':'x'*70000})
    content=workbook_bytes(kind='database',snapshot={'revision':1,'records':[row]},monthly=[],analyses=[],annual=[])
    assert read_sync(content)[0]==[row]

def test_formula_anywhere_and_control_boolean_rejected():
    content=export();book=load_workbook(BytesIO(content));book['Provenance']['A2']='=1+1'
    stream=BytesIO();book.save(stream)
    with pytest.raises(ValueError):read_sync(stream.getvalue())
    row=dict(point('2024-01-10',12),_month_deleted='false')
    content=workbook_bytes(kind='database',snapshot={'revision':1,'records':[row]},monthly=[],analyses=[],annual=[])
    with pytest.raises(ValueError):read_sync(content)

def test_export_cooperative_cancellation():
    with pytest.raises(ValueError,match='Export cancelled'):
        export(cancelled=lambda: True)
