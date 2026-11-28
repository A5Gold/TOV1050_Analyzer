import time

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pandas as pd

from app.api.endpoints import analysis as api
from app.core.background_jobs import JobManager
from app.core.exception_report_review import review_threshold_metadata
from app.core.tov1050_report_export import export_analysis_report


def _wait(client, job_id, status):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        response = client.get(f"/jobs/{job_id}", params={"client_session_id": "review"})
        job = response.json()
        if job["status"] in {"ready", "failed"}:
            assert job["status"] == status, job
            return job
        time.sleep(0.01)
    raise AssertionError("report review timed out")


def test_review_restores_report_context_alarms_saved_thresholds_and_details(tmp_path, monkeypatch):
    manager = JobManager(tmp_path)
    monkeypatch.setattr(api, "JOBS", manager)

    def reject_raw(*args, **kwargs):
        raise AssertionError("report review must not read raw data or run detection")

    monkeypatch.setattr(api, "_analyze_sync", reject_raw)
    app = FastAPI()
    app.include_router(api.router)
    context = {"line": "KTL", "track": "DT", "section": "Mainline", "task_no": "D1",
               "station_start": "KWT", "station_end": "TIK", "date_str": "2026-11-28"}
    row_metadata = {**context, "Section": context["section"], "task_run_date": context["date_str"]}
    reported = {"id": "KTL-D1-1", "exception type": "Low Height", "level": "L1", "FromM": 1000.25,
                "ToM": 1000.75, "length": 0.5, "maxValue": 4780.25, "maxLocation": 1000.375}
    segments = [{"from_m": 0.0, "to_m": 6000.0, "metric": "height", "exception_type": "Low Height",
                 "level": "L1", "value": 4800.125}]
    chart = pd.DataFrame({"Chainage": range(6001), "height1": [4900.0] * 6001})
    stream = export_analysis_report(
        {"Low Height": pd.DataFrame([{**row_metadata, **reported}])},
        chart_df=chart, metadata={**context, **review_threshold_metadata({"threshold_segments": segments})},
        line="KTL",
    )
    try:
        with TestClient(app) as client:
            started = client.post("/analyze/report-review/jobs", params={"client_session_id": "review"},
                                  files={"file": ("review.xlsx", stream.getvalue())})
            assert started.status_code == 202, started.text
            job_id = started.json()["job_id"]
            _wait(client, job_id, "ready")
            result = client.get(f"/jobs/{job_id}/result", params={"client_session_id": "review"}).json()
            assert result["report_review_job_id"] == job_id
            assert result["params"] == {**context, "file_path": "review.xlsx", "date_str": "20261128"}
            assert result["report_diagnostics"] == []
            assert all(result["exceptions"]["Low Height"][0][key] == value for key, value in reported.items())
            assert result["threshold_segments"] == segments
            assert result["chart_resolution"]["source_points"] == 6001
            assert result["chart_resolution"]["returned_points"] <= 5000
            detail_url = f"/analyze/report-review/jobs/{job_id}/chart"
            query = {"client_session_id": "review", "from_m": 1000, "to_m": 1002}
            detail = client.get(detail_url, params=query).json()
            assert detail["chart_data"]["Chainage"] == [1000, 1001, 1002]
            assert detail["threshold_segments"] == [{**segments[0], "from_m": 1000, "to_m": 1002}]
            assert client.get(detail_url, params={**query, "client_session_id": "another"}).status_code == 404
    finally:
        manager.close()


def test_review_rejects_nonreport_workbook(tmp_path, monkeypatch):
    manager = JobManager(tmp_path)
    monkeypatch.setattr(api, "JOBS", manager)
    app = FastAPI()
    app.include_router(api.router)
    try:
        with TestClient(app) as client:
            response = client.post("/analyze/report-review/jobs", params={"client_session_id": "review"},
                                   files={"file": ("review.xlsx", b"invalid workbook")})
            assert response.status_code == 202
            job = _wait(client, response.json()["job_id"], "failed")
            assert job["error_code"] == "INVALID_REPORT_SCHEMA"
    finally:
        manager.close()
