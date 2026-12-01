import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, expect, it, vi } from 'vitest';
import WearMonthlyHistory from '../WearMonthlyHistory';
import { historyDateRange, historyTraces } from '../WearMonthlyHistory';
import { wearMonthlyApi } from '../wearMonthlyApi';
import { remainingAreaPercent } from '../wearMonthlyTypes';

vi.mock('react-plotly.js', () => ({ default: (props: { data: unknown; layout?: unknown }) => <pre data-testid="history-plot">{JSON.stringify({ data: props.data, layout: props.layout })}</pre> }));

const identity = { series_id: 'tl-orcr', line_group: 'KTL', branch: 'MAIN', track: 'UT', tension_length: 'CR31', wire_type: 'ORCR', statistics_mode: 'report_median' };
const history = { ...identity, fit: { status: 'ok', origin: '2025-01-01', last_date: '2025-03-01', slope: -0.5, intercept: 12.5, mm_per_year: 0.5, pp_per_year: null, residual_sd: null },
  points: [{ cycle_date: '2025-01-01', source_cycle_date: '2025-01-13', avg_wear_min: 12.5, wear_percentage: 3.1, replacement_date: null },
    { cycle_date: '2025-03-01', source_cycle_date: '2025-03-03', avg_wear_min: 12.4, wear_percentage: 3.3, replacement_date: null }] };

afterEach(() => vi.restoreAllMocks());

it('requests only selected history, plots measured dots and converts area', async () => {
  const list = vi.spyOn(wearMonthlyApi, 'historySeries').mockResolvedValue({ revision: 1, series: [identity] });
  const load = vi.spyOn(wearMonthlyApi, 'historyPoints').mockResolvedValue({ revision: 1, model_version: 'v1', series: [history] });
  render(<WearMonthlyHistory lines={['KTL', 'EAL']} />);
  expect(list).not.toHaveBeenCalled();
  const lines = screen.getByRole('combobox', { name: '線路' });
  fireEvent.mouseDown(lines);
  fireEvent.change(lines, { target: { value: 'KTL' } });
  fireEvent.click(await screen.findByRole('option', { name: 'KTL' }));
  const selection = await screen.findByRole('checkbox', { name: /KTL \/ MAIN \/ UT \/ CR31/ });
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ line_groups: ['KTL'], from_year: new Date().getFullYear() - 2, to_year: new Date().getFullYear() }), expect.any(AbortSignal));
  fireEvent.click(selection);
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '載入所選趨勢' }));
  const plotted = await screen.findByTestId('history-plot');
  expect(load).toHaveBeenCalledWith(expect.objectContaining({ line_groups: ['KTL'] }), ['tl-orcr'], expect.any(AbortSignal));
  expect(JSON.parse(plotted.textContent ?? '').data[0]).toMatchObject({ y: [12.5, 12.4], mode: 'markers', marker: { color: '#00AB4E' } });
  expect(JSON.parse(plotted.textContent ?? '').data[1]).toMatchObject({ mode: 'lines', line: { dash: 'dash', color: '#00AB4E' } });
  expect(JSON.parse(plotted.textContent ?? '').layout.shapes.map((item: { y0: number }) => item.y0)).toEqual([10.2, 9.1, 8.16, 7.44]);
  fireEvent.click(screen.getByRole('button', { name: '剩餘截面積 (%)' }));
  await waitFor(() => expect(JSON.parse(plotted.textContent ?? '').data[0].y).toEqual([remainingAreaPercent(12.5), remainingAreaPercent(12.4)]));
  expect(JSON.parse(plotted.textContent ?? '').layout.xaxis.range).toBeUndefined();
  expect(screen.getByRole('slider', { name: '剩餘厚度（毫米）' })).toHaveAttribute('aria-valuemax', '13.2');
});

it('uses a monthly context for one-point history instead of a sub-second chart axis', () => {
  expect(historyDateRange([{ points: [{ cycle_date: '2026-07-01' }] } as never])).toEqual(['2026-06-01', '2026-09-01']);
  expect(historyDateRange([{ points: [{ cycle_date: '2026-06-01' }, { cycle_date: '2026-07-01' }] } as never])).toBeUndefined();
});


it('plots future intersections only within 50 years of the last fit month', () => {
  const projection = { ...history, wire_type: 'OCS', fit: { ...history.fit, slope: -0.05 } };
  const traces = historyTraces(projection, 0, 'mm');
  expect(traces[1]).toMatchObject({ line: { dash: 'solid' } });
  expect(traces[2]).toMatchObject({ y: [10.2], marker: { symbol: 'diamond-open' } });
  expect(historyTraces({ ...projection, fit: { ...projection.fit, slope: 0.05 } }, 0, 'mm')).toHaveLength(2);
});
