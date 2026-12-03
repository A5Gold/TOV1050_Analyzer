import { useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import RefreshIcon from '@mui/icons-material/Refresh';
import Plot from 'react-plotly.js';
import type { Data, Layout } from 'plotly.js';
import { lineColor, monthlyLabel, monthlyStatus, numberText, pointDate, wearDisplayTrack, wearSegmentLabel, type MonthlyAnalysis, type MonthlyAnnual, type MonthlyPoint, type MonthlyThreshold } from './wearMonthlyTypes';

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
    <TableHead><TableRow>{['線路 / 路段 / 方向 / 張力段', '類型', '日期', '剩餘厚度 mm'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead>
    <TableBody>{rows.map((row, i) => <TableRow key={`${row.series_id}-${pointDate(row)}-${i}`}>
      <TableCell>{onSelect ? <Button size="small" onClick={() => onSelect(row.series_id)}>{monthlyLabel(row)}</Button> : monthlyLabel(row)}</TableCell>
      <TableCell>{row.wire_type ?? 'Metadata 需檢查'}</TableCell><TableCell>{pointDate(row)}</TableCell>
      <TableCell align="right">{numberText(row.avg_wear_min)}</TableCell>
    </TableRow>)}</TableBody>
  </Table></TableContainer>;
}

export function BatchCharts({ rows }: { rows: MonthlyPoint[] }) {
  const [track, setTrack] = useState('All');
  const [section, setSection] = useState('All');
  const tracks = [...new Set(rows.map(wearDisplayTrack).filter(Boolean))].sort();
  const sections = [...new Set(rows.map(row => String(row.section ?? 'Mainline')))].sort();
  const filtered = rows.filter(row => (track === 'All' || wearDisplayTrack(row) === track) && (section === 'All' || String(row.section ?? 'Mainline') === section));
  const ordered = [...filtered].sort((a, b) => {
    const from = (row: MonthlyPoint) => {
      const intervals = row.physical_intervals;
      if (!Array.isArray(intervals)) return Number.POSITIVE_INFINITY;
      return Math.min(...intervals.map((interval: any) => Number(interval.from_m ?? interval.FromM)).filter(Number.isFinite));
    };
    return from(a) - from(b) || monthlyLabel(a).localeCompare(monthlyLabel(b));
  });
  const yTitle = '剩餘厚度 (mm)';
  return <><Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
    <TextField select id="wear-chart-track" size="small" label="方向 (Track)" value={track} onChange={e => setTrack(e.target.value)} sx={{ minWidth: 130 }}><MenuItem value="All">全部</MenuItem>{tracks.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>
    <TextField select id="wear-chart-section" size="small" label="路段 (Section)" value={section} onChange={e => setSection(e.target.value)} sx={{ minWidth: 150 }}><MenuItem value="All">全部</MenuItem>{sections.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>
  </Stack>{ordered.length === 0 ? <Alert severity="info">目前條件下沒有張力段資料。</Alert> : <><MonthlyChart title={'各張力段平均剩餘厚度'} xTitle="張力段 chainage 次序" yTitle={yTitle} layout={{ yaxis: { range: [7, 13.2], title: { text: yTitle }, automargin: true } }} data={[{
    type: 'bar', x: ordered.map(monthlyLabel), y: ordered.map(r => r.avg_wear_min),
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

export function MonthlyTrend({ analysis: a, startYear, endDate }: { analysis: MonthlyAnalysis; startYear?: number; endDate: string }) {
  const history = a.history;
  const current = a.current_points;
  const last = current.slice(-1)[0];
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
    <MonthlyChart title={wearSegmentLabel(a)} data={data} xTitle="日期" yTitle="剩餘厚度 (mm)" layout={{ xaxis: { type: 'date', title: { text: '日期' }, range: [first, endDate] }, yaxis: { title: { text: '剩餘厚度 (mm)' }, range: [7, 13.2] }, shapes: (Array.isArray(a.replacements) ? a.replacements as string[] : []).map(d => ({ type: 'line', x0: d, x1: d, y0: 0, y1: 13.2, line: { color: '#596B80', dash: 'dashdot' } })), annotations: (Array.isArray(a.replacements) ? a.replacements as string[] : []).map(d => ({ x: d, y: 13.2, text: `更換 ${d.slice(0, 7)}`, showarrow: false, yshift: 15 })) }} />
    <TableContainer><Table size="small" aria-label="門檻預測資料"><TableHead><TableRow><TableCell>門檻 mm</TableCell><TableCell>預測日期</TableCell><TableCell>年數 / 狀態</TableCell></TableRow></TableHead><TableBody>{a.thresholds.map(t => <TableRow key={t.threshold_mm}><TableCell>{t.threshold_mm}</TableCell><TableCell>{t.crossing_date ?? '—'}</TableCell><TableCell>{t.years != null && t.years > 100 ? 'Over 100 years' : t.crossing_date ? numberText(t.years, 1) : monthlyStatus(t.status)}</TableCell></TableRow>)}</TableBody></Table></TableContainer>
  </Stack>;
}

export function countYears(analyses: MonthlyAnalysis[], threshold: number, from: number, to: number) {
  const byYear = new Map<number, string[]>();
  for (const analysis of analyses) {
    const year = eligibleThreshold(analysis, threshold)?.year;
    if (year == null || year < from || year > to) continue;
    const names = byYear.get(year) ?? [];
    names.push(analysis.tension_length);
    byYear.set(year, names);
  }
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const year = from + i;
    const names = byYear.get(year) ?? [];
    return { year, count: names.length, names };
  });
}

const thresholdGroups = [
  { label: 'EAL', lines: ['EAL'] },
  { label: 'TML', lines: ['TML'] },
  { label: 'URL', lines: ['ISL', 'KTL', 'TKL', 'TWL'] },
  { label: 'AT&D', lines: ['AEL', 'TCL', 'DRL'] },
];

export function MonthlyThresholdCharts({ analyses }: { analyses: MonthlyAnalysis[] }) {
  const dataYears = analyses.flatMap(a => a.history.map(p => Number(pointDate(p).slice(0, 4)))).filter(Number.isFinite);
  const latestYear = dataYears.length ? Math.max(...dataYears) : new Date().getFullYear();
  const [threshold, setThreshold] = useState('10.7');
  const [custom, setCustom] = useState('10.7');
  const [from, setFrom] = useState(String(latestYear + 1));
  const [to, setTo] = useState(String(latestYear + 50));
  const [range, setRange] = useState<[number, number]>([latestYear + 1, latestYear + 50]);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [lineFilter, setLineFilter] = useState<string[] | null>(null);
  const value = Number(threshold === 'custom' ? custom : threshold);
  const validThreshold = Number.isFinite(value) && value >= 0 && value <= 13.2;
  const analysesByLine = useMemo(() => {
    const byLine = new Map<string, MonthlyAnalysis[]>();
    for (const analysis of analyses) {
      const line = byLine.get(analysis.line_group) ?? [];
      line.push(analysis);
      byLine.set(analysis.line_group, line);
    }
    return byLine;
  }, [analyses]);
  const availableLines = thresholdGroups.flatMap(group => group.lines.filter(line => analysesByLine.has(line)));
  const selectedLines = lineFilter ?? availableLines;
  const sets = useMemo(() => {
    if (!validThreshold || error) return [];
    return thresholdGroups.flatMap(({ label, lines }) => {
      const series = lines.filter(line => (!lineFilter || lineFilter.includes(line)) && analysesByLine.has(line))
        .map(line => ({ line, rows: countYears(analysesByLine.get(line) ?? [], value, ...range) }));
      if (!series.length) return [];
      const rows = series[0].rows.map(({ year }, index) => {
        const parts = series.map(({ line, rows }) => ({ line, ...rows[index] }));
        return { year, count: parts.reduce((sum, part) => sum + part.count, 0), parts };
      });
      return [{ label, series, rows }];
    });
  }, [analysesByLine, value, range, error, validThreshold, lineFilter]);
  const max = Math.max(4, ...sets.flatMap(s => s.rows.map(r => r.count)));
  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
      <TextField select size="small" label="篩選線路" value={selectedLines} disabled={!availableLines.length}
        SelectProps={{ multiple: true, displayEmpty: true, renderValue: selected => {
          const lines = selected as string[];
          return lines.length === availableLines.length ? '全部線路' : lines.join('、') || '未選取';
        } }} InputLabelProps={{ shrink: true }} sx={{ width: 215 }}
        onChange={event => {
          const next = event.target.value as unknown as string[] | string;
          const lines = typeof next === 'string' ? next.split(',') : next;
          setLineFilter(lines.includes('all') ? null : lines);
        }}>
        <MenuItem value="all">全部線路</MenuItem>
        {availableLines.map(line => <MenuItem key={line} value={line}>
          <Checkbox size="small" checked={selectedLines.includes(line)} tabIndex={-1} />
          <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: lineColor(line), mr: 1 }} />
          {line}
        </MenuItem>)}
      </TextField>
      <TextField select size="small" label="厚度門檻 mm" value={threshold} onChange={e => setThreshold(e.target.value)} sx={{ minWidth: 150 }}>{['10.7', '10.2', '9.1', '8.16', '7.44', 'custom'].map(t => <MenuItem key={t} value={t}>{t === 'custom' ? '自訂' : t}</MenuItem>)}</TextField>
      {threshold === 'custom' && <TextField label="自訂 mm" type="number" size="small" value={custom} onChange={e => setCustom(e.target.value)} inputProps={{ min: 0, max: 13.2, step: 0.01 }} />}
      <TextField label="起始年份" size="small" type="number" value={from} onChange={e => setFrom(e.target.value)} sx={{ width: 130 }} />
      <TextField label="結束年份" size="small" type="number" value={to} onChange={e => setTo(e.target.value)} sx={{ width: 130 }} />
      <Button variant="contained" onClick={() => { const f = Number(from), t = Number(to); if (!Number.isInteger(f) || !Number.isInteger(t) || f < 1900 || t > 9999 || t < f || t - f >= 300) { setError('請輸入有效年份，範圍最多 300 年。'); return; } setError(''); setRange([f, t]); }}>套用年份</Button>
      <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => { setFrom(String(latestYear + 1)); setTo(String(latestYear + 50)); setRange([latestYear + 1, latestYear + 50]); setError(''); }}>重設50年</Button>
    </Stack>
    {!validThreshold && <Alert severity="error">門檻必須介於 0 至 13.2 mm。</Alert>}{error && <Alert severity="error">{error}</Alert>}
    {!analyses.length && <Alert severity="info">保存月度量測後，即可查看達標年份分佈。</Alert>}
    {availableLines.length > 0 && !selectedLines.length && <Alert severity="info">請選取至少一條線路。</Alert>}
    <Box sx={{ containerType: 'inline-size' }}>
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5,
      '@container (min-width: 720px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } }}>
    {sets.map(({ label, series, rows }) => <Paper key={label} variant="outlined" sx={{ p: 1.5, minWidth: 0 }}>
      <MonthlyChart aspectRatio={4 / 3} title={`${label} · ${value} mm 達標年份`} xTitle="年份" yTitle="張力段數量 (段)"
        data={series.map(({ line, rows: lineRows }) => ({
          type: 'bar', name: line, x: lineRows.map(r => r.year), y: lineRows.map(r => r.count),
          customdata: rows.map(r => r.count), marker: { color: lineColor(line) },
          hovertemplate: '%{x} 年 · %{fullData.name} %{y} 段<br>合計 %{customdata} 段<extra></extra>',
        }))}
        layout={{ barmode: 'stack', showlegend: series.length > 1,
          legend: { orientation: 'h', y: 1.16, itemclick: false, itemdoubleclick: false },
          margin: { t: series.length > 1 ? 35 : 8, r: 12, b: 38, l: 47 },
          xaxis: { title: { text: '年份', standoff: 4 }, nticks: 4, tickformat: 'd', tickfont: { size: 10 } },
          yaxis: { title: { text: '張力段數量 (段)', standoff: 3, font: { size: 10 } }, tickfont: { size: 10 }, range: [0, max], dtick: Math.max(1, Math.ceil(max / 4)) } }} />
      <Button variant="outlined" size="small" startIcon={expanded[label] ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        sx={{ mt: 1 }} aria-expanded={Boolean(expanded[label])} aria-controls={`threshold-table-${label}`} onClick={() => setExpanded(prev => ({ ...prev, [label]: !prev[label] }))}>{expanded[label] ? '收起' : '展開'} {label} 年度資料</Button>
      {expanded[label] && <TableContainer id={`threshold-table-${label}`} sx={{ maxHeight: 350 }}>
        <Table size="small" aria-label={`${label} 達標年份資料`}>
          <TableHead><TableRow><TableCell>年份</TableCell><TableCell>合計</TableCell><TableCell>張力段</TableCell></TableRow></TableHead>
          <TableBody>{rows.map(row => <TableRow key={row.year}>
            <TableCell>{row.year}</TableCell><TableCell>{row.count}</TableCell>
            <TableCell>{row.parts.filter(part => part.count).map(part => (
              <Box key={part.line}>{part.line}（{part.count}）{part.names.join('、')}</Box>
            ))}{row.count === 0 && '—'}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>}
    </Paper>)}
    </Box>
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
  const series = [...groups].filter(([, values]) => values.some(row => row.mm_per_year != null));
  const years = Array.from({ length: validRange ? Number(to) - Number(from) + 1 : 0 }, (_, index) => Number(from) + index);
  const unitLabel = 'mm/year';
  const splitLines = new Set(['KTL', 'ISL', 'EAL', 'TML']);
  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap">
      <TextField label="開始年度" size="small" type="number" value={from} onChange={e => setFrom(e.target.value)} sx={{ width: 135 }} />
      <TextField label="結束年度" size="small" type="number" value={to} onChange={e => setTo(e.target.value)} sx={{ width: 135 }} />
    </Stack>
    {!validRange ? <Alert severity="error">請輸入正確年度範圍（最多 300 年）。</Alert> : !series.length ? <Alert severity="info">此期間尚無年度磨耗率。</Alert> : <>
      <MonthlyChart title="年度平均磨耗率" xTitle="年度" yTitle={unitLabel} data={series.map(([key, values]): Data => {
        const { line_group, wire_type } = values[0];
        return {
          type: 'scatter', mode: 'lines+markers', name: splitLines.has(line_group) ? key : line_group, connectgaps: false,
          x: values.map(row => row.year), y: values.map(row => row.mm_per_year),
          line: { color: lineColor(line_group), dash: wire_type === 'ORCR' ? 'dash' : 'solid', width: 2 },
          marker: { symbol: wire_type === 'ORCR' ? 'diamond' : 'circle', size: 6 },
          hovertemplate: `%{x} 年<br>%{y:.4f} ${unitLabel}<extra>%{fullData.name}</extra>`,
        };
      })} layout={{ xaxis: { title: { text: '年度' }, range: [Number(from) - 0.25, Number(to) + 0.25], dtick: 1 }, yaxis: { title: { text: unitLabel }, autorange: true } }} />
      <Button variant="outlined" startIcon={matrixOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        sx={{ alignSelf: 'flex-start' }} aria-expanded={matrixOpen} aria-controls="wear-annual-matrix"
        onClick={() => setMatrixOpen(value => !value)}>{matrixOpen ? '收起年度矩陣' : '展開年度矩陣'}</Button>
      {matrixOpen && <TableContainer id="wear-annual-matrix" sx={{ maxHeight: 440 }}>
        <Table size="small" stickyHeader aria-label="年度比較資料矩陣">
          <TableHead>
            <TableRow><TableCell>年度</TableCell>
              {series.map(([key]) => <TableCell key={key} align="right" scope="col">{key} (mm/year)</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>{years.map((year, index) => <TableRow key={year}>
            <TableCell scope="row" component="th">{year}</TableCell>
            {series.map(([key, values]) =>
              <TableCell key={key} align="right">{numberText(values[index]?.mm_per_year)}</TableCell>
            )}
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>}
    </>}
  </Stack>;
}
