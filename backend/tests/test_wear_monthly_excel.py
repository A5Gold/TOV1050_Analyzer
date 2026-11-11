from io import BytesIO
from openpyxl import load_workbook
import pytest
from app.core.calculation.wear_monthly_excel import workbook_bytes, read_sync
from test_wear_monthly import point

def export(kind='database', **kw):
    snapshot=dict(revision=1,records=[point('2024-01-10',12)],batches=[dict(batch_id=1,preview_digest='digest',sources=[dict(name='report.xlsx',digest='filehash',details='x'*70000)])])
    return workbook_bytes(kind=kind,snapshot=snapshot,monthly=[],analyses=[],annual=[],**kw)

def test_batch_sheets_and_long_provenance():
    content=export('batch',batch={'records':[point('2024-01-10',12)],'missing_line':[{'tension_length':'TL2'}],'missing_inside':None})
    book=load_workbook(BytesIO(content))
    assert {'Summary','Batch TL Detail','Missing TL','Provenance'}<=set(book.sheetnames)
    assert book['Provenance'].max_row>3
    schema=dict(zip(next(book['Schema'].values),list(book['Schema'].values)[1]))
    assert schema['model_version'] and schema['geometry_version'] and schema['as_of']


def test_external_column_names_and_values_remain_text():
    row=dict(point('2024-01-10',12), **{'=1+1':'=2+2'})
    content=export('batch',batch={'records':[row]})
    sheet=load_workbook(BytesIO(content))['Batch TL Detail']
    header=next(cell for cell in sheet[1] if cell.value == '=1+1')
    assert header.data_type == 's'
    assert sheet.cell(2,header.column).data_type == 's'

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
