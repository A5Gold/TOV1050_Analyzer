"""Shared Exception Generator run suggestions and informational wear coverage.

Runs are quick-fill suggestions, not a completeness gate. Special-case tasks
remain valid input, and missing runs never prevent a partial calculation/save.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from app.core.config import get_config_dir
from app.core.line_registry import LINE_CATALOG, normalize_branch, normalize_direction, normalize_line


@dataclass(frozen=True)
class Tov1050RunPreset:
    line: str
    task_no: str
    track: str
    section: str
    station_start: str
    station_end: str
    task_code: str


def _load_presets() -> tuple[Tov1050RunPreset, ...]:
    path = get_config_dir() / "tov1050_runs.json"
    if not path.is_file():
        path = Path(__file__).resolve().parents[3] / "config" / "tov1050_runs.json"
    with path.open(encoding="utf-8") as stream:
        rows = json.load(stream)
    return tuple(Tov1050RunPreset(
        line=row["line"], task_no=row["taskNo"], track=row["track"],
        section=row["section"], station_start=row["stationStart"],
        station_end=row["stationEnd"], task_code=row["taskCode"],
    ) for row in rows)


TOV1050_RUN_PRESETS = _load_presets()


def all_run_presets(*, source_system: str | None = None, supported_only: bool = False) -> tuple[dict, ...]:
    """Return both source sheets without treating Task Code as a unique key.

    Unconfigured routes remain visible as unsupported suggestions; callers
    must not infer analysis capability from a workbook row.
    """
    path = get_config_dir() / "run_presets.json"
    if not path.is_file():
        path = Path(__file__).resolve().parents[3] / "config" / "run_presets.json"
    with path.open(encoding="utf-8") as stream:
        rows = json.load(stream)["runs"]
    return tuple(row for row in rows
                 if (not source_system or row["sourceSystem"] == source_system)
                 and (not supported_only or row["supported"]))


def run_presets(
    line: str, branch: str | None = None, track: str | None = None,
) -> tuple[Tov1050RunPreset, ...]:
    """Return existing suggestions in source order, optionally by context."""
    parent = normalize_line(line)
    if LINE_CATALOG[parent]["source_system"] != "TOV1050":
        raise ValueError(f"TOV1050 run presets are not available for {parent}")
    selected_branch = normalize_branch(parent, branch) if branch else ""
    direction = normalize_direction(track) if track else ""
    return tuple(
        item for item in TOV1050_RUN_PRESETS
        if item.line == parent
        and (not selected_branch or normalize_branch(parent, item.section) == selected_branch)
        and (not direction or normalize_direction(item.track) == direction)
    )


def task_coverage(
    line: str, observed_tasks: Iterable[str], *,
    branch: str | None = None, track: str | None = None,
) -> dict[str, object]:
    """Describe uploaded task coverage without deciding calculation validity.

    ``complete`` means all suggested task names were observed; it does not
    claim complete physical/raw coverage. Additional editable task names are
    retained as diagnostics and are not rejected.
    """
    expected = list(dict.fromkeys(item.task_no for item in run_presets(line, branch, track)))
    observed = sorted({str(value).strip().upper() for value in observed_tasks if str(value).strip()})
    missing = [task for task in expected if task not in observed]
    return {
        "expected_tasks": expected,
        "observed_tasks": observed,
        "missing_tasks": missing,
        "additional_tasks": [task for task in observed if task not in expected],
        "complete": not missing,
    }
