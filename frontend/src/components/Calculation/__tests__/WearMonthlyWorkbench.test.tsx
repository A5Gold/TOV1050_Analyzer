import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import userEvent from '@testing-library/user-event';
import WearMonthlyWorkbench, { resetWearWorkbenchMemory } from '../WearMonthlyWorkbench';
import { MonthlyAnnualCharts, MonthlyThresholdCharts, MonthlyTrend, annualRowsForRange, countYears, eligibleThreshold, thresholdFor } from '../WearMonthlyCharts';
import { thicknessRankingEligible } from '../WearMonthlyAnalytics';
import { wearMonthlyApi } from '../wearMonthlyApi';
import { wearPercent } from '../wearMonthlyTypes';
import type { MonthlyAnalysis, MonthlySnapshot } from '../wearMonthlyTypes';

vi.mock('react-plotly.js', () => ({ default: (props: Record<string, unknown>) => <div data-testid="monthly-plot">{JSON.stringify({ data: props.data, layout: props.layout })}</div> }));

const analysis: MonthlyAnalysis = {
  series_id: 'tl-a', line_group: 'KTL', branch: 'Mainline', track: 'UP', tension_length: 'TL1', wire_type: 'OCS', ranking_eligible: true,
  history: [{ series_id: 'tl-a', line_group: 'KTL', tension_length: 'TL1', cycle_date: '2023-01-01', month: '2023-01', avg_wear_min: 12 }],
  current_points: [{ series_id: 'tl-a', line_group: 'KTL', tension_length: 'TL1', cycle_date: '2023-01-01', month: '2023-01', avg_wear_min: 12 }],
  fit: { status: 'ok', origin: '2022-01-01', last_date: '2023-01-01', intercept: 12.1, slope: -0.1, mm_per_year: 0.1, pp_per_year: 0.7, residual_sd: 0.01 },
  thresholds: [{ threshold_mm: 10.7, status: 'future', crossing_date: '2036-01-01T00:00:00', year: 2036, years: 13 }],
};
const snapshot: MonthlySnapshot = { revision: 5, model_version: 'monthly-v1', monthly_points: analysis.history, records: [], analyses: [analysis], annual: [], roster: [analysis] };

beforeEach(() => {
  resetWearWorkbenchMemory();
  vi.restoreAllMocks();
  vi.spyOn(wearMonthlyApi, 'catalog').mockResolvedValue({ lines: [{ line: 'KTL', ready: true }, { line: 'SIL', ready: false, message: 'Metadata 尚未就緒' }] });
  vi.spyOn(wearMonthlyApi, 'snapshot').mockResolvedValue(snapshot);
  vi.spyOn(wearMonthlyApi, 'matrix').mockResolvedValue({ revision: 5, months: ['2023-01'], rows: [{ ...analysis, values: { '2023-01': 12 } }], total: 1 });
});

it('defaults to the batch workbench and lazily loads the monthly matrix', async () => {
  render(<WearMonthlyWorkbench />);
  await screen.findByText('上傳 Exception Report，先核對計算及缺漏，再保存為月度歷史。');
  expect(wearMonthlyApi.snapshot).not.toHaveBeenCalled();
  expect(wearMonthlyApi.matrix).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '月度資料庫' }));
  const expand = await screen.findByRole('button', { name: '展開 全線張力段 × 月份矩陣' }, { timeout: 15000 });
  expect(expand).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('table', { name: '月度矩陣' })).not.toBeInTheDocument();
  expect(wearMonthlyApi.matrix).not.toHaveBeenCalled();
  fireEvent.click(expand);
  await screen.findByRole('table', { name: '月度矩陣' });
  expect(wearMonthlyApi.matrix).toHaveBeenCalledWith(expect.objectContaining({ line_group: 'KTL', offset: 0, limit: 50 }), expect.any(AbortSignal));
}, 30000);

it('shows load errors and allows retry instead of showing stale analysis', async () => {
  vi.mocked(wearMonthlyApi.snapshot).mockRejectedValueOnce(new Error('資料庫暫時無法讀取'));
  render(<WearMonthlyWorkbench />);
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }));
  expect(await screen.findByText('資料庫暫時無法讀取')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  await screen.findByRole('table', { name: 'Top 5 · 最小剩餘厚度 mm' });
});

it('opens one history chart with measured sections from every line and can switch to one line', async () => {
  vi.mocked(wearMonthlyApi.snapshot).mockResolvedValue({
    ...snapshot, analyses: [analysis, { ...analysis, series_id: 'eal-tl1', line_group: 'EAL' }],
  });
  render(<WearMonthlyWorkbench />);
  fireEvent.click(screen.getByRole('button', { name: '歷史磨耗' }));
  const filter = await screen.findByRole('button', { name: '篩選張力段（2／2）' }, {timeout: 15000});
  expect(screen.getByRole('tablist', { name: '歷史磨耗線路' })).toBeVisible();
  expect(screen.queryByText('年度線性斜率')).not.toBeInTheDocument();
  expect(JSON.parse(screen.getByTestId('monthly-plot').textContent!).layout.yaxis.range).toEqual([7, 13.2]);
  const chart = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(screen.getByRole('figure', { name: '全線 張力段分析' })).toBeVisible();
  expect(chart.data.filter((trace: { mode: string }) => trace.mode === 'markers').map((trace: { name: string }) => trace.name)).toEqual(['KTL', 'EAL']);
  fireEvent.click(filter);
  fireEvent.click(screen.getByRole('button', { name: '隱藏全部' }));
  expect(screen.getByText('所有張力段目前均已隱藏。')).toBeVisible();
  fireEvent.keyDown(screen.getByRole('dialog', { name: '顯示張力段' }), { key: 'Escape' });
  fireEvent.click(await screen.findByRole('tab', { name: 'EAL' }));
  expect(await screen.findByRole('figure', { name: 'EAL 張力段分析' })).toBeVisible();
});

it('explains blocked saving and exposes grouped file diagnostics', async () => {
  vi.spyOn(wearMonthlyApi, 'preview').mockResolvedValue({
    preview_digest: 'blocked', records: analysis.history, can_save: false, diagnostics: [
      { filename: 'EAL-LMC.xlsx', code: 'unverified_legacy_mode', message: '缺少統計模式' },
      { filename: 'EAL-LMC.xlsx', code: 'legacy_tl_resolution', source_row: 190, message: 'measurement gap at chainage 130125.75' },
    ],
  });
  render(<WearMonthlyWorkbench />);
  await waitFor(() => expect(screen.getByRole('button', { name: '選擇 Exception Report' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Exception Report 檔案'), { target: { files: [new File(['x'], 'EAL-LMC.xlsx')] } });
  fireEvent.click(screen.getByRole('button', { name: '預覽計算' }));
  expect(await screen.findByRole('button', { name: '保存本批次' })).toBeDisabled();
  expect(screen.getByText('1 份報表缺少 ChartData 統計模式，1 筆量測無法對應張力段。')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '查看來源診斷' }));
  expect(screen.getByText('EAL-LMC.xlsx · 2 項')).toHaveFocus();
  expect(screen.getByText(/來源列 190.*130125.75/)).toBeVisible();
});

it('uses all 30 continuous years, a count axis of at least four, and folded tables', () => {
  render(<MonthlyThresholdCharts analyses={[analysis]} />);
  const plot = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(plot.data[0].x).toEqual(Array.from({ length: 30 }, (_, i) => 2024 + i));
  expect(plot.data[0].y.filter((v: number) => v === 0)).toHaveLength(29);
  expect(plot.layout.yaxis.range).toEqual([0, 4]);
  expect(plot.layout.xaxis.title.text).toBe('年份');
  expect(plot.layout.yaxis.title.text).toBe('張力段數量 (段)');
  expect(screen.queryByRole('table', { name: 'KTL 達標年份資料' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '展開 KTL 年度資料' }));
  expect(screen.getByRole('table', { name: 'KTL 達標年份資料' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('起始年份'), { target: { value: '2040' } });
  fireEvent.change(screen.getByLabelText('結束年份'), { target: { value: '2030' } });
  fireEvent.click(screen.getByRole('button', { name: '套用年份' }));
  expect(screen.getByText('請輸入有效年份，範圍最多 300 年。')).toBeVisible();
  expect(screen.queryByTestId('monthly-plot')).not.toBeInTheDocument();
});

it('excludes incompatible classifications and nonfuture thresholds from projected counts', () => {
  expect(countYears([analysis], 10.7, 2035, 2037).map(r => r.count)).toEqual([0, 1, 0]);
  expect(eligibleThreshold({ ...analysis, ranking_eligible: false }, 10.7)).toBeNull();
  expect(eligibleThreshold({ ...analysis, thresholds: [{ ...analysis.thresholds[0], status: 'model_already_crossed' }] }, 10.7)).toBeNull();
});

it('uploads multiple reports, previews the immutable digest, then confirms save', async () => {
  vi.spyOn(wearMonthlyApi, 'preview').mockResolvedValue({ preview_digest: 'digest1', cycle_date: '2023-01-20', cycle_month: '2023-01', cycle_date_source: 'latest_measurement', expected_revision: 5, records: analysis.history, missing_inside: [], missing_line: [], can_save: true, reactivation_needed: [{ series_id: 'tl-a', month: '2023-01' }], save_impact: [{ ...analysis, month: '2023-01', current_value: 10.5, new_value: 13.18, replacement_date: '2023-01-15' }] });
  vi.spyOn(wearMonthlyApi, 'save').mockResolvedValue({ revision: 6 });
  render(<WearMonthlyWorkbench />);
  const picker = screen.getByRole('button', { name: '選擇 Exception Report' });
  await waitFor(() => expect(picker).toBeEnabled());
  const input = screen.getByLabelText('Exception Report 檔案');
  const openFilePicker = vi.spyOn(input, 'click');
  picker.focus();
  await userEvent.setup().keyboard('{Enter}');
  expect(openFilePicker).toHaveBeenCalledOnce();
  fireEvent.change(input, { target: { files: [new File(['x'], 'a.xlsx'), new File(['x'], 'b.xlsx')] } });
  fireEvent.click(screen.getByRole('button', { name: '預覽計算' }));
  fireEvent.click(await screen.findByRole('button', { name: '保存本批次' }));
  expect(wearMonthlyApi.save).not.toHaveBeenCalled();
  expect(screen.getByRole('table', { name: '保存後月值預覽' })).toBeVisible();
  expect(screen.getByText('10.500')).toBeVisible();
  expect(screen.getByText('13.180')).toBeVisible();
  expect(screen.getByText('2023-01-15')).toBeVisible();
  expect(screen.getByText('批次歸屬日期 2023-01-20（批次最新量測） · 歸屬月份 2023-01')).toBeVisible();
  expect(screen.getByRole('columnheader', { name: '換線起點' })).toBeVisible();
  expect(screen.getByText('本批將恢復 1 個已刪月份；確認保存即重新啟用這些月值。')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '確認保存' }));
  await screen.findByText('批次已保存至月度資料庫，相關分析會使用更新後版本。');
  const form = vi.mocked(wearMonthlyApi.save).mock.calls[0][0];
  expect(form.get('preview_digest')).toBe('digest1');
  expect(form.get('expected_revision')).toBe('5');
  expect(form.get('reactivate_deleted')).toBe('true');
  expect(form.getAll('files')).toHaveLength(2);
}, 30000);

it('revises a monthly value using the displayed snapshot revision', async () => {
  vi.spyOn(wearMonthlyApi, 'revise').mockResolvedValue({ revision: 6 });
  vi.spyOn(wearMonthlyApi, 'revisePreview').mockResolvedValue({ revision: 5, before: analysis, after: { ...analysis, replacements: ['2023-01-01'] } });
  render(<WearMonthlyWorkbench />);
  fireEvent.click(screen.getByRole('button', { name: '月度資料庫' }));
  fireEvent.click(await screen.findByRole('button', { name: '編輯' }));
  fireEvent.change(screen.getByLabelText('新剩餘厚度 mm'), { target: { value: '13.2' } });
  fireEvent.click(screen.getByRole('button', { name: '預覽修訂影響' }));
  expect(wearMonthlyApi.revise).not.toHaveBeenCalled();
  await screen.findByRole('table', { name: '月值修訂影響預覽' });
  fireEvent.click(screen.getByRole('button', { name: '保存修訂' }));
  await waitFor(() => expect(wearMonthlyApi.revise).toHaveBeenCalledWith({ series_id: 'tl-a', month: '2023-01', value: 13.2, delete: false, expected_revision: 5 }));
}, 30000);

it('requires explicit Excel conflict decisions before applying sync', async () => {
  vi.spyOn(wearMonthlyApi, 'syncPreview').mockResolvedValue({ digest: 'sync1', expected_revision: 5, conflicts: [{ key: 'k1', series_id: 'tl-a', month: '2023-01', local: { value: 12 }, incoming: { value: 11.8 } }] });
  vi.spyOn(wearMonthlyApi, 'syncApply').mockResolvedValue({ revision: 6 });
  render(<WearMonthlyWorkbench />);
  fireEvent.click(screen.getByRole('button', { name: '月度資料庫' }));
  const input = await screen.findByLabelText('匯入同步 Excel');
  const file = new File(['xlsx'], 'sync.xlsx');
  fireEvent.change(input, { target: { files: [file] } });
  const apply = await screen.findByRole('button', { name: '確認同步' });
  expect(apply).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '全部採用匯入' }));
  expect(apply).not.toBeDisabled();
  fireEvent.click(apply);
  await waitFor(() => expect(wearMonthlyApi.syncApply).toHaveBeenCalledWith(file, expect.objectContaining({ digest: 'sync1', expected_revision: 5 }), { k1: 'incoming' }));
}, 30000);

it('previews deletion and commits only after the exclusion impact is confirmed', async () => {
  vi.spyOn(wearMonthlyApi, 'revisePreview').mockResolvedValue({ revision: 5, before: analysis, after: null });
  vi.spyOn(wearMonthlyApi, 'revise').mockResolvedValue({ revision: 6 });
  render(<WearMonthlyWorkbench />);
  fireEvent.click(screen.getByRole('button', { name: '月度資料庫' }));
  fireEvent.click(await screen.findByRole('button', { name: '刪除' }));
  fireEvent.click(screen.getByRole('button', { name: '預覽刪除影響' }));
  await screen.findByText('本月已排除');
  expect(wearMonthlyApi.revise).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  await waitFor(() => expect(wearMonthlyApi.revise).toHaveBeenCalledWith({ series_id: 'tl-a', month: '2023-01', value: undefined, delete: true, expected_revision: 5 }));
}, 30000);

it('keeps a single valid measurement in thickness rankings while excluding incompatible series', () => {
  const single = { ...analysis, ranking_eligible: false, fit: { ...analysis.fit, status: 'insufficient_data', mm_per_year: null } };
  expect(thicknessRankingEligible(single)).toBe(true);
  expect(thicknessRankingEligible({ ...single, thickness_eligible: false })).toBe(false);
  expect(thicknessRankingEligible({ ...single, warnings: ['incompatible_multiple_series: 統計模式不可比較'] })).toBe(false);
});

it('keeps the cycle date optional and submits it only when the user supplies one', async () => {
  const { batchForm } = await import('../wearMonthlyApi');
  const file = new File(['x'], 'report.xlsx');
  const automatic = batchForm([file], 'KTL', '');
  expect(automatic.has('cycle_date')).toBe(false);
  expect(batchForm([file], 'KTL', '2026-09-23').get('cycle_date')).toBe('2026-09-23');
});

it('renders one chainage-ordered thickness chart with filters and area toggle', async () => {
  const { BatchCharts } = await import('../WearMonthlyCharts');
  render(<BatchCharts rows={[
    { ...analysis.history[0], track: 'DT', section: 'Mainline', tension_length: 'far', avg_wear_min: 12, physical_intervals: [{ from_m: 200, to_m: 300 }] },
    { ...analysis.history[0], track: 'UT', section: 'LMC', tension_length: 'near', avg_wear_min: 11, physical_intervals: [{ from_m: 100, to_m: 200 }] },
  ]} />);
  expect(screen.getAllByTestId('monthly-plot')).toHaveLength(1);
  const plot = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(plot.data[0].x).toEqual(['KTL / UT / near', 'KTL / DT / far']);
  expect(plot.layout.yaxis.range).toEqual([7, 13.2]);
  fireEvent.click(screen.getByRole('button', { name: '剩餘面積 (%)' }));
  const area = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(screen.getByRole('figure', { name: '各張力段平均剩餘面積' })).toBeVisible();
  expect(area.layout.yaxis.range).toEqual([0, 100]);
  expect(area.data[0].y).toEqual([100 - wearPercent(11)!, 100 - wearPercent(12)!]);
});

it('keeps parallel batches in creation order and does not inherit a manual date', async () => {
  render(<WearMonthlyWorkbench />);
  await screen.findByRole('tab', { name: '批次 1 · KTL' });
  fireEvent.change(screen.getByLabelText('批次歸屬日期'), { target: { value: '2026-09-23' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新增批次' })); });
  const tabs = screen.getAllByRole('tab');
  expect(tabs.map(tab => tab.textContent)).toEqual(['批次 1 · KTL', '批次 2 · KTL']);
  expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByLabelText('批次歸屬日期')).toHaveValue('');
  await act(async () => { fireEvent.click(tabs[0]); });
  expect(screen.getByLabelText('批次歸屬日期')).toHaveValue('2026-09-23');
});

it('fills every selected annual year with N/A and zero valid counts while retaining the roster denominator', () => {
  const row = { line_group: 'KTL', year: 2001, wire_type: 'OCS', mm_per_year: 0.1, pp_per_year: 0.7, valid_mm: 1, valid_pp: 1, total: 46 };
  const filled = annualRowsForRange([row], 2000, 2002);
  expect(filled.map(r => [r.year, r.mm_per_year, r.valid_mm, r.total])).toEqual([[2000, null, 0, 46], [2001, 0.1, 1, 46], [2002, null, 0, 46]]);
  render(<MonthlyAnnualCharts rows={[row]} />);
  expect(screen.getByLabelText('開始年度')).toHaveValue(2017);
  fireEvent.change(screen.getByLabelText('開始年度'), { target: { value: '2000' } });
  fireEvent.change(screen.getByLabelText('結束年度'), { target: { value: '2002' } });
  const plot = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(plot.data[0].x).toEqual([2000, 2001, 2002]);
  expect(plot.data[0].y).toEqual([null, 0.1, null]);
  expect(screen.queryByRole('table', { name: '年度比較資料矩陣' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '展開年度矩陣' }));
  expect(screen.getByRole('table', { name: '年度比較資料矩陣' })).toBeVisible();
}, 30000);

it('keeps a custom threshold crossing later on the last measurement day eligible', () => {
  const a = { ...analysis, fit: { ...analysis.fit, origin: '2023-01-01', last_date: '2023-01-01', intercept: 12, slope: -1, mm_per_year: 1 } };
  const threshold = 12 - 0.5 / 365.25;
  const crossing = thresholdFor(a, threshold)!;
  expect(crossing.crossing_date?.slice(0, 10)).toBe('2023-01-01');
  expect(Date.parse(crossing.crossing_date!)).toBeGreaterThan(Date.parse('2023-01-01'));
  expect(crossing.crossing_date).toContain('T');
  expect(eligibleThreshold(a, threshold)?.year).toBe(2023);
});

it('does not mark extrapolated current-cycle intersections inside replaced historical cycles', () => {
  const a = { ...analysis,
    history: [{ ...analysis.history[0], cycle_date: '2000-01-01' }, ...analysis.history],
    thresholds: [{ threshold_mm: 10.7, status: 'observed_reached', crossing_date: '2015-01-01T00:00:00Z', year: 2015, years: -8 }],
  };
  render(<MonthlyTrend analysis={a} />);
  const plot = JSON.parse(screen.getByTestId('monthly-plot').textContent!);
  expect(plot.data.some((trace: { marker?: { symbol?: string } }) => trace.marker?.symbol === 'diamond')).toBe(false);
});
