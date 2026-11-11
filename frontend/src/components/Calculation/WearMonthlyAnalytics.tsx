import { useState } from 'react';
import { Alert, Box, Button, MenuItem, Stack, Tab, Tabs, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { MonthlyTrend } from './WearMonthlyCharts';
import { lineColor, monthlyLabel, monthlyStatus, numberText, pointDate, type MonthlyAnalysis } from './wearMonthlyTypes';

export function thicknessRankingEligible(a: MonthlyAnalysis) {
  const incompatible = Array.isArray(a.warnings) && a.warnings.some(w => String(w).startsWith('incompatible_multiple_series'));
  const latest = a.current_points.slice(-1)[0];
  return a.thickness_eligible !== false && !incompatible && ['OCS', 'ORCR'].includes(a.wire_type ?? '') && Boolean(latest) && Number.isFinite(latest?.avg_wear_min) && latest.avg_wear_min >= 0 && latest.avg_wear_min <= 13.2 && a.fit.status !== 'ambiguous_chronology';
}

export function WearMonthlyAnalysis({ analyses, selected, onSelect }: { analyses: MonthlyAnalysis[]; selected: string; onSelect: (id: string) => void }) {
  const lines = [...new Set(analyses.map(a => a.line_group))].sort();
  const selectedRow = analyses.find(a => a.series_id === selected);
  const [line, setLine] = useState(selectedRow?.line_group ?? lines[0] ?? '');
  const [query, setQuery] = useState('');
  // A dashboard selection takes precedence until the analyst changes the line.
  const activeLine = selectedRow?.line_group ?? line;
  const options = analyses.filter(a => a.line_group === activeLine && monthlyLabel(a).toLowerCase().includes(query.toLowerCase()));
  const row = selectedRow ?? options[0];
  return <Stack spacing={2}>
    {lines.length > 0 && <Tabs value={activeLine} variant="scrollable" scrollButtons="auto" aria-label="分析線路" onChange={(_, value) => { setLine(value); onSelect(analyses.find(a => a.line_group === value)?.series_id ?? ''); }}>{lines.map(l => <Tab key={l} value={l} label={l} />)}</Tabs>}
    <Stack direction="row" gap={1} flexWrap="wrap"><TextField label="搜尋張力段" size="small" value={query} onChange={e => setQuery(e.target.value)} /><TextField select label="張力段快選" size="small" value={row && options.some(a => a.series_id === row.series_id) ? row.series_id : ''} onChange={e => onSelect(e.target.value)} sx={{ minWidth: 280, maxWidth: '100%' }}>{options.map(a => <MenuItem key={a.series_id} value={a.series_id}>{monthlyLabel(a)}</MenuItem>)}</TextField></Stack>
    {!row ? <Alert severity="info">保存至少一個月的資料後，選擇張力段查看歷史及預測。</Alert> : <>
      <Stack direction="row" spacing={4} useFlexGap flexWrap="wrap" sx={{ py: 2, borderTop: 1, borderBottom: 1, borderColor: 'divider' }}>
        {[['磨耗率 mm/year', numberText(row.fit.mm_per_year)], ['磨耗率 百分點/year', numberText(row.fit.pp_per_year)], ['趨勢殘差標準差 mm', numberText(row.fit.residual_sd)], ['目前週期月份數', String(row.current_points.length)]].map(([label, value]) => <Box key={label}><Typography variant="body2">{label}</Typography><Typography variant="h6" sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography></Box>)}
      </Stack>
      {row.fit.status !== 'ok' && <Alert severity="info">{row.fit.status === 'non_declining' ? '無下降趨勢：磨耗率為 N/A。' : row.fit.status === 'ambiguous_chronology' ? '同日來源時序有衝突，請核對來源。' : '有效月份不足：至少需要兩個不同月份。'}</Alert>}
      {Array.isArray(row.warnings) && row.warnings.map((w, i) => <Alert key={i} severity="warning">{monthlyStatus(w)}</Alert>)}
      <MonthlyTrend key={row.series_id} analysis={row} />
    </>}
  </Stack>;
}

export function WearMonthlyDashboard({ analyses, onSelect }: { analyses: MonthlyAnalysis[]; onSelect: (id: string) => void }) {
  const [line, setLine] = useState('all'); const [wireType, setWireType] = useState('all');
  const [unit, setUnit] = useState<'mm' | 'pp'>('mm');
  const lines = [...new Set(analyses.map(a => a.line_group))].sort();
  const filtered = analyses.filter(a => (line === 'all' || a.line_group === line) && (wireType === 'all' || a.wire_type === wireType));
  const metric = (a: MonthlyAnalysis) => unit === 'mm' ? a.fit.mm_per_year : a.fit.pp_per_year;
  const rate = filtered.filter(a => a.ranking_eligible !== false && metric(a) != null && metric(a)! > 0).sort((a, b) => metric(b)! - metric(a)!).slice(0, 5);
  const thickness = filtered.filter(thicknessRankingEligible).sort((a, b) => a.current_points.slice(-1)[0].avg_wear_min - b.current_points.slice(-1)[0].avg_wear_min).slice(0, 5);
  return <Stack spacing={3}>
    <Stack direction="row" gap={1} flexWrap="wrap"><TextField select label="線路" size="small" value={line} onChange={e => setLine(e.target.value)} sx={{ minWidth: 140 }}><MenuItem value="all">全網</MenuItem>{lines.map(l => <MenuItem key={l} value={l}>{l}</MenuItem>)}</TextField><TextField select label="類型" size="small" value={wireType} onChange={e => setWireType(e.target.value)} sx={{ minWidth: 130 }}><MenuItem value="all">全部</MenuItem><MenuItem value="OCS">OCS</MenuItem><MenuItem value="ORCR">ORCR</MenuItem></TextField><ToggleButtonGroup size="small" exclusive value={unit} onChange={(_, v) => v && setUnit(v)}><ToggleButton value="mm">mm/year</ToggleButton><ToggleButton value="pp">百分點/year</ToggleButton></ToggleButtonGroup></Stack>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' }, gap: 3 }}>
      {([{ title: `Top 5 · 磨耗率 ${unit === 'mm' ? 'mm/year' : '百分點/year'}`, rows: rate, rate: true }, { title: 'Top 5 · 最小剩餘厚度 mm', rows: thickness, rate: false }]).map(group => <Box key={group.title}>
        <Typography variant="h6" sx={{ mb: 2 }}>{group.title}</Typography>
        {!group.rows.length ? <Alert severity="info">沒有符合篩選的有效資料。</Alert> : <TableContainer><Table size="small" aria-label={group.title}><TableHead><TableRow>{['排名', '線路／張力段', '類型', '數值', '資料月份'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{group.rows.map((a, i) => <TableRow key={a.series_id}>
          <TableCell sx={{ borderLeft: `5px solid ${lineColor(a.line_group)}`, fontWeight: 700 }}>{i + 1}</TableCell><TableCell><Button onClick={() => onSelect(a.series_id)}>{monthlyLabel(a)}</Button>{Array.isArray(a.warnings) && a.warnings.some(w => String(w).includes('範圍')) && <Typography variant="caption">量測範圍不同，速率可能受覆蓋差異影響</Typography>}</TableCell><TableCell>{a.wire_type}</TableCell><TableCell>{numberText(group.rate ? metric(a) : a.current_points.slice(-1)[0].avg_wear_min)}</TableCell><TableCell>{pointDate(a.current_points.slice(-1)[0]).slice(0, 7)}</TableCell>
        </TableRow>)}</TableBody></Table></TableContainer>}
      </Box>)}
    </Box>
  </Stack>;
}
