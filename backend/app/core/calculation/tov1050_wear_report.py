"""Read report representative measurements and export auditable wear results.

This is an application export adapter; the original workbook is read-only.
"""
from __future__ import annotations

from dataclasses import asdict
from datetime import date
from io import BytesIO
from ast import literal_eval
import json
import math

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.core.chainage_reduction import ALGORITHM_VERSION, reduce_chainage
from app.core.line_registry import LINE_CATALOG
from app.core.report_context import (
    TOV640_CLEANED_RAW,
    ReportContext, context_values, declared_chart_data_mode, ensure_compatible_scopes, filename_context,
    metadata_values, monthly_chart_sheet, normalize_report_row, read_report_context, sheet_records,
)
from app.core.wear_job_context import wear_checkpoint, wear_progress


def _rebuild_cleaned_raw(rows, metadata, filename):
    """Certify the retained observations reproduce the declared reducer partition."""
    error = f"{filename}：無法驗證原始量測的中位數分組，請重新匯出含 ChartDataMonthly 的告警報表。"
    try:
        declared_columns = literal_eval(str(metadata['grouping_columns']))
        expected_groups = int(metadata['grouped_points'])
        raw_counts = [int(metadata[key]) for key in ('raw_points', 'chart_row_count', 'detection_points')]
        representative_count = int(metadata['representative_points'])
    except (TypeError, ValueError, KeyError, SyntaxError) as exc:
        raise ValueError(error) from exc
    if (metadata.get('aggregation_version') != ALGORITHM_VERSION or representative_count != expected_groups
            or not rows or any(count != len(rows) for count in raw_counts)
            or not isinstance(declared_columns, list) or 'Chainage' not in declared_columns):
        raise ValueError(error)
    frame = pd.DataFrame(rows)
    wear_channels = [f'wear{i}' for i in range(1, 5) if f'wear{i}' in frame]
    if not wear_channels:
        raise ValueError(error)
    present = [key for key in declared_columns if key in frame]
    source_columns = [name for name in ('source_row_number', 'SampleCount', 'SampleCount [n.]') if name in frame]
    frame = frame[list(dict.fromkeys([*present, *wear_channels, *source_columns, '_worksheet_row', 'legacy_scope']))]
    # Missing source context or acquisition boundaries can only split a retained
    # group. Equal group counts prove that none of those splits were lost.
    reduced, evidence = reduce_chainage(frame, progress=wear_progress)
    if evidence['grouped_points'] != expected_groups:
        raise ValueError(error)
    return reduced.rename(columns={'_worksheet_row': 'source_row_number'})


def load_report(path, filename: str, selected_context, *, include_legacy_scope=False, monthly=False) -> tuple[pd.DataFrame, dict]:
    """Read all ChartData rows, retaining invalid wear for coverage diagnostics."""
    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        metadata = metadata_values(workbook)
        declared_mode = declared_chart_data_mode(metadata, monthly=monthly)
        sheet_name = monthly_chart_sheet(metadata) if monthly else 'ChartData'
        if sheet_name not in workbook.sheetnames:
            raise ValueError(f"{filename}: missing {sheet_name} worksheet")
        monthly_datac = monthly and LINE_CATALOG.get(selected_context.line, {}).get('source_system') == 'TOV640'
        rebuild_raw = monthly_datac and declared_mode == 'cleaned_raw'
        direct_raw = monthly_datac and declared_mode == TOV640_CLEANED_RAW
        if (declared_mode and declared_mode not in {"chainage_median", "median", "report_chainage_median"}
                and not (rebuild_raw or direct_raw)):
            raise ValueError(f"{filename}: ChartData mode {declared_mode!r} is not chainage median; regenerate the Exception Report using chainage median")
        context = read_report_context(workbook, filename)
        selected = ReportContext(line=selected_context.line, branch=selected_context.branch,
                                 direction=selected_context.direction)
        ensure_compatible_scopes([context, filename_context(filename), selected], source=filename)
        contexts = set()
        sheet = workbook[sheet_name]
        headers = {str(value).strip().lower() for value in next(sheet.iter_rows(values_only=True), ()) if value is not None}
        wear_channels = [f"wear{i}" for i in range(1, 5) if f"wear{i}" in headers]
        if "chainage" not in headers or ("wear_min" not in headers and not wear_channels):
            raise ValueError(f"{filename}: ChartData requires Chainage in metres and wear_min or wear1..wear4")
        data = []
        for row_number, row in enumerate(sheet_records(sheet), 2):
            if row_number % 4096 == 0:
                wear_checkpoint()
            identity = tuple(context_values(row).values())
            if identity not in contexts:
                ensure_compatible_scopes([normalize_report_row(row, context, source=f"{filename} ChartData row {row_number}"), selected], source=filename)
                contexts.add(identity)
            values = {str(key).strip().lower(): value for key, value in row.items()}
            if rebuild_raw:
                data.append({**row, '_worksheet_row': row_number,
                             'legacy_scope': (values.get('section'), values.get('tension length', values.get('tension_length')))})
                continue
            # Prefer the exported representative wear_min. Channel medians do
            # not reconstruct the median of row minima and must not replace it.
            point = {"Chainage": values.get("chainage"), "wear_min": values.get("wear_min"), "source_row_number": row_number,
                     **{key: values.get(key) for key in ("task_run_date", "task_no", "pass_id", "segment_id", "group_id")}}
            if "wear_min" not in headers:
                point.update({key: values.get(key) for key in wear_channels})
            if include_legacy_scope:
                scope = {key.replace(" ", "_"): value for key, value in values.items()}
                point["legacy_scope"] = (scope.get("section"), scope.get("tension_length"))
            data.append(point)
        columns = ["Chainage", "wear_min", "source_row_number", "task_run_date", "task_no", "pass_id", "segment_id", "group_id"]
        if include_legacy_scope:
            columns.append("legacy_scope")
        if rebuild_raw:
            frame = _rebuild_cleaned_raw(data, metadata, filename)
        elif "wear_min" in headers:
            frame = pd.DataFrame(data, columns=columns)
        else:
            frame = pd.DataFrame(data, columns=[*columns, *wear_channels])
            channels = frame[wear_channels].apply(pd.to_numeric, errors="coerce")
            frame["wear_min"] = channels.min(axis=1, skipna=True)
            frame = frame[columns]
        frame["Chainage"] = pd.to_numeric(frame["Chainage"], errors="coerce")
        frame["wear_min"] = pd.to_numeric(frame["wear_min"], errors="coerce")
        frame.attrs["chart_data_mode"] = TOV640_CLEANED_RAW if direct_raw else "chainage_median"
        return frame, {"report_context": asdict(context), "worksheet": sheet_name,
                       "statistics_mode": TOV640_CLEANED_RAW if direct_raw else "report_chainage_median",
                       "declared_chart_data_mode": declared_mode or "unspecified_legacy",
                       **({"representative_reconstruction": ALGORITHM_VERSION} if rebuild_raw else {}),
                       "representative_identity_fields": ["task_run_date", "task_no", "pass_id", "segment_id", "group_id", "Chainage"]}
    finally:
        workbook.close()


def merge_report_frames(entries: list[dict]) -> tuple[pd.DataFrame, int]:
    """One equal-weight value per representative identity, preserving passes.

    Upload order has no effect. All input workbooks remain in source lineage.
    Invalid wear never masks a valid value at the same coordinate.
    """
    selected: dict[tuple, tuple[float, float]] = {}
    duplicates = 0
    invalid_chainage = []
    for entry in sorted(entries, key=lambda item: (item["sha256"], item["filename"])):
        frame = entry["frame"]
        identity_columns = ("task_run_date", "task_no", "pass_id", "segment_id", "group_id")
        def identity_value(value):
            return "" if value is None or pd.isna(value) else str(value).strip()
        rows = frame.reindex(columns=["Chainage", "wear_min", *identity_columns])
        for position, wear, *fields in rows.itertuples(index=False, name=None):
            if not math.isfinite(position):
                invalid_chainage.append((position, wear))
                continue
            identity_fields = [identity_value(value) for value in fields]
            identity_fields[0] = identity_fields[0] or entry.get("acquisition_date", "")
            token = identity_fields[0].split("T", 1)[0].split(" ", 1)[0]
            if len(token) == 8 and token.isdigit():
                token = f"{token[:4]}-{token[4:6]}-{token[6:]}"
            if token:
                try:
                    identity_fields[0] = date.fromisoformat(token).isoformat()
                except ValueError:
                    pass  # Preserve unknown legacy acquisition tokens exactly.
            identity_fields[1] = identity_fields[1] or entry.get("task", "")
            identity_fields[1] = identity_fields[1].upper()
            key = (*identity_fields, position)
            if key in selected:
                prior = selected[key][1]
                if math.isfinite(prior) and math.isfinite(wear) and prior != wear:
                    raise ValueError(f"{entry['filename']}: conflicting representative wear at Chainage {position:g} m for the same acquisition/task/pass/segment/group; select one report for this representative measurement")
                duplicates += 1
                if not math.isfinite(prior) and math.isfinite(wear):
                    selected[key] = (position, wear)
            else:
                selected[key] = (position, wear)
    frame = pd.DataFrame([*(value for _, value in sorted(selected.items())), *invalid_chainage], columns=["Chainage", "wear_min"])
    frame.attrs["chart_data_mode"] = "chainage_median"
    return frame, duplicates


def build_wear_workbook(payload: dict) -> bytes:
    """Export the same values/provenance as preview or saved records."""
    workbook = Workbook()
    workbook.remove(workbook.active)

    def render(name: str, rows: list[dict], columns=None):
        sheet = workbook.create_sheet(name)
        columns = columns or list(dict.fromkeys(key for row in rows for key in row))
        sheet.append(columns or ["No records"])
        for row in rows:
            values = []
            for column in columns:
                value = row.get(column)
                if isinstance(value, (list, dict, tuple)):
                    value = json.dumps(value, ensure_ascii=False, sort_keys=True)
                if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
                    value = "'" + value
                values.append(value)
            sheet.append(values)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="285A97")
            cell.alignment = Alignment(wrap_text=True, vertical="top")
        for column in sheet.columns:
            letter = column[0].column_letter
            sheet.column_dimensions[letter].width = min(60, max(14, max(len(str(cell.value or "")) for cell in column) + 2))
            for cell in column[1:]:
                if isinstance(cell.value, float):
                    cell.number_format = "0.00000"
        sheet.sheet_view.showGridLines = False

    metadata = {key: payload.get(key) for key in ("cycle_date", "statistics_mode", "algorithm_version", "preview_digest", "id", "created_at")}
    render("TL Records", [{**metadata, **record} for record in payload.get("records", [])])
    render("Sources", [{key: value for key, value in source.items() if key not in {"records", "audit"}} for source in payload.get("sources", [])])
    render("Coverage", payload.get("coverage", []))
    audit_rows = [{"filename": source.get("filename"), **source.get("audit", {})} for source in payload.get("sources", [])]
    if payload.get("audit"):
        audit_rows.append({"filename": "Combined representative measurements", **payload["audit"]})
    render("Audit", audit_rows)
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
