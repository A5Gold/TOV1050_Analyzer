"""Batch-first monthly wear API. All calculations use full report evidence."""
from __future__ import annotations

from collections import defaultdict
import asyncio
from contextlib import contextmanager
from datetime import date, datetime, timezone
from hashlib import sha256
from io import BytesIO
import json
import math
from threading import Event

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, StrictBool, StrictFloat, StrictInt
from starlette.concurrency import run_in_threadpool

from app.core.database import get_database
from app.core.report_context import TOV640_CLEANED_RAW
from app.core.wear_job_context import CURRENT_WEAR_JOB, wear_progress, wear_publish
from app.core.calculation import wear_monthly as domain
from app.core.calculation import wear_monthly_repository as store
from app.core.calculation.wear_monthly_ingest import (
    MODE, _identity, build_batch, canonical_roster, load_roster, catalog_readiness, wear_series_key,
)
from app.core.calculation.wear_monthly_excel import workbook_bytes, read_sync, canonical, MAX_WORKBOOK_BYTES
from app.core.calculation.wear_tl_scope import is_isl_siding

router = APIRouter(prefix="/calculation/wear/monthly")


@contextmanager
def connection():
    try:
        with get_database().get_connection() as conn:
            store.init_schema(conn)
            yield conn
    except store.RevisionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except (ValueError, KeyError) as exc:
        raise HTTPException(422, str(exc)) from exc


def roster_for(line_group, records=()):
    lines = {line_group} if line_group else {r['line_group'] for r in records}
    roster, warnings = [], []
    for line in sorted(lines):
        try:
            roster.extend(row for row in load_roster(line)
                          if not is_isl_siding(row['line_group'], row['tension_length']))
        except (ValueError, OSError, KeyError) as exc:
            warnings.append(dict(line_group=line, message=str(exc)))
    return roster, warnings


def _enrich(point):
    percentage = domain.wear_percentage(point['avg_wear_min'])
    return dict(point, wear_percentage=round(percentage, 3) if percentage is not None else None)


def physical_key(row):
    return wear_series_key(row)


def calculate(snapshot, line_group=None, from_year=None, to_year=None, *, compact=False, include_annual=True):
    records = [r for r in snapshot['records'] if not line_group or r['line_group'] == line_group]
    roster, warnings = roster_for(line_group, records)
    roster = canonical_roster(roster, mode=None)
    groups = defaultdict(list)
    for row in records:
        groups[row['series_id']].append(row)
    logical_groups = defaultdict(list)
    for _, rows in sorted(groups.items()):
        first = rows[0]
        key = physical_key(first), first.get('model_version') or domain.MODEL_VERSION, first.get('geometry_version') or 'circular-13.2-6.6-120-v1'
        logical_groups[key].append(rows)
    analyses = []
    model_counts = defaultdict(int)
    for (key, _, _), series in logical_groups.items():
        modes = {rows[0]['statistics_mode'] for rows in series}
        batch_modes = modes - {domain.HISTORICAL_MODE}
        if (domain.HISTORICAL_MODE in modes and len(batch_modes) <= 1
                and batch_modes <= {MODE, TOV640_CLEANED_RAW}):
            analyses.append(domain.analyze_tension_length(series))
            model_counts[key] += 1
        else:
            analyses.extend(domain.analyze(rows) for rows in series)
            model_counts[key] += len(series)
    ambiguous = {key for key, count in model_counts.items() if count > 1}
    for a in analyses:
        latest = a['current_points'][-1] if a['current_points'] else None
        a['thickness_eligible'] = bool(latest and a.get('wire_type') in ('OCS','ORCR')
                                        and 0 <= latest['avg_wear_min'] <= 13.2
                                        and not latest.get('ambiguous_chronology') and physical_key(a) not in ambiguous)
        if physical_key(a) in ambiguous:
            a['ranking_eligible'] = False
            a['warnings'].append('incompatible_multiple_series: 請分開檢視統計模式／版本，未納入跨張力段排名')
    if compact:
        for analysis in analyses:
            for field in ('history', 'current_points'):
                analysis[field] = [{key: point.get(key) for key in ('month', 'cycle_date', 'avg_wear_min')}
                                   for point in analysis[field]]
    if not include_annual:
        return dict(revision=snapshot['revision'], analyses=analyses, warnings=warnings)
    monthly = [] if compact else [_enrich(p) for p in domain.monthly_points(records)]
    years = [int(r['cycle_date'][:4]) for r in records]
    first = from_year or (min(years) if years else date.today().year)
    last = to_year or (max(years) if years else first)
    if not 1 <= first <= last <= 9999 or last-first > 300:
        raise ValueError('Year range must be ascending and at most 301 years')
    details = domain.annual_summary(records, first, last)
    annual_series_counts = defaultdict(int)
    for (key, _, _), series in logical_groups.items():
        annual_series_counts[key] += len(series)
    aggregate = defaultdict(list)
    for a in details:
        if annual_series_counts[physical_key(a)] > 1:
            a['ranking_eligible'] = False
        aggregate[a['line_group'], a['wire_type'], a['year']].append(a)
    identities = {physical_key(r): r for r in [*records, *roster]}
    totals = defaultdict(int)
    for r in identities.values():
        totals[r['line_group'], r.get('wire_type', 'unknown')] += 1
    annual = []
    for (line, kind), total in sorted(totals.items()):
        for year in range(first, last+1):
            rows = aggregate[line, kind, year]
            mm = [a['fit']['mm_per_year'] for a in rows if a['ranking_eligible'] and a['fit']['mm_per_year'] is not None]
            pp = [a['fit']['pp_per_year'] for a in rows if a['ranking_eligible'] and a['fit']['pp_per_year'] is not None]
            annual.append(dict(line_group=line, wire_type=kind, year=year, total=total,
                               valid_mm=len(mm), valid_pp=len(pp),
                               mm_per_year=math.fsum(mm)/len(mm) if mm else None,
                               pp_per_year=math.fsum(pp)/len(pp) if pp else None))
    return dict(revision=snapshot['revision'], model_version=domain.MODEL_VERSION,
                records=[] if compact else records, monthly_points=monthly, analyses=analyses, annual=annual,
                annual_details=[] if compact else details, roster=[] if compact else roster, warnings=warnings)


def matrix_snapshot(data, line_group=None):
    records = data['records']
    roster, _ = roster_for(line_group, records)
    return dict(revision=data['revision'], roster=canonical_roster(roster, mode=None),
                monthly_points=domain.monthly_points(records))


def matrix_data(result, from_month=None, to_month=None, offset=0, limit=None):
    available = [r['month'] for r in result['monthly_points']]
    start = from_month or (min(available) if available else date.today().strftime('%Y-%m'))
    end = to_month or (max(available) if available else start)
    for month in (start, end):
        if len(month) != 7:
            raise ValueError('Month must be YYYY-MM')
        date.fromisoformat(month+'-01')
    if start > end:
        raise ValueError('Month range must be ascending')
    a, b = (int(start[:4])*12+int(start[5:])-1, int(end[:4])*12+int(end[5:])-1)
    if b-a > 3600:
        raise ValueError('Matrix range exceeds 300 years')
    months = [f'{i//12:04d}-{i%12+1:02d}' for i in range(a, b+1)]
    identities = {physical_key(row): row for row in result['roster']}
    points = defaultdict(dict)
    for row in result['monthly_points']:
        key = physical_key(row)
        identities.setdefault(key, row)
        points[key].setdefault(row['month'], {})[row['series_id']] = row['avg_wear_min']
    ordered = sorted(identities)
    selected = ordered[offset:] if limit is None else ordered[offset:offset+limit]
    rows = []
    for key in selected:
        identity = identities[key]
        measured = points[key]
        row = {field: identity.get(field) for field in ('series_id', 'line_group', 'branch', 'track', 'tension_length', 'wire_type')}
        row.update(row_id=canonical(key),
                   values={month: min(measured[month].values()) if month in measured else None for month in months},
                   source_series_by_month={month: sorted(measured[month]) for month in months if month in measured})
        rows.append(row)
    return dict(revision=result['revision'], months=months, rows=rows, total=len(ordered))


def prepared_batch(files, line_group, cycle_date, conn, payload=None):
    payload = payload if payload is not None else build_batch(files, line_group, cycle_date)
    current = store.snapshot(conn)
    keys = {(r['series_id'],r['cycle_date'][:7]) for r in payload['records']}
    deleted = {(r['series_id'],r['cycle_date'][:7]) for r in current['records'] if r.get('_month_deleted')} & keys
    proposed = []
    for row in current['records']:
        if (row['series_id'],row['cycle_date'][:7]) in deleted:
            if row.get('_month_override'):
                continue
            row = {k:v for k,v in row.items() if k != '_month_deleted'}
        proposed.append(row)
    after = domain.monthly_points(proposed+payload['records'])
    before = {(p['series_id'],p['month']):p for p in domain.monthly_points(current['records'])}
    present = {p['series_id'] for p in after if p['month'] == payload['cycle_date'][:7]}
    uploaded = {r['series_id'] for r in payload['records']}
    impact = [dict(series_id=p['series_id'], tension_length=p['tension_length'], line_group=p['line_group'], branch=p.get('branch'),track=p.get('track'), month=p['month'],
                   current_value=before.get((p['series_id'],p['month']),{}).get('avg_wear_min'), new_value=p['avg_wear_min'], replacement_date=p.get('replacement_date'),
                   ambiguous_chronology=p.get('ambiguous_chronology',False), reactivates_deleted=(p['series_id'],p['month']) in deleted)
              for p in after if p['series_id'] in uploaded and p['month'] == payload['cycle_date'][:7]]
    diagnostics = list(payload.get('diagnostics', []))
    diagnostics.extend(dict(series_id=p['series_id'],tension_length=p['tension_length'],message='同日新舊週期無可證時序，請核對來源日期後重新上傳') for p in impact if p['ambiguous_chronology'])
    # These display fields are deliberately excluded from the immutable ingest digest.
    return dict(payload, missing_line=[r for r in payload['missing_line'] if r['series_id'] not in present],
                revision=current['revision'], expected_revision=current['revision'], model_version=domain.MODEL_VERSION,
                records=[_enrich(r) for r in payload['records']], save_impact=impact,
                reactivation_needed=[p for p in impact if p['reactivates_deleted']], diagnostics=diagnostics,
                can_save=payload['can_save'] and not any(p['ambiguous_chronology'] for p in impact))


@router.get('/catalog')
def catalog():
    return {'lines': [dict(line=r['line_group'], ready=r['ready'], message=r.get('reason')) for r in catalog_readiness()]}


@router.post('/preview')
def preview(files: list[UploadFile] = File(...), line_group: str = Form(...), cycle_date: str | None = Form(None)):
    with connection() as conn:
        payload = build_batch(files, line_group, cycle_date)
        prepared = prepared_batch(files, line_group, cycle_date, conn, payload)
        context = CURRENT_WEAR_JOB.get()
        if context is not None:
            context.job.work['monthly_preview'] = payload
            context.job.retain_result = True
        return prepared


@router.post('/save')
def save(files: list[UploadFile] = File(...), line_group: str = Form(...), cycle_date: str | None = Form(None),
         preview_digest: str = Form(...), expected_revision: int = Form(...), reactivate_deleted: bool = Form(False)):
    return save_preview_payload(dict(build_batch(files, line_group, cycle_date), line_group=line_group),
                                preview_digest, expected_revision, reactivate_deleted)


def save_preview_payload(payload, preview_digest, expected_revision, reactivate_deleted):
    if payload['preview_digest'] != preview_digest:
        raise HTTPException(409, '來源或 Metadata 已變更，請重新預覽')
    with connection() as conn:
        prepared = prepared_batch(None, payload['line_group'], None, conn, payload)
        if not prepared['can_save']:
            raise HTTPException(422, '批次有未解決的來源／Metadata 診斷，不能保存')
        restore = prepared['reactivation_needed']
        if restore and not reactivate_deleted:
            raise HTTPException(409, '本批包含已刪月份，請重新預覽並明確確認恢復')
        wear_progress('saving')
        return wear_publish(lambda: _commit_batch(conn, payload, expected_revision, restore))


def _commit_batch(conn, payload, expected_revision, restore):
    conn.execute('SAVEPOINT wear_batch_save')
    try:
        result = store.save_batch(conn, payload, expected_revision)
        revision = result['revision']
        for row in restore:
            revision = store.revise_month(conn, row['series_id'], row['month'], row['new_value'], revision)['revision']
    except BaseException:
        conn.execute('ROLLBACK TO SAVEPOINT wear_batch_save')
        conn.execute('RELEASE SAVEPOINT wear_batch_save')
        raise
    conn.execute('RELEASE SAVEPOINT wear_batch_save')
    conn.commit()
    return dict(result, revision=revision, reactivated=len(restore), duplicate=result['duplicate'] and not restore)


@router.get('/snapshot')
def snapshot(line_group: str | None = None, from_year: int | None = None, to_year: int | None = None,
             compact: bool = False, include_annual: bool = True):
    with connection() as conn:
        data = store.snapshot(conn, line_groups={line_group} if line_group else None, include_batches=False)
    return calculate(data, line_group, from_year, to_year, compact=compact, include_annual=include_annual)


class HistoryFilter(BaseModel):
    line_groups: list[str]
    track: str | None = None
    wire_type: str | None = None
    from_year: StrictInt | None = None
    to_year: StrictInt | None = None


class HistorySelection(HistoryFilter):
    series_ids: list[str]


def _history_scope(filters):
    lines = {value.strip().upper() for value in filters.line_groups if value.strip()}
    if not lines or len(filters.line_groups) > 12 or any(len(line) > 16 for line in lines):
        raise HTTPException(422, '請選擇有效線路。')
    first, last = filters.from_year or 1, filters.to_year or 9999
    if filters.from_year == 0 or filters.to_year == 0 or not 1 <= first <= last <= 9999:
        raise HTTPException(422, '年份範圍無效。')
    if filters.wire_type not in (None, 'OCS', 'ORCR', 'unknown'):
        raise HTTPException(422, '接觸線類型無效。')
    return lines, first, last


def _history_identity(row):
    return {key: row.get(key) for key in ('series_id', 'line_group', 'branch', 'track', 'tension_length',
                                          'wire_type', 'statistics_mode', 'geometry_version', 'model_version')}


def _history_track(track):
    return {'UP': 'UT', 'DOWN': 'DT', 'DN': 'DT'}.get(track, track)


def _history_match(row, filters):
    return ((not filters.track or _history_track(row.get('track')) == filters.track)
            and (not filters.wire_type or (row.get('wire_type') or 'unknown') == filters.wire_type))


@router.post('/history/series')
def history_series(filters: HistoryFilter):
    lines, first, last = _history_scope(filters)
    with connection() as conn:
        data = store.snapshot(conn, line_groups=lines, include_batches=False)
    identities = {}
    for row in data['records']:
        if not row.get('_month_deleted') and first <= int(row['cycle_date'][:4]) <= last and _history_match(row, filters):
            identities.setdefault(row['series_id'], _history_identity(row))
    return dict(revision=data['revision'], series=sorted(identities.values(), key=lambda row: (
        row['line_group'], row['branch'] or '', row['track'], row['tension_length'], row['series_id'])))


@router.post('/history/points')
def history_points(filters: HistorySelection):
    lines, first, last = _history_scope(filters)
    selected_ids = set(filters.series_ids)
    if not 1 <= len(filters.series_ids) <= 12 or any(not value.strip() or len(value) > 256 for value in selected_ids):
        raise HTTPException(422, '請選擇 1 至 12 個張力段。')
    with connection() as conn:
        data = store.snapshot(conn, line_groups=lines, series_ids=selected_ids, include_batches=False)
    groups = defaultdict(list)
    for row in data['records']:
        groups[row['series_id']].append(row)
    result = []
    for series_id in dict.fromkeys(filters.series_ids):
        rows = groups[series_id]
        matching = next((row for row in rows if not row.get('_month_deleted')
                         and first <= int(row['cycle_date'][:4]) <= last and _history_match(row, filters)), None)
        if matching is None:
            continue
        points, fit = domain.history_window(rows, filters.from_year, filters.to_year)
        result.append(dict(_history_identity(matching), fit=fit, points=[
            dict(cycle_date=point['cycle_date'], source_cycle_date=None if point.get('_month_override') else point['source_cycle_date'],
                 avg_wear_min=point['avg_wear_min'], wear_percentage=domain.wear_percentage(point['avg_wear_min']),
                 date_precision='month' if point['statistics_mode'] == domain.HISTORICAL_MODE else 'day',
                 replacement_date=point['replacement_date']) for point in points]))
    return dict(revision=data['revision'], model_version=domain.MODEL_VERSION, series=result)


class Revision(BaseModel):
    series_id: str
    month: str
    value: StrictFloat | None = None
    delete: StrictBool = False
    expected_revision: StrictInt


@router.post('/revise/preview')
def revise_preview(body: Revision):
    with connection() as conn:
        data = store.snapshot(conn)
        if data['revision'] != body.expected_revision:
            raise store.RevisionConflict('資料庫已更新，請重新預覽修訂')
        if len(body.month) != 7:
            raise ValueError('month must be YYYY-MM')
        date.fromisoformat(body.month+'-01')
        if not body.delete:
            domain._number(body.value)
        rows = [r for r in data['records'] if r['series_id'] == body.series_id]
        originals = [r for r in rows if r['cycle_date'][:7] == body.month and not r.get('_month_override')]
        if not originals:
            raise ValueError('unknown series/month')
        proposed = []
        for row in rows:
            if row['cycle_date'][:7] == body.month:
                if row.get('_month_override'):
                    continue
                row = {k:v for k,v in row.items() if k != '_month_deleted'}
                if body.delete:
                    row['_month_deleted'] = True
            proposed.append(row)
        if not body.delete:
            override = dict(originals[-1], cycle_date=body.month+'-01', avg_wear_min=body.value,
                            _month_override=True, override_revision=data['revision']+1)
            override.pop('_month_deleted', None)
            proposed.append(override)
        return dict(revision=data['revision'], before=domain.analyze(rows), after=domain.analyze(proposed))


@router.post('/revise')
def revise(body: Revision):
    with connection() as conn:
        return store.revise_month(conn, body.series_id, body.month, body.value, body.expected_revision, body.delete)


class MatrixCellChange(BaseModel):
    series_id: str
    month: str
    value: StrictFloat | None = None
    delete: StrictBool = False


class MatrixChanges(BaseModel):
    changes: list[MatrixCellChange]
    expected_revision: StrictInt


@router.post('/matrix/revise')
def revise_matrix(body: MatrixChanges):
    if not 1 <= len(body.changes) <= 10000:
        raise ValueError('Select 1–10000 matrix cells')
    with connection() as conn:
        with store._transaction(conn, body.expected_revision) as revision:
            selected = {(item.series_id, item.month) for item in body.changes}
            if len(selected) != len(body.changes):
                raise ValueError('Duplicate matrix cells')
            data = store.snapshot(conn, series_ids={series for series, _ in selected}, include_batches=False)
            known = {(row['series_id'], row['cycle_date'][:7]) for row in data['records'] if not row.get('_month_deleted')}
            if not selected <= known:
                raise ValueError('Select existing monthly measurements')
            now = datetime.now(timezone.utc).isoformat()
            values = []
            for item in body.changes:
                value = None if item.delete else domain._number(item.value)
                if value is not None and not 0 <= value <= 13.2:
                    raise ValueError('厚度須介於 0 至 13.2 mm')
                values.append((item.series_id, item.month, value, int(item.delete), revision, now))
            conn.executemany('INSERT INTO wear_monthly_revisions(series_id,month,value,deleted,revision,created_at) VALUES(?,?,?,?,?,?)', values)
            store._audit(conn, revision, 'matrix_revise', [item.model_dump() for item in body.changes])
        return {'revision': revision}


@router.get('/matrix')
def matrix(line_group: str | None = None, from_month: str | None = None, to_month: str | None = None,
           offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200), complete: bool = False):
    with connection() as conn:
        data = store.snapshot(conn, line_groups={line_group} if line_group else None, include_batches=False)
    try:
        result = matrix_data(matrix_snapshot(data, line_group), from_month, to_month, offset, None if complete else limit)
        if complete:
            for row in result['rows']:
                row['values'] = {month: value for month, value in row['values'].items() if value is not None}
        return result
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def download(content, name, revision):
    return StreamingResponse(BytesIO(content), media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                             headers={'Content-Disposition': f'attachment; filename="{name}-r{revision}.xlsx"', 'X-Wear-Revision': str(revision)})


def export_content(cancelled, kind, line_group, from_month, to_month):
    with connection() as conn:
        data = store.snapshot(conn, line_groups={line_group} if line_group else None, include_batches=kind != 'matrix', timestamps=kind in ('database', 'matrix'))
    try:
        if kind == 'matrix':
            result = matrix_snapshot(data, line_group)
            return workbook_bytes(kind=kind, snapshot=data, monthly=[], analyses=[], annual=[],
                                  matrix=matrix_data(result, from_month, to_month),
                                  cancelled=cancelled), data['revision']
        if kind == 'database':
            records = [row for row in data['records'] if not line_group or row['line_group'] == line_group]
            return workbook_bytes(kind=kind, snapshot=dict(revision=data['revision'], records=records),
                                  monthly=[_enrich(p) for p in domain.monthly_points(records)],
                                  analyses=[], annual=[], cancelled=cancelled), data['revision']
        result = calculate(data, line_group)
        filtered = dict(data, records=result['records'])
        content = workbook_bytes(kind=kind, snapshot=filtered, monthly=result['monthly_points'], analyses=result['analyses'],
                                 annual=result['annual'], annual_details=result['annual_details'], cancelled=cancelled,
                                 matrix=matrix_data(result, from_month, to_month) if kind == 'matrix' else None)
        return content, data['revision']
    except (ValueError, KeyError) as exc:
        raise HTTPException(422, str(exc)) from exc


async def cancellable_export(request, function, *args):
    stop = Event()
    worker = asyncio.create_task(run_in_threadpool(function, stop.is_set, *args))
    async def watch():
        while not worker.done():
            if await request.is_disconnected():
                stop.set()
                return
            await asyncio.sleep(.2)
    monitor = asyncio.create_task(watch())
    try:
        return await worker
    finally:
        stop.set()
        monitor.cancel()
        await asyncio.gather(monitor, return_exceptions=True)


@router.get('/export')
async def export(request: Request, kind: str = 'database', line_group: str | None = None, from_month: str | None = None, to_month: str | None = None):
    content, revision = await cancellable_export(request, export_content, kind, line_group, from_month, to_month)
    return download(content, 'wear-'+kind, revision)


def export_preview_content(cancelled, batch):
    with connection() as conn:
        revision = store.revision(conn)
    batch = dict(batch, records=[_enrich(row) for row in batch['records']])
    content = workbook_bytes(kind='batch', batch=batch, snapshot={'revision': revision},
                             monthly=[], analyses=[], annual=[], cancelled=cancelled)
    return content, revision


def export_batch_content(cancelled, files, line_group, cycle_date, preview_digest):
    batch = build_batch(files, line_group, cycle_date)
    if batch['preview_digest'] != preview_digest:
        raise HTTPException(409, '來源或 Metadata 已變更，請重新預覽後匯出')
    return export_preview_content(cancelled, batch)


@router.post('/export-batch')
async def export_batch(request: Request, files: list[UploadFile] = File(...), line_group: str = Form(...), cycle_date: str | None = Form(None), preview_digest: str = Form(...)):
    content, revision = await cancellable_export(request, export_batch_content, files, line_group, cycle_date, preview_digest)
    return download(content, 'wear-batch', revision)


def _timestamp(value):
    if not value:
        return None
    if not isinstance(value, str):
        raise ValueError('Wear sync timestamps must be ISO 8601 text')
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError('Wear sync timestamps must include a UTC offset')
    return parsed.astimezone(timezone.utc)


def _month_timestamps(records):
    timestamps = {}
    for row in records:
        key = row['series_id'], row['cycle_date'][:7]
        saved = _timestamp(row.get('saved_at'))
        updated = _timestamp(row.get('last_updated')) or saved
        if updated is not None:
            if saved is not None and updated < saved:
                raise ValueError('last_updated precedes saved_at')
            timestamps[key] = max(timestamps.get(key, updated), updated)
    return timestamps


def _month_states(records):
    effective = {(r['series_id'], r['month']): r for r in domain.monthly_points(records)}
    states = {}
    for r in records:
        key = (r['series_id'], r['cycle_date'][:7])
        point = effective.get(key)
        states[key] = dict(value=point['avg_wear_min'] if point else None, delete=point is None,
                           replacements=point.get('replacement_events', []) if point else [],
                           replacement_date=point.get('replacement_date') if point else None)
    return states


def historical_geometry_compatible(row, roster):
    # Historical workbook months retain their original interval identity.
    # Accept a reviewed TL only when its old extent fits within the current one.
    if row['statistics_mode'] != domain.HISTORICAL_MODE:
        return False
    if row.get('coverage_status') != 'historical_workbook_month_only':
        return False
    if not row.get('source_lineage') and not row.get('_month_override'):
        return False
    candidates = [candidate for candidate in roster
                  if candidate.get('section') == row.get('section') and candidate['branch'] == row['branch']]
    if len(candidates) != 1:
        return False

    def extent(record):
        intervals = record['physical_intervals']
        starts, ends = zip(*(interval_endpoints(interval) for interval in intervals))
        return min(starts), max(ends)

    old_start, old_end = extent(row)
    current_start, current_end = extent(candidates[0])
    return current_start <= old_start < old_end <= current_end


def interval_endpoints(interval):
    if isinstance(interval, dict):
        return float(interval.get('from_m', interval.get('FromM'))), float(interval.get('to_m', interval.get('ToM')))
    return tuple(map(float, interval))


def sync_plan(content, current):
    incoming, digest = read_sync(content)
    deleted_keys = {(r['series_id'], r['cycle_date'][:7]) for r in incoming if r.get('_month_deleted')}
    # Deletion remains local: excluded months are retained only in the workbook audit.
    incoming = [r for r in incoming if (r['series_id'], r['cycle_date'][:7]) not in deleted_keys]
    domain.validate_records(incoming)
    roster, warnings = roster_for(None, incoming)
    known = {r['series_id']: r for r in [*current['records'], *roster]}
    if any(r['statistics_mode'] == TOV640_CLEANED_RAW for r in incoming):
        known.update((row['series_id'], row) for row in canonical_roster(roster, mode=TOV640_CLEANED_RAW))
    if any(r['statistics_mode'] == MODE and not r['branch'] for r in incoming):
        known.update((row['series_id'], row) for row in canonical_roster(roster))
    if any(r['statistics_mode'] == domain.HISTORICAL_MODE for r in incoming):
        for row in roster:
            historical = _identity(row['line_group'], row['branch'], row['track'], row['tension_length'],
                                   row['physical_intervals'], row.get('section'), mode=domain.HISTORICAL_MODE)
            known[historical['series_id']] = {**row, **historical}
        if any(r['statistics_mode'] == domain.HISTORICAL_MODE and not r['branch'] for r in incoming):
            known.update((row['series_id'], row) for row in canonical_roster(roster, mode=domain.HISTORICAL_MODE))
    roster_by_key = defaultdict(list)
    for row in roster:
        roster_by_key[physical_key(row)].append(row)
    historical_existing = defaultdict(set)
    for row in current['records']:
        if row['statistics_mode'] == domain.HISTORICAL_MODE:
            historical_existing[physical_key(row)].add(row['series_id'])
    for row in incoming:
        if row['series_id'] not in known:
            key = physical_key(row)
            if historical_existing[key] or not historical_geometry_compatible(row, roster_by_key[key]):
                label = ' / '.join(map(str, key))
                raise ValueError(f'Sync contains an unknown physical series; check Metadata: {label}')
            known[row['series_id']] = row
            historical_existing[key].add(row['series_id'])
            warnings.append(dict(line_group=row['line_group'], message=f'保留歷史張力段範圍：{row["track"]} {row["tension_length"]}'))
        if (domain._key(known[row['series_id']]) != domain._key(row)
                or known[row['series_id']].get('section') != row.get('section')):
            raise ValueError('Sync physical identity, statistics mode or model conflicts with Metadata')
        if row.get('wire_type') != known[row['series_id']].get('wire_type'):
            raise ValueError('Sync wire type conflicts with Metadata')
    local_states, incoming_states = _month_states(current['records']), _month_states(incoming)
    incoming_times = _month_timestamps(incoming)
    local_times = _month_timestamps(current['records'])
    conflicts, automatic = [], {}
    for key, state in sorted(incoming_states.items()):
        local = local_states.get(key)
        if local is None:
            continue
        sid, month = key
        incoming_time, local_time = incoming_times.get(key), local_times.get(key)
        if incoming_time and local_time and incoming_time != local_time:
            if local != state or incoming_time > local_time:
                automatic[sid+'|'+month] = 'incoming' if incoming_time > local_time else 'local'
        elif local != state:
            conflicts.append(dict(key=sid+'|'+month, series_id=sid, month=month, local=local, incoming=state))
    return dict(digest=digest, expected_revision=current['revision'], conflicts=conflicts, automatic_choices=automatic,
                incoming_months=len(incoming_states), ignored_deleted_months=len(deleted_keys), warnings=warnings), incoming, incoming_states, local_states


@router.post('/sync/preview')
def sync_preview(file: UploadFile = File(...)):
    content = file.file.read(MAX_WORKBOOK_BYTES+1)
    with connection() as conn:
        return sync_plan(content, store.snapshot(conn, timestamps=True))[0]


@router.post('/sync/apply')
def sync_apply(file: UploadFile = File(...), choices: str = Form(...), expected_revision: int = Form(...), digest: str = Form(...)):
    content = file.file.read(MAX_WORKBOOK_BYTES+1)
    with connection() as conn:
        current = store.snapshot(conn, timestamps=True)
        if expected_revision != current['revision']:
            raise store.RevisionConflict('資料庫已更新，請重新比較差異')
        plan, incoming, states, local = sync_plan(content, current)
        if digest != plan['digest']:
            raise store.RevisionConflict('匯入檔案已改變，請重新比較差異')
        selected = json.loads(choices)
        if not isinstance(selected, dict):
            raise ValueError('choices must be an object')
        conflict_keys = {c['key'] for c in plan['conflicts']}
        if set(selected) != conflict_keys or any(v not in ('local','incoming','min') for v in selected.values()):
            raise ValueError('Every conflict requires an explicit local/incoming/min choice')
        selected = {**plan['automatic_choices'], **selected}
        incoming_times = _month_timestamps(incoming)
        accepted, changes = set(), []
        for key, state in states.items():
            choice = selected.get(key[0]+'|'+key[1], 'incoming')
            if choice == 'local' or (local.get(key) == state and plan['automatic_choices'].get(key[0]+'|'+key[1]) != 'incoming'):
                continue
            accepted.add(key)
            value, deleted = state['value'], state['delete']
            if choice == 'min':
                other = local.get(key)
                if deleted or not other or other['delete'] or other['replacement_date'] != state['replacement_date'] or other['replacements'] != state['replacements']:
                    raise ValueError('Minimum requires two measured values in the same replacement cycle')
                value = min(value, other['value'])
            change = dict(series_id=key[0], month=key[1], value=value, delete=deleted)
            if choice == 'incoming' and key in incoming_times:
                change['last_updated'] = incoming_times[key].isoformat()
            changes.append(change)
        source = []
        seen = set()
        for row in incoming:
            if (row['series_id'], row['cycle_date'][:7]) not in accepted or row.get('_month_override'):
                continue
            clean = {k:v for k,v in row.items() if k not in ('batch_id','_month_deleted','_month_override','override_revision')}
            signature = canonical(clean)
            if signature not in seen:
                seen.add(signature)
                source.append(clean)
        proposed = []
        for row in current['records']:
            key = (row['series_id'], row['cycle_date'][:7])
            if key in accepted:
                if row.get('_month_override'):
                    continue
                row = {k:v for k,v in row.items() if k != '_month_deleted'}
            proposed.append(row)
        combined = _month_states(proposed + source)
        for key in accepted:
            if not states[key]['delete'] and combined.get(key, {}).get('replacement_date') != states[key]['replacement_date']:
                raise ValueError('匯入月值依賴未選取的更換月份，請一併匯入該更換證據')
        for key, choice in selected.items():
            if choice == 'local':
                sid, month = key.rsplit('|', 1)
                local_key = (sid, month)
                if combined.get(local_key, {}).get('replacement_date') != local[local_key]['replacement_date']:
                    raise ValueError('選取的更換證據會改變保留本機月份的週期，請重新選擇一致的週期')
        historical_new_months = {(row['series_id'], row['cycle_date'][:7]) for row in source
                                 if row['statistics_mode'] == domain.HISTORICAL_MODE}
        historical_native_months = {key for key in historical_new_months - local.keys()
                                    if combined.get(key, {}).get('value') == states[key]['value']}
        changes = [change for change in changes
                   if (change['series_id'], change['month']) not in historical_native_months]
        payload = dict(records=source, digest=sha256(canonical(dict(source=source, changes=changes)).encode()).hexdigest(), sync_file_digest=digest)
        if not changes and not source:
            return dict(revision=current['revision'], duplicate=True)
        return store.apply_sync(conn, payload, changes, expected_revision)
