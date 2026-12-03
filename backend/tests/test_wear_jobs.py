"""Wire jobs exercise real multipart/worker transport without large fixtures."""
from threading import Event
import time

from fastapi import HTTPException, Response
from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.api.endpoints import analysis, wear_jobs, calculation, tov1050_wear, wear_monthly, wear_records
from app.core.background_jobs import JobManager
from app.core.wear_job_context import wear_progress, wear_publish

BASE = "/api/calculation/wear/jobs"
OWNER = {"client_session_id": "wire-a"}


@pytest.fixture
def manager(tmp_path, monkeypatch):
    manager = JobManager(tmp_path / "jobs")
    monkeypatch.setattr(analysis, "JOBS", manager)
    yield manager
    manager.close()


def submit(client, **fields):
    data = dict(system="tov640", operation="preview", line_group="EAL", cycle_date="2026-10-07", **OWNER)
    data.update(fields)
    files = [] if data["operation"] == "export_saved" else [("files", ("source.xlsx", b"source"))]
    response = client.post(BASE, data=data, files=files)
    assert response.status_code == 202, response.text
    return response.json()["job_id"]


def finish(manager, job_id):
    manager.jobs[job_id].future.result(timeout=5)


def test_monthly_save_reuses_owned_preview_and_is_idempotent(manager, monkeypatch):
    from app.core.calculation import wear_monthly_ingest
    from app.core.wear_job_context import CURRENT_WEAR_JOB

    payload = {'line_group': 'EAL', 'metadata_fingerprints': ['current'], 'preview_digest': 'digest'}
    calls = []

    def preview(**_):
        job = CURRENT_WEAR_JOB.get().job
        job.work['monthly_preview'] = payload
        job.retain_result = True
        return {'preview_digest': 'digest'}

    def save(*args):
        calls.append(args)
        return {'revision': 1}

    monkeypatch.setattr(wear_monthly, 'preview', preview)
    monkeypatch.setattr(wear_monthly, 'save_preview_payload', save)
    monkeypatch.setattr(wear_monthly_ingest, 'load_roster', lambda _: [{'metadata_fingerprint': 'current'}])
    with TestClient(app) as client:
        preview_id = submit(client, system='monthly')
        finish(manager, preview_id)
        manager.jobs[preview_id].finished_at -= 2 * manager.ttl_seconds
        manager.cleanup()
        request = dict(OWNER, preview_job_id=preview_id, request_id='request-1',
                       preview_digest='digest', expected_revision=0, reactivate_deleted=False)
        assert client.post(BASE+'/monthly-save', json={**request, 'client_session_id': 'other'}).status_code == 409
        first = client.post(BASE+'/monthly-save', json=request)
        assert first.status_code == 202
        save_id = first.json()['job_id']
        finish(manager, save_id)
        repeated = client.post(BASE+'/monthly-save', json=request)
        assert repeated.json()['job_id'] == save_id
        assert client.post(BASE+'/monthly-save', json={**request, 'expected_revision': 1}).status_code == 409
        assert calls == [(payload, 'digest', 0, False)]
        assert client.delete(f'{BASE}/{preview_id}/monthly-preview', params=OWNER).status_code == 204
        assert preview_id not in manager.jobs


def test_short_submission_owner_progress_health_cancel_and_cleanup(manager, monkeypatch):
    entered, release = Event(), Event()
    def execute(*args):
        wear_progress("parsing_reports", 1, 12, "files")
        entered.set()
        assert release.wait(4)
        wear_progress("aggregating")
        return {"records": []}
    monkeypatch.setattr(wear_jobs, "_execute", execute)
    with TestClient(app) as client:
        job_id = submit(client)
        assert entered.wait(2)
        try:
            state = client.get(f"{BASE}/{job_id}", params=OWNER).json()
            assert state["stage"] == "parsing_reports"
            assert state["processed"] == 1
            assert client.get("/api/health").status_code == 200
            assert client.get(f"{BASE}/{job_id}", params={"client_session_id": "other"}).status_code == 404
            assert client.get(f"{BASE}/{job_id}/result", params=OWNER).status_code == 409
            assert client.post(f"{BASE}/{job_id}/cancel", params=OWNER).json()["status"] == "cancelling"
        finally:
            release.set()
        finish(manager, job_id)
        assert manager.jobs[job_id].status == "cancelled"
        assert not list(manager.directory.glob("wear-source-*"))


@pytest.mark.parametrize("system", ["tov640", "tov1050"])
@pytest.mark.parametrize("operation", ["preview", "save", "export", "export_saved"])
def test_dispatches_both_systems_and_original_results(manager, monkeypatch, system, operation):
    calls = []
    def sync(**kwargs):
        calls.append(kwargs)
        return {"records": [{"avg_wear_min": 12.3}], "preview_digest": "same"}
    async def async_call(**kwargs):
        return sync(**kwargs)
    def exported(*args, **kwargs):
        calls.append(kwargs)
        return Response(b"xlsx-content", headers={"Content-Disposition": 'attachment; filename="wear.xlsx"'})
    async def async_export(**kwargs):
        return exported(**kwargs)
    monkeypatch.setattr(calculation, "upload_wear", async_call)
    monkeypatch.setattr(wear_records, "save_cycle", async_call)
    monkeypatch.setattr(wear_records, "export_cycle_report", async_export)
    monkeypatch.setattr(tov1050_wear, "preview", sync)
    monkeypatch.setattr(tov1050_wear, "save", sync)
    monkeypatch.setattr(tov1050_wear, "export_preview", exported)
    monkeypatch.setattr(tov1050_wear, "export_saved", exported)
    with TestClient(app) as client:
        job_id = submit(client, system=system, operation=operation, manifest="[]", cycle_id="3",
                        expected_preview_digest="same", preview_digest="same", expected_data_version="7")
        finish(manager, job_id)
        response = client.get(f"{BASE}/{job_id}/result", params=OWNER)
        assert response.status_code == 200, response.text
        if operation.startswith("export"):
            downloaded = client.get(f"{BASE}/{job_id}/download", params=OWNER)
            assert downloaded.content == b"xlsx-content"
            assert "wear.xlsx" in downloaded.headers["content-disposition"]
        else:
            assert response.json()["records"][0]["avg_wear_min"] == 12.3
            assert calls[0]["files"][0].filename == "source.xlsx"
            if operation == "save":
                assert calls[0]["expected_data_version"] == 7
        assert not list(manager.directory.glob("wear-source-*"))


@pytest.mark.parametrize("status,detail", [(409, "version changed"), (422, {"blocking_reasons": ["bad_metadata"], "unresolved": ["TL1"]})])
def test_failure_preserves_http_status_and_structured_detail(manager, monkeypatch, status, detail):
    def failed(*args):
        raise HTTPException(status, detail)
    monkeypatch.setattr(wear_jobs, "_execute", failed)
    with TestClient(app) as client:
        job_id = submit(client)
        finish(manager, job_id)
        state = client.get(f"{BASE}/{job_id}", params=OWNER).json()
        assert state["error_status"] == status
        assert state["error_detail"] == detail
        result = client.get(f"{BASE}/{job_id}/result", params=OWNER)
        assert result.status_code == status
        assert result.json()["detail"] == detail


def test_monthly_jobs_preserve_automatic_date_digest_revision_and_reactivation(manager, monkeypatch):
    calls = []

    def preview(**fields):
        calls.append(fields)
        return {"preview_digest": "monthly-digest", "expected_revision": 4}

    def save(**fields):
        calls.append(fields)
        return wear_publish(lambda: {"revision": 5})

    monkeypatch.setattr(wear_monthly, "preview", preview)
    monkeypatch.setattr(wear_monthly, "save", save)
    with TestClient(app) as client:
        preview_id = submit(client, system="monthly", cycle_date="")
        finish(manager, preview_id)
        result = client.get(f"{BASE}/{preview_id}/result", params=OWNER).json()
        assert calls[0]["cycle_date"] is None
        assert calls[0]["line_group"] == "EAL"
        assert calls[0]["files"][0].filename == "source.xlsx"

        save_id = submit(client, system="monthly", operation="save", cycle_date="",
                         preview_digest=result["preview_digest"], expected_revision=result["expected_revision"],
                         reactivate_deleted="true")
        finish(manager, save_id)
        assert client.get(f"{BASE}/{save_id}/result", params=OWNER).json() == {"revision": 5}
        assert calls[1]["cycle_date"] is None
        assert calls[1]["preview_digest"] == "monthly-digest"
        assert calls[1]["expected_revision"] == 4
        assert calls[1]["reactivate_deleted"] is True
        assert client.post(f"{BASE}/{save_id}/cancel", params=OWNER).json()["status"] == "ready"


def test_queued_cancel_capacity_expiry_and_commit_cancellation_order(manager, monkeypatch):
    entered, release = Event(), Event()
    commits = []
    def execute(*args):
        entered.set()
        assert release.wait(4)
        return wear_publish(lambda: commits.append("commit") or {"saved": True})
    monkeypatch.setattr(wear_jobs, "_execute", execute)
    with TestClient(app) as client:
        first = submit(client)
        assert entered.wait(2)
        try:
            second = submit(client)
            rejected = client.post(BASE, data={**OWNER, "system": "tov640", "operation": "preview"},
                files={"files": ("third.xlsx", b"x")})
            assert rejected.status_code == 429
            assert client.post(f"{BASE}/{second}/cancel", params=OWNER).json()["status"] == "cancelled"
        finally:
            release.set()
        finish(manager, first)
        assert commits == ["commit"]
        assert client.post(f"{BASE}/{first}/cancel", params=OWNER).json()["status"] == "ready"
        assert client.get(f"{BASE}/{first}/result", params=OWNER).json() == {"saved": True}
        manager.ttl_seconds = 0
        assert client.get(f"{BASE}/{first}", params=OWNER).status_code == 410
        assert client.get(f"{BASE}/{first}", params={"client_session_id": "other"}).status_code == 404


def test_cancel_before_publish_does_not_commit(manager, monkeypatch):
    entered, release = Event(), Event()
    commits = []
    def execute(*args):
        entered.set()
        assert release.wait(4)
        return wear_publish(lambda: commits.append(True))
    monkeypatch.setattr(wear_jobs, "_execute", execute)
    with TestClient(app) as client:
        job_id = submit(client, operation="save", expected_data_version="0", preview_digest="test")
        assert entered.wait(2)
        client.post(f"{BASE}/{job_id}/cancel", params=OWNER)
        release.set()
        finish(manager, job_id)
        assert not commits
        assert manager.jobs[job_id].status == "cancelled"


def test_unified_job_accepts_optional_date_and_routes_original_fields(manager,monkeypatch):
    from app.api.endpoints import wear_unified
    calls = []
    def execute(operation, fields, uploads):
        calls.append((operation,fields,uploads[0].file.read()))
        return {'cycle_date':'2026-11-05','line_group':'TKL','namespace':'tov1050','records':[]}
    monkeypatch.setattr(wear_unified,'execute',execute)
    with TestClient(app) as client:
        job_id=submit(client,system='unified',line_group='TKL',cycle_date='')
        finish(manager,job_id)
        result=client.get(f'{BASE}/{job_id}/result',params=OWNER)
        assert result.status_code==200
        assert result.json()['cycle_date']=='2026-11-05'
        assert calls[0][1]['cycle_date']==''
        assert calls[0][2]==b'source'
