"""Report-driven calculation adapters; persistence remains namespace-specific."""
import asyncio
from dataclasses import asdict
import json

from fastapi import HTTPException, Response

from app.api.endpoints import calculation, tov1050_wear, wear_records
from app.core.calculation.wear_report_identity import identify_reports, LEGACY_REPORT_IDENTITIES
from app.core.line_registry import LINE_CATALOG, normalize_line


def _model():
    # Shared read model is also used by Records and every analytics page.
    from app.core.calculation import wear_unified_model
    return wear_unified_model


def tov1050_preview_dto(payload, sources, cycle_id=None):
    records = [_model().adapt_tov1050_record(row, payload, cycle_id=cycle_id) for row in payload["records"]]
    segments = []
    for item in payload["coverage"]:
        name = f"{item['line']} {item['branch']} {item['track']}"
        matching = [source for source in sources if (source["line"], source["branch"], source["track"]) ==
                    (item["line"], item["branch"], item["track"])]
        segments.append({"segment_name": name, "is_present": True,
            "coverage_percentage": item.get("coverage_percentage") or 0,
            "diagnostic_gaps": item.get("missing_tension_lengths", []),
            "source_file_names": [source["filename"] for source in matching],
            "acquisition_dates": sorted({source["acquisition_date"] for source in matching if source["acquisition_date"]}),
            **{key: item.get(key, []) for key in ("uploaded_ranges", "expected_tension_lengths", "detected_tension_lengths", "missing_tension_lengths")}})
    dates = sorted({source["acquisition_date"] for source in sources if source["acquisition_date"]})
    return {"line_group": records[0]["line_group"] if records else sources[0]["line"],
        "line_class": records[0]["line_group"] if records else sources[0]["line"],
        "namespace": "tov1050", "source_system": "TOV1050", "cycle_date": payload["cycle_date"],
        "statistics_mode": payload["statistics_mode"], "records": records, "segments": segments,
        "conflicts": [], "unresolved": [], "blocking_reasons": [], "can_save": payload["can_save"],
        "preview_digest": payload["preview_digest"], "expected_data_version": payload["data_version"],
        "sources": sources, "source_contexts": sources, "detail_payload": payload,
        "acquisition_date_from": dates[0] if dates else None, "acquisition_date_to": dates[-1] if dates else None}


def execute(operation, fields, uploads):
    try:
        line = normalize_line(fields.get("line_group"))
        system = LINE_CATALOG[line]["source_system"]
        namespace = "tov640" if system == "TOV640" else "tov1050"
        if fields.get("namespace") and fields["namespace"] != namespace:
            raise HTTPException(422, "Saved record namespace conflicts with selected line")
        if operation == "export_saved":
            from app.core.database import get_database
            with get_database().get_connection() as conn:
                content = _model().build_unified_excel(conn, line_group=line,
                    line_class=fields.get("line_class") or None, cycle_date=fields.get("cycle_date") or None,
                    cycle_id=int(fields["cycle_id"]) if fields.get("cycle_id") and namespace == "tov1050" else None)
            return Response(content, headers={"Content-Disposition": 'attachment; filename="Wire_Wear.xlsx"'})
        if system == "TOV640":
            # The established parser already verifies every measurement scope
            # and date. Capture its findings instead of decoding ChartData twice.
            sources = []
            token = LEGACY_REPORT_IDENTITIES.set(sources)
            try:
                result = _execute_legacy(operation, fields, uploads, line)
            finally:
                LEGACY_REPORT_IDENTITIES.reset(token)
            if isinstance(result, Response):
                return result
            return {**result, "namespace": "tov640", "source_system": system,
                    "sources": sources, "source_contexts": sources}
        sources, cycle_date = identify_reports(uploads, line, fields.get("cycle_date"))
        manifest = json.dumps([{key: source.get(key) for key in
            ("line", "branch", "track", "task_no", "acquisition_date", "acquisition_date_from", "acquisition_date_to", "tasks")} for source in sources])
        args = dict(files=uploads, manifest=manifest, cycle_date=cycle_date)
        if operation == "save":
            result = tov1050_wear.save(**args,
                preview_digest=fields.get("expected_preview_digest") or fields.get("preview_digest") or "",
                expected_data_version=int(fields["expected_data_version"]))
            from app.core.calculation.tov1050_wear_repository import list_cycles
            with tov1050_wear.get_database().get_connection() as conn:
                payload = next(cycle for cycle in list_cycles(conn)["cycles"] if cycle["id"] == result["id"])
            dto = tov1050_preview_dto({**payload, "data_version": result["data_version"]}, sources, result["id"])
            return {**dto, "cycle_id": result["id"], "source_type": "analysis",
                "completeness_state": "complete" if all(not s["missing_tension_lengths"] for s in dto["segments"]) else "incomplete",
                "source_lineage": [source["filename"] for source in sources], "conflict_decisions": [],
                "wire_wear_data_version": result["data_version"]}
        if operation == "export":
            return tov1050_wear.export_preview(**args,
                preview_digest=fields.get("expected_preview_digest") or fields.get("preview_digest"),
                expected_data_version=int(fields["expected_data_version"]) if fields.get("expected_data_version") else None)
        return tov1050_preview_dto(tov1050_wear.preview(**args), sources)
    except HTTPException:
        raise
    except (ValueError, KeyError, TypeError, OSError) as exc:
        raise HTTPException(422, str(exc)) from exc


def _execute_legacy(operation, fields, uploads, line):
    cycle_date = fields.get("cycle_date") or None
    args = dict(files=uploads, line_group=line, cycle_date=cycle_date,
                accepted_conflict_ids=fields.get("accepted_conflict_ids", "[]"))
    if operation == "save":
        result = asyncio.run(wear_records.save_cycle(**args, line_class=fields.get("line_class") or None,
            expected_preview_digest=fields.get("expected_preview_digest"),
            preview_digest_value=fields.get("preview_digest"),
            expected_data_version=int(fields["expected_data_version"])))
        return result
    result = asyncio.run(calculation.upload_wear(**args, line="", track="", section="Mainline"))
    if operation == "export":
        # Unsaved export uses precisely the preview values, not a DB query.
        payload = {**result, "coverage": result["segments"]}
        from app.core.calculation.tov1050_wear_report import build_wear_workbook
        return Response(build_wear_workbook(payload), headers={"Content-Disposition": 'attachment; filename="Wire_Wear_Preview.xlsx"'})
    return result
