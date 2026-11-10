import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../client';
import { cancelWireJob, invalidateWireJob, retryWireJob, runWireJob, wireJobSnapshot } from '../wireJobs';
vi.mock('../client', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
const queued = { job_id: 'job-1', status: 'queued', stage: 'queued', elapsed_seconds: 0, kind: 'wear_preview' };
const ready = { ...queued, status: 'ready' };
const owner = 'wire-test-owner';
const tick = async (ms = 1000) => { await vi.advanceTimersByTimeAsync(ms); };
describe('Wire short HTTP job adapter', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
  afterEach(() => { invalidateWireJob(owner); vi.useRealTimers(); });
  it('提交一次並以短HTTP輪詢，成功取回原API結果', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: queued });
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: ready }).mockResolvedValueOnce({ data: { records: [1] } });
    const form = new FormData(); form.append('preview_digest', 'digest');
    const pending = runWireJob('tov640', 'save', form, owner);
    await tick();
    expect(await pending).toEqual({ records: [1] });
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(form.get('client_session_id')).toBe(owner);
    expect(form.get('operation')).toBe('save');
    expect(form.get('preview_digest')).toBe('digest');
    expect(apiClient.get).toHaveBeenLastCalledWith('/calculation/wear/jobs/job-1/result', expect.objectContaining({ timeout: 30000, params: { client_session_id: owner } }));
    expect(wireJobSnapshot(owner)).toBeNull();
  });
  it('查詢網路失敗保留同一job，使用者重試不重送保存', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: queued });
    vi.mocked(apiClient.get).mockRejectedValue(new Error('Network Error'));
    const pending = runWireJob('tov640', 'save', new FormData(), owner);
    await tick(3000);
    expect(wireJobSnapshot(owner)?.paused).toBe(true);
    expect(wireJobSnapshot(owner)?.job?.job_id).toBe('job-1');
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: ready }).mockResolvedValueOnce({ data: { cycle_id: 9 } });
    retryWireJob(owner); await tick();
    expect(await pending).toEqual({ cycle_id: 9 });
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });
  it('下載失敗重試同一artifact而不重建export', async () => {
    const blob = new Blob(['xlsx']);
    vi.mocked(apiClient.post).mockResolvedValue({ data: ready });
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ data: blob });
    const pending = runWireJob('tov1050', 'export_saved', new FormData(), owner);
    await tick(0);
    expect(wireJobSnapshot(owner)?.paused).toBe(true);
    retryWireJob(owner); await tick(0);
    expect(await pending).toBe(blob);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.get).toHaveBeenLastCalledWith('/calculation/wear/jobs/job-1/download', expect.objectContaining({ responseType: 'blob' }));
  });
  it('取消若工作已提交ready仍讀取成功結果，避免誤報已撤銷', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: queued }).mockResolvedValueOnce({ data: ready });
    vi.mocked(apiClient.get).mockResolvedValue({ data: { cycle_id: 8 } });
    const pending = runWireJob('tov640', 'save', new FormData(), owner);
    await tick(0); await cancelWireJob(owner); await tick();
    // The poll may refresh once after cancel, but ready result is authoritative.
    if (wireJobSnapshot(owner)?.job?.status !== 'ready' && wireJobSnapshot(owner)) {
      vi.mocked(apiClient.get).mockResolvedValueOnce({ data: ready }).mockResolvedValueOnce({ data: { cycle_id: 8 } }); await tick();
    }
    expect(await pending).toEqual({ cycle_id: 8 });
  });
  it('取消ready回應不被較早的在途running狀態覆蓋', async () => {
    let resolvePoll!: (value: any) => void;
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: queued }).mockResolvedValueOnce({ data: ready });
    vi.mocked(apiClient.get).mockImplementationOnce(() => new Promise(resolve => { resolvePoll = resolve; })).mockResolvedValueOnce({ data: { cycle_id: 10 } });
    const pending = runWireJob('tov640', 'save', new FormData(), owner);
    await tick();
    await cancelWireJob(owner);
    expect(wireJobSnapshot(owner)?.job?.status).toBe('ready');
    resolvePoll({ data: { ...queued, status: 'running' } }); await tick(0);
    expect(await pending).toEqual({ cycle_id: 10 });
    expect(apiClient.post).toHaveBeenCalledTimes(2);
  });
  it('伺服器保存drift維持409及structured detail', async () => {
    const conflict = { response: { status: 409, data: { detail: { code: 'VERSION_DRIFT' } } } };
    vi.mocked(apiClient.post).mockResolvedValue({ data: { ...queued, status: 'failed', error_status: 409 } });
    vi.mocked(apiClient.get).mockRejectedValue(conflict);
    await expect(runWireJob('tov640', 'save', new FormData(), owner)).rejects.toMatchObject({ response: { status: 409 } });
  });
  it('清除分頁使晚提交ack失效並取消該job', async () => {
    let acknowledge!: (value: any) => void;
    vi.mocked(apiClient.post).mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve; }));
    vi.mocked(apiClient.post).mockResolvedValue({ data: { ...queued, status: 'cancelled' } });
    const pending = runWireJob('tov640', 'preview', new FormData(), owner);
    const rejected = expect(pending).rejects.toThrow('分頁已清除');
    invalidateWireJob(owner); acknowledge({ data: queued });
    await rejected;
    expect(apiClient.post).toHaveBeenCalledWith('/calculation/wear/jobs/job-1/cancel', null, expect.objectContaining({ params: { client_session_id: owner } }));
    expect(wireJobSnapshot(owner)).toBeNull();
  });
  it('容量限制保留429診斷，不自動排入另一個工作', async () => {
    const full = { response: { status: 429, data: { detail: 'One running, one queued' } } };
    vi.mocked(apiClient.post).mockRejectedValue(full);
    await expect(runWireJob('tov640', 'preview', new FormData(), owner)).rejects.toBe(full);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });
  it('未確認保存提交時不自動重送，要求檢查Records', async () => {
    vi.mocked(apiClient.post).mockRejectedValue(new Error('Network Error'));
    await expect(runWireJob('tov640', 'save', new FormData(), owner)).rejects.toThrow('先檢查保存紀錄');
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });
});
