"""Resolve each follow-up master-list row before opening a database transaction."""
import re

from .check_1_year_rules import parse_date
from .line_registry import LINE_CATALOG, normalize_context, normalize_direction


def _values(row, *keys):
    return [str(row[key]).strip() for key in keys if row.get(key) is not None and str(row[key]).strip()]


def _one(values, label, *, required=False):
    distinct = set(values)
    if len(distinct) > 1:
        raise ValueError(f'{label} 不一致：{", ".join(sorted(distinct))}')
    if required and not distinct:
        raise ValueError(f'缺少 {label}')
    return next(iter(distinct), '')


def _resolve_row(row):
    line_names = _values(row, 'Line', 'line')
    if not line_names:
        raise ValueError('缺少 Line')
    section = _one(_values(row, 'Section', 'section'), 'Section')
    identities = []
    tracks = _values(row, 'track', 'Track')
    for name in line_names:
        # Some legacy LAR lists put the complete track label in Line.
        compound = re.fullmatch(r'LAR[ _]+(AEL|TCL)[ _]+(UT|DT)', name.upper())
        if compound:
            name, track = compound.groups()
            tracks.append(track)
        identities.append(normalize_context(name, section=section, allow_legacy_aliases=True))
    line = _one([ctx.line for ctx in identities], 'Line')
    branches = [ctx.branch for ctx in identities if ctx.branch]
    for key in ('Session', 'session', 'Branch', 'branch'):
        for value in _values(row, key):
            # Old TKS/LMC exports used Mainline within the child line itself.
            legacy_child = any(ctx.source_line in {'TKS', 'LMC'} and ctx.source_line == section.upper()
                               for ctx in identities)
            if legacy_child and key.lower() == 'session' and value.upper() == 'MAINLINE':
                continue
            branches.append(normalize_context(line, branch=value).branch)
    catalog_branches = LINE_CATALOG[line]['branches']
    if not branches and len(catalog_branches) == 1:
        branches.append(catalog_branches[0]['branch'])
    branch = _one(branches, '分支', required=True)
    if line == 'EAL' and branch == 'Mainline' and section.upper() in {'LOW', 'LOW S1'} and {t.upper() for t in tracks} == {'S1'}:
        # S1 identifies a physical siding; it has no UP/DN equivalent.
        context = normalize_context(line, branch=branch)
        track = 'S1'
    else:
        direction = _one([normalize_direction(t) for t in tracks], 'Track', required=True)
        context = normalize_context(line, direction=direction, branch=branch)
        track = context.wire_track
    dates = []
    for raw in _values(row, 'Run Date', 'task_run_date', 'date_str'):
        day = parse_date(raw)
        if day is None:
            raise ValueError(f'Run Date 格式無效：{raw}')
        dates.append(day.strftime('%Y%m%d'))
    date = _one(dates, 'Run Date', required=True)
    identifier = _one(_values(row, 'ID', 'exception_id'), 'ID', required=True)
    if not section or section.upper() == branch.upper():
        section = context.legacy_session
    return {**row, 'Line': line, 'line': line, 'Track': track, 'track': track,
            'session': context.legacy_session, 'Section': section, 'section': section,
            'ID': identifier, 'exception_id': identifier, 'Run Date': date, 'task_run_date': date}


def resolve_master_list_rows(rows, expected_line=''):
    validated = []
    for position, row in enumerate(rows, start=2):
        row_number = row.get('__excel_row', position)
        try:
            normalized = _resolve_row(row)
            if expected_line and normalized['line'] != expected_line:
                raise ValueError(f'混合路線 {expected_line} / {normalized["line"]}')
            expected_line = normalized['line']
            validated.append({**normalized, '__excel_row': row_number})
        except ValueError as exc:
            raise ValueError(f'Excel 第 {row_number} 列：{exc}') from exc
    return validated
