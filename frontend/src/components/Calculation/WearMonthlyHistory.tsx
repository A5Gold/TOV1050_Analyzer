import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Checkbox, FormControlLabel, MenuItem, Skeleton, Slider, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import type { Data } from 'plotly.js';
import { lineColor, monthlyLabel, monthlyStatus, numberText, remainingAreaPercent, type MonthlyHistoryFilter, type MonthlyHistoryIdentity, type MonthlyHistoryResult } from './wearMonthlyTypes';
import { monthlyError, wearMonthlyApi } from './wearMonthlyApi';

type Wire = MonthlyHistoryResult['series'][number];

const currentYear = new Date().getFullYear();
const HISTORY_LIMIT = 12;
const THICKNESS_THRESHOLDS = [10.2, 9.1, 8.16, 7.44];
const MILLIS_PER_YEAR = 365.25 * 86400000;
const DIAMETER = 13.2;
const NEW_WIRE_AREA = 120;
const MARKER_SYMBOLS = ['circle', 'square', 'diamond', 'cross', 'x', 'triangle-up', 'triangle-down', 'triangle-left', 'triangle-right', 'star', 'hexagon', 'pentagon'];
const MonthlyChart = lazy(() => import('./WearMonthlyCharts').then(module => ({ default: module.MonthlyChart })));

export function historyDateRange(series: Pick<Wire, 'points'>[]): [string, string] | undefined {
  const months = series.flatMap(item => item.points.map(point => point.cycle_date.slice(0, 7))).sort();
  if (!months.length || months[0] !== months[months.length - 1]) return undefined;
  const start = new Date(`${months[0]}-01T00:00:00Z`);
  const end = new Date(start);
  start.setUTCMonth(start.getUTCMonth() - 1);
  end.setUTCMonth(end.getUTCMonth() + 2);
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}

export function WearCrossSection() {
  const [thickness, setThickness] = useState(DIAMETER);
  return <CrossSection thickness={thickness} onChange={setThickness} />;
}

function CrossSection({ thickness, onChange }: { thickness: number; onChange: (value: number) => void }) {
  const clipId = useId();
  const percent = remainingAreaPercent(thickness) ?? 0;
  const area = percent * NEW_WIRE_AREA / 100;
  const depth = thickness / DIAMETER * 86;
  return <Box component="section" aria-label="厚度與截面積換算" sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
    <Typography component="h2" variant="h6">厚度與截面積換算</Typography>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
      <Box component="svg" role="img" aria-label="剩餘接觸線截面示意圖" viewBox="0 0 108 108" sx={{ width: 108, height: 108, flexShrink: 0, color: 'primary.main' }}>
        <defs><clipPath id={clipId}><circle cx="54" cy="54" r="43" /></clipPath></defs>
        <circle cx="54" cy="54" r="43" fill="currentColor" opacity="0.14" />
        <rect x="11" y="11" width="86" height={depth} fill="currentColor" clipPath={'url(#' + clipId + ')'} />
        <circle cx="54" cy="54" r="43" fill="none" stroke="currentColor" />
      </Box>
      <Box sx={{ flex: 1, maxWidth: 520, minWidth: 0 }}>
        <Typography gutterBottom sx={{ fontVariantNumeric: 'tabular-nums' }}>剩餘厚度 {thickness.toFixed(2)} mm</Typography>
        <Slider aria-label="剩餘厚度（毫米）" min={0} max={DIAMETER} step={0.01} value={thickness} onChange={(_, value) => onChange(Number(value))} />
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          剩餘 {area.toFixed(2)} mm²（{percent.toFixed(2)}%） · 磨耗 {(100 - percent).toFixed(2)}% · 新線基準 {NEW_WIRE_AREA} mm²
        </Typography>
      </Box>
    </Stack>
  </Box>;
}

export function historyTraces(series: Wire, index: number, unit: 'mm' | 'area'): Data[] {
  const color = lineColor(series.line_group);
  const dash = series.wire_type === 'ORCR' ? 'dash' : series.wire_type === 'OCS' ? 'solid' : 'dot';
  const name = monthlyLabel(series);
  const convert = (value: number) => unit === 'mm' ? value : remainingAreaPercent(value);
  const trace: Data[] = [{
    type: 'scatter', mode: 'markers', name, legendgroup: series.series_id,
    x: series.points.map(point => point.cycle_date),
    y: series.points.map(point => convert(point.avg_wear_min)),
    customdata: series.points.map(point => point.date_precision === 'month' && point.source_cycle_date
      ? `歷史工作簿月份 ${point.source_cycle_date.slice(0, 7)}`
      : point.source_cycle_date ? `量測日期 ${point.source_cycle_date}` : '月值已修訂'),
    marker: { color, size: 7, symbol: MARKER_SYMBOLS[index % MARKER_SYMBOLS.length] },
    hovertemplate: `%{x|%Y-%m}<br>${unit === 'mm' ? '%{y:.3f} mm' : '%{y:.2f}%'}<br>%{customdata}<extra>%{fullData.name}</extra>`,
  }];
  const { origin, last_date: end, slope, intercept } = series.fit;
  if (!origin || !end || slope == null || intercept == null) return trace;

  const first = Date.parse(origin);
  const last = Date.parse(end);
  const dates = [first, last];
  const predict = (date: number) => intercept + slope * (date - first) / MILLIS_PER_YEAR;
  const horizon = new Date(last);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 50);
  const latest = series.points[series.points.length - 1];
  const crossings = latest && slope < 0 ? THICKNESS_THRESHOLDS.flatMap(threshold => {
    const date = first + (threshold - intercept) / slope * MILLIS_PER_YEAR;
    return date > last && date <= horizon.getTime() && latest.avg_wear_min > threshold ? [{ threshold, date }] : [];
  }) : [];
  const finalCrossing = crossings.reduce((max, point) => Math.max(max, point.date), last);
  if (finalCrossing > last) dates.push(finalCrossing);
  trace.push({
    type: 'scatter', mode: 'lines', name: `${name} 趨勢`, legendgroup: series.series_id, showlegend: false,
    x: dates.map(date => new Date(date).toISOString()), y: dates.map(date => convert(predict(date))),
    line: { color, dash, width: 2 }, hovertemplate: '%{fullData.name}<extra></extra>',
  });
  if (crossings.length) trace.push({
    type: 'scatter', mode: 'markers', name: `${name} 門檻交點`, legendgroup: series.series_id, showlegend: false,
    x: crossings.map(point => new Date(point.date).toISOString()),
    y: crossings.map(point => convert(point.threshold)), customdata: crossings.map(point => point.threshold),
    marker: { color, size: 10, symbol: 'diamond-open' },
    hovertemplate: '%{x|%Y-%m-%d}<br>%{customdata} mm<extra>%{fullData.name}</extra>',
  });
  return trace;
}

export default function WearMonthlyHistory({ lines, revision }: { lines: string[]; revision?: number }) {
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [track, setTrack] = useState('All');
  const [wireType, setWireType] = useState('All');
  const [fromYear, setFromYear] = useState(String(currentYear - 2));
  const [toYear, setToYear] = useState(String(currentYear));
  const [catalog, setCatalog] = useState<MonthlyHistoryIdentity[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<MonthlyHistoryResult | null>(null);
  const [unit, setUnit] = useState<'mm' | 'area'>('mm');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listingError, setListingError] = useState('');
  const [retry, setRetry] = useState(0);
  const [thickness, setThickness] = useState(DIAMETER);
  const detailsRequest = useRef<AbortController | null>(null);

  const parsedRange = useMemo(() => {
    const from = fromYear ? Number(fromYear) : undefined;
    const to = toYear ? Number(toYear) : undefined;
    const valid = (value: number | undefined) => value === undefined || (Number.isInteger(value) && value >= 1 && value <= currentYear + 1);
    return valid(from) && valid(to) && (from ?? 1) <= (to ?? currentYear + 1) ? { from, to } : null;
  }, [fromYear, toYear]);
  const filters = useMemo<MonthlyHistoryFilter | null>(() => selectedLines.length && parsedRange ? {
    line_groups: selectedLines, ...(track !== 'All' ? { track } : {}),
    ...(wireType !== 'All' ? { wire_type: wireType } : {}), from_year: parsedRange.from, to_year: parsedRange.to,
  } : null, [selectedLines, parsedRange, track, wireType]);

  useEffect(() => {
    detailsRequest.current?.abort();
    setCatalog([]); setResult(null); setSelected([]); setError(''); setListingError(''); setLoading(false);
    if (!filters) return;
    const controller = new AbortController();
    setLoading(true);
    wearMonthlyApi.historySeries(filters, controller.signal)
      .then(response => { if (!controller.signal.aborted) setCatalog(response.series); })
      .catch(reason => { if (!controller.signal.aborted) setListingError(monthlyError(reason)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); detailsRequest.current?.abort(); };
  }, [filters, revision, retry]);

  const loadSelected = async () => {
    if (!filters || !selected.length) return;
    detailsRequest.current?.abort();
    const controller = new AbortController();
    detailsRequest.current = controller;
    setLoading(true); setError('');
    try {
      const response = await wearMonthlyApi.historyPoints(filters, selected, controller.signal);
      if (!controller.signal.aborted) setResult(response);
    } catch (reason) {
      if (!controller.signal.aborted) { setResult(null); setError(monthlyError(reason)); }
    } finally { if (!controller.signal.aborted) setLoading(false); }
  };

  const toggleSeries = (id: string) => {
    setSelected(current => current.includes(id) ? current.filter(value => value !== id) : current.length < HISTORY_LIMIT ? [...current, id] : current);
    setResult(null); setError('');
  };

  const plotData = useMemo(() => result?.series.flatMap((series, index) => historyTraces(series, index, unit)) ?? [], [result, unit]);
  const plotDateRange = useMemo(() => result && !plotData.some(item => 'name' in item && item.name?.endsWith('門檻交點'))
    ? historyDateRange(result.series) : undefined, [result, plotData]);
  const yTitle = unit === 'mm' ? '剩餘厚度 (mm)' : '剩餘截面積 (%)';
  const visibleSeries = catalog.filter(item => monthlyLabel(item).toLowerCase().includes(search.trim().toLowerCase()));

  return <Stack spacing={2}>
    <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="flex-start">
      <Autocomplete multiple size="small" id="wear-history-line" options={lines} value={selectedLines} onChange={(_, value) => setSelectedLines(value)}
        renderInput={params => <TextField {...params} label="線路" />} sx={{ width: 225, maxWidth: '100%' }} />
      <TextField select id="wear-history-track" size="small" label="方向" value={track} onChange={event => setTrack(event.target.value)} sx={{ minWidth: 120 }}>
        <MenuItem value="All">全部方向</MenuItem><MenuItem value="UT">UT（上行）</MenuItem><MenuItem value="DT">DT（下行）</MenuItem>
      </TextField>
      <TextField select id="wear-history-wire-type" size="small" label="接觸線類型" value={wireType} onChange={event => setWireType(event.target.value)} sx={{ minWidth: 150 }}>
        <MenuItem value="All">全部類型</MenuItem><MenuItem value="OCS">OCS</MenuItem><MenuItem value="ORCR">ORCR</MenuItem><MenuItem value="unknown">待核實類型</MenuItem>
      </TextField>
      <TextField id="wear-history-from-year" type="number" size="small" label="開始年份" value={fromYear} onChange={event => setFromYear(event.target.value)} inputProps={{ min: 1, max: currentYear + 1 }} sx={{ width: 128 }} />
      <TextField id="wear-history-to-year" type="number" size="small" label="結束年份" value={toYear} onChange={event => setToYear(event.target.value)} inputProps={{ min: 1, max: currentYear + 1 }} sx={{ width: 128 }} />
      <ToggleButtonGroup exclusive size="small" value={unit} onChange={(_, value) => value && setUnit(value)} aria-label="歷史圖表單位">
        <ToggleButton value="mm">剩餘厚度 (mm)</ToggleButton><ToggleButton value="area">剩餘截面積 (%)</ToggleButton>
      </ToggleButtonGroup>
    </Stack>
    {!parsedRange && <Alert severity="warning">年份須為 1 至 {currentYear + 1} 的整數，開始年份不可晚於結束年份。</Alert>}
    {loading && <Box role="status"><Skeleton animation={false} variant="rounded" height={180} aria-label="歷史資料載入中" /><Typography variant="body2" sx={{ mt: 1 }}>正在查詢已篩選的月度資料…</Typography></Box>}
    {listingError && <Alert severity="error" action={<Button onClick={() => setRetry(value => value + 1)}>重試</Button>}>{listingError}</Alert>}
    {error && <Alert severity="error" action={<Button onClick={() => void loadSelected()}>重試</Button>}>{error}</Alert>}
    {!selectedLines.length && <Alert severity="info">先選擇一條或多條線路，再選取要查看的張力段。</Alert>}
    {filters && !loading && !listingError && !catalog.length && <Alert severity="info">所選條件沒有已保存的月度資料。</Alert>}
    {parsedRange && catalog.length > 0 && <>
      <Typography variant="body2" color="text.secondary">所選線路及年份共有 {catalog.length} 個張力段。選取最多 {HISTORY_LIMIT} 個載入趨勢。</Typography>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button size="small" disabled={!selected.length || loading} onClick={() => { setSelected([]); setResult(null); setError(''); }}>清除選取</Button>
        <Button variant="contained" disabled={!selected.length || loading} onClick={() => void loadSelected()}>載入所選趨勢</Button>
        <Typography component="span" variant="body2" sx={{ alignSelf: 'center' }} aria-live="polite">已選 {selected.length}／{HISTORY_LIMIT}</Typography>
      </Stack>
      <TextField size="small" label="搜尋張力段" value={search} onChange={event => setSearch(event.target.value)} sx={{ maxWidth: 300 }} />
      {!visibleSeries.length && <Typography variant="body2" color="text.secondary">找不到符合搜尋的張力段。</Typography>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' }, gap: 0.5, maxHeight: 240, overflow: 'auto' }}>
        {visibleSeries.map(item => <FormControlLabel key={item.series_id}
          control={<Checkbox size="small" checked={selected.includes(item.series_id)} disabled={(!selected.includes(item.series_id) && selected.length >= HISTORY_LIMIT) || loading} onChange={() => toggleSeries(item.series_id)} />}
          label={`${monthlyLabel(item)} · ${item.wire_type === 'unknown' || !item.wire_type ? '類型待核實' : item.wire_type} · ${item.statistics_mode === 'historical_workbook_monthly_value' ? '歷史工作簿月值' : item.statistics_mode}`}
          sx={{ '& .MuiFormControlLabel-label': { fontSize: '0.875rem' } }} />)}
      </Box>
    </>}
    {selected.length > 0 && !result && !loading && <Alert severity="info">選取張力段後載入趨勢。截面積以 120 mm² 新線截面為基準。</Alert>}
    {result && result.series.length > 0 && <>
      <Typography variant="body2" color="text.secondary">實測為點 · OCS 實線 · ORCR 虛線 · 其他點線 · 交點預測自最新量測月起計 50 年</Typography>
      <Suspense fallback={<Skeleton animation={false} variant="rounded" height={300} aria-label="載入歷史趨勢圖" />}>
        <MonthlyChart title={unit === 'mm' ? '張力段剩餘厚度趨勢' : '張力段剩餘截面積趨勢'} data={plotData}
          xTitle="月份" yTitle={yTitle}
          layout={{ yaxis: { title: { text: yTitle }, automargin: true }, xaxis: { title: { text: '月份' }, type: 'date', range: plotDateRange, automargin: true }, hovermode: 'closest',
            shapes: THICKNESS_THRESHOLDS.map(threshold => {
              const y = (unit === 'mm' ? threshold : remainingAreaPercent(threshold))!;
              return { type: 'line', xref: 'paper', x0: 0, x1: 1, y0: y, y1: y, line: { color: '#828A97', dash: 'dot', width: 1 } };
            }),
            annotations: THICKNESS_THRESHOLDS.map(threshold => ({
              xref: 'paper', x: 1, y: (unit === 'mm' ? threshold : remainingAreaPercent(threshold))!,
              text: `${threshold} mm`, xanchor: 'right', yanchor: 'bottom', showarrow: false,
            })),
          }} />
      </Suspense>
      <Box component="details">
        <Box component="summary" sx={{ cursor: 'pointer', fontWeight: 700 }}>年度線性斜率</Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: 1, mt: 1 }}>
          {result.series.filter(series => series.points.length > 0).map(series => <Stack key={series.series_id} alignItems="flex-start">
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{monthlyLabel(series)} · {series.fit.slope != null ? `${numberText(series.fit.slope)} mm/year` : monthlyStatus(series.fit.status)}</Typography>
            <Button size="small" disabled={remainingAreaPercent(series.points[series.points.length - 1].avg_wear_min) === null} onClick={() => setThickness(series.points[series.points.length - 1].avg_wear_min)}>以圖中最新厚度換算</Button>
          </Stack>)}
        </Box>
      </Box>
    </>}
    {selected.length > 0 && result && !result.series.length && <Alert severity="info">所選條件沒有可用的月度點。</Alert>}
    <CrossSection thickness={thickness} onChange={setThickness} />
  </Stack>;
}
