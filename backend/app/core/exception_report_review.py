"""Reopen an exported exception report using only its workbook and chart cache."""
from __future__ import annotations

from array import array
import hashlib
import json
import math
from pathlib import Path
import re
from zipfile import BadZipFile

import numpy as np
import pandas as pd

from .chart_thresholds import build_threshold_segments, clip_threshold_segments
from .history_report_reader import read_chart_window, read_history_report
from .metadata import MetadataManager
from .report_context import ReportContextError
from .tov1050_contract import LINE_WORKBOOKS, metadata_workbook_for
from .tov1050_metadata import TOV1050MetadataManager
from .analyzers import ExceptionDetector


_METRICS = {"Low Height": "height", "High Height": "height", "Wire Wear": "wear",
            "Stagger Left": "stagger", "Stagger Right": "stagger"}
_SEGMENTS = "chart_threshold_segments"


def review_threshold_metadata(snapshot):
    if "threshold_segments" not in snapshot:
        return {}
    encoded = json.dumps(snapshot["threshold_segments"], separators=(",", ":"), ensure_ascii=True)
    # An Excel cell can hold at most 32,767 characters.
    return {f"{_SEGMENTS}_{index:06d}": encoded[start:start + 30000]
            for index, start in enumerate(range(0, len(encoded), 30000))}


def _saved_segments(metadata):
    keys = sorted(key for key in metadata if key.startswith(f"{_SEGMENTS}_"))
    if not keys:
        return None
    if keys != [f"{_SEGMENTS}_{index:06d}" for index in range(len(keys))]:
        raise ValueError("missing threshold metadata chunks")
    values = metadata[keys[0]]
    if len(keys) != 1 or not isinstance(values, list):
        values = json.loads("".join(metadata[key] for key in keys))
    if not isinstance(values, list):
        raise ValueError("invalid threshold metadata")
    for segment in values:
        if (not isinstance(segment, dict)
                or segment.get("metric") not in _METRICS.values()
                or segment.get("level") not in {"L1", "L2", "L3"}
                or _METRICS.get(segment.get("exception_type")) != segment.get("metric")
                or not all(isinstance(segment.get(key), (int, float)) and math.isfinite(segment[key])
                           for key in ("from_m", "to_m", "value"))
                or segment["from_m"] > segment["to_m"]):
            raise ValueError("invalid threshold segment")
    return values


class _ThresholdContext:
    """Keep only the fields used by the threshold resolver while streaming rows."""

    def __init__(self):
        self.positions = array("d")
        self.keys = {}
        self.positions_by_key = array("I")

    def append(self, row):
        value = row.get("Chainage")
        self.positions.append(value if isinstance(value, (int, float)) else math.nan)
        key = tuple(row.get(column) for column in ("Class", "Track Type", "segment_id", "pass_id"))
        self.positions_by_key.append(self.keys.setdefault(key, len(self.keys)))

    def frame(self):
        codes = np.asarray(self.positions_by_key)
        keys = np.asarray(tuple(self.keys), dtype=object)
        columns = {
            name: keys[codes, index]
            for index, name in enumerate(("Class", "Track Type", "segment_id", "pass_id"))
        }
        return pd.DataFrame({"Chainage": np.asarray(self.positions), **columns})


def _metadata_segments(report, metadata, chart_context, config_dir):
    context = report.context
    if not (context.line and context.track):
        raise ValueError("報表缺少路線或方向")
    is_tov1050 = context.line in LINE_WORKBOOKS
    if is_tov1050:
        path = metadata_workbook_for(context.line, context.legacy_session, config_dir)
        manager_type = TOV1050MetadataManager
    else:
        path = config_dir / f"{context.line} metadata.xlsx"
        manager_type = MetadataManager
    if not path.exists():
        raise ValueError("找不到對應的 metadata")
    expected = metadata.get("metadata_sha256")
    if expected:
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("現用 metadata 與報表版本不同")
    frame = chart_context.frame()
    if not frame["Class"].notna().any():
        raise ValueError("ChartData 缺少 Class")
    manager = manager_type(path)
    thresholds = build_threshold_segments(frame, manager.get_all_thresholds(), detector=ExceptionDetector(manager),
                                         line=context.line, track=context.track)
    if not thresholds:
        raise ValueError("找不到可用門檻")
    return thresholds


def _exception_segments(exceptions):
    segments = []
    for kind, records in exceptions.items():
        for row in records:
            value = row.get("Threshold Value")
            if (kind in _METRICS and row.get("level") in {"L1", "L2", "L3"}
                    and isinstance(value, (int, float)) and math.isfinite(value)):
                segments.append({"from_m": min(row["FromM"], row["ToM"]),
                                 "to_m": max(row["FromM"], row["ToM"]),
                                 "metric": _METRICS[kind], "exception_type": kind,
                                 "level": row["level"], "value": -abs(value) if kind == "Stagger Right" else value})
    return segments


def _exceptions(frame):
    if frame.empty:
        return {}
    results = {}
    for kind, items in frame.groupby("exception type", sort=False):
        records = items.replace({np.nan: None, np.inf: None, -np.inf: None}).to_dict(orient="records")
        for row in records:
            row["id"] = str(row["id"]) if row["id"] is not None else ""
            if not row["id"]:
                raise ReportContextError("Summary 包含缺少 ID 的告警。", "INVALID_REPORT_SCHEMA")
            if row.get("length") is None:
                row["length"] = abs(row["ToM"] - row["FromM"])
        results[str(kind)] = records
    return results


def read_exception_report_review(path: Path, filename: str, config_dir: Path, job):
    metadata = {}
    chart_context = _ThresholdContext()
    try:
        report = read_history_report(
            path, filename, cache_chart=True, prefer_summary=True, report_metadata=metadata,
            on_chart_row=chart_context.append,
            progress=lambda rows: job.progress("reading_report", rows, None, "rows"),
        )
    except (BadZipFile, KeyError) as exc:
        raise ReportContextError("無法讀取 Excel 報表，請選擇有效的 .xlsx 檔案。",
                                 "INVALID_REPORT_SCHEMA") from exc
    if report.chart_domain is None:
        raise ReportContextError("ChartData 缺少有效的 Chainage 資料。", "INVALID_REPORT_SCHEMA")
    from_m, to_m = report.chart_domain
    exceptions = _exceptions(report.exceptions)
    job.progress("preparing_chart")
    payload, resolution = read_chart_window(
        path, from_m, to_m, progress=lambda rows: job.progress("preparing_chart", rows, report.chart_rows, "rows"),
    )
    if not any(value is not None for values in list(payload.values())[1:] for value in values):
        raise ReportContextError("ChartData 缺少有效的 Height、Stagger 或 Wear 數值。",
                                 "INVALID_REPORT_SCHEMA")

    diagnostics = []
    segments = None
    try:
        segments = _saved_segments(metadata)
    except (TypeError, ValueError):
        diagnostics.append("報表的門檻資料不完整，已改用相容來源。")
    if segments is None:
        try:
            segments = _metadata_segments(report, metadata, chart_context, config_dir)
            diagnostics.append("此舊版報表的門檻依現用 metadata 與 ChartData 重建。")
        except (OSError, ValueError, KeyError) as exc:
            diagnostics.append(f"無法重建完整門檻：{exc}。")
            segments = _exception_segments(exceptions)
            if segments:
                diagnostics.append("僅顯示 Summary 已記錄的告警區段門檻。")
    if not segments:
        diagnostics.append("報表沒有可顯示的門檻線。")

    context = report.context
    date = re.match(r"(\d{4})[-/]?(\d{2})[-/]?(\d{2})", context.run_date)
    missing = [label for label, value in (
        ("Run Date", context.run_date), ("Line", context.line), ("Track", context.track),
        ("Section", context.section or context.legacy_session), ("Task Number", context.task_no),
        ("Station Start", context.station_start), ("Station End", context.station_end),
    ) if not value]
    if missing:
        diagnostics.append(f"報表缺少：{', '.join(missing)}。")
    job.job.work["report_review_path"] = path
    job.job.work["report_review_thresholds"] = segments
    return {
        "status": "success", "analysis_revision": job.job.job_id, "report_review_job_id": job.job.job_id,
        "report_diagnostics": diagnostics,
        "params": {"file_path": filename, "line": context.line, "track": context.track,
                   "section": context.section or context.legacy_session,
                   "date_str": "".join(date.groups()) if date else context.run_date, "task_no": context.task_no,
                   "station_start": context.station_start, "station_end": context.station_end},
        "exceptions": exceptions, "boundaries": [], "chart_data": payload, "chart_resolution": resolution,
        "chart_domain": {"from_m": from_m, "to_m": to_m},
        "threshold_segments": clip_threshold_segments(segments, from_m, to_m),
    }
