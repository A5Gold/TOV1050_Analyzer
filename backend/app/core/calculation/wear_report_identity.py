"""Read-only report identities for the unified Wire Calculator workflow."""
from datetime import date, datetime
from pathlib import Path
import zipfile
import math
from contextvars import ContextVar

from fastapi import HTTPException

from app.core.line_registry import LINE_CATALOG, normalize_line
from app.core.report_context import (
    TOV640_CLEANED_RAW,
    declared_chart_data_mode, ensure_compatible_scopes, filename_context, load_report_preflight, metadata_values, monthly_chart_sheet,
    normalize_report_row, read_report_context, sheet_records, context_values,
)
from app.core.wear_job_context import wear_checkpoint, wear_progress

LEGACY_REPORT_IDENTITIES = ContextVar("legacy_report_identities", default=None)


def capture_legacy_identity(filename, line, scope, section, measurements, from_m=None, to_m=None):
    collector = LEGACY_REPORT_IDENTITIES.get()
    if collector is None:
        return
    dates = sorted({item.acquisition_date.isoformat() for item in measurements})
    tasks = sorted({item.task_no for item in measurements if item.task_no})
    collector.append({"filename": filename, "line": line, "branch": scope.branch,
        "section": section, "track": scope.track, "direction": scope.direction,
        "from_m": float(from_m) if from_m is not None else None,
        "to_m": float(to_m) if to_m is not None else None,
        "task_no": tasks[0] if len(tasks) == 1 else "REPORT_MULTITASK", "tasks": tasks,
        "acquisition_date": dates[-1] if dates else None,
        "acquisition_date_from": dates[0] if dates else None,
        "acquisition_date_to": dates[-1] if dates else None})


def report_date(value):
    if isinstance(value, (date, datetime)):
        return value.date().isoformat() if isinstance(value, datetime) else value.isoformat()
    token = str(value or "").strip().split("T", 1)[0].split(" ", 1)[0]
    if len(token) == 8 and token.isdigit():
        token = f"{token[:4]}-{token[4:6]}-{token[6:]}"
    try:
        return date.fromisoformat(token).isoformat()
    except ValueError:
        return None


def identify_reports(uploads, selected_line, requested_date=None, *, monthly=False):
    """Workbook cells are authoritative; filename only supplies missing facts."""
    line = normalize_line(selected_line)
    explicit_date = None
    if str(requested_date or "").strip():
        explicit_date = report_date(requested_date)
        if explicit_date is None:
            raise HTTPException(422, "Calculation date must be a valid ISO date")
    sources = []
    errors = []
    for index, upload in enumerate(uploads):
        filename = Path(upload.filename or "").name
        wear_progress("identifying_reports", index, len(uploads), "files")
        try:
            if Path(filename).suffix.lower() != ".xlsx":
                raise ValueError("Upload an Exception Report XLSX; raw CSV is not accepted in this workflow")
            from app.api.endpoints.calculation import _validate_wear_zip_declarations
            upload.file.seek(0)
            _validate_wear_zip_declarations(filename, upload.file.read(), required_sheets={"ChartData"})
            upload.file.seek(0)
            small = load_report_preflight(upload.file)
            try:
                base = read_report_context(small, filename)
                metadata = metadata_values(small)
                mode = declared_chart_data_mode(metadata, monthly=monthly)
                sheet_name = monthly_chart_sheet(metadata) if monthly else "ChartData"
                verified_raw_candidate = (monthly and mode in {"cleaned_raw", TOV640_CLEANED_RAW}
                                          and LINE_CATALOG[line]["source_system"] == "TOV640")
                if mode and mode not in {"chainage_median", "median", "report_chainage_median"} and not verified_raw_candidate:
                    raise ValueError(f"ChartData mode {mode!r} is not chainage median")
            finally:
                small.close()
            upload.file.seek(0)
            chart = load_report_preflight(upload.file, sheet_names={sheet_name})
            try:
                if sheet_name not in chart.sheetnames:
                    raise ValueError(f"Missing {sheet_name} worksheet")
                contexts = [base]
                dates = set()
                ranges = {}
                tasks = set()
                identities = {}
                for row_index, row in enumerate(sheet_records(chart[sheet_name])):
                    if row_index % 4096 == 0:
                        wear_checkpoint()
                    raw_position = next((value for key, value in row.items() if str(key).strip().lower() == "chainage"), None)
                    values = context_values(row)
                    measurement_date = report_date(values["run_date"])
                    if measurement_date:
                        dates.add(measurement_date)
                    task = str(values["task_no"] or "").strip().upper()
                    if task:
                        tasks.add(task)
                    identity = (values["line"], values["branch"], values["track"], values["section"])
                    if identity not in identities:
                        row_context = normalize_report_row(row, base, source=f"{filename} ChartData")
                        contexts.append(row_context)
                        identities[identity] = row_context.section or row_context.branch
                    try:
                        position = float(raw_position)
                    except (ValueError, TypeError, OverflowError):
                        continue
                    if math.isfinite(position):
                        section = identities[identity]
                        first, _, start, end = ranges.get(section, (position,) * 4)
                        ranges[section] = (first, position, min(start, position), max(end, position))
                context = ensure_compatible_scopes(contexts, source=filename)
            finally:
                chart.close()
            if context.line:
                # Workbook cells remain the authority, while recognized filename
                # identities are still checked for contradictions.
                ensure_compatible_scopes([context, filename_context(filename)], source=filename)
            if context.line != line:
                raise ValueError(f"Report line {context.line or '<missing>'} conflicts with selected {line}")
            if not context.branch or not context.direction:
                raise ValueError("Report needs an unambiguous branch and track")
            if not tasks and context.task_no:
                tasks.add(context.task_no.upper())
            if not tasks:
                tasks.add("REPORT_UNSPECIFIED")
            # Multiple tasks are legal representative identities. Keep every row's
            # task in ChartData; the manifest token is only a fallback.
            task = next(iter(tasks)) if len(tasks) == 1 else "REPORT_MULTITASK"
            if not dates and not monthly:
                fallback_date = report_date(context.run_date)
                if fallback_date:
                    dates.add(fallback_date)
            sources.append({"filename": filename, "line": line, "branch": context.branch,
                "track": context.track, "direction": context.direction,
                "section": context.section, "task_no": task, "tasks": sorted(tasks),
                "from_m": min((start for _, _, start, _ in ranges.values()), default=None),
                "to_m": max((end for _, _, _, end in ranges.values()), default=None),
                "acquisition_date": max(dates) if dates else None,
                "acquisition_date_from": min(dates) if dates else None,
                "acquisition_date_to": max(dates) if dates else None,
                "declared_chart_data_mode": mode or "unspecified_legacy"})
            if monthly:
                sources[-1]["observed_sections"] = [
                    dict(section=section or context.section or context.branch, first_m=first, last_m=last,
                         from_m=min(first, last), to_m=max(first, last))
                    for section, (first, last, _, _) in sorted(ranges.items())
                ]
        except (ValueError, KeyError, OSError, zipfile.BadZipFile) as exc:
            errors.append({"filename": filename, "message": str(exc)})
        finally:
            upload.file.seek(0)
    if errors:
        raise HTTPException(422, {"message": "Some report identities could not be verified", "sources": errors})
    dates = [source["acquisition_date"] for source in sources if source["acquisition_date"]]
    cycle_date = explicit_date or (max(dates) if dates else None)
    if cycle_date is None:
        raise HTTPException(422, {"message": "Uploaded reports have no valid measurement date; enter a calculation date", "sources": sources})
    return sources, cycle_date
