import React from 'react';
import { act, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi } from 'vitest';
import apiClient from '../../api/client';
vi.mock('../../api/client', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
import ExceptionGeneratorView from '../ExceptionGeneratorView';
import { useAnalysisStore } from '../../store/useAnalysisStore';

// Mock Child Components to avoid complex dependencies
vi.mock('../../components/ChartComponent', () => ({
  __esModule: true,
  default: () => <div data-testid="chart-component">Chart Component</div>
}));

vi.mock('../../components/ExceptionList', () => ({
  __esModule: true,
  default: () => <div data-testid="exception-list">Exception List</div>
}));

vi.mock('../../components/ExceptionTable', () => ({
  __esModule: true,
  default: () => <div data-testid="exception-table">Exception Table</div>
}));

// Mock Electron API
window.electronAPI = {
  openFile: vi.fn().mockResolvedValue('C:\\Test\\Data.csv'),
  saveFile: vi.fn().mockResolvedValue({ success: true, filePath: 'saved.xlsx' })
};

describe('ExceptionGeneratorView Multi-Tab', () => {
  beforeEach(() => {
    useAnalysisStore.getState().resetAnalysisSessions();
  });
  
  test('opens one usable idle workspace under StrictMode', () => {
    render(<React.StrictMode><ExceptionGeneratorView /></React.StrictMode>);
    expect(screen.getByRole('heading', { name: 'Input Configuration' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Analysis results placeholder' })).toHaveAttribute('aria-busy', 'false');
    expect(useAnalysisStore.getState().analysisSessions).toHaveLength(1);
    expect(screen.queryByText('No Active Analysis')).not.toBeInTheDocument();
  });

  test('adds tabs and preserves the first configuration when switching', () => {
    render(<ExceptionGeneratorView />);
    fireEvent.change(screen.getByLabelText('Task Number (Optional)'), { target: { value: 'TASK-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'New Analysis' }));
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByLabelText('Task Number (Optional)')).toHaveValue('');
    fireEvent.click(screen.getByRole('tab', { name: /Analysis 1/ }));
    expect(screen.getByLabelText('Task Number (Optional)')).toHaveValue('TASK-1');
  });

  test('closing the last tab creates another usable blank workspace', () => {
    render(<ExceptionGeneratorView />);
    const previous = useAnalysisStore.getState().activeAnalysisTabId;
    fireEvent.click(screen.getByLabelText('Close Analysis 1'));
    expect(useAnalysisStore.getState().analysisSessions).toHaveLength(1);
    expect(useAnalysisStore.getState().activeAnalysisTabId).not.toBe(previous);
    expect(screen.getByRole('region', { name: 'Analysis results placeholder' })).toBeVisible();
  });

  test('reset returns to a blank workspace', () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    render(<ExceptionGeneratorView />);
    fireEvent.click(screen.getByRole('button', { name: 'New Analysis' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset All' }));
    expect(useAnalysisStore.getState().analysisSessions).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Input Configuration' })).toBeVisible();
  });
});


test('sends manually selected context for datac without reading header labels', async () => {
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession({
    id: 'manual-datac', label: 'Data.datac', filePath: 'C:/Test/Data.datac',
    line: 'TCL', track: 'DT', section: 'Mainline', dateStr: '20261023',
    stationStart: 'TUC', stationEnd: 'SUN', result: null, loading: false,
    error: null, viewMode: 'graph', selectedExceptionId: null,
  });
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { job_id: 'manual', kind: 'analysis', status: 'ready', stage: 'ready', elapsed_seconds: 1 } });
  vi.mocked(apiClient.get).mockResolvedValueOnce({ data: null });
  render(<ExceptionGeneratorView />);
  expect(screen.getByText(/分析及 Exception Report 使用下方選擇值/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Start Analysis' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/analysis/jobs', expect.objectContaining({
    file_path: 'C:/Test/Data.datac', line: 'TCL', track: 'DT', section: 'Mainline',
  }), { timeout: 30_000 }));
});

test('disables the visible action while analysis is pending and restores it on failure', async () => {
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession({
    id: 'pending', label: 'Data.csv', filePath: 'C:/Test/Data.csv',
    line: 'TWL', track: 'UT', section: 'Mainline', dateStr: '20261023',
    stationStart: 'CEN', stationEnd: 'TSW', result: null, loading: false,
    error: null, viewMode: 'graph', selectedExceptionId: null,
  });
  let rejectAnalysis!: (error: Error) => void;
  vi.mocked(apiClient.post).mockImplementationOnce(() => new Promise((_, reject) => {
    rejectAnalysis = reject;
  }));
  render(<ExceptionGeneratorView />);
  fireEvent.click(screen.getByRole('button', { name: 'Start Analysis' }));
  expect(screen.getByRole('button', { name: 'Analyzing...' })).toBeDisabled();
  expect(screen.queryByLabelText('Analysis results placeholder')).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Analysis results working' })).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByLabelText('Task Number (Optional)')).toBeDisabled();
  expect(screen.getByLabelText('Station Start')).toBeDisabled();
  expect(screen.getByLabelText('Station End')).toBeDisabled();
  expect(screen.getByRole('button', { name: /Choose date/ })).toBeDisabled();
  rejectAnalysis(new Error('Unable to analyze this file'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start Analysis' })).toBeEnabled());
  expect(screen.getByText('Unable to analyze this file')).toBeInTheDocument();
});

const createSession = (id: string, result: any = null) => ({
  id, label: `${id}.csv`, filePath: `C:/Test/${id}.csv`, line: 'TWL', track: 'UT',
  section: 'Mainline', dateStr: '20260907', stationStart: 'CEN', stationEnd: 'TSW',
  result, loading: false, error: null, viewMode: 'graph' as const, selectedExceptionId: null,
});
const result = { status: 'success', params: {}, exceptions: {}, boundaries: [], chart_data: {}, analysis_revision: 'revision-a' };
const ready = { job_id: 'job-a', kind: 'analysis', status: 'ready', stage: 'ready', elapsed_seconds: 2 };

test('applies an analysis response to its original tab after switching tabs', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('tab-a'));
  let finish!: (value: any) => void;
  vi.mocked(apiClient.post).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  vi.mocked(apiClient.get).mockResolvedValueOnce({ data: result });
  render(<ExceptionGeneratorView />);
  fireEvent.click(screen.getByRole('button', { name: 'Start Analysis' }));
  fireEvent.click(screen.getByRole('button', { name: 'New Analysis' }));
  finish({ data: ready });
  await waitFor(() => expect(useAnalysisStore.getState().analysisSessions[0].result).toEqual(result));
  expect(useAnalysisStore.getState().analysisSessions[1].result).toBeNull();
  expect(useAnalysisStore.getState().activeAnalysisTabId).not.toBe('tab-a');
});

test('median export sends revision and mode without a sampled chart payload', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('tab-a', result));
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { ...ready, kind: 'export' } });
  vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('Download interrupted'));
  render(<ExceptionGeneratorView />);
  fireEvent.click(screen.getByRole('button', { name: '匯出告警報表' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/export/report/jobs', {
    client_session_id: 'tab-a', analysis_revision: 'revision-a', chart_data_mode: 'chainage_median',
  }, { timeout: 30_000 }));
  await waitFor(() => expect(screen.getByText('Download interrupted')).toBeInTheDocument());
  expect(useAnalysisStore.getState().analysisSessions[0].exportJob?.status).toBe('ready');
  fireEvent.click(screen.getByRole('button', { name: '重新下載報表' }));
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
});


test('raw overview disables report export and can return to median analysis', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('raw', { ...result, analysis_mode: 'raw_overview' }));
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: ready });
  vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { ...result, analysis_mode: 'median' } });
  render(<ExceptionGeneratorView />);
  expect(screen.getByRole('button', { name: '匯出告警報表' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Table/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '返回告警分析' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/analysis/jobs', expect.objectContaining({
    analysis_mode: 'median', chart_data_mode: 'chainage_median',
  }), { timeout: 30_000 }));
});

test('offers original data overview at import with explicit raw mode', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('raw-import'));
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: ready });
  vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { ...result, analysis_mode: 'raw_overview' } });
  render(<ExceptionGeneratorView />);
  fireEvent.click(screen.getByRole('button', { name: '原始資料概覽' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/analysis/jobs', expect.objectContaining({
    analysis_mode: 'raw_overview', chart_data_mode: 'raw',
  }), { timeout: 30_000 }));
});

test('opens an Excel review in a separate tab without regenerating the report', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('raw-workspace'));
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { ...ready, kind: 'report_review' } });
  vi.mocked(apiClient.get).mockResolvedValueOnce({
    data: {
      ...result, report_review_job_id: ready.job_id,
      report_diagnostics: ['已使用報表門檻'],
      params: { file_path: 'inspection.xlsx', date_str: '20261128', line: 'KTL', track: 'DT',
        section: 'Mainline', task_no: 'D1', station_start: 'TIK', station_end: 'WHA' },
    },
  });
  render(<ExceptionGeneratorView />);
  fireEvent.change(screen.getByLabelText('Excel Exception Report'), {
    target: { files: [new File(['workbook'], 'inspection.xlsx')] },
  });
  expect(await screen.findByTestId('chart-component')).toBeInTheDocument();
  expect(screen.getByText('20261128 · KTL · DT · Mainline · D1 · TIK → WHA')).toBeInTheDocument();
  expect(screen.getByText('已使用報表門檻')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '原始資料概覽' })).not.toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(apiClient.post).toHaveBeenCalledWith('/analyze/report-review/jobs', expect.any(FormData),
    expect.objectContaining({ params: { client_session_id: useAnalysisStore.getState().activeAnalysisTabId },
      timeout: 120_000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Table' }));
  expect(screen.getByTestId('exception-table')).toBeInTheDocument();
  expect(useAnalysisStore.getState().analysisSessions).toHaveLength(2);
});

test('shows Excel progress during upload and while reading the report', async () => {
  vi.mocked(apiClient.post).mockReset();
  vi.mocked(apiClient.get).mockReset();
  useAnalysisStore.getState().resetAnalysisSessions();
  let acceptUpload!: (response: unknown) => void;
  vi.mocked(apiClient.post).mockImplementationOnce(() => new Promise(resolve => { acceptUpload = resolve; }));
  render(<ExceptionGeneratorView />);
  fireEvent.change(screen.getByLabelText('Excel Exception Report'), {
    target: { files: [new File(['workbook'], 'inspection.xlsx')] },
  });
  expect(screen.getByRole('progressbar', { name: '上傳 Excel 報表' })).not.toHaveAttribute('aria-valuenow');
  act(() => vi.mocked(apiClient.post).mock.calls[0][2]?.onUploadProgress?.({ loaded: 25, total: 100, bytes: 25 }));
  expect(screen.getByRole('progressbar', { name: '上傳 Excel 報表' })).toHaveAttribute('aria-valuenow', '25');
  await act(async () => acceptUpload({ data: {
    ...ready, kind: 'report_review', status: 'running', stage: 'reading_report', processed: 2500, unit: 'rows',
  } }));
  expect(screen.getByRole('progressbar', { name: '讀取 Excel 報表' })).not.toHaveAttribute('aria-valuenow');
  expect(screen.getByText(/已處理 2,500 rows/)).toBeInTheDocument();
});

test('collapses and expands configuration without clearing fields', () => {
  useAnalysisStore.getState().resetAnalysisSessions();
  render(<ExceptionGeneratorView />);
  fireEvent.change(screen.getByLabelText('Task Number (Optional)'), { target: { value: 'TASK-1' } });
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect(screen.queryByRole('heading', { name: 'Input Configuration' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '展開 Input Configuration' }));
  expect(screen.getByLabelText('Task Number (Optional)')).toHaveValue('TASK-1');
});

test('selects distinct TOV640 runs sharing a task code and sends legacy direction', async () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('legacy-run'));
  render(<ExceptionGeneratorView />);
  const quick = within(screen.getByRole('table', { name: 'Quick select run' }));
  const click = (name: string) => fireEvent.click(quick.getByRole('button', { name, exact: true }));
  click('TOV640');
  click('EAL');
  click('UP');
  click('Mainline');
  click('U2');
  click('套用 FOT → TAP');
  expect(useAnalysisStore.getState().analysisSessions[0]).toMatchObject({
    line: 'EAL', taskNo: 'U2', track: 'UP', section: 'Mainline', stationStart: 'FOT', stationEnd: 'TAP',
  });
  click('RAC');
  click('套用 RAC → RAC');
  expect(useAnalysisStore.getState().analysisSessions[0]).toMatchObject({
    line: 'EAL', taskNo: 'RAC U', track: 'UP', section: 'RAC', stationStart: 'RAC', stationEnd: 'RAC',
  });
  expect(screen.getByText('TOV640 · Task Code NS3')).toBeInTheDocument();
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: ready });
  vi.mocked(apiClient.get).mockResolvedValueOnce({ data: result });
  fireEvent.click(screen.getByRole('button', { name: 'Start Analysis' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/analysis/jobs', expect.objectContaining({
    line: 'EAL', track: 'UP', section: 'RAC', task_no: 'RAC U',
  }), { timeout: 30_000 }));
}, 15000);

test('offers EAL siding within Track and retains the supported LOW S1 request context', () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('siding-run'));
  render(<ExceptionGeneratorView />);
  const quick = within(screen.getByRole('table', { name: 'Quick select run' }));
  fireEvent.click(quick.getByRole('button', { name: 'TOV640' }));
  fireEvent.click(quick.getByRole('button', { name: 'EAL' }));
  fireEvent.click(quick.getByRole('button', { name: 'S1' }));
  expect(quick.getByRole('button', { name: 'LOW S1' })).toHaveAttribute('aria-pressed', 'true');
  expect(useAnalysisStore.getState().analysisSessions[0].line).toBe('TWL');
  fireEvent.click(quick.getByRole('button', { name: '套用 LOW → LOW' }));
  expect(useAnalysisStore.getState().analysisSessions[0]).toMatchObject({
    line: 'EAL', track: 'UP', section: 'LOW S1', taskNo: 'S1', stationStart: 'LOW', stationEnd: 'LOW',
  });
});

test('supports a TOV1050 TKS run and keeps unsupported SIL disabled', () => {
  vi.clearAllMocks();
  useAnalysisStore.getState().resetAnalysisSessions();
  useAnalysisStore.getState().addAnalysisSession(createSession('unsupported-run'));
  render(<ExceptionGeneratorView />);
  const quick = within(screen.getByRole('table', { name: 'Quick select run' }));
  fireEvent.click(quick.getByRole('button', { name: 'TOV1050' }));
  expect(quick.getByRole('button', { name: 'SIL（未支援）' })).toBeDisabled();
  fireEvent.click(quick.getByRole('button', { name: 'TKL' }));
  fireEvent.click(quick.getByRole('button', { name: 'UP' }));
  fireEvent.click(quick.getByRole('button', { name: 'TKS' }));
  fireEvent.click(quick.getByRole('button', { name: '套用 TKO → LHP' }));
  expect(useAnalysisStore.getState().analysisSessions[0]).toMatchObject({
    line: 'TKL', track: 'UT', section: 'TKS', taskNo: 'U2', stationStart: 'TKO', stationEnd: 'LHP',
  });
  expect(apiClient.post).not.toHaveBeenCalled();
});
