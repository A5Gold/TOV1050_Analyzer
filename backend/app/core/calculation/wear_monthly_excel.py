"""Versioned monthly-wear workbooks. Never execute workbook formulas."""
from __future__ import annotations

from hashlib import sha256
from datetime import datetime, timezone
from io import BytesIO
import json
import math
import zipfile

from openpyxl import Workbook, load_workbook

SCHEMA = "wear-monthly-v1"
MAX_WORKBOOK_BYTES = 32 * 1024 * 1024


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _check_cancelled(book):
    cancelled = getattr(book, '_wear_cancelled', None)
    if cancelled and cancelled():
        raise ValueError('Export cancelled')


def _sheet(book, title, rows, columns=None):
    _check_cancelled(book)
    sheet = book.create_sheet(title)
    columns = columns or list(dict.fromkeys(key for row in rows for key in row))
    sheet.append(columns or ["No records"])
    for row_number, row in enumerate(rows, start=2):
        _check_cancelled(book)
        values = []
        for key in columns:
            value = row.get(key)
            if isinstance(value, (dict, list, tuple)):
                value = canonical(value)
            if isinstance(value, str) and len(value) > 32767:
                raise ValueError("Excel cell exceeds 32767 characters; narrow the export range")
            if isinstance(value, float) and not math.isfinite(value):
                value = None
            values.append(value)
        sheet.append(values)
        # Force arbitrary external strings to text, including '=...' labels.
        for column_number, value in enumerate(values, start=1):
            if isinstance(value, str):
                sheet.cell(row_number, column_number).data_type = "s"
    sheet.freeze_panes = "B2" if title.startswith("Matrix") else "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        from openpyxl.styles import Font, PatternFill
        if isinstance(cell.value, str):
            cell.data_type = 's'
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2B63C9")
    for column in sheet.columns:
        sheet.column_dimensions[column[0].column_letter].width = 22
    return sheet


def _detail_rows(rows):
    """Keep large immutable evidence in provenance, rather than oversized cells."""
    return [{k: v for k, v in row.items() if k not in ('sources', 'source_lineage', 'history', 'current_points')}
            for row in rows]


def _provenance_rows(snapshot, book):
    rows = []
    for index, batch in enumerate(snapshot.get('batches', [])):
        _check_cancelled(book)
        fields = {k: v for k, v in batch.items() if k != 'records'}
        for field, value in fields.items():
            _check_cancelled(book)
            text = canonical(value)
            for part, offset in enumerate(range(0, len(text), 30000), 1):
                rows.append(dict(revision=snapshot['revision'], batch_id=batch.get('batch_id', index),
                                 digest=batch.get('digest', batch.get('preview_digest')),
                                 field=field, part=part, value_json_part=text[offset:offset+30000]))
    for index, row in enumerate(snapshot.get('records', [])):
        _check_cancelled(book)
        for field in ('cycle_date', 'statistics_mode', 'physical_intervals', 'observed_intervals',
                      'source_lineage', 'metadata_fingerprints', 'geometry_version', 'model_version'):
            if field not in row:
                continue
            text = canonical(row[field])
            for part, offset in enumerate(range(0, len(text), 30000), 1):
                rows.append(dict(revision=snapshot['revision'], batch_id=row.get('batch_id'),
                                 series_id=row.get('series_id'), record_id=index, field=field,
                                 part=part, value_json_part=text[offset:offset+30000]))
    return rows or [dict(revision=snapshot['revision'], schema=SCHEMA)]


def workbook_bytes(*, kind, snapshot, monthly, analyses, annual, matrix=None, batch=None, annual_details=None, cancelled=None):
    book = Workbook()
    book._wear_cancelled = cancelled
    book.remove(book.active)
    from .wear_monthly import MODEL_VERSION
    _sheet(book, "Schema", [{"schema": SCHEMA, "kind": kind, "revision": snapshot["revision"],
                             "model_version": MODEL_VERSION, "geometry_version": "circular-13.2-6.6-120-v1",
                             "roster_versions": snapshot.get('roster_versions', 'current metadata; historical roster not evidenced'),
                             "as_of": snapshot.get('as_of', datetime.now(timezone.utc).isoformat())}])
    if kind == "database":
        # Full source rows retain the 13.20 event even when the month is 13.18.
        source_rows = []
        for index, row in enumerate(snapshot['records']):
            _check_cancelled(book)
            text = canonical(row)
            source_rows.extend(dict(record_id=index, part=part, record_json=text[offset:offset+30000])
                               for part, offset in enumerate(range(0, len(text), 30000), 1))
        _sheet(book, "Source Records", source_rows, ['record_id', 'part', 'record_json'])
        _sheet(book, "Monthly Records", _detail_rows(monthly))
    elif kind == 'batch':
        batch = batch or {}
        _sheet(book, 'Summary', [{k: v for k, v in batch.items()
                                 if k in ('line_group','cycle_date','cycle_month','cycle_date_source',
                                          'preview_digest','can_save','statistics_mode')}])
        _sheet(book, 'Batch TL Detail', _detail_rows(batch.get('records', snapshot.get('records', []))))
        missing = []
        inside = batch.get('missing_inside')
        if isinstance(inside, dict) and inside.get('status') == 'inferred_from_observed_chainage':
            missing.extend(dict(scope='inferred_observed_chainage', **row) for row in inside['records'])
            for area in batch.get('observed_ranges', []):
                scope = {key: area[key] for key in ('branch', 'track', 'section')}
                missing.extend(dict(scope='inferred_between_reports', **scope, **gap) for gap in area['gaps'])
            _sheet(book, 'Observed Chainage', [
                dict(branch=area['branch'], track=area['track'], section=area['section'], **source)
                for area in batch.get('observed_ranges', []) for source in area['sources']
            ])
        else:
            # Older clients can still export earlier versions of the batch payload.
            if isinstance(inside, dict):
                missing.append(dict(scope='inside_declared_range', **inside))
            missing.extend(dict(scope='whole_line_month', **row) for row in batch.get('missing_line') or [])
        _sheet(book, 'Missing TL', missing)
    elif kind == "matrix":
        from app.core.calculation.wear_monthly import wear_percentage
        rows = matrix or {"months": [], "rows": []}
        for title, percentage in (("Matrix Thickness", False), ("Matrix Wear Percent", True)):
            data = []
            for row in rows["rows"]:
                _check_cancelled(book)
                values = {month: row["values"].get(month) for month in rows["months"]}
                if percentage:
                    values = {month: wear_percentage(value) if value is not None else None for month, value in values.items()}
                data.append({"series_id": row["series_id"], "line_group": row["line_group"],
                             "branch": row.get("branch"), "track": row.get("track"),
                             "tension_length": row["tension_length"], **values})
            _sheet(book, title, data, ["series_id", "line_group", "branch", "track", "tension_length", *rows["months"]])
    elif kind == "analysis":
        _sheet(book, "Monthly History", _detail_rows(monthly))
        _sheet(book, "Current Cycle Fit", [{**{k: a.get(k) for k in ("series_id", "line_group", "branch", "track", "tension_length", "wire_type")}, **a["fit"], "warnings": a.get("warnings", [])} for a in analyses])
        _sheet(book, "Thresholds", [{"series_id": a["series_id"], "tension_length": a.get("tension_length"), **t} for a in analyses for t in a["thresholds"]])
        _sheet(book, "Annual Summary", annual)
        _sheet(book, "Annual TL Detail", [{**{k: a.get(k) for k in ('series_id','line_group','branch','track','tension_length','wire_type','year','warnings','ranking_eligible')},
                                           **a.get('fit', {})} for a in annual_details or []])
    else:
        raise ValueError("Unknown workbook kind")
    _sheet(book, "Provenance", _provenance_rows(snapshot, book))
    stream = BytesIO()
    _check_cancelled(book)
    book.save(stream)
    _check_cancelled(book)
    return stream.getvalue()


def read_sync(content: bytes) -> tuple[list[dict], str]:
    if len(content) > MAX_WORKBOOK_BYTES:
        raise ValueError("Sync workbook exceeds 32 MiB")
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 2048 or sum(e.file_size for e in entries) > 128 * 1024 * 1024:
                raise ValueError("Sync workbook archive is too large")
            if any(e.flag_bits & 1 for e in entries):
                raise ValueError("Encrypted workbooks are not supported")
        book = load_workbook(BytesIO(content), read_only=True, data_only=False, keep_links=False)
        try:
            for sheet in book:
                if (sheet.max_row or 0) * (sheet.max_column or 0) > 20000000:
                    raise ValueError('Sync worksheet dimensions exceed the safe import limit')
                for cells in sheet.iter_rows():
                    if any(cell.data_type == 'f' for cell in cells):
                        raise ValueError('Sync workbook must not contain formula cells')
            if not {"Schema", "Source Records"} <= set(book.sheetnames):
                raise ValueError("Use the database sync workbook exported by this module")
            schema_rows = list(book["Schema"].iter_rows(values_only=True))
            if len(schema_rows) != 2:
                raise ValueError("Invalid sync schema")
            schema = dict(zip(schema_rows[0], schema_rows[1]))
            if schema.get("schema") != SCHEMA or schema.get("kind") != "database":
                raise ValueError("Incompatible sync workbook schema or kind")
            from .wear_monthly import MODEL_VERSION
            if schema.get('model_version') != MODEL_VERSION or schema.get('geometry_version') != 'circular-13.2-6.6-120-v1':
                raise ValueError('Incompatible sync model or geometry version')
            rows = book["Source Records"].iter_rows()
            header = next(rows, ())
            columns = [cell.value for cell in header]
            if columns not in (['record_json'], ['record_id', 'part', 'record_json']):
                raise ValueError("Invalid source-record columns")
            chunks = {}
            for cells in rows:
                if len(columns) == 1:
                    record_id, part, cell = len(chunks), 1, cells[0]
                else:
                    record_id, part = cells[0].value, cells[1].value
                    cell = cells[2]
                    if type(record_id) is not int or record_id < 0 or type(part) is not int or part < 1:
                        raise ValueError('Invalid source-record part identity')
                if cell.data_type == "f" or not isinstance(cell.value, str):
                    raise ValueError("Source records must be text, never formulas")
                parts = chunks.setdefault(record_id, [])
                if part != len(parts) + 1:
                    raise ValueError('Missing, duplicate or unordered source-record part')
                parts.append(cell.value)
                if len(chunks) > 200000:
                    raise ValueError("Sync workbook exceeds 200000 source records")
            if sorted(chunks) != list(range(len(chunks))):
                raise ValueError('Source-record identities must be contiguous')
            records = []
            for record_id in sorted(chunks):
                row = json.loads(''.join(chunks[record_id]), parse_constant=lambda token: (_ for _ in ()).throw(ValueError(f"Invalid numeric constant {token}")))
                if not isinstance(row, dict):
                    raise ValueError("Each source record must be an object")
                for flag in ('_month_deleted', '_month_override'):
                    if flag in row and type(row[flag]) is not bool:
                        raise ValueError('Monthly control flags must be JSON booleans')
                if row.get('_month_deleted') and row.get('_month_override'):
                    raise ValueError('A source cannot be both deleted and overridden')
                if 'override_revision' in row and (type(row['override_revision']) is not int or row['override_revision'] < 0):
                    raise ValueError('Override revision must be a non-negative integer')
                records.append(row)
            originals = {(r.get('series_id'), str(r.get('cycle_date'))[:7]) for r in records if not r.get('_month_override')}
            overrides = set()
            for row in records:
                if not row.get('_month_override'):
                    continue
                key = (row.get('series_id'), str(row.get('cycle_date'))[:7])
                if key not in originals or key in overrides or str(row.get('cycle_date'))[7:] != '-01':
                    raise ValueError('Override must uniquely reference an existing source month')
                overrides.add(key)
            return records, sha256(content).hexdigest()
        finally:
            book.close()
    except (zipfile.BadZipFile, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid monthly sync workbook") from exc
