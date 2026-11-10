import WireJobStatus from './WireJobStatus';
import { invalidateWireJob } from '../../api/wireJobs';
import React from 'react';
import DownloadIcon from '@mui/icons-material/Download';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
  Alert, Box, Button, MenuItem, Paper, Skeleton, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { apiErrorMessage } from '../../api/errorMessage';
import { exportTov1050WearCycle, listTov1050Wear, type Tov1050WearSavedCycle } from '../../api/tov1050Wear';

const ALL = '';
const modeLabel = (mode?: string) => mode === 'report_chainage_median' ? '報表每里程中位數' : '完整 raw 樣本';
const number = (value: number | null | undefined, digits = 3) => value == null ? '—' : value.toLocaleString('en-GB', { maximumFractionDigits: digits });

const Tov1050WearRecordsPanel: React.FC = () => {
  const [cycles, setCycles] = React.useState<Tov1050WearSavedCycle[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [exporting, setExporting] = React.useState<number | null>(null);
  const [line, setLine] = React.useState(ALL);
  const [branch, setBranch] = React.useState(ALL);
  const [track, setTrack] = React.useState(ALL);
  const [tl, setTl] = React.useState('');
  const [mode, setMode] = React.useState(ALL);
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const sequence = React.useRef(0);
  const [jobOwner] = React.useState(() => `wear-records-${crypto.randomUUID()}`);
  const mounted = React.useRef(true);

  const refresh = React.useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true); setError('');
    try {
      const response = await listTov1050Wear();
      if (request === sequence.current) setCycles(response.cycles);
    } catch (cause) {
      if (request === sequence.current) setError(apiErrorMessage(cause, '無法讀取 TOV1050 張力段紀錄'));
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    mounted.current = true; void refresh();
    return () => { mounted.current = false; sequence.current += 1; invalidateWireJob(jobOwner); };
  }, [refresh, jobOwner]);

  const allRows = React.useMemo(() => cycles.flatMap(cycle => cycle.records), [cycles]);
  const options = (field: 'line' | 'branch' | 'track') => [...new Set(allRows
    .filter(row => !line || field === 'line' || row.line === line)
    .map(row => row[field]))].sort();
  const invalidDates = Boolean(fromDate && toDate && fromDate > toDate);
  const visibleCycles = React.useMemo(() => invalidDates ? [] : cycles
    .filter(cycle => (!fromDate || cycle.cycle_date >= fromDate) && (!toDate || cycle.cycle_date <= toDate)
      && (!mode || (cycle.statistics_mode ?? 'full_raw') === mode))
    .map(cycle => ({ cycle, rows: cycle.records.filter(row => (!line || row.line === line)
      && (!branch || row.branch === branch) && (!track || row.track === track)
      && (!tl.trim() || row.tension_length.toLowerCase().includes(tl.trim().toLowerCase()))) }))
    .filter(item => item.rows.length > 0), [cycles, fromDate, toDate, mode, line, branch, track, tl, invalidDates]);

  const download = async (cycle: Tov1050WearSavedCycle) => {
    setExporting(cycle.id); setError('');
    try {
      const blob = await exportTov1050WearCycle(cycle.id, jobOwner);
      if (!mounted.current) return;
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = `${cycle.cycle_date}_TOV1050_Wear_${cycle.id}.xlsx`; anchor.click();
      } finally { URL.revokeObjectURL(url); }
    } catch (cause) {
      if (mounted.current) setError(apiErrorMessage(cause, '無法匯出 TOV1050 Excel，請重試'));
    } finally { if (mounted.current) setExporting(null); }
  };

  return <Stack spacing={2}>
    <WireJobStatus owner={jobOwner} />
    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between" spacing={2}>
      <Box><Typography component="h2" variant="h6">TOV1050 張力段磨耗紀錄</Typography>
        <Typography variant="body2" color="text.secondary">依路線、分支、方向、TL 及計算日期查閱保存結果。統計來源保留於每個批次。</Typography></Box>
      <Button startIcon={<RefreshIcon />} onClick={() => void refresh()} disabled={loading} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>重新整理</Button>
    </Stack>
    <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
      <TextField select label="路線" size="small" value={line} sx={{ minWidth: 130 }} onChange={event => { setLine(event.target.value); setBranch(ALL); setTrack(ALL); }}>
        <MenuItem value={ALL}>全部路線</MenuItem>{options('line').map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
      </TextField>
      <TextField select label="分支" size="small" value={branch} sx={{ minWidth: 140 }} onChange={event => setBranch(event.target.value)}>
        <MenuItem value={ALL}>全部分支</MenuItem>{options('branch').map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
      </TextField>
      <TextField select label="方向" size="small" value={track} sx={{ minWidth: 120 }} onChange={event => setTrack(event.target.value)}>
        <MenuItem value={ALL}>全部方向</MenuItem>{options('track').map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
      </TextField>
      <TextField label="TL 搜尋" size="small" value={tl} onChange={event => setTl(event.target.value)} sx={{ width: 160 }} />
      <TextField select label="統計來源" size="small" value={mode} sx={{ minWidth: 210 }} onChange={event => setMode(event.target.value)}>
        <MenuItem value={ALL}>全部來源（分批顯示）</MenuItem>
        <MenuItem value="report_chainage_median">報表每里程中位數</MenuItem><MenuItem value="full_raw">完整 raw 樣本</MenuItem>
      </TextField>
      <TextField label="計算日期起" type="date" size="small" value={fromDate} onChange={event => setFromDate(event.target.value)} InputLabelProps={{ shrink: true }} />
      <TextField label="計算日期迄" type="date" size="small" value={toDate} onChange={event => setToDate(event.target.value)} InputLabelProps={{ shrink: true }} />
    </Stack>
    {invalidDates && <Alert severity="warning">日期起點必須早於或等於終點。</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    {loading ? <Box aria-label="正在載入 TOV1050 紀錄"><Skeleton height={48} /><Skeleton height={100} /></Box>
      : <>
        <Typography variant="body2" role="status">{visibleCycles.reduce((sum, item) => sum + item.rows.length, 0)} 筆 TL 紀錄，{visibleCycles.length} 個批次</Typography>
        {!visibleCycles.length && <Alert severity="info">{cycles.length ? '沒有符合篩選條件的紀錄。' : '尚未保存 TOV1050 紀錄。請在 Analysis 上載 Exception Report，預覽並保存結果。'}</Alert>}
        {visibleCycles.map(({ cycle, rows }) => <Paper key={cycle.id} variant="outlined" sx={{ p: 2, minWidth: 0 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
            <Box><Typography component="h3" variant="subtitle1">{cycle.cycle_date} · 批次 #{cycle.id}</Typography>
              <Typography variant="body2" color="text.secondary">{modeLabel(cycle.statistics_mode)} · 顯示 {rows.length}／{cycle.records.length} 筆 TL</Typography></Box>
            <Button variant="outlined" startIcon={<DownloadIcon />} disabled={exporting !== null} onClick={() => void download(cycle)}>{exporting === cycle.id ? '正在匯出…' : `匯出完整批次 #${cycle.id} Excel`}</Button>
          </Stack>
          <TableContainer sx={{ maxHeight: 440 }}><Table stickyHeader size="small" aria-label={`TOV1050 批次 ${cycle.id} 紀錄`} sx={{ '& td': { whiteSpace: 'nowrap' } }}>
            <TableHead><TableRow>{['路線', '分支', '方向', 'TL', 'FromM', 'ToM', '代表值／樣本數', '平均厚度 mm', 'SD', '磨耗 %'].map(label => <TableCell key={label} sx={{ whiteSpace: 'nowrap' }}>{label}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.map(row => <TableRow key={`${row.line}-${row.branch}-${row.track}-${row.tension_length}`}>
              <TableCell>{row.line}</TableCell><TableCell>{row.branch}</TableCell><TableCell>{row.track}</TableCell><TableCell>{row.tension_length}</TableCell>
              <TableCell>{number(row.from_m)}</TableCell><TableCell>{number(row.to_m)}</TableCell><TableCell>{number(row.sample_count, 0)}</TableCell>
              <TableCell>{number(row.avg_wear_min, 5)}</TableCell><TableCell>{number(row.sd, 5)}</TableCell><TableCell>{number(row.wear_percentage)}</TableCell>
            </TableRow>)}</TableBody>
          </Table></TableContainer>
          {cycle.sources?.length ? <Typography variant="caption" component="p" sx={{ mt: 1, overflowWrap: 'anywhere' }}>來源：{cycle.sources.map(source => source.filename).join('、')}</Typography> : null}
        </Paper>)}
      </>}
  </Stack>;
};

export default Tov1050WearRecordsPanel;
