"""TOV1050 TL statistics using the authoritative wide intervals.

This adapter deliberately does not use the TOV640 primary-TL resolver: each
input contributes once to every active TL. Full raw observations retain their
row identity; the report adapter supplies equal-weight representative rows.
"""
from __future__ import annotations

import hashlib
import math
import re

import numpy as np
import pandas as pd

from app.core.line_registry import LINE_CATALOG, LineContext
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider

from .wear_calculator import calculate_wear_percentage, calculate_wear_statistics


def _row_wear(frame: pd.DataFrame) -> np.ndarray:
    channels = [name for name in ("wear1", "wear2", "wear3", "wear4") if name in frame]
    if channels:
        # Same row minimum as the exception/export pipeline. A nonfinite channel
        # cannot become a valid measurement merely by being the row minimum.
        values = frame[channels].apply(pd.to_numeric, errors="coerce")
        return values.min(axis=1, skipna=True).to_numpy(dtype=float)
    if "wear_min" not in frame:
        raise ValueError("Full raw wear input requires wear1..wear4 or wear_min")
    return pd.to_numeric(frame["wear_min"], errors="coerce").to_numpy(dtype=float)


def calculate_tov1050_wear(
    frame: pd.DataFrame,
    *,
    context: LineContext,
    task_no: str,
    source_sha256: str,
    provider: WideExcelEnrichmentProvider,
    source_filename: str = "",
    acquisition_date: str = "",
    statistics_mode: str = "full_raw",
) -> dict:
    """Return records, audit and provenance for one explicit statistics mode.

    Full raw input comes from the CSV loader or a verified analysis session;
    report input comes from the representative report adapter. No downsampling,
    chainage deduplication or task merging occurs here. Invalid rows are counted. As in
    the existing wear engine, finite wear values have no new physical cutoff.
    """
    if LINE_CATALOG.get(context.line, {}).get("source_system") != "TOV1050":
        raise ValueError("TOV1050 raw wear requires a TOV1050 parent line")
    if not context.branch or not context.direction or not context.legacy_session:
        raise ValueError("TOV1050 raw wear requires branch and direction context")
    if not isinstance(provider, WideExcelEnrichmentProvider):
        raise ValueError("TOV1050 raw wear requires authoritative wide metadata")
    if not str(task_no).strip():
        raise ValueError("TOV1050 raw wear requires task_no")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", source_sha256):
        raise ValueError("Full raw source requires a SHA-256 digest")
    mode = str(frame.attrs.get("chart_data_mode", frame.attrs.get("statistics_mode", "raw")))
    if statistics_mode not in {"full_raw", "report_chainage_median"}:
        raise ValueError("Unknown wear statistics mode")
    if statistics_mode == "full_raw" and mode not in {"raw", "full_raw"}:
        raise ValueError("Wear averaging requires full raw samples, not median/chart data")
    if "Chainage" not in frame:
        raise ValueError("Full raw wear input requires Chainage in metres")
    provider.verify_sources()
    metadata = provider.context(context.line, context.legacy_session, context.wire_track)
    positions = pd.to_numeric(frame["Chainage"], errors="coerce").to_numpy(dtype=float)
    wear = _row_wear(frame)
    finite_position = np.isfinite(positions)
    finite_wear = np.isfinite(wear)
    valid = finite_position & finite_wear
    row_origin = "source_row_number" if "source_row_number" in frame else "frame_position"
    if row_origin == "source_row_number":
        rows = pd.to_numeric(frame["source_row_number"], errors="coerce").to_numpy(dtype=float)
        if (not np.isfinite(rows).all() or (rows <= 0).any()
                or (rows != np.floor(rows)).any() or pd.Series(rows).duplicated().any()):
            raise ValueError("Raw source_row_number must contain unique positive integers")
        rows = rows.astype(np.int64)
    else:
        rows = np.arange(1, len(frame) + 1, dtype=np.int64)

    # Union the atoms for each TL. This retains mixed endpoint closure and
    # prevents a shared closed endpoint being counted twice for the same TL.
    tl_atoms: dict[str, list[dict]] = {}
    for atom in metadata["atoms"]:
        for tl in atom["active_tension_lengths"]:
            tl_atoms.setdefault(tl, []).append(atom)
    membership = np.zeros(len(frame), dtype=np.int32)
    records = []
    for tl, atoms in sorted(tl_atoms.items()):
        mask = np.zeros(len(frame), dtype=bool)
        matched_atoms = []
        for atom in atoms:
            left = positions >= atom["from_m"] if atom["closed"] in {"both", "left"} else positions > atom["from_m"]
            right = positions <= atom["to_m"] if atom["closed"] in {"both", "right"} else positions < atom["to_m"]
            hit = valid & left & right
            mask |= hit
            if hit.any():
                matched_atoms.append(atom)
        count = int(mask.sum())
        if not count:
            continue
        membership += mask
        samples = wear[mask]
        avg, sd = calculate_wear_statistics(samples.tolist())
        try:
            wear_sum = math.fsum(float(x) for x in samples)
            exact_mean = wear_sum / count
            sum_squares = math.fsum(float(x) ** 2 for x in samples)
            m2 = math.fsum((float(x) - exact_mean) ** 2 for x in samples)
        except OverflowError as exc:
            raise ValueError("Full raw wear sufficient statistics must be finite") from exc
        if not all(math.isfinite(x) for x in (exact_mean, wear_sum, sum_squares, m2)):
            raise ValueError("Full raw wear sufficient statistics must be finite")
        identity = hashlib.sha256()
        identity.update(f"{source_sha256.lower()}:{context.line}:{context.branch}:{context.wire_track}:{tl}:".encode())
        identity.update(rows[mask].astype("<i8").tobytes())
        records.append({
            "line": context.line, "branch": context.branch,
            "direction": context.direction, "track": context.wire_track,
            "tension_length": tl, "task_no": str(task_no).strip(),
            "acquisition_date": acquisition_date,
            "from_m": min(a["from_m"] for a in atoms),
            "to_m": max(a["to_m"] for a in atoms),
            "physical_intervals": [{"track": context.wire_track, "from_m": a["from_m"],
                "to_m": a["to_m"], "closed": a["closed"]} for a in atoms],
            "geometry_mode": "authoritative_intervals",
            "observed_from_m": float(positions[mask].min()),
            "observed_to_m": float(positions[mask].max()),
            "sample_count": count, "avg_wear_min": avg, "sd": sd,
            "wear_percentage": calculate_wear_percentage(avg),
            "mean_remaining_exact": exact_mean, "wear_sum": wear_sum,
            "wear_sum_squares": sum_squares, "m2": m2,
            "measurement_identity_digest": identity.hexdigest(),
            "metadata_source_rows": sorted({a["excel_row"] for a in matched_atoms}),
        })
    provider.verify_sources()
    return {
        "records": records,
        "audit": {
            "input_rows": len(frame),
            "invalid_chainage_rows": int((~finite_position).sum()),
            "invalid_wear_rows": int((finite_position & ~finite_wear).sum()),
            "unmapped_rows": int((valid & (membership == 0)).sum()),
            "accepted_rows": int((membership > 0).sum()),
            "expanded_tl_samples": int(membership.sum()),
            "overlap_rows": int((membership > 1).sum()),
        },
        "provenance": {
            "source_sha256": source_sha256.lower(), "source_filename": source_filename,
            "source_row_identity": row_origin,
            "metadata_sha256": provider.digest, "metadata_path": str(provider.path),
            "metadata_source_sheet": metadata["source_sheet"],
            "enrichment_version": provider.version, "statistics_mode": statistics_mode,
            "overlap_policy": "all_active_tension_lengths", "chainage_unit": "m",
            "geometry": {"original_thickness_mm": 13.2, "radius_mm": 6.6, "area_mm2": 120.0},
        },
    }
