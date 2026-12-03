import { useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import FilterListOutlinedIcon from '@mui/icons-material/FilterListOutlined';
import type { Data } from 'plotly.js';
import { eligibleThreshold, MonthlyChart, MonthlyTrend, trendValue } from './WearMonthlyCharts';
import { HISTORY_START_YEAR, lineColor, monthlyLabel, wearSegmentLabel, monthlyStatus, numberText, pointDate, type MonthlyAnalysis } from './wearMonthlyTypes';

const thresholds = [10.2, 9.1, 8.16, 7.44];

export function thicknessRankingEligible(a: MonthlyAnalysis) {
  const incompatible = Array.isArray(a.warnings) && a.warnings.some(w => String(w).startsWith('incompatible_multiple_series'));
  const latest = a.current_points.slice(-1)[0];
  return a.thickness_eligible !== false && !incompatible && ['OCS', 'ORCR'].includes(a.wire_type ?? '') && Boolean(latest) && Number.isFinite(latest?.avg_wear_min) && latest.avg_wear_min >= 0 && latest.avg_wear_min <= 13.2 && a.fit.status !== 'ambiguous_chronology';
}

export function WearMonthlyAnalysis({ analyses, line, selected, onSelect, forecastYears, onForecastYearsChange, onReturnToAll }: {
  analyses: MonthlyAnalysis[]; line: string;
  selected: string; onSelect: (id: string) => void;
  forecastYears: number; onForecastYearsChange: (years: number) => void; onReturnToAll: () => void;
}) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const options = analyses.filter(row => row.history.length > 0);
  const visible = options.filter(row => !hidden.has(row.series_id));
  const selectedRow = options.find(row => row.series_id === selected);
  const matches = options.filter(row => wearSegmentLabel(row).toLowerCase().includes(query.trim().toLowerCase()));
  const from = line === 'all'
    ? 2012
    : HISTORY_START_YEAR[line] ?? 2012;
  const chartLine = line === 'all' ? '全線' : line;
  const today = new Date().toLocaleDateString('sv-SE');
  const forecastEnd = new Date(`${today}T00:00:00Z`);
  forecastEnd.setUTCFullYear(forecastEnd.getUTCFullYear() + forecastYears);
  const end = forecastEnd.toISOString().slice(0, 10);

  const chartData = useMemo(() => {
    const measurements = new Map<string, { dates: string[]; values: number[]; ids: string[]; names: string[] }>();
    const trends = new Map<string, { line: string; dash: 'dash' | 'solid' | 'dot'; dates: string[]; values: (number | null)[] }>();
    const crossings = new Map<string, { dates: string[]; values: number[]; names: string[]; ids: string[] }>();
    for (const row of analyses) {
      if (!row.history.length || hidden.has(row.series_id)) continue;
      const lineGroup = row.line_group;
      const name = wearSegmentLabel(row);
      if (!measurements.has(lineGroup)) measurements.set(lineGroup, { dates: [], values: [], ids: [], names: [] });
      const series = measurements.get(lineGroup)!;
      for (const point of row.history) {
        series.dates.push(pointDate(point));
        series.values.push(point.avg_wear_min);
        series.ids.push(row.series_id);
        series.names.push(name);
      }
      const { origin, last_date: last, slope, intercept } = row.fit;
      if (!origin || !last || slope == null || intercept == null) continue;
      const dash = row.wire_type === 'ORCR' ? 'dash' : row.wire_type === 'OCS' ? 'solid' : 'dot';
      const key = lineGroup + dash;
      if (!trends.has(key)) trends.set(key, { line: lineGroup, dash, dates: [], values: [] });
      const trend = trends.get(key)!;
      const points = thresholds.flatMap(threshold => {
        const crossing = eligibleThreshold(row, threshold)?.crossing_date;
        if (!crossing || crossing.slice(0, 10) <= today || crossing.slice(0, 10) > end) return [];
        return [{ date: crossing, threshold }];
      });
      const fitEnd = forecastYears < 50 || points.length ? end : last;
      trend.dates.push(origin, fitEnd, fitEnd);
      trend.values.push(intercept, trendValue(row, fitEnd), null);
      if (points.length) {
        const markers = crossings.get(lineGroup) ?? { dates: [], values: [], names: [], ids: [] };
        for (const point of points) {
          markers.dates.push(point.date);
          markers.values.push(point.threshold);
          markers.names.push(name);
          markers.ids.push(row.series_id);
        }
        crossings.set(lineGroup, markers);
      }
    }
    const observed: Data[] = [...measurements].map(([lineGroup, series]) => ({
      type: 'scattergl', mode: 'markers', name: lineGroup, legendgroup: lineGroup, showlegend: line === 'all',
      x: series.dates, y: series.values, customdata: series.ids, text: series.names,
      marker: { color: lineColor(lineGroup), size: 4, opacity: 0.58 },
      hovertemplate: '%{x|%Y-%m}<br>%{y:.3f} mm<extra>%{text}</extra>',
    }));
    const fitted: Data[] = [...trends.values()].map(trend => ({
      type: 'scatter', mode: 'lines', name: trend.line, legendgroup: trend.line, showlegend: false,
      x: trend.dates, y: trend.values, connectgaps: false, hoverinfo: 'skip',
      line: { color: lineColor(trend.line), width: 1, dash: trend.dash },
    }));
    const projected: Data[] = [...crossings].map(([lineGroup, series]) => ({
      type: 'scattergl', mode: 'markers', name: lineGroup, legendgroup: lineGroup, showlegend: false,
      x: series.dates, y: series.values, customdata: series.ids, text: series.names,
      marker: { color: lineColor(lineGroup), size: 6, symbol: 'diamond' },
      hovertemplate: '%{x|%Y-%m-%d}<br>%{y} mm<extra>%{text}</extra>',
    }));
    return [...fitted, ...observed, ...projected];
  }, [analyses, end, forecastYears, hidden, line, today]);

  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
      {selectedRow && <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={onReturnToAll}>返回全線圖</Button>}
      <Button variant="outlined" startIcon={<FilterListOutlinedIcon />} disabled={!options.length} aria-haspopup="dialog" aria-expanded={Boolean(anchor)}
        onClick={event => setAnchor(event.currentTarget)}>篩選張力段（{visible.length}／{options.length}）</Button>
      <TextField select label="單段分析" size="small" value={selectedRow?.series_id ?? ''} onChange={event => onSelect(event.target.value)}
        sx={{ minWidth: 200, maxWidth: '100%' }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
        <MenuItem value="">全部顯示中的張力段</MenuItem>
        {options.map(row => <MenuItem key={row.series_id} value={row.series_id}>{wearSegmentLabel(row)}</MenuItem>)}
      </TextField>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="body2">預測視窗</Typography>
        <ToggleButtonGroup aria-label="預測視窗" exclusive size="small" value={forecastYears}
          onChange={(_, years: number | null) => { if (years !== null) onForecastYearsChange(years); }}>
          {[10, 20, 50].map(years => <ToggleButton key={years} value={years}>{years} 年</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>
    </Stack>
    <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      <Stack role="dialog" aria-label="顯示張力段" spacing={1} sx={{ p: 2, width: 320, maxWidth: '90vw' }}>
        <TextField autoFocus size="small" label="搜尋張力段" value={query} onChange={event => setQuery(event.target.value)} />
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="outlined" onClick={() => setHidden(new Set())}>顯示全部</Button>
          <Button variant="outlined" color="inherit" onClick={() => setHidden(new Set(options.map(row => row.series_id)))}>隱藏全部</Button>
        </Stack>
        <Stack sx={{ maxHeight: 300, overflowY: 'auto' }}>
          {matches.map(row => <FormControlLabel key={row.series_id} label={wearSegmentLabel(row)}
            control={<Checkbox size="small" checked={!hidden.has(row.series_id)} onChange={(_, checked) => setHidden(old => {
              const next = new Set(old);
              if (checked) next.delete(row.series_id);
              else next.add(row.series_id);
              return next;
            })} />} />)}
        </Stack>
      </Stack>
    </Popover>
    {!options.length ? <Alert severity="info">此線路尚無月度量測。</Alert> : selectedRow ? <>
      <Stack direction="row" spacing={4} useFlexGap flexWrap="wrap">
        {[['磨耗率 mm/year', numberText(selectedRow.fit.mm_per_year)], ['趨勢殘差標準差 mm', numberText(selectedRow.fit.residual_sd)], ['目前週期月份數', String(selectedRow.current_points.length)]].map(([label, value]) =>
          <Box key={label}><Typography variant="body2">{label}</Typography><Typography variant="h6">{value}</Typography></Box>)}
      </Stack>
      {selectedRow.fit.status !== 'ok' && <Alert severity="info">{monthlyStatus(selectedRow.fit.status)}</Alert>}
      {Array.isArray(selectedRow.warnings) && selectedRow.warnings.map((warning, index) => <Alert key={index} severity="warning">{monthlyStatus(warning)}</Alert>)}
      <MonthlyTrend key={selectedRow.series_id} analysis={selectedRow} startYear={HISTORY_START_YEAR[selectedRow.line_group] ?? from} endDate={end} />
    </> : visible.length ? <MonthlyChart title={`${chartLine} 張力段分析`} xTitle="月份" yTitle="剩餘厚度 (mm)"
      data={chartData}
      layout={{ xaxis: { title: { text: '月份' }, type: 'date', range: [`${from}-01-01`, end] },
        yaxis: { title: { text: '剩餘厚度 (mm)' }, range: [7, 13.2] },
        shapes: [
          ...thresholds.map(threshold => ({ type: 'line' as const, xref: 'paper' as const, x0: 0, x1: 1, y0: threshold, y1: threshold, line: { color: '#828A97', dash: 'dot' as const, width: 1 } })),
          { type: 'line' as const, x0: today, x1: today, yref: 'paper' as const, y0: 0, y1: 1, line: { color: '#596B80', dash: 'dash' as const } },
        ],
        annotations: [
          ...thresholds.map(threshold => ({ xref: 'paper' as const, x: 1, y: threshold, xanchor: 'right' as const, yanchor: 'bottom' as const, text: `${threshold} mm`, showarrow: false })),
          { x: today, yref: 'paper' as const, y: 1, text: '今日', showarrow: false },
        ],
      }} onClick={onSelect} /> : <Alert severity="info">所有張力段目前均已隱藏。</Alert>}
  </Stack>;
}

export function WearMonthlyDashboard({ analyses, onSelect }: { analyses: MonthlyAnalysis[]; onSelect: (id: string) => void }) {
  const [line, setLine] = useState('all'); const [wireType, setWireType] = useState('all');
  const lines = [...new Set(analyses.map(a => a.line_group))].sort();
  const filtered = analyses.filter(a => (line === 'all' || a.line_group === line) && (wireType === 'all' || a.wire_type === wireType));
  const metric = (a: MonthlyAnalysis) => a.fit.mm_per_year;
  const rate = filtered.filter(a => a.ranking_eligible !== false && metric(a) != null && metric(a)! > 0).sort((a, b) => metric(b)! - metric(a)!).slice(0, 5);
  const thickness = filtered.filter(thicknessRankingEligible).sort((a, b) => a.current_points.slice(-1)[0].avg_wear_min - b.current_points.slice(-1)[0].avg_wear_min).slice(0, 5);
  return <Stack spacing={3}>
    <Stack direction="row" gap={1} flexWrap="wrap"><TextField select label="線路" size="small" value={line} onChange={e => setLine(e.target.value)} sx={{ minWidth: 140 }}><MenuItem value="all">全網</MenuItem>{lines.map(l => <MenuItem key={l} value={l}>{l}</MenuItem>)}</TextField><TextField select label="類型" size="small" value={wireType} onChange={e => setWireType(e.target.value)} sx={{ minWidth: 130 }}><MenuItem value="all">全部</MenuItem><MenuItem value="OCS">OCS</MenuItem><MenuItem value="ORCR">ORCR</MenuItem></TextField></Stack>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' }, gap: 3 }}>
      {([{ title: 'Top 5 · 磨耗率 mm/year', rows: rate, rate: true }, { title: 'Top 5 · 最小剩餘厚度 mm', rows: thickness, rate: false }]).map(group => <Box key={group.title}>
        <Typography variant="h6" sx={{ mb: 2 }}>{group.title}</Typography>
        {!group.rows.length ? <Alert severity="info">沒有符合篩選的有效資料。</Alert> : <TableContainer><Table size="small" aria-label={group.title}><TableHead><TableRow>{['排名', '線路／張力段', '類型', '數值', '資料月份'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{group.rows.map((a, i) => <TableRow key={a.series_id}>
          <TableCell sx={{ borderLeft: `5px solid ${lineColor(a.line_group)}`, fontWeight: 700 }}>{i + 1}</TableCell><TableCell><Button onClick={() => onSelect(a.series_id)}>{monthlyLabel(a)}</Button>{Array.isArray(a.warnings) && a.warnings.some(w => String(w).includes('範圍')) && <Typography variant="caption">量測範圍不同，速率可能受覆蓋差異影響</Typography>}</TableCell><TableCell>{a.wire_type}</TableCell><TableCell>{numberText(group.rate ? metric(a) : a.current_points.slice(-1)[0].avg_wear_min)}</TableCell><TableCell>{pointDate(a.current_points.slice(-1)[0]).slice(0, 7)}</TableCell>
        </TableRow>)}</TableBody></Table></TableContainer>}
      </Box>)}
    </Box>
  </Stack>;
}
