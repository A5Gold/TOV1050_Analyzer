import axios from 'axios';
import { API_BASE_URL } from '../../api/client';
import { runWireJob, snapshotWireFiles } from '../../api/wireJobs';
import type { MonthlyBatch, MonthlyCatalog, MonthlyHistoryFilter, MonthlyHistoryIdentity, MonthlyHistoryResult, MonthlyMatrix, MonthlyRevisionPreview, MonthlySnapshot, MonthlySync } from './wearMonthlyTypes';

const base = `${API_BASE_URL}/calculation/wear/monthly`;
export const monthlyError = (error: unknown) => {
  if (axios.isAxiosError(error) || (error instanceof Error && 'response' in error)) {
    const detail = (error.response as { data?: { detail?: unknown } } | undefined)?.data?.detail;
    return typeof detail === 'string' ? detail : detail ? JSON.stringify(detail) : error.message;
  }
  return error instanceof Error ? error.message : String(error);
};
export const batchForm = (files: File[], line: string, date: string, preview?: MonthlyBatch, confirmReactivation = false) => {
  const form = new FormData();
  files.forEach(file => form.append('files', file));
  form.append('line_group', line); if (date) form.append('cycle_date', date);
  if (preview) {
    form.append('preview_digest', preview.preview_digest);
    form.append('expected_revision', String(preview.expected_revision ?? preview.revision ?? 0));
    if (confirmReactivation && preview.reactivation_needed?.length) form.append('reactivate_deleted', 'true');
  }
  return form;
};
export const wearMonthlyApi = {
  catalog: async (signal?: AbortSignal) => (await axios.get<MonthlyCatalog>(`${base}/catalog`, { signal })).data,
  snapshot: async (signal?: AbortSignal) => (await axios.get<MonthlySnapshot>(`${base}/snapshot`, { signal })).data,
  historySeries: async (filters: MonthlyHistoryFilter, signal?: AbortSignal) => (await axios.post<{ revision: number; series: MonthlyHistoryIdentity[] }>(`${base}/history/series`, filters, { signal })).data,
  historyPoints: async (filters: MonthlyHistoryFilter, ids: string[], signal?: AbortSignal) => (await axios.post<MonthlyHistoryResult>(`${base}/history/points`, { ...filters, series_ids: ids }, { signal })).data,
  preview: (form: FormData, owner: string) => runWireJob<MonthlyBatch>('monthly', 'preview', form, owner),
  save: (form: FormData, owner: string) => runWireJob('monthly', 'save', form, owner),
  revise: async (body: { series_id: string; month: string; value?: number; delete: boolean; expected_revision: number }) => (await axios.post(`${base}/revise`, body)).data,
  revisePreview: async (body: { series_id: string; month: string; value?: number; delete: boolean; expected_revision: number }) => (await axios.post<MonthlyRevisionPreview>(`${base}/revise/preview`, body)).data,
  matrix: async (params: { line_group: string; from_month?: string; to_month?: string; offset: number; limit: number }, signal?: AbortSignal) => (await axios.get<MonthlyMatrix>(`${base}/matrix`, { params, signal })).data,
  export: async (params: { kind: 'database' | 'matrix' | 'analysis'; line_group?: string; from_month?: string; to_month?: string }, signal?: AbortSignal) => {
    const result = await axios.get<Blob>(`${base}/export`, { params, responseType: 'blob', signal });
    return { blob: result.data, revision: String(result.headers['x-wear-revision'] ?? String(result.headers['content-disposition'] ?? '').match(/-r(\d+)\.xlsx/)?.[1] ?? 'unknown') };
  },
  exportBatch: async (form: FormData, signal?: AbortSignal) => {
    await snapshotWireFiles(form);
    const result = await axios.post<Blob>(`${base}/export-batch`, form, { responseType: 'blob', signal });
    return { blob: result.data, revision: String(result.headers['x-wear-revision'] ?? String(result.headers['content-disposition'] ?? '').match(/-r(\d+)\.xlsx/)?.[1] ?? 'unknown') };
  },
  syncPreview: async (file: File) => {
    const form = new FormData(); form.append('file', file);
    return (await axios.post<MonthlySync>(`${base}/sync/preview`, form)).data;
  },
  syncApply: async (file: File, preview: MonthlySync, choices: Record<string, string>) => {
    const form = new FormData(); form.append('file', file); form.append('choices', JSON.stringify(choices));
    form.append('expected_revision', String(preview.expected_revision)); form.append('digest', preview.digest);
    return (await axios.post(`${base}/sync/apply`, form)).data;
  },
};
export function downloadMonthly(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
