"""Versioned monthly wire wear model; never consumes downsampled chart data."""
from __future__ import annotations
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
import json
import math
MODEL_VERSION = 'monthly-exact-chainage-v1'
HISTORICAL_MODE = 'historical_workbook_monthly_value'
THRESHOLDS = (10.7, 10.2, 9.1, 8.16, 7.44)
IDENTITY = ('line_group', 'branch', 'track', 'tension_length', 'physical_intervals', 'statistics_mode', 'geometry_version', 'model_version')

def _number(value):
    if isinstance(value, bool):
        raise ValueError('boolean is not a thickness')
    try:
        value = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError('invalid thickness') from exc
    if not math.isfinite(value):
        raise ValueError('non-finite thickness')
    return value

def _day(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError) as exc:
        raise ValueError('invalid cycle_date') from exc

def _key(row):
    values = dict(row)
    intervals = []
    for interval in row['physical_intervals']:
        if isinstance(interval, dict):
            a = interval.get('from_m', interval.get('FromM'))
            b = interval.get('to_m', interval.get('ToM'))
            closed = interval.get('closed', 'both')
        else:
            a, b = interval
            closed = 'both'
        intervals.append([float(a), float(b), closed])
    values['physical_intervals'] = sorted(intervals)
    values.setdefault('model_version', MODEL_VERSION)
    values.setdefault('geometry_version', 'circular-13.2-6.6-120-v1')
    return json.dumps([values.get(k) for k in IDENTITY], sort_keys=True, separators=(',', ':'))

def validate_records(records):
    rows = []
    identities = {}
    for source in records:
        row = dict(source)
        for k in ('series_id', 'line_group', 'track', 'tension_length', 'statistics_mode'):
            if not isinstance(row.get(k), str) or not row[k].strip():
                raise ValueError('missing ' + k)
        if 'branch' not in row:
            raise ValueError('missing branch')
        intervals = row.get('physical_intervals')
        if not isinstance(intervals, list) or not intervals:
            raise ValueError('missing physical_intervals')
        has_positive_length = False
        for interval in intervals:
            if isinstance(interval, dict):
                a, b = (interval.get('from_m', interval.get('FromM')), interval.get('to_m', interval.get('ToM')))
                closed = interval.get('closed', 'both')
            else:
                if not isinstance(interval, (list, tuple)) or len(interval) != 2:
                    raise ValueError('invalid interval')
                a, b = interval
                closed = 'both'
            if closed not in ('both', 'neither', 'left', 'right'):
                raise ValueError('invalid interval closure')
            a, b = _number(a), _number(b)
            if a > b or (a == b and closed != 'both'):
                raise ValueError('invalid interval')
            has_positive_length = has_positive_length or a < b
        if not has_positive_length:
            raise ValueError('physical TL requires a positive-length interval')
        row['cycle_date'] = _day(row.get('cycle_date')).isoformat()
        row['avg_wear_min'] = _number(row.get('avg_wear_min'))
        key = _key(row)
        if row['series_id'] in identities and identities[row['series_id']] != key:
            raise ValueError('incompatible series identity or mode')
        identities[row['series_id']] = key
        rows.append(row)
    return rows

def _fresh(h):
    try:
        return Decimal(str(h)).quantize(Decimal('.01'), rounding=ROUND_HALF_UP) == Decimal('13.20')
    except InvalidOperation:
        return False

def monthly_points(records):
    """Select a monthly minimum only after reconstructing source-date cycles.

    Overrides change the month value, never the immutable replacement evidence.
    Same-day replacement/old-wire evidence is retained but blocks model fitting.
    """
    rows = validate_records(records)
    groups = defaultdict(list)
    output = []
    for row in rows:
        groups[row['series_id']].append(row)
    for sid, items in sorted(groups.items()):
        days = defaultdict(list)
        overrides = defaultdict(list)
        for row in items:
            if row.get('_month_override'):
                overrides[row['cycle_date'][:7]].append(row)
            else:
                days[row['cycle_date']].append(row)
        cycle = None
        platform = False
        events = []
        candidates = defaultdict(list)
        ambiguous_months = set()
        for day, dayrows in sorted(days.items()):
            dayrows.sort(key=lambda r: json.dumps(r, sort_keys=True, default=str))
            fresh = any((_fresh(r['avg_wear_min']) for r in dayrows))
            low = any((not _fresh(r['avg_wear_min']) for r in dayrows))
            ambiguous = fresh and low
            if ambiguous:
                ambiguous_months.add(day[:7])
            if fresh and (not platform):
                cycle = day
                events.append(day)
            if fresh:
                platform = True
            if low:
                platform = False
            for row in dayrows:
                candidates[day[:7]].append((cycle, row))
        for month, entries in sorted(candidates.items()):
            if any((r.get('_month_deleted') for _, r in entries)):
                continue
            lastcycle = entries[-1][0]
            eligible = [r for c, r in entries if c == lastcycle]
            if overrides[month]:
                eligible = overrides[month]
            chosen = min(eligible, key=lambda r: (r['avg_wear_min'], r['cycle_date'], json.dumps(r, sort_keys=True, default=str)))
            point = dict(chosen, month=month, cycle_date=month + '-01', source_cycle_date=chosen['cycle_date'], replacement_date=lastcycle, replacement_events=[e for e in events if e[:7] == month], ambiguous_chronology=month in ambiguous_months, sources=[dict(r) for _, r in entries], replacement_evidence=list(events))
            output.append(point)
    return output

def wear_percentage(h):
    h = _number(h)
    if not 0 <= h <= 13.2:
        return None
    q = h - 6.6
    return 100 * (6.6 ** 2 * math.acos(q / 6.6) - q * math.sqrt(max(0, 6.6 ** 2 - q * q))) / 120

def _fit(points):
    result = dict(status='insufficient_data', mm_per_year=None, pp_per_year=None, residual_sd=None, origin=None, intercept=None, slope=None, last_date=None, observation_count=len(points))
    if not points:
        return result
    origin = _day(points[0]['cycle_date'])
    last = _day(points[-1]['cycle_date'])
    result.update(origin=origin.isoformat(), last_date=last.isoformat())
    if any((p['ambiguous_chronology'] for p in points)):
        result['status'] = 'ambiguous_chronology'
        return result
    if len(points) < 2:
        return result
    xs = [(_day(p['cycle_date']) - origin).days / 365.25 for p in points]
    ys = [p['avg_wear_min'] for p in points]
    xm = sum(xs) / len(xs)
    ym = sum(ys) / len(ys)
    slope = sum(((x - xm) * (y - ym) for x, y in zip(xs, ys))) / sum(((x - xm) ** 2 for x in xs))
    intercept = ym - slope * xm
    if not math.isfinite(slope) or not math.isfinite(intercept):
        result['status'] = 'invalid_fit'
        return result
    result.update(slope=slope, intercept=intercept, status='non_declining')
    if len(points) > 2:
        result['residual_sd'] = math.hypot(*(y - intercept - slope * x for x, y in zip(xs, ys))) / math.sqrt(len(points) - 2)
    if slope >= 0:
        return result
    result.update(status='ok', mm_per_year=-slope)
    h = intercept + slope * xs[-1]
    a = wear_percentage(h)
    b = wear_percentage(h + slope)
    if a is not None and b is not None:
        result['pp_per_year'] = b - a
    else:
        result['pp_status'] = 'geometry_out_of_range'
    return result


def _history_and_replacements(rows):
    history = monthly_points(rows)
    evidence = monthly_points([dict(row, _month_deleted=False) for row in rows])
    events = sorted({event for point in evidence for event in point['replacement_events']})
    return history, events


def history_window(records, from_year=None, to_year=None):
    """Fit the last wire cycle in the displayed period using saved month values."""
    through_end = [row for row in records if to_year is None or _day(row['cycle_date']).year <= to_year]
    history, events = _history_and_replacements(through_end)
    shown = [point for point in history if from_year is None or _day(point['cycle_date']).year >= from_year]
    fitted = [point for point in shown if not events or point['month'] >= events[-1][:7]]
    fit = _fit(fitted)
    if any(row.get('wire_type') not in ('OCS', 'ORCR') for row in through_end):
        fit.update(status='metadata_classification_unknown', slope=None, intercept=None, mm_per_year=None, pp_per_year=None)
    elif any(not 0 <= point['avg_wear_min'] <= 13.2 for point in fitted):
        fit.update(status='geometry_out_of_range', slope=None, intercept=None, mm_per_year=None, pp_per_year=None)
    return shown, fit

def analyze(records):
    """Analyze exactly one compatible series without mixing spatial identities."""
    rows = validate_records(records)
    if len({r['series_id'] for r in rows}) > 1:
        raise ValueError('analyze requires one series')
    history, events = _history_and_replacements(rows)
    return _analyze_history(rows, history, events)


def analyze_tension_length(series):
    """Fit the displayed TL across saved source series without rewriting them."""
    if len(series) == 1:
        return analyze(series[0])

    points_by_month = defaultdict(list)
    replacements = set()
    for rows in series:
        points, events = _history_and_replacements(rows)
        replacements.update(events)
        for point in points:
            points_by_month[point['month']].append(point)

    events = sorted(replacements)
    last_event_by_month = {event[:7]: event for event in events}
    history = []
    for month, points in sorted(points_by_month.items()):
        event = last_event_by_month.get(month)
        after_replacement = [point for point in points if event and point['source_cycle_date'] >= event]
        if event and not after_replacement:
            continue
        candidates = after_replacement or points
        chosen = min(candidates, key=lambda point: (point['avg_wear_min'], point['series_id']))
        history.append(dict(chosen, ambiguous_chronology=any(point['ambiguous_chronology'] for point in candidates)))
    result = _analyze_history([row for rows in series for row in rows], history, events)
    result['warnings'].append('combined_monthly_sources')
    return result


def _analyze_history(rows, history, events):
    current = [p for p in history if not events or p['month'] >= events[-1][:7]]
    fit = _fit(current)
    warnings = []
    if not events:
        warnings.append('replacement_origin_unknown')
    if any((p['ambiguous_chronology'] for p in history)):
        warnings.append('ambiguous_chronology')
    coverage = set()
    for row in rows:
        observed = row.get('observed_intervals')
        if observed is None:
            observed = row.get('observed_range')
        if observed is None and ('observed_from_m' in row or 'observed_to_m' in row):
            observed = [row.get('observed_from_m'), row.get('observed_to_m')]
        coverage.add(json.dumps(observed, sort_keys=True))
    if len(coverage) > 1:
        warnings.append('量測範圍不同，速率可能受覆蓋差異影響')
    classification_valid = all((r.get('wire_type') in ('OCS', 'ORCR') for r in rows))
    geometry_valid = all((0 <= r['avg_wear_min'] <= 13.2 for r in current))
    if not classification_valid:
        warnings.append('metadata_classification_unknown')
    if not geometry_valid:
        warnings.append('geometry_out_of_range')
    thresholds = []
    for threshold in THRESHOLDS:
        t = dict(threshold_mm=threshold, status=fit['status'], crossing_date=None, year=None, years=None)
        if fit['status'] == 'ok':
            x = (threshold - fit['intercept']) / fit['slope']
            try:
                cross = datetime.combine(_day(fit['origin']), datetime.min.time()) + timedelta(days=x * 365.25)
            except OverflowError:
                cross = None
            if cross is not None:
                years = (cross - datetime.combine(_day(fit['last_date']), datetime.min.time())).total_seconds() / (86400 * 365.25)
                # Calendar coordinates use UTC explicitly, matching month date-only
                # JavaScript parsing and avoiding client timezone shifts at January 1.
                t.update(crossing_date=cross.isoformat() + 'Z', year=cross.year, years=years)
                t['status'] = 'observed_reached' if current[-1]['avg_wear_min'] <= threshold else 'model_already_crossed' if years <= 0 else 'over_100_years' if years > 100 else 'future'
            else:
                t['status'] = 'over_100_years'
        thresholds.append(t)
    identity = {k: rows[0].get(k) for k in ('series_id', *IDENTITY, 'wire_type')} if rows else {'series_id': None}
    return dict(identity, model_version=MODEL_VERSION, history=history, current_points=current, fit=fit, thresholds=thresholds, replacements=events, warnings=warnings, ranking_eligible=classification_valid and geometry_valid and (fit['status'] == 'ok'))

def annual_summary(records, from_year, to_year):
    """Return per-series annual detail; the API adds authoritative roster totals."""
    if isinstance(from_year, bool) or isinstance(to_year, bool) or (not 1 <= int(from_year) <= int(to_year) <= 9999):
        raise ValueError('invalid year range')
    rows = validate_records(records)
    groups = defaultdict(list)
    for r in rows:
        groups[r['series_id']].append(r)
    by_year = defaultdict(list)
    for row in rows:
        by_year[row['series_id'], int(row['cycle_date'][:4])].append(row)
    ordered_groups = sorted(groups.items())
    result = []
    for year in range(int(from_year), int(to_year) + 1):
        for sid, items in ordered_groups:
            selected = by_year.get((sid, year), [])
            a = analyze(selected)
            if not selected:
                a.update({k: items[0].get(k) for k in ('series_id', *IDENTITY, 'wire_type')})
            result.append(dict(a, year=year))
    return result
