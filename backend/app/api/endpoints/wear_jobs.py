"""Short HTTP adapters for bounded Wire Calculator background work."""
from __future__ import annotations

import asyncio
from pathlib import Path
import uuid

from fastapi import APIRouter, HTTPException, Query, Request, UploadFile
from starlette.datastructures import UploadFile as StarletteUploadFile

from app.api.endpoints import analysis, calculation, tov1050_wear, wear_records
from app.core.background_jobs import JobCapacityError, JobExpired, JobMissing, JobNotReady
from app.core.wear_job_context import CURRENT_WEAR_JOB

router = APIRouter(prefix="/calculation/wear/jobs")


def _manager():
    # Resolve dynamically: the application lifespan may reopen the manager.
    return analysis.JOBS


def _integer(fields, name, required=False):
    value = fields.get(name)
    if value in (None, ""):
        if required:
            raise HTTPException(422, f"{name} is required")
        return None
    try:
        return int(value)
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, f"{name} must be an integer") from exc


def _execute(system, operation, fields, uploads):
    """Use the established API validation, digest and atomic save contracts."""
    if system == "monthly":
        from app.api.endpoints import wear_monthly

        line = fields.get("line_group", "")
        if not line:
            raise HTTPException(422, "line_group is required")
        args = dict(files=uploads, line_group=line, cycle_date=fields.get("cycle_date") or None)
        if operation == "preview":
            return wear_monthly.preview(**args)
        digest = fields.get("preview_digest")
        if not digest:
            raise HTTPException(422, "preview_digest is required")
        return wear_monthly.save(**args, preview_digest=digest,
            expected_revision=_integer(fields, "expected_revision", True),
            reactivate_deleted=fields.get("reactivate_deleted") == "true")
    if system == "unified":
        from app.api.endpoints.wear_unified import execute
        return execute(operation, fields, uploads)
    cycle_date = fields.get("cycle_date", "")
    version = _integer(fields, "expected_data_version", operation == "save")
    if system == "tov1050":
        digest = fields.get("preview_digest") or fields.get("expected_preview_digest")
        if operation == "export_saved":
            return tov1050_wear.export_saved(_integer(fields, "cycle_id", True))
        args = dict(files=uploads, manifest=fields.get("manifest", ""), cycle_date=cycle_date)
        if operation == "save":
            if not digest:
                raise HTTPException(422, "preview_digest is required")
            return tov1050_wear.save(**args, preview_digest=digest, expected_data_version=version)
        if operation == "export":
            return tov1050_wear.export_preview(**args, preview_digest=digest, expected_data_version=version)
        return tov1050_wear.preview(**args)
    line = fields.get("line_group", "")
    line_class = fields.get("line_class") or None
    if operation in {"export", "export_saved"}:
        return asyncio.run(wear_records.export_cycle_report(
            line_group=line or None, line_class=line_class, cycle_date=cycle_date or None))
    args = dict(files=uploads, line_group=line, cycle_date=cycle_date or None,
                accepted_conflict_ids=fields.get("accepted_conflict_ids", "[]"))
    if operation == "save":
        return asyncio.run(wear_records.save_cycle(**args, line_class=line_class,
            expected_preview_digest=fields.get("expected_preview_digest"),
            preview_digest_value=fields.get("preview_digest"), expected_data_version=version))
    if not line:
        raise HTTPException(422, "line_group is required")
    return asyncio.run(calculation.upload_wear(**args, line="", track="", section="Mainline"))


@router.post("", status_code=202)
async def submit(request: Request):
    manager = _manager()
    form = await request.form()
    paths = []
    try:
        fields = {key: str(value) for key, value in form.multi_items()
                  if not isinstance(value, StarletteUploadFile)}
        owner = fields.get("client_session_id", "").strip()
        system, operation = fields.get("system"), fields.get("operation")
        operations = {"preview", "save"} if system == "monthly" else {"preview", "save", "export", "export_saved"}
        if not owner or system not in {"tov640", "tov1050", "unified", "monthly"} or operation not in operations:
            raise HTTPException(422, "Provide client_session_id, system and a supported operation")
        files = form.getlist("files")
        if any(not isinstance(file, StarletteUploadFile) for file in files):
            raise HTTPException(422, "files must be uploaded workbooks")
        needs_files = operation in {"preview", "save"} or (system in {"tov1050", "unified"} and operation == "export")
        if len(files) > 24 or (needs_files and not files):
            raise HTTPException(422, "Provide 1–24 source files")
        with manager.lock:
            if manager.closed or sum(job.finished_at is None for job in manager.jobs.values()) >= 2:
                raise JobCapacityError("One job is running and one is queued; try again shortly")
        total = 0
        uses_calculation_limits = system in {"tov640", "monthly"}
        file_limit = calculation.MAX_WEAR_FILE_BYTES if uses_calculation_limits else tov1050_wear.MAX_FILE_BYTES
        total_limit = calculation.MAX_WEAR_TOTAL_BYTES if uses_calculation_limits else tov1050_wear.MAX_TOTAL_BYTES
        captured = []
        for file in files:
            path = manager.directory / f"wear-source-{uuid.uuid4().hex}"
            paths.append(path)
            count = 0
            with path.open("wb") as target:
                while chunk := await file.read(1024 * 1024):
                    total += len(chunk)
                    count += len(chunk)
                    if count > file_limit or total > total_limit:
                        raise HTTPException(413, "Wear upload exceeds source size limits")
                    target.write(chunk)
            captured.append((path, file.filename or "source.xlsx"))

        source_paths = tuple(paths)

        def work(context):
            token = CURRENT_WEAR_JOB.set(context)
            opened = []
            try:
                context.progress("validating", 0, len(captured), "files")
                for path, filename in captured:
                    opened.append(UploadFile(path.open("rb"), filename=filename))
                result = _execute(system, operation, fields, opened)
                context.check_cancelled() if not context.job.committed else None
                if operation in {"export", "export_saved"}:
                    context.progress("writing_report")
                    output = context.output_path()
                    output.write_bytes(result.body)
                    disposition = result.headers.get("content-disposition", "")
                    filename = disposition.split('filename="')[-1].rstrip('"') if 'filename="' in disposition else "Wire_Wear.xlsx"
                    context.job.path, context.job.filename = output, filename
                    return {"filename": filename}
                return result
            finally:
                for upload in opened:
                    upload.file.close()
                for path in source_paths:
                    manager._remove_artifact(path)
                CURRENT_WEAR_JOB.reset(token)

        result = manager.submit("export" if operation in {"export", "export_saved"} else f"wear_{operation}",
                                owner, lambda: work, artifacts=paths)
        paths = []  # Ownership transferred to the job.
        return result
    except JobCapacityError as exc:
        analysis._job_error(exc)
    finally:
        for path in paths:
            manager._remove_artifact(path)
        await form.close()


def monthly_preview_payload(manager, job_id, owner):
    try:
        job = manager.get(job_id, owner)
    except (JobMissing, JobExpired):
        raise HTTPException(409, '找不到批次預覽，請重新預覽')
    payload = job.work.get('monthly_preview')
    if job.status != 'ready' or not payload:
        raise HTTPException(409, '批次尚未完成預覽，請重新預覽')
    return payload


@router.delete('/{job_id}/monthly-preview', status_code=204)
async def release_monthly_preview(job_id: str, client_session_id: str = Query(..., min_length=1)):
    manager = _manager()
    with manager.lock:
        try:
            job = manager.get(job_id, client_session_id)
        except (JobMissing, JobExpired):
            return
        if job.status == 'ready' and job.work.pop('monthly_preview', None) is not None:
            job.retain_result = False
            manager.cleanup()


@router.post('/monthly-save', status_code=202)
async def save_monthly_preview(request: Request):
    from app.api.endpoints import wear_monthly
    from app.core.calculation.wear_monthly_ingest import load_roster

    fields = await request.json()
    if not isinstance(fields, dict):
        raise HTTPException(422, 'Invalid monthly save payload')
    owner = fields.get('client_session_id')
    job_id = fields.get('preview_job_id')
    request_id = fields.get('request_id')
    if not all(isinstance(value, str) and 0 < len(value) <= 128 for value in (owner, job_id, request_id)):
        raise HTTPException(422, 'Invalid monthly save identity')
    manager = _manager()
    with manager.lock:
        manager.cleanup()
        for job in manager.jobs.values():
            if job.client_session_id == owner and job.work.get('monthly_save_request') == request_id:
                if job.work['monthly_save_fields'] != fields:
                    raise HTTPException(409, '保存請求已變更')
                return manager.describe(job)
        payload = monthly_preview_payload(manager, job_id, owner)

        def work(context):
            token = CURRENT_WEAR_JOB.set(context)
            try:
                roster = load_roster(payload['line_group'])
                if sorted({row['metadata_fingerprint'] for row in roster}) != payload['metadata_fingerprints']:
                    raise HTTPException(409, 'Metadata 已變更，請重新預覽')
                return wear_monthly.save_preview_payload(payload, fields.get('preview_digest'),
                    _integer(fields, 'expected_revision', True), fields.get('reactivate_deleted') is True)
            finally:
                CURRENT_WEAR_JOB.reset(token)

        try:
            submitted = manager.submit('wear_save', owner, lambda: work)
        except JobCapacityError as exc:
            analysis._job_error(exc)
        job = manager.jobs[submitted['job_id']]
        job.work.update(monthly_save_request=request_id, monthly_save_fields=fields)
        return submitted


@router.get('/{job_id}/monthly-export')
async def export_monthly_preview(job_id: str, request: Request, client_session_id: str = Query(..., min_length=1)):
    from app.api.endpoints import wear_monthly
    manager = _manager()
    with manager.lock:
        payload = monthly_preview_payload(manager, job_id, client_session_id)
    content, revision = await wear_monthly.cancellable_export(request, wear_monthly.export_preview_content, payload)
    return wear_monthly.download(content, 'wear-batch', revision)


@router.get("/{job_id}")
async def status(job_id: str, client_session_id: str = Query(..., min_length=1)):
    return await analysis.get_job(job_id, client_session_id)


@router.get("/{job_id}/result")
async def result(job_id: str, client_session_id: str = Query(..., min_length=1)):
    manager = _manager()
    try:
        with manager.lock:
            job = manager.get(job_id, client_session_id)
            if job.status == "failed":
                raise HTTPException(job.error_status or 500, job.error_detail or job.error)
            if job.status != "ready":
                raise JobNotReady(job.error or "Job has not completed")
            return job.result
    except (JobMissing, JobExpired, JobNotReady) as exc:
        analysis._job_error(exc)


@router.post("/{job_id}/cancel")
async def cancel(job_id: str, client_session_id: str = Query(..., min_length=1)):
    return await analysis.cancel_job(job_id, client_session_id)


@router.get("/{job_id}/download")
async def download(job_id: str, client_session_id: str = Query(..., min_length=1)):
    return await analysis.download_job(job_id, client_session_id)
