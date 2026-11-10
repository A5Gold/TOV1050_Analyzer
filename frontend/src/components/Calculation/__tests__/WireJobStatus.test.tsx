import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../../../api/client';
import { invalidateWireJob, runWireJob } from '../../../api/wireJobs';
import WireJobStatus from '../WireJobStatus';
vi.mock('../../../api/client', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
const owner = 'status-test';
const queued = { job_id: 'status-job', kind: 'wear_preview', status: 'queued', stage: 'parsing_reports', elapsed_seconds: 302, processed: 3, total: 12, unit: 'files' };
afterEach(() => { invalidateWireJob(owner); vi.useRealTimers(); vi.clearAllMocks(); });
describe('Wire job status controls', () => {
  it('超過五分鐘仍顯示真實階段，網路恢復以同一工作重試', async () => {
    vi.useFakeTimers();
    vi.mocked(apiClient.post).mockResolvedValue({ data: queued });
    vi.mocked(apiClient.get).mockRejectedValue(new Error('Network Error'));
    render(<WireJobStatus owner={owner} />);
    let pending!: Promise<unknown>;
    await act(async () => { pending = runWireJob('tov640', 'preview', new FormData(), owner); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/讀取及核對報表.*302 秒/)).toBeInTheDocument();
    expect(screen.getByText('本階段：3／12 files')).toBeInTheDocument();
    expect(screen.queryByText(/例外偵測使用完整資料/)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole('button', { name: '重試查詢' })).toBeInTheDocument();
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { ...queued, status: 'ready' } }).mockResolvedValueOnce({ data: { records: [] } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重試查詢' })); await vi.advanceTimersByTimeAsync(1000); await pending; });
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '重試查詢' })).not.toBeInTheDocument();
  });
});
