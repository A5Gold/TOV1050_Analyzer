"""Monthly records in the application's SQLite connection with optimistic revisions."""
from __future__ import annotations
from contextlib import contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import sqlite3
from .wear_monthly import validate_records, monthly_points, _number

class RevisionConflict(ValueError):
    """The preview's database revision is no longer current."""

def _json(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)

def init_schema(conn):
    conn.executescript('\n    CREATE TABLE IF NOT EXISTS wear_monthly_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);\n    INSERT OR IGNORE INTO wear_monthly_state VALUES(1,0);\n    CREATE TABLE IF NOT EXISTS wear_monthly_batches (id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, created_at TEXT NOT NULL);\n    CREATE TABLE IF NOT EXISTS wear_monthly_revisions (id INTEGER PRIMARY KEY, series_id TEXT NOT NULL, month TEXT NOT NULL, value REAL, deleted INTEGER NOT NULL, revision INTEGER NOT NULL, created_at TEXT NOT NULL);\n    CREATE TABLE IF NOT EXISTS wear_monthly_audit (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, action TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);\n    ')
    conn.execute('CREATE TABLE IF NOT EXISTS wear_monthly_syncs (digest TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL)')

def revision(conn):
    row = conn.execute('SELECT revision FROM wear_monthly_state WHERE id=1').fetchone()
    return int(row[0])

@contextmanager
def _transaction(conn, expected_revision):
    conn.execute('SAVEPOINT wear_monthly_write')
    try:
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int):
            raise ValueError('expected_revision must be an integer')
        changed = conn.execute('UPDATE wear_monthly_state SET revision=revision+1 WHERE id=1 AND revision=?', (expected_revision,)).rowcount
        if not changed:
            raise RevisionConflict('stale monthly revision; rebuild preview')
        yield (expected_revision + 1)
        conn.execute('RELEASE SAVEPOINT wear_monthly_write')
    except BaseException:
        conn.execute('ROLLBACK TO SAVEPOINT wear_monthly_write')
        conn.execute('RELEASE SAVEPOINT wear_monthly_write')
        raise

def _audit(conn, rev, action, payload):
    conn.execute('INSERT INTO wear_monthly_audit(revision,action,payload,created_at) VALUES(?,?,?,?)', (rev, action, _json(payload), datetime.now(timezone.utc).isoformat()))

def save_batch(conn, payload, expected_revision):
    if not isinstance(payload, dict):
        raise ValueError('batch must be an object')
    records = validate_records(payload.get('records', []))
    if not records:
        raise ValueError('batch contains no records')
    serialized = _json(dict(payload, records=records))
    digest = str(payload.get('preview_digest') or payload.get('digest') or hashlib.sha256(serialized.encode()).hexdigest())
    with _transaction(conn, expected_revision) as rev:
        validate_records(snapshot(conn)['records'] + records)
        old = conn.execute('SELECT id,payload FROM wear_monthly_batches WHERE digest=?', (digest,)).fetchone()
        if old:
            if old[1] != serialized:
                raise ValueError('digest collision with different batch content')
            conn.execute('UPDATE wear_monthly_state SET revision=revision-1 WHERE id=1')
            return dict(revision=rev - 1, batch_id=old[0], duplicate=True)
        cursor = conn.execute('INSERT INTO wear_monthly_batches(digest,payload,created_at) VALUES(?,?,?)', (digest, serialized, datetime.now(timezone.utc).isoformat()))
        _audit(conn, rev, 'save_batch', {'batch_id': cursor.lastrowid, 'digest': digest})
        return dict(revision=rev, batch_id=cursor.lastrowid, duplicate=False)

def snapshot(conn, *, line_groups=None, series_ids=None, include_batches=True, timestamps=False):
    conn.execute('SAVEPOINT wear_monthly_snapshot')
    try:
        rev = revision(conn)
        batches = []
        records = []
        for batch_id, digest, payload, created in conn.execute('SELECT id,digest,payload,created_at FROM wear_monthly_batches ORDER BY id'):
            p = json.loads(payload)
            if include_batches:
                batches.append(dict(p, batch_id=batch_id, digest=digest, created_at=created))
            records.extend(dict({**r, 'batch_id': batch_id, **(
                {name: r.get(name, created) for name in ('saved_at', 'last_updated')} if timestamps
                else {}
            )}) for r in p['records']
                           if (line_groups is None or r['line_group'] in line_groups)
                           and (series_ids is None or r['series_id'] in series_ids))
        controls = {}
        selected_series = {r['series_id'] for r in records}
        for sid, month, value, deleted, version, updated in conn.execute('SELECT series_id,month,value,deleted,revision,created_at FROM wear_monthly_revisions ORDER BY revision,id'):
            if sid in selected_series:
                controls[sid, month] = (value, bool(deleted), version, updated)
        last_originals = {}
        for row in records:
            key = row['series_id'], row['cycle_date'][:7]
            control = controls.get(key)
            if control and control[1]:
                row['_month_deleted'] = True
            elif control:
                last_originals[key] = row
        for (sid, month), (value, deleted, version, updated) in controls.items():
            if deleted:
                continue
            original = last_originals.get((sid, month))
            if original is not None:
                override = dict(original, cycle_date=month + '-01', avg_wear_min=value, _month_override=True, override_revision=version)
                if timestamps:
                    override['last_updated'] = updated
                override.pop('_month_deleted', None)
                records.append(override)
        return dict(revision=rev, batches=batches, records=records)
    finally:
        conn.execute('RELEASE SAVEPOINT wear_monthly_snapshot')

def revise_month(conn, series_id, month, value, expected_revision, delete=False):
    if not isinstance(month, str) or len(month) != 7:
        raise ValueError('month must be YYYY-MM')
    try:
        date.fromisoformat(month + '-01')
    except ValueError as exc:
        raise ValueError('invalid month') from exc
    if not isinstance(delete, bool):
        raise ValueError('delete must be boolean')
    if not delete:
        value = _number(value)
    else:
        value = None
    with _transaction(conn, expected_revision) as rev:
        records = snapshot(conn)['records']
        if not any((r['series_id'] == series_id and r['cycle_date'][:7] == month for r in records)):
            raise ValueError('unknown series/month')
        conn.execute('INSERT INTO wear_monthly_revisions(series_id,month,value,deleted,revision,created_at) VALUES(?,?,?,?,?,?)', (series_id, month, value, int(delete), rev, datetime.now(timezone.utc).isoformat()))
        _audit(conn, rev, 'delete_month' if delete else 'override_month', dict(series_id=series_id, month=month, value=value))
        return {'revision': rev}

def apply_sync(conn, payload, changes, expected_revision):
    """Atomically import immutable evidence and explicit controls at one revision.

    Imported records cannot smuggle local control fields. A repeated import
    digest and identical decisions are a no-op, still guarded by revision CAS.
    """
    if not isinstance(payload, dict) or not isinstance(changes, list):
        raise ValueError('invalid sync payload')
    sources = payload.get('records', [])
    if not isinstance(sources, list):
        raise ValueError('sync records must be a list')
    reserved = {'batch_id', '_month_override', '_month_deleted', 'override_revision'}
    if any(not isinstance(r, dict) or reserved.intersection(r) for r in sources):
        raise ValueError('sync sources contain local control fields')
    sources = validate_records(sources)
    normalized = []
    keys = set()
    for change in changes:
        if not isinstance(change, dict):
            raise ValueError('invalid sync change')
        sid = change.get('series_id')
        month = change.get('month')
        deleted = change.get('delete', False)
        if not isinstance(sid, str) or not sid or not isinstance(month, str) or len(month) != 7:
            raise ValueError('invalid series/month')
        try:
            date.fromisoformat(month + '-01')
        except ValueError as exc:
            raise ValueError('invalid sync month') from exc
        if not isinstance(deleted, bool):
            raise ValueError('delete must be boolean')
        if (sid, month) in keys:
            raise ValueError('duplicate sync month decisions')
        keys.add((sid, month))
        normalized.append(dict(series_id=sid, month=month,
                               value=None if deleted else _number(change.get('value')),
                               delete=deleted, **({'last_updated': change['last_updated']} if change.get('last_updated') else {})))
    normalized.sort(key=lambda c: (c['series_id'], c['month']))
    serialized = _json(dict(payload=payload, changes=normalized))
    digest = str(payload.get('digest') or payload.get('preview_digest') or hashlib.sha256(serialized.encode()).hexdigest())
    with _transaction(conn, expected_revision) as rev:
        old = conn.execute('SELECT payload FROM wear_monthly_syncs WHERE digest=?', (digest,)).fetchone()
        if old:
            if old[0] != serialized:
                raise ValueError('sync digest already applied with different content or decisions')
            conn.execute('UPDATE wear_monthly_state SET revision=revision-1 WHERE id=1')
            return dict(revision=rev-1, duplicate=True)
        combined = snapshot(conn)['records'] + sources
        validate_records(combined)
        if not keys.issubset({(r['series_id'], r['cycle_date'][:7]) for r in combined}):
            raise ValueError('unknown series/month in sync decisions')
        now = datetime.now(timezone.utc).isoformat()
        batch_id = None
        if sources:
            batch = dict(payload, records=sources)
            cursor = conn.execute('INSERT INTO wear_monthly_batches(digest,payload,created_at) VALUES(?,?,?)',
                                  ('sync:' + digest, _json(batch), now))
            batch_id = cursor.lastrowid
        for change in normalized:
            conn.execute('INSERT INTO wear_monthly_revisions(series_id,month,value,deleted,revision,created_at) VALUES(?,?,?,?,?,?)',
                         (change['series_id'], change['month'], change['value'], int(change['delete']), rev, change.get('last_updated', now)))
        conn.execute('INSERT INTO wear_monthly_syncs(digest,payload,revision) VALUES(?,?,?)', (digest, serialized, rev))
        _audit(conn, rev, 'apply_sync', dict(digest=digest, batch_id=batch_id, changes=normalized))
        return dict(revision=rev, duplicate=False, batch_id=batch_id)
