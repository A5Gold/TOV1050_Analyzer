import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi } from 'vitest';
import DatabaseRecordView from '../DatabaseRecordView';
import { useDatabaseStore } from '../../store/useDatabaseStore';
import apiClient from '../../api/client';
import * as XLSX from 'xlsx';

vi.mock('../../components/DatabaseRecord/RepeatedRecordTable', () => ({
  __esModule: true,
  default: () => <div data-testid="repeated-record-table" />,
}));

vi.mock('../../store/useDatabaseStore', () => ({
  useDatabaseStore: vi.fn(),
}));

type StoreState = {
  repeatedRecords: unknown[];
  repeatedRecordsLoading: boolean;
  repeatedRecordsTotal: number;
  repeatedRecordSectionCounts: Record<string, number>;
  repeatedRecordsError: string | null;
  fetchRepeatedRecords: ReturnType<typeof vi.fn>;
  exportRepeatedRecords: ReturnType<typeof vi.fn>;
  importRepeatedRecords: ReturnType<typeof vi.fn>;
  setRepeatedFilters: ReturnType<typeof vi.fn>;
  clearRepeatedFilters: ReturnType<typeof vi.fn>;
  fetchDistinctValues: ReturnType<typeof vi.fn>;
  isImporting: boolean;
  // Feature-002: Batch save state
  hasPendingChanges: boolean;
  pendingChanges: Map<number, unknown>;
  batchSaveChanges: ReturnType<typeof vi.fn>;
  discardChanges: ReturnType<typeof vi.fn>;
  isBatchSaving: boolean;
  // Phase 12 Bug 4: Line Counts
  lineCounts: Record<string, number>;
  lineCountsLoading: boolean;
  fetchLineCounts: ReturnType<typeof vi.fn>;
  // Phase 10.10-D: Queue change
  queueChange: ReturnType<typeof vi.fn>;
};

const createStoreState = (overrides: Partial<StoreState> = {}): StoreState => ({
  repeatedRecords: [],
  repeatedRecordsLoading: false,
  repeatedRecordsTotal: 0,
  repeatedRecordSectionCounts: {
    all: 0,
    mainline: 0,
    rac: 0,
    low_s1: 0,
    lmc: 0,
    unknown: 0,
  },
  repeatedRecordsError: null,
  fetchRepeatedRecords: vi.fn().mockResolvedValue(undefined),
  exportRepeatedRecords: vi.fn().mockResolvedValue(undefined),
  importRepeatedRecords: vi.fn().mockResolvedValue({
    created_count: 1, updated_count: 0, skipped_count: 1, error_count: 0, defaulted_level_count: 1,
  }),
  setRepeatedFilters: vi.fn(),
  clearRepeatedFilters: vi.fn(),
  fetchDistinctValues: vi.fn().mockResolvedValue([]),
  isImporting: false,
  // Feature-002: Batch save state
  hasPendingChanges: false,
  pendingChanges: new Map(),
  batchSaveChanges: vi.fn().mockResolvedValue({ success: true, updated_count: 0, message: 'No changes' }),
  discardChanges: vi.fn(),
  isBatchSaving: false,
  // Phase 12 Bug 4: Line Counts
  lineCounts: { EAL: 0, TML: 0 },
  lineCountsLoading: false,
  fetchLineCounts: vi.fn().mockResolvedValue(undefined),
  // Phase 10.10-D: Queue change
  queueChange: vi.fn(),
  ...overrides,
});

describe('DatabaseRecordView', () => {
  const mockUseDatabaseStore = useDatabaseStore as unknown as ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('loads repeated records on mount', async () => {
    const storeState = createStoreState();
    mockUseDatabaseStore.mockReturnValue(storeState);

    render(<DatabaseRecordView />);

    await waitFor(() => {
      // Phase 10.10-C: FilterPanel now handles initial fetch with line + date_type
      expect(storeState.setRepeatedFilters).toHaveBeenCalledWith({ line: 'EAL', date_type: 'saved_at' });
      expect(storeState.fetchRepeatedRecords).toHaveBeenCalledWith({ line: 'EAL', date_type: 'saved_at' });
    });
  });

  test('previews criteria and submits only the confirmed IDs in one bulk request', async () => {
    const storeState = createStoreState();
    mockUseDatabaseStore.mockReturnValue(storeState);
    Object.assign(useDatabaseStore, { getState: () => ({ ...storeState, repeatedFilters: { line: 'EAL' } }) });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: { record_ids: [6, 12, 18] } })
      .mockResolvedValueOnce({ data: { deleted_count: 3 } });
    render(<DatabaseRecordView />);
    storeState.fetchRepeatedRecords.mockClear();
    storeState.fetchLineCounts.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Batch Delete', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview deletion' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm Delete 3 Records' });
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    expect(await screen.findByText('Deleted 3 records')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(2, '/database/repeated-records/batch-delete', { record_ids: [6, 12, 18] });
    expect(storeState.fetchRepeatedRecords).toHaveBeenCalledTimes(1);
    expect(storeState.fetchLineCounts).toHaveBeenCalledTimes(1);
    post.mockRestore();
  });

  test('distinguishes complete total from loaded rows and scopes batch edit to loaded rows', () => {
    const loadedRecords = [
      { record_id: 1, line: 'EAL', section: 'Mainline' },
      { record_id: 2, line: 'EAL', section: 'Mainline' },
    ];
    mockUseDatabaseStore.mockReturnValue(createStoreState({
      repeatedRecords: loadedRecords,
      repeatedRecordsTotal: 1826,
      repeatedRecordSectionCounts: {
        all: 1826,
        mainline: 1584,
        rac: 132,
        low_s1: 16,
        lmc: 94,
        unknown: 0,
      },
    }));

    render(<DatabaseRecordView />);

    expect(screen.getByText('1,826 total · 2 loaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Batch Edit (2)' })).toHaveAttribute(
      'title',
      'Batch edit the 2 records currently loaded in the table',
    );
  });

  test('imports every line sheet after auxiliary sheets and keeps row scope and Excel dates', async () => {
    const storeState = createStoreState();
    mockUseDatabaseStore.mockReturnValue(storeState);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Sheet', 'FromM']]), 'TL Boundaries');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['ID', 'Line', 'Track', 'Run Date', 'Last Updated'],
      ['EX-001', 'TKL', 'DT', 46037, 46037.5],
      [],
      ['EX-002', 'TKL', 'UT', '2026/01/16'],
    ]), 'TKL');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['ID', 'Line', 'Track', 'Run Date', 'Last Updated'],
      ['EX-003', 'EAL', 'UT', '2026/02/05', '2026/02/05 13:30:00'],
    ]), 'EAL');
    const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const file = new File([buffer], 'records.xlsx');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => buffer });

    const { container } = render(<DatabaseRecordView />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(storeState.importRepeatedRecords).toHaveBeenCalledWith({
      master_list: true,
      records: [
        { ID: 'EX-001', Line: 'TKL', Track: 'DT', 'Run Date': '2026/01/15', 'Last Updated': '2026/01/15 12:00:00', __excel_row: 2 },
        { ID: 'EX-002', Line: 'TKL', Track: 'UT', 'Run Date': '2026/01/16', __excel_row: 4 },
        { ID: 'EX-003', Line: 'EAL', Track: 'UT', 'Run Date': '2026/02/05', 'Last Updated': '2026/02/05 13:30:00', __excel_row: 2 },
      ],
    }));
    expect(await screen.findByText(/1 skipped, 0 errors\. Missing Level defaulted to L3 for 1 new record/)).toBeInTheDocument();
  });

  // Bug-002: Filter Reset Tests
  describe('Bug-002: Filter reset functionality', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test('Clear All button resets all filters and fetches data', async () => {
      const storeState = createStoreState();
      mockUseDatabaseStore.mockReturnValue(storeState);

      const { getByText } = render(<DatabaseRecordView />);
      
      // Find and click Clear All button
      const clearButton = getByText('Clear All');
      fireEvent.click(clearButton);

      // Verify clearRepeatedFilters was called
      expect(storeState.clearRepeatedFilters).toHaveBeenCalled();
      
      expect(storeState.fetchRepeatedRecords).toHaveBeenCalledWith({ line: 'EAL', date_type: 'saved_at' });
    });

    test('selecting "All" option should clear that specific filter', async () => {
      const storeState = createStoreState();
      mockUseDatabaseStore.mockReturnValue(storeState);

      render(<DatabaseRecordView />);
      
      // Advance timer to trigger debounced fetch
      vi.advanceTimersByTime(400);
      
      // Phase 10.10-C: FilterPanel always includes line in filters
      expect(storeState.setRepeatedFilters).toHaveBeenLastCalledWith({ line: 'EAL', date_type: 'saved_at' });
    });

    test('filter state should not retain old values after clearing', async () => {
      const storeState = createStoreState();
      mockUseDatabaseStore.mockReturnValue(storeState);

      const { getByText } = render(<DatabaseRecordView />);

      // Simulate initial fetch
      vi.advanceTimersByTime(100);
      
      // Click Clear All
      const clearButton = getByText('Clear All');
      fireEvent.click(clearButton);

      const lastCall = storeState.fetchRepeatedRecords.mock.calls[
        storeState.fetchRepeatedRecords.mock.calls.length - 1
      ];
      expect(lastCall[0]).toEqual({ line: 'EAL', date_type: 'saved_at' });
    });
  });
});
