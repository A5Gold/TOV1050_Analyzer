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
from app.core.report_context import TOV640_CLEANED_RAW
from app.core.metadata import MetadataManager
from app.core.wear_job_context import wear_checkpoint, wear_progress
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider
from .tov1050_wear_report import load_report
from .wear_cycle_metadata import (load_line_metadata, build_measurement_resolution_index,
                                  resolve_measurement_tension_length)
from .wear_report_identity import identify_reports
from .wear_tl_scope import include_in_run_checklist, is_isl_siding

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
            # Legacy Catenary metadata represents a continuous OCS run as
            # adjacent 0.1m rows. Treat only that known export precision as
            # contiguous, while retaining real larger coverage gaps.
            if start - cursor > 0.1000001:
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


def _identity(line, branch, track, tl, intervals, section=None, *, mode=MODE):
    intervals = sorted(intervals, key=lambda item: (item["from_m"], item["to_m"], item["closed"]))
    row = dict(line_group=line, branch=branch, track=track, tension_length=tl,
               physical_intervals=intervals, statistics_mode=mode,
               geometry_version="circular-13.2-6.6-120-v1", model_version=VERSION)
    row["series_id"] = _digest(row)
    if section:
        row["section"] = section
    return row


def wear_series_key(row):
    track = str(row['track']).strip().upper()
    track = {'UP': 'UT', 'DOWN': 'DT', 'DN': 'DT'}.get(track, track)
    if row['line_group'] == 'DRL' and row.get('branch') == 'PL':
        track = 'PL'
    return row['line_group'], track, row['tension_length'], row.get('wire_type') or 'unknown'


def canonical_roster(roster, mode=MODE):
    """Resolve one series per logical TL and statistics mode."""
    groups = defaultdict(list)
    for row in roster:
        groups[wear_series_key(row)].append(row)
    canonical = []
    for (line, track, tl, wire_type), rows in sorted(groups.items()):
        first = rows[0]
        if len(rows) == 1:
            if mode is None or first['statistics_mode'] == mode:
                canonical.append(first)
                continue
            identity = _identity(line, first['branch'], first['track'], tl, first['physical_intervals'],
                                 first.get('section'), mode=mode)
            canonical.append({**first, **identity})
            continue
        intervals = {(p['from_m'], p['to_m'], p['closed']): p
                     for row in rows for p in row['physical_intervals']}
        identity = _identity(line, '', track, tl, list(intervals.values()),
                             mode=mode if mode is not None else first['statistics_mode'])
        # Two wire classes can share a TL number and geometry.
        identity['series_id'] = _digest({**identity, 'wire_type': wire_type})
        canonical.append(dict(identity, wire_type=wire_type,
                              metadata_fingerprints=sorted({row['metadata_fingerprint'] for row in rows})))
    return canonical


def _is_mainline(row):
    return (row['branch'] in ('Mainline', 'UT')
            and row.get('section', 'Mainline') == 'Mainline')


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
            # DRL metadata identifies the two physical tracks by branch. Both
            # use the UT report direction, with a dedicated wide sheet for PL.
            tracks = ("UT",) if line == "DRL" else LINE_CATALOG[line]["directions"]
            for track in tracks:
                metadata = provider.context(line, branch["legacy_session"], track)
                groups = defaultdict(list)
                for atom in metadata["atoms"]:
                    for tl in atom["active_tension_lengths"]:
                        groups[tl].append(dict(track=track, from_m=atom["from_m"],
                                               to_m=atom["to_m"], closed=atom["closed"]))
                boundary_track = branch["branch"] if line == "DRL" else track
                boundaries = _boundaries(path, line, branch["branch"], boundary_track)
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


def _intersects_observed_range(interval, observed, *, open_range=False):
    start = max(interval['from_m'], observed['from_m'])
    end = min(interval['to_m'], observed['to_m'])
    return start < end or (start == end and _contains(interval, start)
                           and (not open_range or observed['from_m'] < start < observed['to_m']))


def _observed_coverage(sources_by_scope, roster, present):
    ranges, missing = [], []
    roster_by_scope = defaultdict(list)
    for row in roster:
        if not include_in_run_checklist(row['tension_length']):
            continue
        default_section = 'Mainline' if row['line_group'] == 'DRL' and row['branch'] == 'UT' else row['branch']
        scope = row['branch'], row['track'], (row.get('section') or default_section).upper()
        roster_by_scope[scope].append(row)
    for (branch, track, section), files in sorted(sources_by_scope.items()):
        sources = sorted(files, key=lambda file: (file['from_m'], file['to_m'], file['filename']))
        rows = roster_by_scope[branch, track, section]
        section = sources[0]['section']
        ranges.append(dict(branch=branch, track=track, section=section, from_m=sources[0]['from_m'],
                           to_m=max(file['to_m'] for file in sources), source_count=len(sources),
                           sources=[{key: file[key] for key in ('filename', 'first_m', 'last_m', 'from_m', 'to_m')}
                                    for file in sources],
                           gaps=[]))
        observed = ranges[-1]
        cursor = observed['from_m']
        for file in sources:
            if file['from_m'] > cursor:
                gap = dict(from_m=cursor, to_m=file['from_m'])
                gap['tension_lengths'] = sorted({row['tension_length'] for row in rows
                    if any(_intersects_observed_range(interval, gap, open_range=True)
                           for interval in row['physical_intervals'])})
                observed['gaps'].append(gap)
            cursor = max(cursor, file['to_m'])
        missing.extend(row for row in rows if row['series_id'] not in present
                       and any(_intersects_observed_range(interval, file)
                               for file in sources for interval in row['physical_intervals']))
    return ranges, missing


def _legacy_tl_points(source, frame, index, lmc_boundaries=None, *, include_section=False):
    """Retain ChartData TL/section evidence through the legacy primary resolver."""
    groups, errors = defaultdict(list), []
    for row in frame.itertuples(index=False):
        if row.source_row_number % 4096 == 0:
            wear_checkpoint()
        position, wear = row.Chainage, row.wear_min
        if not (math.isfinite(position) and math.isfinite(wear)):
            continue
        section, hint = row.legacy_scope
        section = section or source.get("section") or None
        outside_lmc = lmc_boundaries is not None and not any(
            start <= position <= end for start, end, _ in lmc_boundaries
        )
        if outside_lmc:
            section, hint = "Mainline", None
        elif lmc_boundaries is not None:
            section = "LMC"
        try:
            resolved = resolve_measurement_tension_length(source["line"], source["track"], position,
                index, hint or None, section=section, include_section=include_section)
            if include_section:
                tl, resolved_section = resolved
                key = resolved_section, tl, outside_lmc
            else:
                tl = resolved
                key = (section, tl, outside_lmc) if lmc_boundaries is not None else tl
            groups[key].append((position, wear))
        except ValueError as exc:
            errors.append(dict(filename=source["filename"], source_row=row.source_row_number,
                code="legacy_tl_resolution", message=str(exc)))
    return {tl: exact_min(points) for tl, points in groups.items()}, errors


def build_batch(files: list[UploadFile], line_group: str, cycle_date: str | None) -> dict:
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
    cycle_date_source = 'manual' if str(cycle_date or '').strip() else 'latest_measurement'
    sources, cycle_date = identify_reports(files, line_group, cycle_date, monthly=True)
    base_roster = load_roster(line_group)
    modes = {TOV640_CLEANED_RAW if source["declared_chart_data_mode"] == TOV640_CLEANED_RAW else MODE
             for source in sources}
    measurement_roster = [row for row in base_roster
                          if not is_isl_siding(row['line_group'], row['tension_length'])]
    # A point atom can close an interval, but cannot define a standalone Wear TL.
    point_only = [row for row in measurement_roster if not any(
        interval['from_m'] < interval['to_m'] for interval in row['physical_intervals'])]
    point_only_ids = {row['series_id'] for row in point_only}
    eligible_roster = [row for row in measurement_roster if row['series_id'] not in point_only_ids]
    roster = [row for mode in sorted(modes) for row in canonical_roster(eligible_roster, mode)]
    mainline_intervals = defaultdict(list)
    for row in measurement_roster:
        if _is_mainline(row):
            mainline_intervals[wear_series_key(row)].extend(row['physical_intervals'])
    values, lineage = defaultdict(list), defaultdict(set)
    measured_sections = defaultdict(set)
    present = set()
    diagnostics = []
    legacy_index = None
    lmc_boundaries_by_track = {}
    observed_by_scope = defaultdict(list)
    if LINE_CATALOG[normalize_line(line_group)]["source_system"] == "TOV640":
        legacy_index = build_measurement_resolution_index(line_group,
            load_line_metadata(MetadataManager(config_path=get_config_dir() / f"{line_group} metadata.xlsx"), line_group))
    for file_index, (upload, source) in enumerate(zip(files, sources)):
        wear_progress("parsing_reports", file_index, len(files), "files")
        upload.file.seek(0)
        source["sha256"] = hashlib.sha256(upload.file.read()).hexdigest()
        upload.file.seek(0)
        context = normalize_context(source["line"], source["branch"], source["track"] or source["direction"])
        try:
            frame, evidence = load_report(upload.file, source["filename"], context,
                include_legacy_scope=legacy_index is not None, monthly=True)
        finally:
            upload.file.seek(0)
        source.update(evidence)
        source["input_rows"] = len(frame)
        points = exact_min(frame[["Chainage", "wear_min"]].itertuples(index=False, name=None))
        coordinates = [position for position, _ in points]
        legacy_points = None
        lmc_boundaries = None
        if legacy_index is not None:
            wear_progress("resolving_tension_lengths", file_index, len(files), "files")
            if source["line"] == "EAL" and context.branch == "LMC":
                track = context.wire_track
                if track not in lmc_boundaries_by_track:
                    boundaries = _boundaries(get_config_dir() / "EAL metadata.xlsx", "EAL", "LMC", track)
                    if not boundaries:
                        raise ValueError(f"EAL LMC {track}: no reviewed branch boundary")
                    lmc_boundaries_by_track[track] = boundaries
                lmc_boundaries = lmc_boundaries_by_track[track]
            legacy_points, errors = _legacy_tl_points(source, frame, legacy_index, lmc_boundaries,
                                                     include_section=True)
            diagnostics.extend(errors)
        source["valid_unique_chainages"] = len(points)
        source["invalid_rows"] = int((~frame[["Chainage", "wear_min"]].apply(lambda col: col.map(math.isfinite)).all(axis=1)).sum())
        if source["declared_chart_data_mode"] == "unspecified_legacy":
            diagnostics.append(dict(filename=source["filename"], code="unverified_legacy_mode",
                                    message="報表未宣告 ChartData 統計模式，無法驗證"))
        source_mode = TOV640_CLEANED_RAW if source["declared_chart_data_mode"] == TOV640_CLEANED_RAW else MODE
        # DRL's PL workbook uses the same directional coordinates as its UT
        # sheet. The report's DT indicates traversal, while PL identifies the track.
        roster_track = 'UT' if context.line == 'DRL' else context.wire_track
        for observed in source['observed_sections']:
            section = observed['section']
            scope = context.branch, roster_track, section.upper()
            observed_by_scope[scope].append(dict(observed, filename=source['filename']))
        for row in measurement_roster:
            if row["track"] != roster_track:
                continue
            if legacy_points is None and row["branch"] != context.branch:
                continue
            if legacy_points is None and row.get("section") and source.get("section") and row["section"].upper() != source["section"].upper():
                continue
            identity = wear_series_key(row)
            key = row.get('section'), row['tension_length']
            transferred = legacy_points.get((*key, True), []) if lmc_boundaries is not None else []
            selected = legacy_points.get((*key, False), []) if legacy_points is not None else points
            selected_coordinates = [position for position, _ in selected] if legacy_points is not None else coordinates
            # The junction resolver already matched transferred points against
            # the official Mainline source row. Keep its primary TL assignment.
            matched = _interval_points(selected, selected_coordinates, row["physical_intervals"]) + transferred
            if matched:
                present.add(row['series_id'])
                if row['series_id'] in point_only_ids:
                    continue
                if not _is_mainline(row):
                    # The matching primary intervals can be discontinuous or open at endpoints.
                    matched_coordinates = [p for p, _ in matched]
                    excluded = {position for position, _ in
                                _interval_points(matched, matched_coordinates, mainline_intervals[identity])}
                    matched = [point for point in matched if point[0] not in excluded]
                if matched:
                    group = source_mode, identity
                    values[group].extend(matched)
                    lineage[group].add(source["sha256"])
                    section = row.get('section') or source.get('section')
                    if section:
                        measured_sections[group].add(section)
    wear_progress("aggregating", len(files), len(files), "files")
    records = []
    for row in roster:
        group = row['statistics_mode'], wear_series_key(row)
        points = exact_min(values[group])
        if not points:
            continue
        record = {**row, "cycle_date": cycle_date,
                  "avg_wear_min": math.fsum(wear for _, wear in points) / len(points),
                  "sample_count": len(points), "source_lineage": sorted(lineage[group]),
                  "measured_sections": sorted(measured_sections[group]),
                  "observed_from_m": points[0][0], "observed_to_m": points[-1][0],
                  "coverage_status": "observed_points_only"}
        records.append(record)
        if row["wire_type"] == "unknown":
            diagnostics.append(dict(series_id=row["series_id"], code="metadata_classification_unknown",
                                    message="Metadata 需檢查：完整 TL 未有 OCS／ORCR 分類依據"))
    # Coverage concerns physical TLs, independent of the report's statistics mode.
    observed_ranges, missing = _observed_coverage(observed_by_scope, eligible_roster, present)
    _, observed_point_only = _observed_coverage(observed_by_scope, point_only, set())
    excluded_ids = {row['series_id'] for row in observed_point_only} | (point_only_ids & present)
    for row in point_only:
        if row['series_id'] not in excluded_ids:
            continue
        position = row['physical_intervals'][0]['from_m']
        diagnostics.append(dict(series_id=row['series_id'], tension_length=row['tension_length'],
                                code='point_only_metadata',
                                message=f"{row['line_group']} {row['track']} TL {row['tension_length']}: "
                                        f"Metadata only defines point {position:g} m. Excluded from Wear; verify TL boundaries."))
    payload = dict(line_group=line_group, cycle_date=cycle_date, cycle_month=cycle_date[:7],
                   cycle_date_source=cycle_date_source, observed_ranges=observed_ranges, records=records, sources=sources,
                   roster=roster, missing_inside={"status": "inferred_from_observed_chainage", "records": missing},
                   missing_line=missing,
                   metadata_fingerprints=sorted({row["metadata_fingerprint"] for row in base_roster}),
                   statistics_mode=next(iter(modes)) if len(modes) == 1 else "mixed",
                   algorithm_version=VERSION, diagnostics=diagnostics,
                   can_save=bool(records) and not any(item.get("code") in {
                       "legacy_tl_resolution", "unverified_legacy_mode"} for item in diagnostics))
    payload["preview_digest"] = _digest(payload)
    return payload
