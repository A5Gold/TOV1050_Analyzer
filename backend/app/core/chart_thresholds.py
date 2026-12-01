"""Threshold lines resolved by the detector, independent of exception selection."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .analyzers import ExceptionDetector


def build_threshold_segments(frame, thresholds, detector=None, line=None, track=None):
    """Capture signed threshold runs from the already mapped analysis frame.

    Undefined classes inherit 'both' only through the detector's resolver;
    explicitly configured NaN levels remain absent. Context/gap/pass changes
    split runs, so the chart never draws a threshold across unrelated passes.
    """
    if (frame.empty or "Chainage" not in frame or "Class" not in frame
            or not isinstance(thresholds, pd.DataFrame) or thresholds.empty):
        return []
    detector = detector or ExceptionDetector(None)
    positions = pd.to_numeric(frame["Chainage"], errors="coerce").to_numpy(dtype=float, na_value=np.nan)
    location_l1 = pd.Series(np.nan, index=frame.index, dtype=float)
    metadata_manager = getattr(detector, "meta_mgr", None)
    if metadata_manager is not None and hasattr(metadata_manager, "get_location_specific_low_height"):
        resolved_line = line
        if resolved_line is None:
            for column in ("Line", "line"):
                if column in frame and frame[column].notna().any():
                    resolved_line = frame.loc[frame[column].notna(), column].iloc[0]
                    break
        resolved_track = track
        if resolved_track is None:
            for column in ("Track", "track"):
                if column in frame and frame[column].notna().any():
                    resolved_track = frame.loc[frame[column].notna(), column].iloc[0]
                    break
        if resolved_line is not None and resolved_track is not None:
            location_l1 = metadata_manager.get_location_specific_low_height(
                resolved_line, resolved_track, frame["Chainage"]
            )
    changes = np.zeros(len(frame), dtype=bool)
    changes[0] = True
    for column in ("Class", "Track Type", "metadata_segment_id", "segment_id", "pass_id"):
        if column not in frame:
            continue
        values = frame[column].reset_index(drop=True)
        previous = values.shift()
        same = values.eq(previous) | (values.isna() & previous.isna())
        changes |= ~same.fillna(False).to_numpy(dtype=bool)
    if "source_row_number" in frame:
        source = pd.to_numeric(frame["source_row_number"], errors="coerce").to_numpy(dtype=float, na_value=np.nan)
        changes[1:] |= np.diff(source) != 1
    invalid = ~np.isfinite(positions)
    changes |= invalid
    changes[1:] |= invalid[:-1]
    starts = np.flatnonzero(changes)
    context = frame.iloc[starts].reset_index(drop=True)

    def segment_bounds(segment_starts):
        segment_ends = np.r_[segment_starts[1:], len(frame)]
        output_bounds = []
        for start, end in zip(segment_starts, segment_ends):
            values = positions[start:end]
            finite = values[np.isfinite(values)]
            output_bounds.append((float(finite.min()), float(finite.max())) if len(finite) else None)
        return output_bounds

    bounds = segment_bounds(starts)
    location_values = location_l1.reset_index(drop=True)
    location_same_as_previous = (
        location_values.eq(location_values.shift())
        | (location_values.isna() & location_values.shift().isna())
    )
    location_changes = ~location_same_as_previous.fillna(False).to_numpy(dtype=bool)
    location_changes[0] = False

    output = []
    for metric, exception_type, levels in (
        ("height", "Low Height", ("L1", "L2")),
        ("height", "High Height", ("L1", "L2")),
        ("wear", "Wire Wear", ("L1", "L2")),
        ("stagger", "Stagger Left", ("L1", "L2", "L3")),
        ("stagger", "Stagger Right", ("L1", "L2", "L3")),
    ):
        for level in levels:
            bound = f"Stagger {level}" if metric == "stagger" else f"{exception_type} {level}"
            segment_starts = starts
            segment_context = context
            segment_domains = bounds
            segment_location_l1 = location_values.iloc[starts].to_numpy(dtype=float, na_value=np.nan)
            is_location_low_height = location_l1.notna().any()
            if exception_type == "Low Height" and is_location_low_height and level in {"L1", "L2"}:
                segment_starts = np.flatnonzero(changes | location_changes)
                segment_context = frame.iloc[segment_starts].reset_index(drop=True)
                segment_domains = segment_bounds(segment_starts)
                segment_location_l1 = location_values.iloc[segment_starts].to_numpy(dtype=float, na_value=np.nan)
            if metric == "stagger":
                resolved = np.full(len(segment_context), np.nan)
                for track_type in detector._stagger_track_types(segment_context, thresholds, exception_type):
                    values = detector._get_vectorized_threshold(segment_context, thresholds, exception_type, bound,
                                                                track_type=track_type)
                    mask = segment_context["Track Type"].eq(track_type).to_numpy()
                    resolved[mask] = values.to_numpy(dtype=float, na_value=np.nan)[mask]
                # Right-hand detector uses -threshold; left uses +threshold.
                if exception_type == "Stagger Right":
                    resolved = -resolved
            else:
                resolved = detector._get_vectorized_threshold(segment_context, thresholds, exception_type, bound)
                if exception_type == "Low Height" and level == "L1":
                    override_mask = np.isfinite(segment_location_l1)
                    resolved[override_mask] = segment_location_l1[override_mask]
                elif exception_type == "Low Height" and level == "L2":
                    resolved[np.isfinite(segment_location_l1)] = np.nan
            for domain, value in zip(segment_domains, resolved):
                if domain is not None and np.isfinite(value):
                    output.append({"from_m": domain[0], "to_m": domain[1], "metric": metric,
                                   "exception_type": exception_type, "level": level, "value": float(value)})
    return output


def clip_threshold_segments(segments, from_m=None, to_m=None):
    if from_m is not None and to_m is not None and from_m > to_m:
        return []
    output = []
    for segment in segments:
        start = segment["from_m"] if from_m is None else max(segment["from_m"], from_m)
        end = segment["to_m"] if to_m is None else min(segment["to_m"], to_m)
        if start <= end:
            output.append({**segment, "from_m": start, "to_m": end})
    return output
