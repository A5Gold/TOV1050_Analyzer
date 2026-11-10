import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Tov1050WearPanel from '../Tov1050WearPanel';
import * as api from '../../../api/tov1050Wear';
import type { Tov1050WearPreview } from '../../../api/tov1050Wear';

vi.mock('../../../api/tov1050Wear', () => ({
  listTov1050Wear: vi.fn(), previewTov1050Wear: vi.fn(), saveTov1050Wear: vi.fn(),
  exportTov1050WearPreview: vi.fn(), exportTov1050WearCycle: vi.fn(),
}));

const preview: Tov1050WearPreview = {
  records: [{ line: 'TWL', branch: 'Mainline', direction: 'UP', track: 'UT', tension_length: '1', from_m: 0, to_m: 10, sample_count: 4, avg_wear_min: 12, sd: 0.1, wear_percentage: 10 }],
  sources: [{ filename: '20260907_TWL_UT.xlsx', sha256: 'abc', audit: { input_rows: 6, accepted_rows: 4, invalid_wear_rows: 1, unmapped_rows: 1 }, provenance: {} }],
  coverage: [{ line: 'TWL', branch: 'Mainline', track: 'UT', expected_tasks: [], observed_tasks: [], missing_tasks: [], uploaded_ranges: [{ from_m: 0, to_m: 10 }], expected_tension_lengths: ['1', '2'], detected_tension_lengths: ['1'], missing_tension_lengths: ['2'], complete: false }],
  preview_digest: 'digest', data_version: 3, can_save: true, statistics_mode: 'report_chainage_median',
};

const addTwl = () => {
  fireEvent.change(screen.getByLabelText('TOV1050 Exception Report'), { target: { files: [new File(['report'], '20260907_TWL_UT.xlsx')] } });
  fireEvent.change(screen.getByLabelText('TOV1050 計算日期'), { target: { value: '2026-09-07' } });
};

describe('Tov1050WearPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listTov1050Wear).mockResolvedValue({ data_version: 3, cycles: [] });
    vi.mocked(api.previewTov1050Wear).mockResolvedValue(preview);
    vi.mocked(api.saveTov1050Wear).mockResolvedValue({ id: 7, data_version: 4 });
    vi.mocked(api.exportTov1050WearPreview).mockResolvedValue(new Blob(['excel']));
    vi.mocked(api.exportTov1050WearCycle).mockResolvedValue(new Blob(['excel']));
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:excel') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  });

  it('要求 XLSX Exception Report 而不是 raw CSV', async () => {
    render(<Tov1050WearPanel />);
    fireEvent.change(screen.getByLabelText('TOV1050 Exception Report'), { target: { files: [new File(['raw'], 'TKS.csv')] } });
    expect(screen.getByText(/請上載 TOV1050 Exception Report（.xlsx）/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '預覽 TOV1050 計算' })).toBeDisabled();
    await waitFor(() => expect(api.listTov1050Wear).toHaveBeenCalled());
    expect(api.previewTov1050Wear).not.toHaveBeenCalled();
  });

  it('傳送所選任務及完整檔案，部分覆蓋仍可保存並帶 digest/version', async () => {
    render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await screen.findByText('報表預覽：1 個 TL');
    expect(api.previewTov1050Wear).toHaveBeenCalledWith([expect.objectContaining({ line: 'TWL', branch: 'Mainline', track: 'UT', task_no: 'U1', acquisition_date: '2026-09-07', file: expect.any(File) })], '2026-09-07', expect.stringMatching(/^wear-tov1050-/));
    expect(screen.getByText(/上傳里程範圍內缺少 TL：2/)).toBeInTheDocument();
    expect(screen.queryByText(/缺少.*D1/)).not.toBeInTheDocument();
    expect(screen.getByText(/未命中 TL 或無效磨耗樣本不計入平均/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存 TOV1050 結果' }));
    await screen.findByText('已保存 2026-09-07，紀錄 #7。');
    expect(api.saveTov1050Wear).toHaveBeenCalledWith(expect.any(Array), '2026-09-07', preview, expect.stringMatching(/^wear-tov1050-/));
    expect(screen.queryByRole('button', { name: '保存 TOV1050 結果' })).not.toBeInTheDocument();
  });

  it('變更日期會使先前預覽失效，避免保存舊結果', async () => {
    render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await screen.findByText('報表預覽：1 個 TL');
    fireEvent.change(screen.getByLabelText('TOV1050 計算日期'), { target: { value: '2026-09-08' } });
    expect(screen.queryByText('報表預覽：1 個 TL')).not.toBeInTheDocument();
    expect(api.saveTov1050Wear).not.toHaveBeenCalled();
  });

  it('保留後端資料驗證診斷及上載內容供修正', async () => {
    vi.mocked(api.previewTov1050Wear).mockRejectedValue({ response: { data: { detail: 'Duplicate raw source' } } });
    render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await screen.findByText('Duplicate raw source');
    expect(screen.getByRole('button', { name: '移除 20260907_TWL_UT.xlsx' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '預覽 TOV1050 計算' })).toBeEnabled();
  });

  it('較早的歷史查詢遲到時不會覆蓋剛保存的紀錄', async () => {
    let finishOld!: (result: Awaited<ReturnType<typeof api.listTov1050Wear>>) => void;
    vi.mocked(api.listTov1050Wear).mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; })).mockResolvedValueOnce({ data_version: 4, cycles: [{ id: 7, cycle_date: '2026-09-07', records: preview.records, coverage: preview.coverage, sources: preview.sources }] });
    render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await screen.findByText('報表預覽：1 個 TL');
    fireEvent.click(screen.getByRole('button', { name: '保存 TOV1050 結果' }));
    await screen.findByText('2026-09-07 · #7 · 1 個 TL');
    await act(async () => { finishOld({ data_version: 3, cycles: [] }); });
    expect(screen.getByText('2026-09-07 · #7 · 1 個 TL')).toBeInTheDocument();
    expect(screen.getByText(/上傳里程範圍內缺少 TL：2/)).toBeInTheDocument();
  });

  it('預覽及保存紀錄均可匯出 Excel，並保留匯出錯誤供重試', async () => {
    vi.mocked(api.listTov1050Wear).mockResolvedValue({ data_version: 3, cycles: [{ id: 7, cycle_date: '2026-09-07', statistics_mode: 'report_chainage_median', records: preview.records, coverage: preview.coverage }] });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await screen.findByText('報表預覽：1 個 TL');
    fireEvent.click(screen.getByRole('button', { name: '匯出預覽 Excel' }));
    await waitFor(() => expect(api.exportTov1050WearPreview).toHaveBeenCalledWith(expect.any(Array), '2026-09-07', preview, expect.stringMatching(/^wear-tov1050-/)));
    await waitFor(() => expect(screen.getByRole('button', { name: '匯出已保存 Excel' })).toBeEnabled());
    vi.mocked(api.exportTov1050WearCycle).mockRejectedValueOnce(new Error('Excel service unavailable'));
    fireEvent.click(screen.getByRole('button', { name: '匯出已保存 Excel' }));
    await screen.findByText('Excel service unavailable');
    expect(api.exportTov1050WearCycle).toHaveBeenCalledWith(7, expect.stringMatching(/^wear-tov1050-/));
    expect(screen.getByRole('button', { name: '匯出已保存 Excel' })).toBeEnabled();
    expect(screen.getByText('統計來源：報表每里程中位數')).toBeInTheDocument();
  });

  it('TKS 報表的預填使用 TKL/TKS 分支及 D2 任務', async () => {
    render(<Tov1050WearPanel />);
    fireEvent.change(screen.getByLabelText('TOV1050 Exception Report'), { target: { files: [new File(['report'], '20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx')] } });
    fireEvent.change(screen.getByLabelText('TOV1050 計算日期'), { target: { value: '2026-11-05' } });
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    await waitFor(() => expect(api.previewTov1050Wear).toHaveBeenCalledWith([expect.objectContaining({ line: 'TKL', branch: 'TKS', track: 'DT', task_no: 'D2' })], '2026-11-05', expect.stringMatching(/^wear-tov1050-/)));
  });

  it('關閉計算分頁後，晚到的預覽不會顯示於新分頁', async () => {
    let finish!: (value: Tov1050WearPreview) => void;
    vi.mocked(api.previewTov1050Wear).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = render(<Tov1050WearPanel />);
    addTwl();
    fireEvent.click(screen.getByRole('button', { name: '預覽 TOV1050 計算' }));
    expect(screen.getByRole('button', { name: '正在讀取報表…' })).toBeDisabled();
    first.unmount();
    render(<Tov1050WearPanel />);
    await act(async () => { finish(preview); });
    expect(screen.queryByText('報表預覽：1 個 TL')).not.toBeInTheDocument();
    expect(screen.getByLabelText('TOV1050 計算日期')).toHaveValue('');
    expect(screen.getByRole('button', { name: '預覽 TOV1050 計算' })).toBeDisabled();
  });
});
