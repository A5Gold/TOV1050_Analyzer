import { runWireJob } from './wireJobs';
import apiClient from './client';

export interface Tov1050WearInput {
  file: File;
  line: string;
  branch: string;
  track: string;
  task_no: string;
  acquisition_date?: string;
}

export interface Tov1050WearRecord {
  line: string;
  branch: string;
  direction: string;
  track: string;
  tension_length: string;
  from_m: number;
  to_m: number;
  sample_count: number;
  avg_wear_min: number;
  sd: number | null;
  wear_percentage: number;
}

export interface Tov1050WearCoverage {
  line: string;
  branch: string;
  track: string;
  expected_tasks: string[];
  observed_tasks: string[];
  missing_tasks: string[];
  uploaded_ranges?: Array<{ from_m: number; to_m: number }>;
  expected_tension_lengths?: string[];
  detected_tension_lengths?: string[];
  missing_tension_lengths?: string[];
  complete: boolean;
}

export interface Tov1050WearPreview {
  records: Tov1050WearRecord[];
  sources: Array<{
    filename: string;
    sha256: string;
    audit: Record<string, number>;
    provenance: Record<string, unknown>;
  }>;
  coverage: Tov1050WearCoverage[];
  preview_digest: string;
  data_version: number;
  can_save: boolean;
  statistics_mode: 'full_raw' | 'report_chainage_median';
}

export interface Tov1050WearSavedCycle {
  id: number;
  cycle_date: string;
  line?: string;
  records: Tov1050WearRecord[];
  coverage: Tov1050WearCoverage[];
  sources?: Tov1050WearPreview['sources'];
  statistics_mode?: Tov1050WearPreview['statistics_mode'];
}

const formFor = (inputs: Tov1050WearInput[], cycleDate: string): FormData => {
  const form = new FormData();
  inputs.forEach(input => form.append('files', input.file));
  form.append('manifest', JSON.stringify(inputs.map(({ file: _file, ...context }) => context)));
  form.append('cycle_date', cycleDate);
  return form;
};

export const previewTov1050Wear = async (inputs: Tov1050WearInput[], cycleDate: string, jobSessionId?: string): Promise<Tov1050WearPreview> =>
  runWireJob<Tov1050WearPreview>('tov1050', 'preview', formFor(inputs, cycleDate), jobSessionId);

export const saveTov1050Wear = async (inputs: Tov1050WearInput[], cycleDate: string, preview: Tov1050WearPreview, jobSessionId?: string): Promise<{ id: number; data_version: number }> => {
  const form = formFor(inputs, cycleDate);
  form.append('preview_digest', preview.preview_digest);
  form.append('expected_data_version', String(preview.data_version));
  return runWireJob('tov1050', 'save', form, jobSessionId);
};

export const listTov1050Wear = async (): Promise<{ data_version: number; cycles: Tov1050WearSavedCycle[] }> => {
  const response = await apiClient.get('/calculation/wear/tov1050/records');
  return response.data;
};

export const exportTov1050WearPreview = async (inputs: Tov1050WearInput[], cycleDate: string, preview: Tov1050WearPreview, jobSessionId?: string): Promise<Blob> => {
  const form = formFor(inputs, cycleDate);
  form.append('preview_digest', preview.preview_digest);
  form.append('expected_data_version', String(preview.data_version));
  return runWireJob('tov1050', 'export', form, jobSessionId);
};

export const exportTov1050WearCycle = async (cycleId: number, jobSessionId?: string): Promise<Blob> => {
  const form = new FormData(); form.append('cycle_id', String(cycleId));
  return runWireJob('tov1050', 'export_saved', form, jobSessionId);
};
