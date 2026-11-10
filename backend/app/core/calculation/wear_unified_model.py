"""Read-only bridge between the two persisted wire-wear namespaces.

The bridge never rewrites historical provenance. Namespace versions remain
independent, and a series includes its physical and statistical identity.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from hashlib import sha256
from io import BytesIO
import json
from statistics import stdev

from app.core.line_registry import LINE_CATALOG, normalize_line


GEOMETRY = {"original_thickness_mm": 13.2, "radius_mm": 6.6, "area_mm2": 120.0}


def _canonical(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)


def _intervals(record: dict) -> list[dict]:
    intervals = record.get("physical_intervals") or record.get("intervals") or []
    if not intervals:
        intervals = [{"track": record.get("track"), "from_m": record.get("from_m"), "to_m": record.get("to_m")}]
    result = []
    for item in intervals:
        entry = {"track": item.get("track", record.get("track")),
                 "from_m": float(item["from_m"]) if item.get("from_m") is not None else None,
                 "to_m": float(item["to_m"]) if item.get("to_m") is not None else None}
        if "closed" in item:
            entry["closed"] = item["closed"]
        result.append(entry)
    return sorted(result, key=_canonical)


def series_identity(record: dict) -> str:
    """Exclude dates/source hashes, include the TL's physical/statistical scope."""
    line = str(record.get("line_group") or record.get("line") or "").upper()
    legacy = line in {"EAL", "TML"}
    identity = {
        "line": line,
        "line_class": record.get("line_class") or line,
        "branch": record.get("branch") or (record.get("line_class") if legacy else ""),
        # Legacy canonical TLs can span tracks; their interval set is authoritative.
        "track": "physical_tl" if legacy else record.get("track"),
        "tl": record.get("tension_length"),
        "mode": record.get("statistics_mode") or "legacy_unknown",
        "algorithm": record.get("algorithm_version") or "legacy_unknown",
        "geometry": record.get("geometry") or GEOMETRY,
        "geometry_mode": record.get("geometry_mode") or "legacy_bounds",
        "intervals": _intervals(record),
    }
    return "wear-" + sha256(_canonical(identity).encode()).hexdigest()[:32]


def adapt_tov1050_record(record: dict, payload: dict, cycle_id=None) -> dict:
    sources = [source for source in payload.get("sources", [])
               if (source.get("line"), source.get("branch"), source.get("track"))
               == (record.get("line"), record.get("branch"), record.get("track"))]
    provenances = [source.get("provenance", {}) for source in sources]
    geometries = [p["geometry"] for p in provenances if p.get("geometry")]
    geometry = geometries[0] if geometries else payload.get("geometry", GEOMETRY)
    dates = sorted({str(value) for value in record.get("acquisition_dates", []) if value}
                   | {str(source[key]) for source in sources
                      for key in ("acquisition_date", "acquisition_date_from", "acquisition_date_to") if source.get(key)})
    row = {
        **record, "line_group": record["line"], "line_class": record["line"],
        "cycle_date": payload["cycle_date"], "namespace": "tov1050",
        "source_id": cycle_id, "cycle_id": cycle_id,
        "statistics_mode": payload.get("statistics_mode", "unknown"),
        "algorithm_version": payload.get("algorithm_version", "unknown"),
        "geometry": geometry,
        "geometry_mode": record.get("geometry_mode", "authoritative_intervals" if record.get("physical_intervals") else "legacy_bounds"),
        "measurement_sd": record.get("sd"), "has_data_conflict": False,
        "conflict_ids": [], "accepted_conflict_ids": [], "is_conflicted": False,
        "source_lineage": [source.get("sha256") for source in sources],
        "source_file_names": [source.get("filename") for source in sources],
        "metadata_fingerprints": sorted({p["metadata_sha256"] for p in provenances if p.get("metadata_sha256")}),
        "acquisition_date_from": dates[0] if dates else None,
        "acquisition_date_to": dates[-1] if dates else None,
        "updated_at": payload.get("created_at"), "editable": False,
    }
    row["physical_intervals"] = _intervals(row)
    row["intervals"] = row["physical_intervals"]
    row["interval_count"] = len(row["physical_intervals"])
    row["series_id"] = series_identity(row)
    row["matrix_key"] = row["series_id"]
    row["record_id"] = f"tov1050:{cycle_id}:{row['series_id']}"
    return row


def adapt_legacy_record(record: dict) -> dict:
    row = {**record, "namespace": "tov640", "source_id": record.get("record_id"),
           "editable": True,
           "statistics_mode": record.get("statistics_mode") or (
               "legacy_manual" if record.get("source_type") == "manual" else "legacy_unknown"),
           "algorithm_version": record.get("algorithm_version") or "legacy_unknown",
           "geometry": record.get("geometry") or GEOMETRY,
           "geometry_mode": "legacy_physical_intervals",
           "branch": record.get("line_class") or record["line_group"]}
    row["physical_intervals"] = _intervals(row)
    row["series_id"] = series_identity(row)
    row["matrix_key"] = row["tension_length"]
    return row


def data_versions(conn) -> dict:
    from .wear_cycle_repository import current_data_version
    from .tov1050_wear_repository import data_version
    return {"tov640": current_data_version(conn), "tov1050": data_version(conn)}


def version_fields(conn) -> dict:
    versions = data_versions(conn)
    return {"data_versions": versions,
            "unified_data_version": ";".join(f"{key}:{value}" for key, value in versions.items())}


def list_unified_records(conn, *, legacy_records=None, line_group=None, line_class=None,
                         cycle_date=None, cycle_id=None, date_from=None, date_to=None,
                         tension_length_query="", selected_tension_length=None) -> list[dict]:
    from .wear_cycle_repository import list_committed_records
    from .tov1050_wear_repository import list_cycles
    line = normalize_line(line_group) if line_group else None
    if legacy_records is None:
        legacy_records = list_committed_records(conn)
    legacy_records = [dict(row) for row in legacy_records]
    acquisition = {row[0]: (row[1], row[2]) for row in conn.execute(
        "SELECT cycle_id, acquisition_date_from, acquisition_date_to FROM wire_wear_cycles")}
    for row in legacy_records:
        dates = acquisition.get(row.get("cycle_id"), (None, None))
        row.update(acquisition_date_from=dates[0], acquisition_date_to=dates[1])
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wire_wear_record_provenance'").fetchone():
        proof = {row[0]: (row[1], row[2]) for row in conn.execute(
            "SELECT record_id,statistics_mode,algorithm_version FROM wire_wear_record_provenance")}
        for row in legacy_records:
            if row.get("record_id") in proof:
                mode, algorithm = proof[row["record_id"]]
                edited = row.get("updated_at") != row.get("created_at")
                row.update(statistics_mode=f"manual_override:{mode}" if edited else mode,
                           algorithm_version=algorithm)
    rows = [adapt_legacy_record(row) for row in legacy_records]
    for payload in list_cycles(conn)["cycles"]:
        rows.extend(adapt_tov1050_record(record, payload, payload["id"]) for record in payload["records"])
    selected = str(selected_tension_length or "").strip()
    query = str(tension_length_query or "").strip().casefold()
    start = date.fromisoformat(str(date_from)).isoformat() if date_from else None
    end = date.fromisoformat(str(date_to)).isoformat() if date_to else None
    day = date.fromisoformat(str(cycle_date)).isoformat() if cycle_date else None
    if start and end and start > end:
        raise ValueError("date_from must not be after date_to")
    result = []
    for row in rows:
        if line and row["line_group"] != line:
            continue
        if line_class and str(line_class).upper() != "ALL":
            scope = str(line_class).upper()
            if scope not in {str(row.get("line_class", "")).upper(), str(row.get("branch", "")).upper()}:
                continue
        if cycle_id is not None and (row["namespace"] != "tov1050" or row["cycle_id"] != cycle_id):
            continue
        if day and row["cycle_date"] != day:
            continue
        if start and row["cycle_date"] < start or end and row["cycle_date"] > end:
            continue
        if selected and selected not in {row["tension_length"], row["series_id"]}:
            continue
        if not selected and query and query not in str(row["tension_length"]).casefold():
            continue
        result.append(row)
    return sorted(result, key=lambda row: (row["cycle_date"], row["line_group"], float(row["from_m"]), row["series_id"]))


def build_unified_workbench(conn, line_group, tension_length_query="", date_from=None, date_to=None,
                            line_class=None, selected_tension_length=None, summary_only=False) -> dict:
    from .wear_cycle_analytics import _trend_row
    line = normalize_line(line_group)
    filters = dict(line_group=line, line_class=line_class, tension_length_query=tension_length_query,
                   selected_tension_length=selected_tension_length)
    history = list_unified_records(conn, **filters)
    records = list_unified_records(conn, **filters, date_from=date_from, date_to=date_to)
    histories = defaultdict(list)
    for row in history:
        histories[row["series_id"]].append(row)
    groups = defaultdict(list)
    for row in records:
        groups[row["series_id"]].append(row)
    identities_per_tl = defaultdict(set)
    for row in records:
        identities_per_tl[row["tension_length"]].add(row["series_id"])
    for row in records:
        row["matrix_key"] = row["tension_length"] if row["namespace"] == "tov640" and len(identities_per_tl[row["tension_length"]]) == 1 else row["series_id"]
    columns, summary = [], []
    for identity, values in sorted(groups.items(), key=lambda pair: (float(pair[1][0]["from_m"]), pair[0])):
        latest = max(values, key=lambda row: row["cycle_date"])
        sd_values = [float(row["avg_wear_min"]) for row in histories[identity]]
        historical_sd = stdev(sd_values) if len(sd_values) > 1 else None
        for row in values:
            row["historical_sd"] = historical_sd
        context = {key: latest.get(key) for key in ("line_group", "line_class", "tension_length", "track", "branch", "from_m", "to_m",
                   "interval_count", "physical_intervals", "series_id", "matrix_key", "namespace", "editable", "statistics_mode")}
        columns.append(context)
        trend = _trend_row(line, latest["line_class"], latest["tension_length"], histories[identity])
        trend.pop("_trend", None)
        trend.pop("_latest", None)
        # Latest displayed metrics obey the selected date window; fitted history
        # remains all-history, matching the legacy workbench contract.
        trend.update({**context, "latest_cycle_date": latest["cycle_date"],
                      "latest_avg_wear_min": latest["avg_wear_min"],
                      "latest_wear_percentage": latest["wear_percentage"], "historical_sd": historical_sd})
        summary.append(trend)
    by_date = defaultdict(dict)
    for row in records:
        by_date[row["cycle_date"]][row["matrix_key"]] = row["avg_wear_min"]
    versions = version_fields(conn)
    return {"line_group": line, "line_class": line if line_class == "ALL" else line_class or line,
            "data_scope": line_class or "ALL", "columns": columns,
            "matrix_rows": [] if summary_only else [{"cycle_date": day, "values": {c["matrix_key"]: values.get(c["matrix_key"]) for c in columns}}
                                                        for day, values in sorted(by_date.items())],
            "latest_summary": summary, "records": [] if summary_only else records,
            "catalog": columns, "summary_only": summary_only, "selected_tension_length": selected_tension_length,
            "wire_wear_data_version": versions["data_versions"]["tov640" if line in {"EAL", "TML"} else "tov1050"], **versions}


def build_unified_excel(conn, *, line_group=None, line_class=None, cycle_date=None, cycle_id=None,
                        date_from=None, date_to=None, tension_length_query="", selected_tension_length=None) -> bytes:
    """Export exactly the selected records, with context/provenance intact."""
    from openpyxl import Workbook
    rows = list_unified_records(conn, line_group=line_group, line_class=line_class, cycle_date=cycle_date,
        cycle_id=cycle_id, date_from=date_from, date_to=date_to,
        tension_length_query=tension_length_query, selected_tension_length=selected_tension_length)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Wire Wear"
    fields = ["namespace", "source_id", "line_group", "line_class", "branch", "track", "tension_length", "cycle_date",
              "acquisition_date_from", "acquisition_date_to", "from_m", "to_m", "avg_wear_min", "wear_percentage",
              "measurement_sd", "sample_count", "series_id", "statistics_mode", "algorithm_version", "geometry_mode",
              "physical_intervals", "geometry", "metadata_fingerprints", "source_lineage", "source_file_names"]
    sheet.append(fields)
    for row in rows:
        sheet.append([_canonical(row.get(key)) if isinstance(row.get(key), (list, dict)) else row.get(key) for key in fields])
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for column in sheet.columns:
        sheet.column_dimensions[column[0].column_letter].width = min(48, max(14, len(str(column[0].value)) + 2))
    provenance = workbook.create_sheet("Export Info")
    provenance.append(["filter", "value"])
    for key, value in {"line_group": line_group, "line_class": line_class, "cycle_date": cycle_date,
                       "cycle_id": cycle_id, "date_from": date_from, "date_to": date_to,
                       "tension_length_query": tension_length_query, "selected_tension_length": selected_tension_length,
                       "data_versions": data_versions(conn)}.items():
        provenance.append([key, _canonical(value) if isinstance(value, dict) else value])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
