"""Read report representative measurements and export auditable wear results.

This is an application export adapter; the original workbook is read-only.
"""
from __future__ import annotations

from dataclasses import asdict
from datetime import date
from io import BytesIO
import json
import math

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.core.report_context import (
    ReportContext, context_values, ensure_compatible_scopes, filename_context,
    metadata_values, normalize_report_row, read_report_context, sheet_records,
)


def load_report(path, filename: str, selected_context) -> tuple[pd.DataFrame, dict]:
    """Read all ChartData rows, retaining invalid wear for coverage diagnostics."""
    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        if "ChartData" not in workbook.sheetnames:
            raise ValueError(f"{filename}: missing ChartData worksheet")
        metadata = metadata_values(workbook)
        declared_mode = str(metadata.get("chart_data_mode") or metadata.get("aggregation") or "").strip()
        if declared_mode and declared_mode not in {"chainage_median", "median", "report_chainage_median"}:
            raise ValueError(f"{filename}: ChartData mode {declared_mode!r} is not chainage median; regenerate the Exception Report using chainage median")
        context = read_report_context(workbook, filename)
        selected = ReportContext(line=selected_context.line, branch=selected_context.branch,
                                 direction=selected_context.direction)
        ensure_compatible_scopes([context, filename_context(filename), selected], source=filename)
        contexts = set()
        sheet = workbook["ChartData"]
        headers = {str(value).strip().lower() for value in next(sheet.iter_rows(values_only=True), ()) if value is not None}
        if "chainage" not in headers or not headers.intersection({"wear_min", "wear1", "wear2", "wear3", "wear4"}):
            raise ValueError(f"{filename}: ChartData requires Chainage in metres and wear_min or wear1..wear4")
        data = []
        for row_number, row in enumerate(sheet_records(sheet), 2):
            identity = tuple(context_values(row).values())
            if identity not in contexts:
                ensure_compatible_scopes([normalize_report_row(row, context, source=f"{filename} ChartData row {row_number}"), selected], source=filename)
                contexts.add(identity)
            values = {str(key).strip().lower(): value for key, value in row.items()}
            if "chainage" not in values:
                raise ValueError(f"{filename}: ChartData requires Chainage in metres")
            if not any(name in values for name in ("wear_min", "wear1", "wear2", "wear3", "wear4")):
                raise ValueError(f"{filename}: ChartData requires wear_min or wear1..wear4")
            # Prefer the exported representative wear_min. Channel medians do
            # not reconstruct the median of row minima and must not replace it.
            wear = values.get("wear_min")
            if "wear_min" not in values:
                channels = pd.to_numeric(pd.Series([values.get(f"wear{i}") for i in range(1, 5)]), errors="coerce")
                wear = channels.min(skipna=True)
            data.append({"Chainage": values.get("chainage"), "wear_min": wear, "source_row_number": row_number,
                         **{key: values.get(key) for key in ("task_run_date", "task_no", "pass_id", "segment_id", "group_id")}})
        frame = pd.DataFrame(data, columns=["Chainage", "wear_min", "source_row_number", "task_run_date", "task_no", "pass_id", "segment_id", "group_id"])
        frame["Chainage"] = pd.to_numeric(frame["Chainage"], errors="coerce")
        frame["wear_min"] = pd.to_numeric(frame["wear_min"], errors="coerce")
        frame.attrs["chart_data_mode"] = "chainage_median"
        return frame, {"report_context": asdict(context), "worksheet": "ChartData",
                       "statistics_mode": "report_chainage_median", "declared_chart_data_mode": declared_mode or "unspecified_legacy",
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
