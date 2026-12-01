import { useMemo, useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import Plot from 'react-plotly.js';
import type { Data, Layout } from 'plotly.js';
import { lineColor, monthlyLabel, monthlyStatus, numberText, pointDate, remainingAreaPercent, wearPercent, wearSegmentLabel, type MonthlyAnalysis, type MonthlyAnnual, type MonthlyPoint, type MonthlyThreshold } from './wearMonthlyTypes';

export function MonthlyChart({ title, data, xTitle, yTitle, layout = {}, onClick, aspectRatio }: {
  title: string; data: Data[]; xTitle: string; yTitle: string; layout?: Partial<Layout>; aspectRatio?: number; onClick?: (seriesId: string) => void;
}) {
  return <Box component="figure" aria-label={title} sx={{ m: 0, minWidth: 0 }}>
    <Typography component="figcaption" fontWeight={700} sx={{ mb: 1 }}>{title}</Typography>
    <Box sx={aspectRatio ? { width: '100%', aspectRatio, position: 'relative' } : { height: 350 }}>
      <Plot data={data} layout={{ autosize: true, margin: { t: 18, r: 30, b: 65, l: 75 },
        paper_bgcolor: 'transparent', plot_bgcolor: 'transparent',
        xaxis: { title: { text: xTitle }, automargin: true }, yaxis: { title: { text: yTitle }, automargin: true },
        legend: { orientation: 'h', y: 1.12 }, ...layout }}
        config={{ responsive: true, displaylogo: false, toImageButtonOptions: { filename: title } }}
        useResizeHandler style={{ width: '100%', height: '100%', ...(aspectRatio ? { position: 'absolute', inset: 0 } : {}) }}
        onClick={event => { const id = event.points[0]?.customdata; if (typeof id === 'string') onClick?.(id); }} />
    </Box>
  </Box>;
}

export function MonthlyDataTable({ rows, onSelect }: { rows: MonthlyPoint[]; onSelect?: (id: string) => void }) {
  return <TableContainer sx={{ maxHeight: 440 }}><Table size="small" stickyHeader aria-label="張力段計算資料">
    <TableHead><TableRow>{['線路 / 路段 / 方向 / 張力段', '類型', '日期', '剩餘厚度 mm', '磨耗 %'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead>
    <TableBody>{rows.map((row, i) => <TableRow key={`${row.series_id}-${pointDate(row)}-${i}`}>
      <TableCell>{onSelect ? <Button size="small" onClick={() => onSelect(row.series_id)}>{monthlyLabel(row)}</Button> : monthlyLabel(row)}</TableCell>
      <TableCell>{row.wire_type ?? 'Metadata 需檢查'}</TableCell><TableCell>{pointDate(row)}</TableCell>
      <TableCell align="right">{numberText(row.avg_wear_min)}</TableCell><TableCell align="right">{numberText(row.wear_percentage ?? wearPercent(row.avg_wear_min), 2)}</TableCell>
    </TableRow>)}</TableBody>
  </Table></TableContainer>;
}

export function BatchCharts({ rows }: { rows: MonthlyPoint[] }) {
  const [track, setTrack] = useState('All');
  const [section, setSection] = useState('All');
  const [unit, setUnit] = useState<'mm' | 'area'>('mm');
  const tracks = [...new Set(rows.map(row => row.track ?? '').filter(Boolean))].sort();
  const sections = [...new Set(rows.map(row => String(row.section ?? 'Mainline')))].sort();
  const filtered = rows.filter(row => (track === 'All' || row.track === track) && (section === 'All' || String(row.section ?? 'Mainline') === section));
  const ordered = [...filtered].sort((a, b) => {
    const from = (row: MonthlyPoint) => {
      const intervals = row.physical_intervals;
      if (!Array.isArray(intervals)) return Number.POSITIVE_INFINITY;
      return Math.min(...intervals.map((interval: any) => Number(interval.from_m ?? interval.FromM)).filter(Number.isFinite));
    };
    return from(a) - from(b) || monthlyLabel(a).localeCompare(monthlyLabel(b));
  });
  const yTitle = unit === 'mm' ? '剩餘厚度 (mm)' : '剩餘面積 (%)';
  return <><Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
    <TextField select id="wear-chart-track" size="small" label="方向 (Track)" value={track} onChange={e => setTrack(e.target.value)} sx={{ minWidth: 130 }}><MenuItem value="All">全部</MenuItem>{tracks.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>
    <TextField select id="wear-chart-section" size="small" label="路段 (Section)" value={section} onChange={e => setSection(e.target.value)} sx={{ minWidth: 150 }}><MenuItem value="All">全部</MenuItem>{sections.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>
    <ToggleButtonGroup exclusive size="small" value={unit} onChange={(_, value) => value && setUnit(value)} aria-label="磨耗圖表單位"><ToggleButton value="mm">剩餘厚度 (mm)</ToggleButton><ToggleButton value="area">剩餘面積 (%)</ToggleButton></ToggleButtonGroup>
  </Stack>{ordered.length === 0 ? <Alert severity="info">目前條件下沒有張力段資料。</Alert> : <><MonthlyChart title={unit === 'mm' ? '各張力段平均剩餘厚度' : '各張力段平均剩餘面積'} xTitle="張力段 chainage 次序" yTitle={yTitle} layout={{ yaxis: { range: unit === 'mm' ? [7, 13.2] : [0, 100], title: { text: yTitle }, automargin: true } }} data={[{
    type: 'bar', x: ordered.map(monthlyLabel), y: ordered.map(r => {
      if (unit === 'mm') return r.avg_wear_min;
      return remainingAreaPercent(r.avg_wear_min);
    }),
    marker: { color: ordered.map(r => lineColor(r.line_group)) }, hovertemplate: '%{x}<br>%{y:.3f}<extra></extra>',
  }]} /><MonthlyDataTable rows={ordered} /></>}</>;
}

export function trendValue(a: MonthlyAnalysis, date: string): number | null {
  if (!a.fit.origin || typeof a.fit.intercept !== 'number' || typeof a.fit.slope !== 'number') return null;
  const years = (Date.parse(date) - Date.parse(a.fit.origin)) / (365.25 * 86400000);
  return a.fit.intercept + a.fit.slope * years;
}
export function thresholdFor(a: MonthlyAnalysis, threshold: number): MonthlyThreshold | null {
  const existing = a.thresholds.find(t => Math.abs(t.threshold_mm - threshold) < 1e-9);
  if (existing) return existing;
  const latest = a.current_points.slice(-1)[0];
  if (!latest || latest.avg_wear_min <= threshold || !a.fit.origin || typeof a.fit.intercept !== 'number' || typeof a.fit.slope !== 'number' || a.fit.slope >= 0) return null;
  const millis = Date.parse(a.fit.origin) + (threshold - a.fit.intercept) / a.fit.slope * 365.25 * 86400000;
  const last = Date.parse(pointDate(latest));
  if (!Number.isFinite(millis) || millis <= last) return null;
  const years = (millis - last) / (365.25 * 86400000);
  return { threshold_mm: threshold, status: years > 100 ? 'over_100_years' : 'projected', crossing_date: new Date(millis).toISOString(), year: new Date(millis).getUTCFullYear(), years };
}
export function eligibleThreshold(a: MonthlyAnalysis, threshold: number) {
  const t = thresholdFor(a, threshold);
  const latest = a.current_points.slice(-1)[0];
  if (a.ranking_eligible === false || !t?.crossing_date || !latest || !(a.fit.mm_per_year! > 0) || latest.avg_wear_min <= threshold || t.years == null || t.years < 0 || t.years > 100) return null;
  if (a.thresholds.some(item => Math.abs(item.threshold_mm - threshold) < 1e-9) && t.status !== 'future') return null;
  if (Date.parse(t.crossing_date) <= Date.parse(pointDate(latest))) return null;
  return t;
}

export function MonthlyTrend({ analysis: a, startYear }: { analysis: MonthlyAnalysis; startYear?: number }) {
  const [horizon, setHorizon] = useState(50);
  const history = a.history;
  const current = a.current_points;
  const last = current.slice(-1)[0];
  const end = new Date(`${pointDate(last ?? history.slice(-1)[0] ?? { cycle_date: new Date().toISOString().slice(0, 10) } as MonthlyPoint).slice(0, 10)}T00:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + horizon);
  const endDate = end.toISOString().slice(0, 10);
  const first = startYear ? `${startYear}-01-01` : history[0] && pointDate(history[0]);
  const startCurrent = current[0] && pointDate(current[0]);
  const lastDate = last && pointDate(last);
  const color = lineColor(a.line_group);
  const dash = a.wire_type === 'ORCR' ? 'dash' : a.wire_type === 'OCS' ? 'solid' : 'dot';
  const data: Data[] = [
    { type: 'scatter', mode: 'markers', name: '歷史實測', x: history.map(pointDate), y: history.map(p => p.avg_wear_min), marker: { color, size: 6, symbol: 'circle-open' } },
    { type: 'scatter', mode: 'markers', name: '目前週期', x: current.map(pointDate), y: current.map(p => p.avg_wear_min), marker: { color: lineColor(a.line_group), size: 8 }, hovertemplate: '%{x}<br>%{y:.4f} mm<extra></extra>' },
  ];
  if (startCurrent && lastDate && a.fit.slope != null) {
    data.push({ type: 'scatter', mode: 'lines', name: '等權月度擬合', x: [startCurrent, lastDate], y: [trendValue(a, startCurrent), trendValue(a, lastDate)], line: { color, dash, width: 2 } });
    const predictedEnd = trendValue(a, endDate);
    // The physical chart ends at 0 mm even when the selected horizon extends further.
    const zero = thresholdFor(a, 0)?.crossing_date;
    const validEnd = predictedEnd != null && predictedEnd < 0 && zero ? zero : endDate;
    data.push({ type: 'scatter', mode: 'lines', name: '預測', x: [lastDate, validEnd], y: [trendValue(a, lastDate), trendValue(a, validEnd)], line: { color, dash } });
  }
  a.thresholds.forEach(t => {
    data.push({ type: 'scatter', mode: 'lines', name: `${t.threshold_mm} mm`, x: [first, endDate], y: [t.threshold_mm, t.threshold_mm], line: { color: '#A7ACB4', dash: 'dot', width: 1 } });
    if (t.status === 'future' && t.crossing_date && lastDate && Date.parse(t.crossing_date) > Date.parse(lastDate) && t.crossing_date.slice(0, 10) <= endDate && t.threshold_mm >= 0 && t.threshold_mm <= 13.2) {
      data.push({ type: 'scatter', mode: 'markers', showlegend: false, x: [t.crossing_date], y: [t.threshold_mm], marker: { symbol: 'diamond', size: 9, color: '#B45309' }, hovertemplate: `${t.threshold_mm} mm<br>${t.crossing_date}<extra>門檻交點</extra>` });
    }
  });
  return <Stack spacing={2}>
    <Stack direction="row" alignItems="center" spacing={1}><Typography>預測視窗</Typography><ToggleButtonGroup exclusive size="small" value={horizon} onChange={(_, v) => v && setHorizon(v)}>{[10, 20, 50].map(n => <ToggleButton key={n} value={n}>{n} 年</ToggleButton>)}</ToggleButtonGroup></Stack>
    <MonthlyChart title={wearSegmentLabel(a)} data={data} xTitle="日期" yTitle="剩餘厚度 (mm)" layout={{ xaxis: { type: 'date', title: { text: '日期' }, range: [first, endDate] }, yaxis: { title: { text: '剩餘厚度 (mm)' }, range: [7, 13.2] }, shapes: (Array.isArray(a.replacements) ? a.replacements as string[] : []).map(d => ({ type: 'line', x0: d, x1: d, y0: 0, y1: 13.2, line: { color: '#596B80', dash: 'dashdot' } })), annotations: (Array.isArray(a.replacements) ? a.replacements as string[] : []).map(d => ({ x: d, y: 13.2, text: `更換 ${d.slice(0, 7)}`, showarrow: false, yshift: 15 })) }} />
    <TableContainer><Table size="small" aria-label="門檻預測資料"><TableHead><TableRow><TableCell>門檻 mm</TableCell><TableCell>預測日期</TableCell><TableCell>年數 / 狀態</TableCell></TableRow></TableHead><TableBody>{a.thresholds.map(t => <TableRow key={t.threshold_mm}><TableCell>{t.threshold_mm}</TableCell><TableCell>{t.crossing_date ?? '—'}</TableCell><TableCell>{t.years != null && t.years > 100 ? 'Over 100 years' : t.crossing_date ? numberText(t.years, 1) : monthlyStatus(t.status)}</TableCell></TableRow>)}</TableBody></Table></TableContainer>
  </Stack>;
}

export function countYears(analyses: MonthlyAnalysis[], threshold: number, from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const year = from + i;
    const matches = analyses.filter(a => eligibleThreshold(a, threshold)?.year === year);
    return { year, count: matches.length, names: matches.map(a => a.tension_length) };
  });
}

export function MonthlyThresholdCharts({ analyses }: { analyses: MonthlyAnalysis[] }) {
  const dataYears = analyses.flatMap(a => a.history.map(p => Number(pointDate(p).slice(0, 4)))).filter(Number.isFinite);
  const latestYear = dataYears.length ? Math.max(...dataYears) : new Date().getFullYear();
  const [threshold, setThreshold] = useState('10.7');
  const [custom, setCustom] = useState('10.7');
  const [from, setFrom] = useState(String(latestYear + 1));
  const [to, setTo] = useState(String(latestYear + 30));
  const [range, setRange] = useState<[number, number]>([latestYear + 1, latestYear + 30]);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const value = Number(threshold === 'custom' ? custom : threshold);
  const validThreshold = Number.isFinite(value) && value >= 0 && value <= 13.2;
  const lines = [...new Set(analyses.map(a => a.line_group))].sort();
  const sets = useMemo(() => validThreshold && !error ? lines.map(line => ({ line, rows: countYears(analyses.filter(a => a.line_group === line), value, ...range) })) : [], [analyses, value, range, error, validThreshold]);
  const max = Math.max(4, ...sets.flatMap(s => s.rows.map(r => r.count)));
  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
      <TextField select size="small" label="厚度門檻 mm" value={threshold} onChange={e => setThreshold(e.target.value)} sx={{ minWidth: 150 }}>{['10.7', '10.2', '9.1', '8.16', '7.44', 'custom'].map(t => <MenuItem key={t} value={t}>{t === 'custom' ? '自訂' : t}</MenuItem>)}</TextField>
      {threshold === 'custom' && <TextField label="自訂 mm" type="number" size="small" value={custom} onChange={e => setCustom(e.target.value)} inputProps={{ min: 0, max: 13.2, step: 0.01 }} />}
      <TextField label="起始年份" size="small" type="number" value={from} onChange={e => setFrom(e.target.value)} sx={{ width: 130 }} />
      <TextField label="結束年份" size="small" type="number" value={to} onChange={e => setTo(e.target.value)} sx={{ width: 130 }} />
      <Button variant="outlined" onClick={() => { const f = Number(from), t = Number(to); if (!Number.isInteger(f) || !Number.isInteger(t) || f < 1900 || t > 9999 || t < f || t - f >= 300) { setError('請輸入有效年份，範圍最多 300 年。'); return; } setError(''); setRange([f, t]); }}>套用年份</Button>
      <Button onClick={() => { setFrom(String(latestYear + 1)); setTo(String(latestYear + 30)); setRange([latestYear + 1, latestYear + 30]); setError(''); }}>重設30年</Button>
    </Stack>
    {!validThreshold && <Alert severity="error">門檻必須介於 0 至 13.2 mm。</Alert>}{error && <Alert severity="error">{error}</Alert>}
    {!analyses.length && <Alert severity="info">保存月度量測後，即可查看達標年份分佈。</Alert>}
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5 }}>
    {sets.map(({ line, rows }) => <Paper key={line} variant="outlined" sx={{ p: 1.5, minWidth: 0 }}>
      <MonthlyChart aspectRatio={4 / 3} title={`${line} · ${value} mm 達標年份`} xTitle="年份" yTitle="張力段數量 (段)" data={[{ type: 'bar', x: rows.map(r => r.year), y: rows.map(r => r.count), marker: { color: lineColor(line) }, hovertemplate: '%{x} 年：%{y} 段<extra></extra>' }]} layout={{ margin: { t: 8, r: 12, b: 38, l: 40 }, xaxis: { title: { text: '年份', standoff: 4 }, nticks: 4, tickformat: 'd', tickfont: { size: 10 } }, yaxis: { title: { text: '張力段數量 (段)', standoff: 3, font: { size: 10 } }, tickfont: { size: 10 }, range: [0, max], dtick: Math.max(1, Math.ceil(max / 4)) } }} />
      <Button aria-expanded={Boolean(expanded[line])} aria-controls={`threshold-table-${line}`} onClick={() => setExpanded(prev => ({ ...prev, [line]: !prev[line] }))}>{expanded[line] ? '收起' : '展開'} {line} 年度資料</Button>
      {expanded[line] && <TableContainer id={`threshold-table-${line}`} sx={{ maxHeight: 350 }}><Table size="small" aria-label={`${line} 達標年份資料`}><TableHead><TableRow><TableCell>年份</TableCell><TableCell>數量</TableCell><TableCell>張力段</TableCell></TableRow></TableHead><TableBody>{rows.map(r => <TableRow key={r.year}><TableCell>{r.year}</TableCell><TableCell>{r.count}</TableCell><TableCell>{r.names.join('、') || '—'}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}
    </Paper>)}
    </Box>
  </Stack>;
}

export function annualRowsForRange(rows: MonthlyAnnual[], from: number, to: number, line = 'all'): MonthlyAnnual[] {
  const groups = new Map<string, MonthlyAnnual[]>();
  rows.filter(r => line === 'all' || r.line_group === line).forEach(r => {
    const key = `${r.line_group}/${r.wire_type}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  });
  return [...groups.values()].flatMap(group => {
    const template = [...group].sort((a, b) => b.year - a.year)[0];
    return Array.from({ length: to - from + 1 }, (_, i) => group.find(r => r.year === from + i) ?? { ...template, year: from + i, mm_per_year: null, pp_per_year: null, valid_mm: 0, valid_pp: 0 });
  });
}

export function MonthlyAnnualCharts({ rows, line = 'all' }: { rows: MonthlyAnnual[]; line?: string }) {
  const currentYear = new Date().getFullYear();
  const [from, setFrom] = useState('2017');
  const [to, setTo] = useState(String(currentYear));
  const [unit, setUnit] = useState<'mm' | 'pp'>('mm');
  const [matrixOpen, setMatrixOpen] = useState(false);
  const validRange = Number.isInteger(Number(from)) && Number.isInteger(Number(to)) &&
    Number(from) >= 1900 && Number(to) <= 9999 && Number(from) <= Number(to) && Number(to) - Number(from) < 300;
  const filtered = useMemo(() => validRange ? annualRowsForRange(rows, Number(from), Number(to), line) : [], [rows, from, to, line, validRange]);
  const groups = new Map<string, MonthlyAnnual[]>();
  for (const row of filtered) {
    if (row.wire_type === 'unknown') continue;
    const key = `${row.line_group}, ${row.wire_type}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const series = [...groups].filter(([, values]) => values.some(row => row.mm_per_year != null || row.pp_per_year != null));
  const years = Array.from({ length: validRange ? Number(to) - Number(from) + 1 : 0 }, (_, index) => Number(from) + index);
  const unitLabel = unit === 'mm' ? 'mm/year' : '百分點/year';
  const splitLines = new Set(['KTL', 'ISL', 'EAL', 'TML']);
  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap">
      <TextField label="開始年度" size="small" type="number" value={from} onChange={e => setFrom(e.target.value)} sx={{ width: 135 }} />
      <TextField label="結束年度" size="small" type="number" value={to} onChange={e => setTo(e.target.value)} sx={{ width: 135 }} />
      <ToggleButtonGroup exclusive size="small" value={unit} onChange={(_, v) => v && setUnit(v)} aria-label="年度磨耗率單位">
        <ToggleButton value="mm">mm/year</ToggleButton><ToggleButton value="pp">百分點/year</ToggleButton>
      </ToggleButtonGroup>
    </Stack>
    {!validRange ? <Alert severity="error">請輸入正確年度範圍（最多 300 年）。</Alert> : !series.length ? <Alert severity="info">此期間尚無年度磨耗率。</Alert> : <>
      <MonthlyChart title="年度平均磨耗率" xTitle="年度" yTitle={unitLabel} data={series.map(([key, values]): Data => {
        const { line_group, wire_type } = values[0];
        return {
          type: 'scatter', mode: 'lines+markers', name: splitLines.has(line_group) ? key : line_group, connectgaps: false,
          x: values.map(row => row.year), y: values.map(row => unit === 'mm' ? row.mm_per_year : row.pp_per_year),
          line: { color: lineColor(line_group), dash: wire_type === 'ORCR' ? 'dash' : 'solid', width: 2 },
          marker: { symbol: wire_type === 'ORCR' ? 'diamond' : 'circle', size: 6 },
          hovertemplate: `%{x} 年<br>%{y:.4f} ${unitLabel}<extra>%{fullData.name}</extra>`,
        };
      })} layout={{ xaxis: { title: { text: '年度' }, range: [Number(from) - 0.25, Number(to) + 0.25], dtick: 1 }, yaxis: { title: { text: unitLabel }, autorange: true } }} />
      <Button sx={{ alignSelf: 'flex-start' }} aria-expanded={matrixOpen} aria-controls="wear-annual-matrix"
        onClick={() => setMatrixOpen(value => !value)}>{matrixOpen ? '收起年度矩陣' : '展開年度矩陣'}</Button>
      {matrixOpen && <TableContainer id="wear-annual-matrix" sx={{ maxHeight: 440 }}>
        <Table size="small" stickyHeader aria-label="年度比較資料矩陣">
          <TableHead>
            <TableRow><TableCell rowSpan={2}>年度</TableCell>
              {series.map(([key]) => <TableCell key={key} colSpan={2} align="center" scope="colgroup">{key}</TableCell>)}
            </TableRow>
            <TableRow>{series.flatMap(([key]) => ['mm/year', '百分點/year'].map(label =>
              <TableCell key={`${key}-${label}`} align="right" sx={{ whiteSpace: 'nowrap' }}>{label}</TableCell>))}
            </TableRow>
          </TableHead>
          <TableBody>{years.map((year, index) => <TableRow key={year}>
            <TableCell scope="row" component="th">{year}</TableCell>
            {series.flatMap(([key, values]) => [
              <TableCell key={`${key}-mm`} align="right">{numberText(values[index]?.mm_per_year)}</TableCell>,
              <TableCell key={`${key}-pp`} align="right">{numberText(values[index]?.pp_per_year)}</TableCell>,
            ])}
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>}
    </>}
  </Stack>;
}
