import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import HistoryCompareView from '../HistoryCompareView';
import { useAnalysisStore, type CompareSession } from '../../store/useAnalysisStore';
import { useDatabaseStore } from '../../store/useDatabaseStore';

const comparisonDataGridSpy = vi.fn();
const apiMocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../../api/client', () => ({ default: apiMocks }));

vi.mock('../../components/HistoryCompare/ComparisonDataGrid', () => ({
  __esModule: true,
  default: (props: any) => {
    comparisonDataGridSpy(props);
    return (
      <div data-testid="comparison-data-grid">
        Grid rows: {props.data.length}
      </div>
    );
  },
}));

vi.mock('../../components/HistoryCompare/ComparisonChart', () => ({
  __esModule: true,
  default: () => <div data-testid="comparison-chart">Comparison Chart</div>,
}));

vi.mock('../../components/HistoryCompare/AlgorithmTutorialDialog', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../../components/HistoryCompare/SaveToDBDialog', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../../components/HistoryCompare/Check1YearDialog', () => ({
  default: ({ open, onCheck }: any) => open ? <button onClick={() => onCheck({scope: 'all'})}>Run check</button> : null,
}));

vi.mock('../../components/HistoryCompare/BatchEditDialog', () => ({
  __esModule: true,
  default: () => null,
}));

const buildCompareSession = (): CompareSession => ({
  id: 'compare-1',
  label: 'Comparison 1',
  latestFile: new File(['latest'], '20260101_EAL_UP_TAP-HUH_U1A.xlsx'),
  closestPreviousFile: new File(['closest'], '20251201_EAL_UP_TAP-HUH_U1A.xlsx'),
  olderPreviousFiles: [],
  repeatedData: [
    {
      id: 'EX-001',
      exception_id: 'EX-001',
      line: 'EAL',
      track: 'UP',
      section: 'Mainline',
      level: 'L1',
      exception_type: 'Wear',
      max_location: 123,
      from_m: 100,
      to_m: 150,
      action: '',
      check_result: '',
      task_run_date: '20260101',
    } as any,
  ],
  latestFileName: '20260101_EAL_UP_TAP-HUH_U1A.xlsx',
  chartData: [],
  loading: false,
  error: null,
  tabIndex: 0,
});

describe('HistoryCompareView result toolbar', () => {
  beforeEach(() => {
    apiMocks.post.mockReset();
    apiMocks.get.mockReset();
    comparisonDataGridSpy.mockClear();
    useAnalysisStore.getState().resetCompareSessions();
    useAnalysisStore.setState({
      compareSessions: [buildCompareSession()],
      activeCompareTabId: 'compare-1',
    });
    useDatabaseStore.getState().reset();
  });

  it('shows grouped result toolbar actions when comparison results exist', () => {
    render(<HistoryCompareView />);

    expect(screen.getByRole('tab', { name: /Repeated Table/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Comparison Chart/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Version Difference/i })).not.toBeInTheDocument();

    const toolbar = screen.getByLabelText('comparison result toolbar');
    expect(within(toolbar).getByText('1 Match')).toBeInTheDocument();

    const editGroup = within(toolbar).getByLabelText('edit actions');
    expect(within(editGroup).getByRole('button', { name: /Batch Edit/i })).toBeVisible();
    expect(within(editGroup).getByRole('button', { name: /Save Edit/i })).toBeVisible();
    expect(within(editGroup).getByRole('button', { name: /Discard/i })).toBeVisible();

    const followUpGroup = within(toolbar).getByLabelText('follow-up actions');
    expect(within(followUpGroup).getByRole('button', { name: /Check 1 Year Record/i })).toBeVisible();
    expect(within(followUpGroup).getByRole('button', { name: /Export/i })).toBeVisible();
    expect(within(followUpGroup).getByRole('button', { name: /Save to DB/i })).toBeVisible();
  });

  it('exports report metadata without legacy hidden naming overrides', async () => {
    useAnalysisStore.getState().updateCompareSession('compare-1', {
      taskNo: 'OLD-TASK', stationStart: 'OLD-START', stationEnd: 'OLD-END',
      resultMetadata: { task_no: 'REPORT-TASK', station_start: 'TAP', station_end: 'HUH', line: 'EAL', track: 'UP' },
    });
    apiMocks.post.mockImplementationOnce(() => new Promise(() => {}));
    render(<HistoryCompareView />);
    fireEvent.click(screen.getByRole('button', { name: 'Export', exact: true }));
    await waitFor(() => expect(apiMocks.post).toHaveBeenCalledWith('/export/compare/generate', expect.objectContaining({
      metadata: expect.objectContaining({ task_no: 'REPORT-TASK', station_start: 'TAP', station_end: 'HUH' }),
    }), { responseType: 'blob' }));
    expect(comparisonDataGridSpy.mock.calls.at(-1)?.[0]?.metadata).not.toEqual(expect.objectContaining({ task_no: 'OLD-TASK' }));
  });

  it('preserves disabled state for edit actions without selection or pending changes', () => {
    render(<HistoryCompareView />);

    const toolbar = screen.getByLabelText('comparison result toolbar');
    const editGroup = within(toolbar).getByLabelText('edit actions');

    expect(within(editGroup).getByRole('button', { name: /Batch Edit/i })).toBeDisabled();
    expect(within(editGroup).getByRole('button', { name: /Save Edit/i })).toBeDisabled();
    expect(within(editGroup).getByRole('button', { name: /Discard/i })).toBeDisabled();

    const followUpGroup = within(toolbar).getByLabelText('follow-up actions');
    expect(within(followUpGroup).getByRole('button', { name: /Check 1 Year Record/i })).toBeEnabled();
    expect(within(followUpGroup).getByRole('button', { name: /Save to DB/i })).toBeEnabled();
  });

  it('keeps an empty filter result empty instead of falling back to all rows', async () => {
    const user = userEvent.setup();
    const session = buildCompareSession();
    const row = session.repeatedData[0];
    useAnalysisStore.getState().updateCompareSession(session.id, {
      repeatedData: [
        { ...row, track: 'S1', task_no: 'S1', action: 'Pending' },
        { ...row, id: 'EX-002', track: 'UP', task_no: 'U1', action: 'Calculation' },
      ],
    });

    render(<HistoryCompareView />);

    expect(screen.getByText('Grid rows: 2')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Toggle filters panel'));
    await user.click(screen.getByRole('combobox', { name: 'Track', exact: true }));
    await user.click(screen.getByRole('option', { name: 'S1', exact: true }));
    await user.click(screen.getByRole('combobox', { name: 'Task Number', exact: true }));
    expect(screen.getByRole('option', { name: 'U1', exact: true })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('combobox', { name: 'Action', exact: true }));
    await user.click(screen.getByRole('option', { name: 'Calculation', exact: true }));

    expect(await screen.findByText('Grid rows: 0')).toBeInTheDocument();
    expect(comparisonDataGridSpy.mock.calls.at(-1)?.[0]?.data).toEqual([]);
  });

  it('retains column visibility and isolates drafts across a chart, comparison tabs and module remount', async () => {
    const props = () => comparisonDataGridSpy.mock.calls.at(-1)![0];
    const first = buildCompareSession();
    act(() => useAnalysisStore.setState({ compareSessions: [first, { ...first, id: 'other', label: 'Comparison 2' }] }));
    const view = render(<HistoryCompareView />);
    act(() => props().onColumnVisibilityModelChange({ remarks: false }));
    act(() => props().onRowUpdate({ ...first.repeatedData[0], action: 'Pending', remarks: 'Inspect again' }));
    fireEvent.click(screen.getByRole('tab', {name: 'Comparison Chart'}));
    fireEvent.click(screen.getByRole('tab', {name: 'Repeated Table'}));
    expect(props().columnVisibilityModel).toEqual({ remarks: false });
    fireEvent.click(screen.getByText('Comparison 2'));
    expect(props().columnVisibilityModel).toEqual({});
    expect(props().pendingChanges.size).toBe(0);
    fireEvent.click(screen.getByText('Comparison 1'));
    view.unmount();
    render(<HistoryCompareView />);
    expect(props().columnVisibilityModel).toEqual({ remarks: false });
    expect(props().pendingChanges.get('EX-001')).toEqual({ remarks: 'Inspect again' });
    expect(screen.getByRole('button', { name: 'Save to DB' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Edit' }));
    expect(useAnalysisStore.getState().compareSessions[0].repeatedData[0]).toHaveProperty('remarks', 'Inspect again');
    expect(useAnalysisStore.getState().compareSessions[1].repeatedData[0]).not.toHaveProperty('remarks');
  });

  it('filters effective actions after a one-year check and restores the pending row after discarding review', async () => {
    const user = userEvent.setup();
    const first = buildCompareSession();
    const rows = ['blank', 'verified', 'review', 'monitor'].map(id => ({...first.repeatedData[0], id, exception_id: id}));
    useAnalysisStore.getState().updateCompareSession(first.id, { repeatedData: rows });
    const action = 'No action required (Verified within 1 year)';
    const check = vi.spyOn(useDatabaseStore.getState(), 'check1YearRecords').mockResolvedValue({
      status: 'success', message: '', review_required_count: 1, review_proposals: [{exception_id: 'review'}],
      exceptions: [
        {id: 'blank', check_1_year_status: 'unmatched'},
        {id: 'verified', check_1_year_status: 'auto_verified', action, reoccurrence_id: 'target'},
        {id: 'review', check_1_year_status: 'review_required', proposed_action: action, proposed_reoccurrence_id: 'target'},
        {id: 'monitor', check_1_year_status: 'keep_monitoring', action: 'Keep monitoring'},
      ],
    });
    const view = render(<HistoryCompareView />);
    await user.click(screen.getByRole('button', {name: 'Check 1 Year Record'}));
    await user.click(screen.getByRole('button', {name: 'Run check'}));
    view.unmount();
    render(<HistoryCompareView />);
    await user.click(screen.getByLabelText('Toggle filters panel'));
    await user.click(screen.getByRole('combobox', { name: 'Action', exact: true }));
    await user.click(screen.getByRole('option', {name: 'Pending', exact: true}));
    const ids = () => comparisonDataGridSpy.mock.calls.at(-1)![0].data.map((row: any) => row.id);
    await waitFor(() => expect(ids()).toEqual(['blank', 'monitor']));
    await user.click(screen.getByRole('button', {name: 'Discard'}));
    await waitFor(() => expect(ids()).toEqual(['blank', 'review', 'monitor']));
    expect(useAnalysisStore.getState().compareSessions[0].pendingReviewProposals).toEqual([]);
    check.mockRestore();
  });

  it('stages Keep monitoring for the three specified alarms and supports discard and save', () => {
    const first = buildCompareSession();
    const cases = [
      ['left', 'Stagger Left', 'L3', ''],
      ['right', 'Stagger Right L3 Alarm', '', 'Pending'],
      ['wear', 'Wire Wear', 'L2', 'Calculation'],
      ['other', 'Stagger Left', 'L2', 'Pending'],
      ['manual', 'Wire Wear', 'L2', 'Verify on site'],
    ];
    useAnalysisStore.getState().updateCompareSession(first.id, {
      repeatedData: cases.map(([id, exception_type, level, action]) =>
        ({ ...first.repeatedData[0], id, exception_id: id, exception_type, level, action })),
    });
    render(<HistoryCompareView />);
    const monitor = screen.getByRole('button', { name: 'Check Keep Monitoring' });
    const session = () => useAnalysisStore.getState().compareSessions[0];
    fireEvent.click(monitor);
    expect([...session().pendingChanges!.keys()]).toEqual(['left', 'right', 'wear']);
    expect(session().pendingChanges?.get('wear')).toEqual({ action: 'Keep monitoring' });
    expect(session().repeatedData[2].action).toBe('Calculation');
    expect(comparisonDataGridSpy.mock.calls.at(-1)![0].data[2].action).toBe('Keep monitoring');
    expect(screen.getByRole('button', { name: 'Save to DB' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(session().pendingChanges).toBeUndefined();
    expect(session().repeatedData[2].action).toBe('Calculation');
    fireEvent.click(monitor);
    fireEvent.click(screen.getByRole('button', { name: 'Save Edit' }));
    expect(session().pendingChanges).toBeUndefined();
    expect(session().repeatedData.map(row => row.action)).toEqual([
      'Keep monitoring', 'Keep monitoring', 'Keep monitoring', 'Pending', 'Verify on site',
    ]);
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('submits a background job and publishes its scoped result without full ChartData', async () => {
    apiMocks.post.mockResolvedValue({ data: { job_id: 'job-a', status: 'ready' } });
    apiMocks.get.mockResolvedValue({ data: {
      status: 'success', repeated: { 'Low Height': [{ id: 'NEW', FromM: 99, ToM: 101 }] },
      chain_order: ['latest.xlsx', 'previous.xlsx'], metadata: { line: 'TWL', track: 'UT' },
    } });
    render(<HistoryCompareView />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare', exact: true }));
    await waitFor(() => expect(useAnalysisStore.getState().compareSessions[0].compareJobId).toBe('job-a'));
    expect(apiMocks.post.mock.calls[0][0]).toBe('/analyze/compare/jobs?client_session_id=compare-1');
    expect(apiMocks.get).toHaveBeenCalledWith('/jobs/job-a/result', { params: { client_session_id: 'compare-1' } });
    expect(useAnalysisStore.getState().compareSessions[0].resultMetadata?.line).toBe('TWL');
    expect(useAnalysisStore.getState().compareSessions[0].chartData).toBeUndefined();
  });

  it.each([404, 410])('starts a new comparison after an old job expires (%s)', async status => {
    useAnalysisStore.getState().updateCompareSession('compare-1', { comparePendingJobId: 'expired' });
    apiMocks.post.mockRejectedValueOnce({ response: { status } })
      .mockResolvedValueOnce({ data: { job_id: 'new-job', status: 'ready' } });
    apiMocks.get.mockResolvedValue({ data: { status: 'success', repeated: {}, chain_order: [], metadata: {} } });
    render(<HistoryCompareView />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare', exact: true }));
    await waitFor(() => expect(useAnalysisStore.getState().compareSessions[0].compareJobId).toBe('new-job'));
  });

  it('retains the successful result after a new comparison request fails', async () => {
    apiMocks.post.mockRejectedValue(new Error('Backend unavailable'));
    render(<HistoryCompareView />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare', exact: true }));
    await waitFor(() => expect(useAnalysisStore.getState().compareSessions[0].loading).toBe(false));
    expect(useAnalysisStore.getState().compareSessions[0].repeatedData[0].id).toBe('EX-001');
  });

  it('discards a response for files changed during upload and cancels that job', async () => {
    let resolveUpload!: (response: any) => void;
    apiMocks.post.mockImplementationOnce(() => new Promise(resolve => { resolveUpload = resolve; }))
      .mockResolvedValue({ data: {} });
    render(<HistoryCompareView />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare', exact: true }));
    await act(async () => {
      useAnalysisStore.getState().updateCompareSession('compare-1', { latestFile: new File(['changed'], 'changed.xlsx') });
      resolveUpload({ data: { job_id: 'stale', status: 'ready' } });
    });
    await waitFor(() => expect(apiMocks.post).toHaveBeenCalledWith('/jobs/stale/cancel', null,
      { params: { client_session_id: 'compare-1' } }));
    expect(useAnalysisStore.getState().compareSessions[0].repeatedData[0].id).toBe('EX-001');
    expect(apiMocks.get).not.toHaveBeenCalled();
  });
});


describe('HistoryCompareView idle workspace', () => {
  beforeEach(() => {
    apiMocks.post.mockReset(); apiMocks.get.mockReset();
    useAnalysisStore.getState().resetCompareSessions();
  });
  it('opens one idle workspace in StrictMode without custom naming fields', () => {
    render(<React.StrictMode><HistoryCompareView /></React.StrictMode>);
    expect(useAnalysisStore.getState().compareSessions).toHaveLength(1);
    expect(screen.getByText('Input Configuration')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Comparison results placeholder' })).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByText('No Comparison Active')).not.toBeInTheDocument();
    expect(screen.queryByText('Optional: Custom File Naming')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Task Number/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Station Start/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Station End/)).not.toBeInTheDocument();
  });
  it('closing the final comparison recreates a blank workspace', () => {
    render(<HistoryCompareView />);
    const previous = useAnalysisStore.getState().activeCompareTabId;
    fireEvent.click(screen.getByLabelText('Close Comparison 1'));
    expect(useAnalysisStore.getState().compareSessions).toHaveLength(1);
    expect(useAnalysisStore.getState().activeCompareTabId).not.toBe(previous);
    expect(screen.getByRole('region', { name: 'Comparison results placeholder' })).toBeVisible();
  });
  it('reset recreates an idle workspace', () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    render(<HistoryCompareView />);
    fireEvent.click(screen.getByRole('button', { name: 'New', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset', exact: true }));
    expect(useAnalysisStore.getState().compareSessions).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Comparison results placeholder' })).toBeVisible();
  });
  it('keeps a completed zero-match result distinct from idle', () => {
    useAnalysisStore.getState().addCompareSession({ ...buildCompareSession(), repeatedData: [] });
    render(<HistoryCompareView />);
    expect(screen.queryByLabelText('Comparison results placeholder')).not.toBeInTheDocument();
    expect(screen.getByText('Grid rows: 0')).toBeInTheDocument();
  });
  it('preserves an existing comparison on remount', () => {
    const session = buildCompareSession();
    useAnalysisStore.getState().addCompareSession(session);
    const view = render(<HistoryCompareView />); view.unmount();
    render(<HistoryCompareView />);
    expect(useAnalysisStore.getState().compareSessions).toEqual([session]);
    expect(screen.getByText('Grid rows: 1')).toBeInTheDocument();
  });
});
