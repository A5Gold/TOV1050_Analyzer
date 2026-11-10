"""Generate packaged run suggestions from the reference workbook, read-only.

Usage: python scripts/import_run_list.py [--source path] [--check]
Task codes are display values and may repeat. Engineering capability comes
from line_catalog.json, never from presence in the workbook.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "00 Reference Document" / "TOV1050 and TOV640 Run List.xlsx"
FIELDS = ("line", "taskNo", "track", "section", "stationStart", "stationEnd", "taskCode")
HEADERS = ("Line", "Task No.", "Track", "Section", "Station Start", "Station End", "Task Code")


def build_registry(source: Path) -> dict:
    catalog = json.loads((ROOT / "config" / "line_catalog.json").read_text(encoding="utf-8"))
    lines = {row["line"]: row for row in catalog["lines"]}
    book = openpyxl.load_workbook(source, read_only=True, data_only=True)
    rows = []
    try:
        for system in ("TOV640", "TOV1050"):
            sheet_name = f"{system} Run List"
            sheet = book[sheet_name]
            values = sheet.iter_rows(values_only=True)
            if tuple(next(values)) != HEADERS:
                raise ValueError(f"Unexpected columns in {sheet_name}")
            for source_row, values_row in enumerate(values, start=2):
                if all(value is None for value in values_row):
                    continue
                if len(values_row) != len(FIELDS) or any(value is None for value in values_row):
                    raise ValueError(f"Incomplete run at {sheet_name}!{source_row}")
                run = dict(zip(FIELDS, (str(value).strip() for value in values_row)))
                source_line = run["line"]
                if run["track"] not in {"UT", "DT"}:
                    raise ValueError(f"Unsupported Track at {sheet_name}!{source_row}")
                if source_line == "TKS":
                    run.update(line="TKL", section="TKS")
                elif source_line == "LMC":
                    run.update(line="EAL", section="LMC")
                definition = lines.get(run["line"])
                supported = bool(definition and definition["source_system"] == system
                                 and run["section"] in definition["sections"])
                identity = "|".join([system, run["line"], run["taskNo"], run["track"],
                                     run["section"], run["stationStart"], run["stationEnd"]])
                rows.append(dict(run, id=identity, sourceSystem=system, sourceLine=source_line,
                                 sourceSheet=sheet_name, sourceRow=source_row,
                                 supported=supported,
                                 unsupportedReason=None if supported else "尚未提供此路線／分支的正式 metadata 分析能力"))
    finally:
        book.close()
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Duplicate full run identity; Task Code duplicates are permitted")
    return {"schemaVersion": 1, "sourceWorkbook": source.name,
            "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(), "runs": rows}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--check", action="store_true", help="Check generated JSON without writing")
    args = parser.parse_args()
    registry = build_registry(args.source)
    legacy = [{key: row[key] for key in FIELDS} for row in registry["runs"]
              if row["sourceSystem"] == "TOV1050" and row["supported"]]
    for path, payload in ((ROOT / "config" / "run_presets.json", registry),
                          (ROOT / "config" / "tov1050_runs.json", legacy)):
        content = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != content:
                raise SystemExit(f"Run registry differs: {path.name}; rerun scripts/import_run_list.py")
        else:
            path.write_text(content, encoding="utf-8")
    print(f"Run registry verified: {len(registry['runs'])} total, {len(legacy)} supported TOV1050")


if __name__ == "__main__":
    main()
