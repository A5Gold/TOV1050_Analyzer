"""Separate, atomic storage for context-qualified TOV1050 raw wear cycles.

Legacy EAL/TML records have different identity and resolution rules. These
cycles retain their complete preview/provenance rather than sharing those keys.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone


class Tov1050WearConflict(ValueError):
    pass


def _exists(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tov1050_wear_cycles'").fetchone() is not None


def data_version(conn: sqlite3.Connection) -> int:
    if not _exists(conn):
        return 0
    return int(conn.execute("SELECT COALESCE(MAX(id), 0) FROM tov1050_wear_cycles").fetchone()[0])


def list_cycles(conn: sqlite3.Connection, line: str | None = None) -> dict:
    version = data_version(conn)
    if not _exists(conn):
        return {"data_version": version, "cycles": []}
    cycles = []
    for row in conn.execute("SELECT id, created_at, payload FROM tov1050_wear_cycles ORDER BY id DESC"):
        payload = json.loads(row[2])
        if line and not any(r["line"] == line for r in payload["records"]):
            continue
        cycles.append({**payload, "id": row[0], "created_at": row[1]})
    return {"data_version": version, "cycles": cycles}


def save_cycle(conn: sqlite3.Connection, preview: dict, expected_version: int) -> dict:
    if not preview.get("can_save") or not preview.get("records"):
        raise ValueError("No accepted TL samples to save")
    conn.execute("BEGIN IMMEDIATE")
    try:
        if data_version(conn) != expected_version:
            raise Tov1050WearConflict("Wear records changed; preview again before saving")
        conn.execute("""CREATE TABLE IF NOT EXISTS tov1050_wear_cycles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cycle_date TEXT NOT NULL,
            preview_digest TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            payload TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS tov1050_wear_cycle_keys (
            cycle_date TEXT NOT NULL, line TEXT NOT NULL, branch TEXT NOT NULL,
            track TEXT NOT NULL, tension_length TEXT NOT NULL, cycle_id INTEGER NOT NULL,
            PRIMARY KEY(cycle_date,line,branch,track,tension_length),
            FOREIGN KEY(cycle_id) REFERENCES tov1050_wear_cycles(id))""")
        now = datetime.now(timezone.utc).isoformat()
        cursor = conn.execute(
            "INSERT INTO tov1050_wear_cycles(cycle_date,preview_digest,created_at,payload) VALUES(?,?,?,?)",
            (preview["cycle_date"], preview["preview_digest"], now,
             json.dumps(preview, ensure_ascii=False, allow_nan=False)),
        )
        cycle_id = cursor.lastrowid
        conn.executemany(
            "INSERT INTO tov1050_wear_cycle_keys VALUES(?,?,?,?,?,?)",
            [(preview["cycle_date"], r["line"], r["branch"], r["track"], r["tension_length"], cycle_id)
             for r in preview["records"]],
        )
        conn.commit()
        return {"id": cycle_id, "data_version": data_version(conn)}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise Tov1050WearConflict("This cycle date/context/TL already exists. Review saved records; append/replace is not supported here. Upload all tasks for a shared TL together before its first save; do not change the cycle date to bypass this check.") from exc
    except Exception:
        conn.rollback()
        raise
