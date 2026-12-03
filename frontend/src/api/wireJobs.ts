import apiClient from './client';
import type { BackgroundJob } from '../types/api';

export type WireOperation = 'preview' | 'save' | 'export' | 'export_saved';
export interface WireJob extends BackgroundJob { error_status?: number; error_detail?: unknown; }
export interface WireJobState {
  job: WireJob | null;
  operation: WireOperation;
  submitting: boolean;
  paused: boolean;
  error: string | null;
}
interface Run {
  state: WireJobState;
  owner: string;
  invalidated: boolean;
  wake?: () => void;
}
const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
export const subscribeWireJobs = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const wireJobSnapshot = (owner: string): WireJobState | null => runs.get(owner)?.state ?? null;
const update = (run: Run, patch: Partial<WireJobState>) => {
  if (run.invalidated) return;
  const previous = run.state.job;
  if (previous && patch.job && ((!active(previous) && active(patch.job))
    || (previous.status === 'cancelling' && ['queued', 'running'].includes(patch.job.status)))) {
    patch = { ...patch, job: previous };
  }
  run.state = { ...run.state, ...patch }; emit();
};
const query = (owner: string) => ({ client_session_id: owner });
const base = '/calculation/wear/jobs';
const active = (job: WireJob) => ['queued', 'running', 'cancelling'].includes(job.status);
const transportError = (error: any) => !error?.response?.status || error.response.status >= 500 || error.response.status === 429;
const cancelled = () => new Error('工作已取消或此分頁已清除。');
const uploadSnapshots = new WeakMap<File, Promise<File>>();

export async function snapshotWireFiles(form: FormData): Promise<void> {
  const files = form.getAll('files');
  if (!files.length) return;
  const snapshots = [];
  for (const file of files) {
    if (typeof file === 'string') {
      snapshots.push(file);
      continue;
    }
    let snapshot = uploadSnapshots.get(file);
    if (!snapshot) {
      // Reading the bytes detaches the upload from Excel's on-disk file.
      snapshot = new Promise<File>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new File([reader.result as ArrayBuffer], file.name,
          { type: file.type, lastModified: file.lastModified }));
        reader.onerror = reader.onabort = () => reject(new Error(`無法讀取「${file.name}」。請確認檔案可讀取後，重新選取並預覽。`));
        reader.readAsArrayBuffer(file);
      });
      uploadSnapshots.set(file, snapshot);
      void snapshot.catch(() => uploadSnapshots.delete(file));
    }
    snapshots.push(await snapshot);
  }
  form.delete('files');
  for (const file of snapshots) form.append('files', file);
}

const pause = async (run: Run, message: string) => {
  update(run, { paused: true, error: message });
  await new Promise<void>(resolve => { run.wake = resolve; if (run.invalidated) resolve(); });
  run.wake = undefined;
  if (run.invalidated) throw cancelled();
  update(run, { paused: false, error: null });
};
export const retryWireJob = (owner: string) => runs.get(owner)?.wake?.();
export const cancelWireJob = async (owner: string): Promise<void> => {
  const run = runs.get(owner);
  if (!run?.state.job || run.invalidated) return;
  try {
    const response = await apiClient.post<WireJob>(`${base}/${run.state.job.job_id}/cancel`, null, { params: query(owner), timeout: 30_000 });
    update(run, { job: response.data, error: null });
    run.wake?.();
  } catch {
    update(run, { error: '暫時無法確認取消結果；請重試查詢同一工作。' });
  }
};
/** Clear ownership immediately; a late upload acknowledgement is cancelled too. */
export const invalidateWireJob = (owner: string): void => {
  const run = runs.get(owner);
  if (!run) return;
  if (run.state.job && active(run.state.job)) void cancelWireJob(owner);
  run.invalidated = true;
  run.wake?.();
  runs.delete(owner); emit();
};

/** Each request is short. Query retries never submit another calculation/save. */
export async function runWireJob<T>(system: 'tov640' | 'tov1050' | 'unified' | 'monthly', operation: WireOperation,
  form: FormData, owner = `wire-${crypto.randomUUID()}`, previewJobId?: string): Promise<T> {
  if (runs.has(owner)) throw new Error('此分頁已有工作，請等候完成或取消。');
  const run: Run = { owner, invalidated: false, state: { job: null, operation, submitting: true, paused: false, error: null } };
  runs.set(owner, run); emit();
  form.set('system', system); form.set('operation', operation); form.set('client_session_id', owner);
  try {
    if (system === 'monthly' && !previewJobId) {
      await snapshotWireFiles(form);
      if (run.invalidated) throw cancelled();
    }
    let response;
    try {
      if (previewJobId) {
        const request = {
          preview_job_id: previewJobId, client_session_id: owner, request_id: crypto.randomUUID(),
          preview_digest: form.get('preview_digest'), expected_revision: form.get('expected_revision'),
          reactivate_deleted: form.get('reactivate_deleted') === 'true',
        };
        for (;;) {
          try {
            response = await apiClient.post<WireJob>(`${base}/monthly-save`, request, { timeout: 30_000 });
            break;
          } catch (error) {
            if (!transportError(error)) throw error;
            await pause(run, '暫時無法確認保存工作，請重試同一筆提交。');
          }
        }
      } else {
        response = await apiClient.post<WireJob>(base, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: system === 'monthly' ? 300_000 : 30_000 });
      }
    } catch (error: any) {
      if (!error?.response?.status || error.response.status >= 500) throw new Error(operation === 'save'
        ? '未能確認保存工作的提交結果。請先檢查保存紀錄，避免重複保存。'
        : '未能確認工作的提交結果，請稍後再試。');
      throw error;
    }
    if (run.invalidated) {
      void apiClient.post(`${base}/${response.data.job_id}/cancel`, null, { params: query(owner), timeout: 30_000 }).catch(() => {});
      throw cancelled();
    }
    update(run, { submitting: false, job: response.data });
    let failures = 0;
    while (!run.invalidated) {
      const job = run.state.job!;
      if (job.status === 'ready') {
        try {
          const result = await apiClient.get<T>(`${base}/${job.job_id}/${operation.startsWith('export') ? 'download' : 'result'}`, {
            params: query(owner), timeout: 30_000, ...(operation.startsWith('export') ? { responseType: 'blob' as const } : {}),
          });
          if (run.invalidated) throw cancelled();
          if (system === 'monthly' && operation === 'preview') {
            return { ...result.data, preview_job_id: job.job_id } as T;
          }
          return result.data;
        } catch (error) {
          if (!transportError(error)) throw error;
          await pause(run, '結果暫時無法讀取；請重試查詢同一工作。');
          continue;
        }
      }
      if (!active(job)) {
        // Result preserves the server's original 409/422 structured diagnostic.
        if (job.status === 'failed') {
          if (job.error_status) throw Object.assign(new Error(job.error || '計算失敗'), { response: { status: job.error_status, data: { detail: job.error_detail ?? job.error } } });
          try {
            await apiClient.get(`${base}/${job.job_id}/result`, { params: query(owner), timeout: 30_000 });
          } catch (error) {
            if (!transportError(error)) throw error;
            await pause(run, '暫時無法讀取失敗原因；請重試查詢同一工作。');
            continue;
          }
          throw new Error(job.error || '計算失敗');
        }
        throw new Error(job.error || (job.status === 'cancelled' ? '工作已取消。' : '工作已過期，請重新預覽。'));
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (run.invalidated) break;
      if (!active(run.state.job!)) continue;
      try {
        const next = await apiClient.get<WireJob>(`${base}/${job.job_id}`, { params: query(owner), timeout: 30_000 });
        update(run, { job: next.data, error: null }); failures = 0;
      } catch (error) {
        if (!transportError(error)) throw error;
        if (++failures >= 3) { await pause(run, '暫時無法取得工作狀態；工作可能仍在執行。請重試查詢同一工作。'); failures = 0; }
      }
    }
    throw cancelled();
  } finally {
    if (runs.get(owner) === run) { runs.delete(owner); emit(); }
  }
}
