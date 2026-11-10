import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Tov1050WearRecordsPanel from '../Tov1050WearRecordsPanel';
import { exportTov1050WearCycle, listTov1050Wear, type Tov1050WearSavedCycle } from '../../../api/tov1050Wear';

vi.mock('../../../api/tov1050Wear', () => ({ listTov1050Wear: vi.fn(), exportTov1050WearCycle: vi.fn() }));

const row = (line: string, branch: string, track: string, tl: string) => ({
  line, branch, track, tension_length: tl, direction: track === 'UT' ? 'UP' : 'DN',
  from_m: 98150.2, to_m: 98900, sample_count: 50, avg_wear_min: 12.34, sd: 0.12, wear_percentage: 3.5,
});
const cycles: Tov1050WearSavedCycle[] = [
  { id: 3, cycle_date: '2026-11-05', statistics_mode: 'report_chainage_median',
    records: [row('TKL', 'TKS', 'DT', 'TL-3'), row('TKL', 'Mainline', 'DT', 'TL-4')], coverage: [],
    sources: [{ filename: 'TKS_Exception_Report.xlsx', sha256: 'sha', audit: {}, provenance: {} }] },
  { id: 2, cycle_date: '2026-09-07', statistics_mode: 'report_chainage_median', records: [row('TWL', 'Mainline', 'UT', 'TL-1')], coverage: [] },
  { id: 1, cycle_date: '2026-06-30', records: [row('TWL', 'Mainline', 'UT', 'TL-old')], coverage: [] },
];

const select = async (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label, exact: true }));
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: option, exact: true }));
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
};

describe('Tov1050WearRecordsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listTov1050Wear).mockResolvedValue({ data_version: 3, cycles });
    vi.mocked(exportTov1050WearCycle).mockResolvedValue(new Blob(['xlsx']));
  });

  it('隔離 context 與統計模式並提供日期、TL 篩選，保留舊 raw 紀錄', async () => {
    render(<Tov1050WearRecordsPanel />);
    await screen.findByText('4 筆 TL 紀錄，3 個批次');
    expect(screen.getByText(/完整 raw 樣本/)).toBeInTheDocument();
    expect(screen.getAllByText('98,150.2')).toHaveLength(4);
    await select('路線', 'TKL');
    await select('分支', 'TKS');
    expect(screen.getByText('1 筆 TL 紀錄，1 個批次')).toBeInTheDocument();
    expect(screen.getByText('TL-3')).toBeInTheDocument();
    expect(screen.queryByText('TL-4')).not.toBeInTheDocument();
    expect(screen.queryByText('TL-old')).not.toBeInTheDocument();
    await select('統計來源', '完整 raw 樣本');
    expect(screen.getByText('沒有符合篩選條件的紀錄。')).toBeInTheDocument();
    await select('路線', 'TWL');
    expect(screen.getByText('TL-old')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('計算日期起'), { target: { value: '2026-07-01' } });
    expect(screen.queryByText('TL-old')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('計算日期起'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('TL 搜尋'), { target: { value: 'missing' } });
    expect(screen.queryByText('TL-old')).not.toBeInTheDocument();
  });

  it('從主紀錄下載指定完整批次的後端 Excel，失敗保留可重試診斷', async () => {
    vi.mocked(exportTov1050WearCycle).mockRejectedValueOnce({ response: { data: { detail: 'Export temporarily unavailable' } } });
    render(<Tov1050WearRecordsPanel />);
    const button = await screen.findByRole('button', { name: '匯出完整批次 #3 Excel' });
    fireEvent.click(button);
    await screen.findByText('Export temporarily unavailable');
    expect(exportTov1050WearCycle).toHaveBeenCalledWith(3, expect.stringMatching(/^wear-records-/));
    expect(screen.getByRole('table', { name: 'TOV1050 批次 3 紀錄' })).toBeInTheDocument();
    expect(button).toBeEnabled();
  });

  it('載入失敗可重試，空資料提供保存步驟', async () => {
    vi.mocked(listTov1050Wear).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(listTov1050Wear).mockResolvedValueOnce({ data_version: 0, cycles: [] });
    render(<Tov1050WearRecordsPanel />);
    await waitFor(() => expect(screen.getByRole('button', { name: '重新整理' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
    await screen.findByText('尚未保存 TOV1050 紀錄。請在 Analysis 上載 Exception Report，預覽並保存結果。');
    expect(listTov1050Wear).toHaveBeenCalledTimes(2);
  });
});
