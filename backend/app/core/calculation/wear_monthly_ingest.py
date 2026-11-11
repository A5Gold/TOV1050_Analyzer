"""Read-only monthly report adapter; exact coordinates never use a grid."""
from __future__ import annotations

from collections import defaultdict
from bisect import bisect_left, bisect_right
from copy import deepcopy
from functools import lru_cache
import hashlib
import json
import math

from fastapi import HTTPException, UploadFile
from openpyxl import load_workbook

from app.core.config import get_config_dir
from app.core.line_registry import LINE_CATALOG, normalize_context, normalize_line
from app.core.metadata import MetadataManager
from app.core.report_context import load_report_preflight, sheet_records
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider
from .tov1050_wear_report import load_report
from .wear_cycle_metadata import (load_line_metadata, build_measurement_resolution_index,
                                  resolve_measurement_tension_length)
from .wear_report_identity import identify_reports

MODE = "report_chainage_median"
VERSION = "monthly-exact-chainage-v1"


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                     allow_nan=False, separators=(",", ":")).encode()).hexdigest()


def exact_min(points):
    """One finite thickness per exact numeric coordinate, with no rounding."""
    values = {}
    for position, wear in points:
        try:
            position, wear = float(position), float(wear)
        except (ValueError, TypeError, OverflowError):
            continue
        if math.isfinite(position) and math.isfinite(wear):
            values[position] = min(values.get(position, wear), wear)
    return sorted(values.items())


def classify_intervals(intervals, boundaries):
    """ORCR takes priority; OCS requires complete positive-length coverage."""
    for interval in intervals:
        a, b = interval["from_m"], interval["to_m"]
        if any(kind == "ORCR" and min(b, end) > max(a, start)
               for start, end, kind in boundaries):
            return "ORCR"
    for interval in intervals:
        a, b = interval["from_m"], interval["to_m"]
        if a == b:
            # Wide atomization retains closed boundary points separately.
            # They are classifiable from an OCS range containing that point.
            if not any(kind == "OCS" and start <= a <= end for start, end, kind in boundaries):
                return "unknown"
            continue
        cursor = a
        for start, end, kind in sorted(boundaries):
            if kind != "OCS" or end < cursor:
                continue
            if start > cursor:
                break
            cursor = max(cursor, end)
        if cursor < b:
            return "unknown"
    return "OCS" if intervals else "unknown"


def _boundaries(path, line, branch, track):
    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        sheet = workbook["Exception Boundarys"]
        rows = sheet.iter_rows(values_only=True)
        headers = next(rows)
        prefix = "UP" if track in {"UT", "UP"} else "DN"
        if f"{track} Track FromM" in headers:
            prefix = track
        result = []
        for values in rows:
            row = dict(zip(headers, values))
            label = str(row.get("Line") or "").upper()
            expected = path.name.removesuffix(" metadata.xlsx").upper()
            if label not in {line, expected}:
                continue
            if line == "EAL" and (str(row.get("Class")).upper() == "LMC") != (branch == "LMC"):
                continue
            try:
                a, b = float(row[f"{prefix} Track FromM"]), float(row[f"{prefix} Track ToM"])
            except (ValueError, TypeError, KeyError):
                raise ValueError(f"{path.name}: invalid Exception Boundarys {prefix} interval")
            if not math.isfinite(a) or not math.isfinite(b):
                raise ValueError(f"{path.name}: nonfinite Exception Boundarys interval")
            result.append((min(a, b), max(a, b), str(row.get("C/R") or "").strip().upper()))
        return result
    finally:
        workbook.close()


def _identity(line, branch, track, tl, intervals, section=None):
    intervals = sorted(intervals, key=lambda item: (item["from_m"], item["to_m"], item["closed"]))
    row = dict(line_group=line, branch=branch, track=track, tension_length=tl,
               physical_intervals=intervals, statistics_mode=MODE,
               geometry_version="circular-13.2-6.6-120-v1", model_version=VERSION)
    row["series_id"] = _digest(row)
    if section:
        row["section"] = section
    return row


def load_roster(line_group: str) -> list[dict]:
    """Cache parsed workbooks only while every source's full SHA-256 matches."""
    if str(line_group).upper() == "SIL":
        raise ValueError("SIL Metadata 尚未就緒")
    line = normalize_line(line_group)
    paths = sorted({get_config_dir() / branch["metadata_file"]
                    for branch in LINE_CATALOG[line]["branches"]})
    fingerprints = tuple((str(path.resolve()), hashlib.sha256(path.read_bytes()).hexdigest()) for path in paths)
    return deepcopy(_cached_roster(line, fingerprints))


@lru_cache(maxsize=32)
def _cached_roster(line, fingerprints):
    return _load_roster(line)


def _load_roster(line_group: str) -> list[dict]:
    if str(line_group).upper() == "SIL":
        raise ValueError("SIL Metadata 尚未就緒")
    line = normalize_line(line_group)
    roster = []
    if LINE_CATALOG[line]["source_system"] == "TOV640":
        path = get_config_dir() / f"{line} metadata.xlsx"
        fingerprint = hashlib.sha256(path.read_bytes()).hexdigest()
        boundary_cache = {}
        groups = defaultdict(list)
        for item in load_line_metadata(MetadataManager(config_path=path), line):
            groups[("LMC" if item.section == "LMC" else "Mainline", item.track,
                    item.section, item.tension_length)].append(dict(track=item.track,
                        from_m=float(item.from_m), to_m=float(item.to_m), closed="both"))
        for (branch, track, section, tl), intervals in sorted(groups.items()):
            row = _identity(line, branch, track, tl, intervals, section)
            if (branch, track) not in boundary_cache:
                boundary_cache[branch, track] = _boundaries(path, line, branch, track)
            row["wire_type"] = classify_intervals(intervals, boundary_cache[branch, track])
            row["metadata_fingerprint"] = fingerprint
            roster.append(row)
        if hashlib.sha256(path.read_bytes()).hexdigest() != fingerprint:
            raise ValueError("Metadata source changed during analysis; import again")
    else:
        for branch in LINE_CATALOG[line]["branches"]:
            path = get_config_dir() / branch["metadata_file"]
            manager = TOV1050MetadataManager(config_path=path)
            provider = WideExcelEnrichmentProvider.detect(manager)
            if provider is None:
                raise ValueError(f"{path.name}: authoritative wide TL metadata unavailable")
            for track in LINE_CATALOG[line]["directions"]:
                metadata = provider.context(line, branch["legacy_session"], track)
                groups = defaultdict(list)
                for atom in metadata["atoms"]:
                    for tl in atom["active_tension_lengths"]:
                        groups[tl].append(dict(track=track, from_m=atom["from_m"],
                                               to_m=atom["to_m"], closed=atom["closed"]))
                boundaries = _boundaries(path, line, branch["branch"], track)
                for tl, intervals in sorted(groups.items()):
                    row = _identity(line, branch["branch"], track, tl, intervals)
                    row.update(wire_type=classify_intervals(intervals, boundaries),
                               metadata_fingerprint=provider.digest)
                    roster.append(row)
            provider.verify_sources()
    return sorted(roster, key=lambda row: row["series_id"])


def catalog_readiness():
    result = []
    for line in [*LINE_CATALOG, "SIL"]:
        try:
            roster = load_roster(line)
            result.append(dict(line_group=line, ready=bool(roster), roster_count=len(roster), reason=None))
        except (ValueError, OSError, KeyError) as exc:
            result.append(dict(line_group=line, ready=False, roster_count=0, reason=str(exc)))
    return result


def _contains(interval, position):
    return ((position > interval["from_m"] or position == interval["from_m"] and interval["closed"] in {"both", "left"})
            and (position < interval["to_m"] or position == interval["to_m"] and interval["closed"] in {"both", "right"}))


def _interval_points(points, coordinates, intervals):
    selected = {}
    for interval in intervals:
        lower = bisect_left if interval["closed"] in {"both", "left"} else bisect_right
        upper = bisect_right if interval["closed"] in {"both", "right"} else bisect_left
        for position, wear in points[lower(coordinates, interval["from_m"]):upper(coordinates, interval["to_m"])]:
            selected[position] = wear
    return sorted(selected.items())


def _legacy_tl_points(upload, source, frame, index):
    """Retain ChartData TL/section evidence through the legacy primary resolver."""
    measurements = {int(row.source_row_number): (row.Chainage, row.wear_min)
                    for row in frame.itertuples(index=False)
                    if math.isfinite(row.Chainage) and math.isfinite(row.wear_min)}
    upload.file.seek(0)
    workbook = load_report_preflight(upload.file, sheet_names={"ChartData"})
    groups, errors = defaultdict(list), []
    try:
        for row_number, raw in enumerate(sheet_records(workbook["ChartData"]), 2):
            if row_number not in measurements:
                continue
            row = {str(key).strip().lower().replace(" ", "_"): value for key, value in raw.items()}
            position, wear = measurements[row_number]
            section = row.get("section") or source.get("section") or None
            try:
                tl = resolve_measurement_tension_length(source["line"], source["track"], position,
                    index, row.get("tension_length") or None, section=section)
                groups[tl].append((position, wear))
            except ValueError as exc:
                errors.append(dict(filename=source["filename"], source_row=row_number,
                    code="legacy_tl_resolution", message=str(exc)))
    finally:
        workbook.close()
        upload.file.seek(0)
    return {tl: exact_min(points) for tl, points in groups.items()}, errors


def build_batch(files: list[UploadFile], line_group: str, cycle_date: str) -> dict:
    from app.api.endpoints.calculation import MAX_WEAR_UPLOAD_FILES, MAX_WEAR_FILE_BYTES, MAX_WEAR_TOTAL_BYTES
    if not files:
        raise HTTPException(422, "至少上傳一份 Exception Report")
    if len(files) > MAX_WEAR_UPLOAD_FILES:
        raise HTTPException(413, "Too many wear upload files")
    total = 0
    for upload in files:
        upload.file.seek(0, 2)
        size = upload.file.tell()
        upload.file.seek(0)
        total += size
        if size > MAX_WEAR_FILE_BYTES or total > MAX_WEAR_TOTAL_BYTES:
            raise HTTPException(413, "Wear uploads exceed size limit")
    roster = load_roster(line_group)
    sources, cycle_date = identify_reports(files, line_group, cycle_date)
    values, lineage = defaultdict(list), defaultdict(set)
    diagnostics = []
    legacy_index = None
    if LINE_CATALOG[normalize_line(line_group)]["source_system"] == "TOV640":
        legacy_index = build_measurement_resolution_index(line_group,
            load_line_metadata(MetadataManager(config_path=get_config_dir() / f"{line_group} metadata.xlsx"), line_group))
    for upload, source in zip(files, sources):
        upload.file.seek(0)
        source["sha256"] = hashlib.sha256(upload.file.read()).hexdigest()
        upload.file.seek(0)
        context = normalize_context(source["line"], source["branch"], source["track"] or source["direction"])
        try:
            frame, evidence = load_report(upload.file, source["filename"], context)
        finally:
            upload.file.seek(0)
        source.update(evidence)
        source["input_rows"] = len(frame)
        points = exact_min(frame[["Chainage", "wear_min"]].itertuples(index=False, name=None))
        coordinates = [position for position, _ in points]
        legacy_points = None
        if legacy_index is not None:
            legacy_points, errors = _legacy_tl_points(upload, source, frame, legacy_index)
            diagnostics.extend(errors)
        source["valid_unique_chainages"] = len(points)
        source["invalid_rows"] = int((~frame[["Chainage", "wear_min"]].apply(lambda col: col.map(math.isfinite)).all(axis=1)).sum())
        source["declared_range_status"] = "unknown"
        if source["declared_chart_data_mode"] == "unspecified_legacy":
            diagnostics.append(dict(filename=source["filename"], code="unverified_legacy_mode",
                                    message="報表未宣告 ChartData 統計模式，無法驗證"))
        for row in roster:
            if row["branch"] != context.branch or row["track"] != context.wire_track:
                continue
            if legacy_points is None and row.get("section") and source.get("section") and row["section"].upper() != source["section"].upper():
                continue
            selected = legacy_points.get(row["tension_length"], []) if legacy_points is not None else points
            selected_coordinates = [position for position, _ in selected] if legacy_points is not None else coordinates
            matched = _interval_points(selected, selected_coordinates, row["physical_intervals"])
            if matched:
                values[row["series_id"]].extend(matched)
                lineage[row["series_id"]].add(source["sha256"])
    records = []
    for row in roster:
        points = exact_min(values[row["series_id"]])
        if not points:
            continue
        record = {**row, "cycle_date": cycle_date,
                  "avg_wear_min": math.fsum(wear for _, wear in points) / len(points),
                  "sample_count": len(points), "source_lineage": sorted(lineage[row["series_id"]]),
                  "observed_from_m": points[0][0], "observed_to_m": points[-1][0],
                  "coverage_status": "observed_points_only"}
        records.append(record)
        if row["wire_type"] == "unknown":
            diagnostics.append(dict(series_id=row["series_id"], code="metadata_classification_unknown",
                                    message="Metadata 需檢查：完整 TL 未有 OCS／ORCR 分類依據"))
    present = {row["series_id"] for row in records}
    payload = dict(line_group=line_group, cycle_date=cycle_date, records=records, sources=sources,
                   roster=roster, missing_inside={"status": "unknown", "records": [],
                    "reason": "報表沒有可驗證的宣告路段界限，不能以 observed 首末點推算完整覆蓋"},
                   missing_line=[row for row in roster if row["series_id"] not in present],
                   metadata_fingerprints=sorted({row["metadata_fingerprint"] for row in roster}),
                   statistics_mode=MODE, algorithm_version=VERSION, diagnostics=diagnostics,
                   can_save=bool(records) and not diagnostics)
    payload["preview_digest"] = _digest(payload)
    return payload
