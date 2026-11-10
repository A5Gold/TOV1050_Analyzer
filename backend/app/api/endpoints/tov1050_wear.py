"""TOV1050 report representative wear, with historical full-raw compatibility."""
from __future__ import annotations

from app.core.wear_job_context import wear_publish, wear_progress

import hashlib
import json
import math
from pathlib import Path
import re
import tempfile
import zipfile
from collections import defaultdict
from datetime import date

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, Response
import numpy as np

from app.core.calculation.tov1050_wear import calculate_tov1050_wear
from app.core.calculation.tov1050_wear_report import load_report, merge_report_frames, build_wear_workbook
from app.core.calculation.tov1050_wear_repository import (
    Tov1050WearConflict, data_version, list_cycles, save_cycle,
)
from app.core.calculation.wear_calculator import calculate_wear_percentage
from app.core.config import get_config_dir
from app.core.database import get_database
from app.core.line_registry import LINE_CATALOG, normalize_context, normalize_direction, normalize_line
from app.core.tov1050_contract import metadata_workbook_for
from app.core.tov1050_data_ingestion import TOV1050DataLoader
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_runs import run_presets
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider

router = APIRouter(prefix="/calculation/wear/tov1050")
MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_FILES = 24
ALGORITHM_VERSION = "tov1050-wear-v2"


def _date(value: str) -> str:
    value = str(value).strip()
    if re.fullmatch(r"\d{8}", value):
        value = f"{value[:4]}-{value[4:6]}-{value[6:]}"
    return date.fromisoformat(value).isoformat()


def _context(item: dict, filename: str):
    context = normalize_context(item.get("line"), item.get("branch") or item.get("section"), item.get("track"))
    if LINE_CATALOG[context.line]["source_system"] != "TOV1050":
        raise ValueError("Use the existing TOV640 report workflow for EAL/TML/LMC")
    if not context.branch or not context.direction:
        raise ValueError("Each file requires a line, branch and track")
    task = str(item.get("task_no", "")).strip().upper()
    if not task or len(task) > 80:
        raise ValueError("Each file requires a task_no (up to 80 characters)")
    known = [r for r in run_presets(context.line) if r.task_no == task]
    if known and not any(r.task_no == task for r in run_presets(context.line, context.branch, context.wire_track)):
        raise ValueError(f"Task {task} does not match {context.line}/{context.branch}/{context.wire_track}")
    # Raw colour names are not route identities; a recognized filename is.
    match = re.match(r"^\d{8}_([A-Za-z0-9]+)_(UT|DT)(?:_|\.)", filename, re.I)
    if match:
        if match[1].upper() != context.line or normalize_direction(match[2]) != context.direction:
            raise ValueError(f"Raw filename {filename} conflicts with selected {context.line}/{context.wire_track}")
        suffix = filename[match.end():].split('_', 1)[0].split('.', 1)[0].upper()
        if suffix in {'MAINLINE', 'TKS', 'PL'}:
            named = normalize_context(context.line, suffix, context.wire_track)
            if named.branch != context.branch:
                raise ValueError(f"Raw filename {filename} conflicts with selected branch {context.branch}")
    return context, task


def _combine(parts: list[dict]) -> list[dict]:
    grouped = defaultdict(list)
    for result in parts:
        for record in result["records"]:
            grouped[tuple(record[k] for k in ("line", "branch", "track", "tension_length"))].append(record)
    records = []
    for key in sorted(grouped):
        rows = grouped[key]
        n = sum(r["sample_count"] for r in rows)
        mean = math.fsum(r["mean_remaining_exact"] * r["sample_count"] for r in rows) / n
        m2 = math.fsum(r["m2"] + r["sample_count"] * (r["mean_remaining_exact"] - mean) ** 2 for r in rows)
        first = rows[0]
        records.append({
            **{k: first[k] for k in ("line", "branch", "direction", "track", "tension_length")},
            "from_m": min(r["from_m"] for r in rows), "to_m": max(r["to_m"] for r in rows),
            "observed_from_m": min(r["observed_from_m"] for r in rows),
            "observed_to_m": max(r["observed_to_m"] for r in rows),
            "physical_intervals": [dict(zip(("track", "from_m", "to_m", "closed"), item))
                for item in sorted({(item["track"], item["from_m"], item["to_m"], item["closed"])
                    for row in rows for item in row.get("physical_intervals", [])})],
            "geometry_mode": "authoritative_intervals",
            "sample_count": n, "avg_wear_min": round(mean, 2),
            "mean_remaining_exact": mean, "m2": m2,
            "sd": round(math.sqrt(max(0.0, m2) / (n - 1)), 2) if n > 1 else None,
            "wear_percentage": calculate_wear_percentage(round(mean, 2)),
            "tasks": sorted({r["task_no"] for r in rows}),
            "acquisition_dates": sorted({r["acquisition_date"] for r in rows}),
            "metadata_source_rows": sorted({row for r in rows for row in r["metadata_source_rows"]}),
            "measurement_identity_digests": sorted(r["measurement_identity_digest"] for r in rows),
        })
    return records


def _coverage(entries: list[dict], records: list[dict]) -> list[dict]:
    grouped = defaultdict(list)
    for entry in entries:
        context = entry["context"]
        grouped[(context.line, context.branch, context.wire_track)].append(entry)
    result = []
    for (line, branch, track), group in sorted(grouped.items()):
        ranges = []
        for entry in group:
            positions = entry["frame"]["Chainage"].to_numpy(dtype=float)
            positions = positions[np.isfinite(positions)]
            if len(positions):
                ranges.append((float(positions.min()), float(positions.max())))
        merged = []
        for left, right in sorted(ranges):
            if merged and left <= merged[-1][1]:
                merged[-1][1] = max(right, merged[-1][1])
            else:
                merged.append([left, right])
        context = group[0]["context"]
        metadata = group[0]["provider"].context(line, context.legacy_session, track)
        expected = set()
        for atom in metadata["atoms"]:
            for left, right in merged:
                # Uploaded min/max ranges are closed; metadata closures remain
                # authoritative, including singleton atoms and single samples.
                overlap_left = max(left, atom["from_m"])
                overlap_right = min(right, atom["to_m"])
                if overlap_left < overlap_right or (overlap_left == overlap_right
                    and (overlap_left > atom["from_m"] or atom["closed"] in {"left", "both"})
                    and (overlap_right < atom["to_m"] or atom["closed"] in {"right", "both"})):
                    expected.update(atom["active_tension_lengths"])
        detected = {record["tension_length"] for record in records
                    if (record["line"], record["branch"], record["track"]) == (line, branch, track)}
        result.append({"line": line, "branch": branch, "track": track,
            "uploaded_ranges": [{"from_m": left, "to_m": right} for left, right in merged],
            "expected_tension_lengths": sorted(expected), "detected_tension_lengths": sorted(detected),
            "missing_tension_lengths": sorted(expected - detected),
            "coverage_percentage": round(100 * len(expected & detected) / len(expected), 2) if expected else None,
            "complete": bool(expected) and expected <= detected,
            # Old consumers may still read these keys; tasks are provenance,
            # never a denominator for a tension-length calculation.
            "expected_tasks": [], "observed_tasks": sorted({entry["task"] for entry in group}), "missing_tasks": []})
    return result


def build_preview(files: list[UploadFile], manifest: str, cycle_date: str) -> dict:
    cycle_date = _date(cycle_date)
    items = json.loads(manifest)
    if not isinstance(items, list) or len(items) != len(files) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError("Provide 1–24 report files and one manifest entry per file")
    parts, sources, seen = [], [], set()
    entries = []
    total_bytes = 0
    providers = {}
    for index, (upload, item) in enumerate(zip(files, items)):
        wear_progress("parsing_reports", index, len(files), "files")
        if not isinstance(item, dict):
            raise ValueError("Each manifest entry must be an object")
        filename = Path(upload.filename or "").name
        suffix = Path(filename).suffix.lower()
        if suffix not in {".csv", ".xlsx"}:
            raise ValueError(f"{filename}: upload a TOV1050 Exception Report XLSX")
        context, task = _context(item, filename)
        acquisition = item.get("acquisition_date")
        if not acquisition:
            match = re.match(r"^(\d{8})_", filename)
            acquisition = match[1] if match else cycle_date
        acquisition = _date(acquisition)
        hasher = hashlib.sha256()
        count = 0
        # The loader requires a path. TemporaryDirectory cleans up on all exits.
        with tempfile.TemporaryDirectory(prefix="tov1050-wear-") as directory:
            path = Path(directory) / ("source" + suffix)
            with path.open("wb") as output:
                while chunk := upload.file.read(1024 * 1024):
                    count += len(chunk)
                    total_bytes += len(chunk)
                    if count > MAX_FILE_BYTES or total_bytes > MAX_TOTAL_BYTES:
                        raise HTTPException(413, "Wear upload exceeds 256 MB/file or 512 MB total")
                    hasher.update(chunk)
                    output.write(chunk)
            source_sha = hasher.hexdigest()
            if source_sha in seen:
                raise ValueError(f"Duplicate source {filename}; each source may be included once")
            seen.add(source_sha)
            report_info = {}
            if suffix == ".xlsx":
                frame, report_info = load_report(path, filename, context)
                cleaning = {"retained_row_count": len(frame), "source": "ChartData"}
            else:
                loader = TOV1050DataLoader()
                frame = loader.load_data(path)
                cleaning = loader.last_cleaning_summary
        workbook = metadata_workbook_for(context.line, context.legacy_session, get_config_dir())
        if workbook not in providers:
            manager = TOV1050MetadataManager(config_path=workbook)
            provider = manager.approved_interval_provider()
            if not isinstance(provider, WideExcelEnrichmentProvider):
                raise ValueError(f"{workbook.name}: approved wide TL metadata is required")
            providers[workbook] = provider
        mode = "report_chainage_median" if suffix == ".xlsx" else "full_raw"
        if entries and entries[0]["mode"] != mode:
            raise ValueError("Report representative and full raw statistics cannot be mixed in one cycle")
        source_frame = frame
        duplicate_rows = 0
        if mode == "report_chainage_median":
            source_frame, duplicate_rows = merge_report_frames([{"frame": frame, "sha256": source_sha, "filename": filename,
                                                                "acquisition_date": acquisition, "task": task}])
        result = calculate_tov1050_wear(
            source_frame, context=context, task_no=task, source_sha256=source_sha,
            source_filename=filename, provider=providers[workbook], acquisition_date=acquisition,
            statistics_mode=mode,
        )
        if mode == "report_chainage_median":
            result["audit"]["duplicate_representative_rows"] = duplicate_rows
            result["audit"]["input_rows"] = len(frame)
        parts.append(result)
        sources.append({"filename": filename, "sha256": source_sha,
                        "line": context.line, "branch": context.branch, "track": context.wire_track,
                        "task_no": task, "acquisition_date": acquisition,
                        "acquisition_date_from": item.get("acquisition_date_from") or acquisition,
                        "acquisition_date_to": item.get("acquisition_date_to") or acquisition,
                        "tasks": item.get("tasks") or [task],
                        "cleaning": cleaning,
                        "audit": result["audit"], "provenance": {**result["provenance"], **report_info},
                        "records": result["records"]})
        entries.append({"frame": frame, "context": context, "task": task, "mode": mode,
                        "provider": providers[workbook], "sha256": source_sha,
                        "filename": filename, "acquisition_date": acquisition})
    for provider in providers.values():
        provider.verify_sources()
    mode = entries[0]["mode"]
    if mode == "report_chainage_median":
        groups = defaultdict(list)
        for entry in entries:
            context = entry["context"]
            groups[(context.line, context.branch, context.wire_track)].append(entry)
        parts = []
        for key in sorted(groups):
            group = groups[key]
            frame, duplicate_rows = merge_report_frames(group)
            first = sorted(group, key=lambda item: item["sha256"])[0]
            combined_sha = hashlib.sha256("".join(sorted(item["sha256"] for item in group)).encode()).hexdigest()
            result = calculate_tov1050_wear(frame, context=first["context"], task_no=first["task"],
                source_sha256=combined_sha, provider=first["provider"], statistics_mode=mode)
            for record in result["records"]:
                record["task_no"] = first["task"]
                record["acquisition_date"] = first["acquisition_date"]
            result["duplicate_representative_rows"] = duplicate_rows
            parts.append(result)
        records = _combine(parts)
        for record in records:
            group = groups[(record["line"], record["branch"], record["track"])]
            record["tasks"] = sorted({item["task"] for item in group})
            record["acquisition_dates"] = sorted({item["acquisition_date"] for item in group})
    else:
        records = _combine(parts)
    coverage = _coverage(entries, records)
    preview = {"algorithm_version": ALGORITHM_VERSION, "cycle_date": cycle_date,
               "statistics_mode": mode, "records": records, "sources": sources,
               "coverage": coverage, "can_save": bool(records)}
    if mode == "report_chainage_median":
        preview["audit"] = {"duplicate_representative_rows": sum(part["duplicate_representative_rows"] for part in parts)}
    # Upload order does not change engineering results or confirmation identity.
    preview["sources"].sort(key=lambda s: (s["sha256"], s["line"], s["branch"], s["track"]))
    preview["preview_digest"] = hashlib.sha256(json.dumps(preview, ensure_ascii=False, sort_keys=True,
                                                          separators=(",", ":"), allow_nan=False).encode()).hexdigest()
    with get_database().get_connection() as conn:
        preview["data_version"] = data_version(conn)
    return preview


def _preview_or_error(files, manifest, cycle_date):
    try:
        return build_preview(files, manifest, cycle_date)
    except (ValueError, KeyError, TypeError, OSError, OverflowError, zipfile.BadZipFile) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/preview")
def preview(files: list[UploadFile] = File(...), manifest: str = Form(...), cycle_date: str = Form(...)):
    return _preview_or_error(files, manifest, cycle_date)


@router.post("/save")
def save(files: list[UploadFile] = File(...), manifest: str = Form(...), cycle_date: str = Form(...),
         preview_digest: str = Form(...), expected_data_version: int = Form(...)):
    rebuilt = _preview_or_error(files, manifest, cycle_date)
    if rebuilt["preview_digest"] != preview_digest:
        raise HTTPException(409, "Source data, context or metadata changed; preview again before saving")
    try:
        with get_database().get_connection() as conn:
            wear_progress("saving")
            return wear_publish(lambda: save_cycle(conn, rebuilt, expected_data_version))
    except Tov1050WearConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/records")
def records(line: str | None = None):
    if line:
        try:
            line = normalize_line(line)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
    with get_database().get_connection() as conn:
        return list_cycles(conn, line)


def _excel_response(payload: dict) -> Response:
    return Response(build_wear_workbook(payload),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{payload["cycle_date"]}_TOV1050_Wear.xlsx"'})


@router.post("/export")
def export_preview(files: list[UploadFile] = File(...), manifest: str = Form(...), cycle_date: str = Form(...),
                   preview_digest: str | None = Form(None), expected_data_version: int | None = Form(None)):
    rebuilt = _preview_or_error(files, manifest, cycle_date)
    if preview_digest is not None and rebuilt["preview_digest"] != preview_digest:
        raise HTTPException(409, "Source data, context or metadata changed; preview again before exporting")
    if expected_data_version is not None and rebuilt["data_version"] != expected_data_version:
        raise HTTPException(409, "Wear records changed; preview again before exporting")
    return _excel_response(rebuilt)


@router.get("/records/{cycle_id}/export")
def export_saved(cycle_id: int):
    with get_database().get_connection() as conn:
        cycles = list_cycles(conn)["cycles"]
    payload = next((cycle for cycle in cycles if cycle["id"] == cycle_id), None)
    if payload is None:
        raise HTTPException(404, "Saved wear cycle was not found")
    return _excel_response(payload)
