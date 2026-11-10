import WireJobStatus from './WireJobStatus';
import { invalidateWireJob } from '../../api/wireJobs';
import React from 'react';
import {
  Alert, Box, Button, CircularProgress, FormControl, InputLabel, MenuItem,
  Paper, Select, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material';
import { TOV1050_RUN_PRESETS } from '../../config/tov1050';
import { apiErrorMessage } from '../../api/errorMessage';
import {
  exportTov1050WearCycle, exportTov1050WearPreview,
  listTov1050Wear, previewTov1050Wear, saveTov1050Wear,
  type Tov1050WearInput, type Tov1050WearPreview, type Tov1050WearRecord,
  type Tov1050WearSavedCycle,
} from '../../api/tov1050Wear';

type InputRow = { id: number; file: File; preset: number; acquisitionDate: string };
const FILE_LIMIT = 256 * 1024 * 1024;
const TOTAL_LIMIT = 512 * 1024 * 1024;
const numeric = (value: number | null | undefined, digits = 3) => value == null ? '—' : value.toLocaleString('en-GB', { maximumFractionDigits: digits });

const Coverage: React.FC<{ rows: Tov1050WearPreview['coverage'] }> = ({ rows }) => <Stack spacing={1} sx={{ my: 1 }}>
  {rows.map((item, index) => <Box key={index}>
    <Typography variant="body2">{item.line}／{item.branch}／{item.track}：上傳範圍 {item.uploaded_ranges?.map(range => `${numeric(range.from_m)}–${numeric(range.to_m)} m`).join('、') || '—'}；已取得 {item.detected_tension_lengths?.length ?? '—'}／{item.expected_tension_lengths?.length ?? '—'} 個 TL</Typography>
    {!!item.missing_tension_lengths?.length && <Alert severity="warning" sx={{ mt: 0.5 }}>上傳里程範圍內缺少 TL：{item.missing_tension_lengths.join('、')}。可先保存已取得的有效結果。</Alert>}
  </Box>)}
</Stack>;

const Results: React.FC<{ rows: Tov1050WearRecord[] }> = ({ rows }) => (
  <TableContainer sx={{ maxHeight: 480 }}>
    <Table size="small" stickyHeader aria-label="TOV1050 張力段磨耗結果">
      <TableHead><TableRow>{['路線／分支', '方向', 'TL', 'FromM', 'ToM', '樣本數', '平均厚度 mm', '樣本 SD', '磨耗 %'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
      <TableBody>{rows.map((row, index) => <TableRow key={`${row.line}-${row.branch}-${row.track}-${row.tension_length}-${index}`}>
        <TableCell>{row.line}／{row.branch}</TableCell><TableCell>{row.track}</TableCell><TableCell>{row.tension_length}</TableCell>
        <TableCell>{numeric(row.from_m)}</TableCell><TableCell>{numeric(row.to_m)}</TableCell>
        <TableCell>{numeric(row.sample_count, 0)}</TableCell><TableCell>{numeric(row.avg_wear_min, 5)}</TableCell>
        <TableCell>{numeric(row.sd, 5)}</TableCell><TableCell>{numeric(row.wear_percentage)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </TableContainer>
);

const exportCsv = (rows: Tov1050WearRecord[], filename: string) => {
  const columns: Array<keyof Tov1050WearRecord> = ['line', 'branch', 'direction', 'track', 'tension_length', 'from_m', 'to_m', 'sample_count', 'avg_wear_min', 'sd', 'wear_percentage'];
  const escape = (value: unknown) => {
    let text = value == null ? '' : String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = [columns.join(','), ...rows.map(row => columns.map(key => escape(row[key])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(url);
};

const Tov1050WearPanel: React.FC = () => {
  const [inputs, setInputs] = React.useState<InputRow[]>([]);
  const [cycleDate, setCycleDate] = React.useState('');
  const [preview, setPreview] = React.useState<Tov1050WearPreview | null>(null);
  const [busy, setBusy] = React.useState<'preview' | 'save' | null>(null);
  const [error, setError] = React.useState('');
  const [savedMessage, setSavedMessage] = React.useState('');
  const [cycles, setCycles] = React.useState<Tov1050WearSavedCycle[]>([]);
  const [recordsError, setRecordsError] = React.useState('');
  const [recordsLoading, setRecordsLoading] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const scopeId = React.useId();
  const [jobOwner] = React.useState(() => `wear-tov1050-${crypto.randomUUID()}`);
  const requestId = React.useRef(0);
  const recordsRequestId = React.useRef(0);
  const nextId = React.useRef(1);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const refreshRecords = React.useCallback(async () => {
    const sequence = ++recordsRequestId.current;
    setRecordsLoading(true); setRecordsError('');
    try {
      const result = await listTov1050Wear();
      if (sequence === recordsRequestId.current) setCycles(result.cycles);
    } catch (cause) {
      if (sequence === recordsRequestId.current) setRecordsError(apiErrorMessage(cause, '無法讀取 TOV1050 保存紀錄'));
    } finally {
      if (sequence === recordsRequestId.current) setRecordsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshRecords();
    return () => { requestId.current += 1; recordsRequestId.current += 1; invalidateWireJob(jobOwner); };
  }, [refreshRecords, jobOwner]);

  const invalidate = () => { invalidateWireJob(jobOwner); setBusy(null); setExporting(false); requestId.current += 1; setPreview(null); setSavedMessage(''); setError(''); };
  const addFiles = (files: File[]) => {
    if (files.some(file => !/\.xlsx$/i.test(file.name))) { setError('請上載 TOV1050 Exception Report（.xlsx），需包含 ChartData 工作表。'); return; }
    if (files.some(file => file.size > FILE_LIMIT) || inputs.length + files.length > 24 || [...inputs.map(input => input.file), ...files].reduce((sum, file) => sum + file.size, 0) > TOTAL_LIMIT) {
      setError('最多 24 個檔案；每個檔案上限 256 MB，合計上限 512 MB。'); return;
    }
    invalidate();
    setInputs(previous => [...previous, ...files.map(file => {
      const branch = /(?:^|_)TKS(?:_|\.)/i.test(file.name) ? 'TKS' : /(?:^|_)PL(?:_|\.)/i.test(file.name) ? 'PL' : 'Mainline';
      const guessed = TOV1050_RUN_PRESETS.findIndex(preset => preset.section === branch && new RegExp(`(?:^|_)(?:${preset.line}${branch === 'TKS' ? '|TKS' : ''})_${preset.track}(?:_|\\.)`, 'i').test(file.name));
      const dateToken = file.name.match(/(?:^|_)(\d{4})(\d{2})(\d{2})(?:_|\.)/);
      return { id: nextId.current++, file, preset: guessed, acquisitionDate: dateToken ? `${dateToken[1]}-${dateToken[2]}-${dateToken[3]}` : '' };
    })]);
  };

  const payload = (): Tov1050WearInput[] => inputs.map(input => {
    const preset = TOV1050_RUN_PRESETS[input.preset];
    return { file: input.file, line: preset.line, branch: preset.section, track: preset.track, task_no: preset.taskNo, acquisition_date: input.acquisitionDate || undefined };
  });

  const process = async (save = false) => {
    if (!cycleDate || inputs.length === 0 || inputs.some(input => input.preset < 0) || busy || exporting) return;
    const sequence = ++requestId.current;
    setBusy(save ? 'save' : 'preview'); setError(''); setSavedMessage('');
    try {
      if (save && preview) {
        const result = await saveTov1050Wear(payload(), cycleDate, preview, jobOwner);
        if (sequence !== requestId.current) return;
        setPreview(null); setSavedMessage(`已保存 ${cycleDate}，紀錄 #${result.id}。`);
        await refreshRecords();
      } else {
        const result = await previewTov1050Wear(payload(), cycleDate, jobOwner);
        if (sequence === requestId.current) setPreview(result);
      }
    } catch (cause) {
      if (sequence === requestId.current) setError(apiErrorMessage(cause, 'TOV1050 磨耗計算失敗'));
    } finally {
      if (sequence === requestId.current) setBusy(null);
    }
  };

  const downloadExcel = async (cycle?: Tov1050WearSavedCycle) => {
    if (exporting || (!cycle && !preview)) return;
    const sequence = requestId.current;
    setExporting(true); setError('');
    try {
      const blob = cycle ? await exportTov1050WearCycle(cycle.id, jobOwner) : await exportTov1050WearPreview(payload(), cycleDate, preview!, jobOwner);
      if (sequence !== requestId.current) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `${cycle?.cycle_date ?? cycleDate}_TOV1050_Wear_${cycle?.id ?? 'Preview'}.xlsx`; anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      if (sequence === requestId.current) setError(apiErrorMessage(cause, 'Excel 匯出失敗，請重試。'));
    } finally { if (sequence === requestId.current) setExporting(false); }
  };

  return <Stack spacing={2}>
    <Box><Typography component="h1" variant="h5">TOV1050 線耗計算</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>加入 Exception Report，逐檔確認任務與日期，再預覽及保存張力段平均線耗。</Typography></Box>
    <Alert severity="info">依 Exception Report 每里程中位數計算 TL 平均。只檢查本次上傳里程範圍內的張力段；可分批上載不同張力段。原始厚度 13.2 mm、半徑 6.6 mm、截面積 120 mm²；重疊點同時計入所有命中 TL。</Alert>
    <Typography variant="body2" color="text.secondary">同一計算日期、路線、分支、方向及 TL 只保存一次；共用 TL 的任務請一起上載後再保存。目前不支援向已保存 TL 追加或覆寫，請勿改動計算日期繞過重複檢查。</Typography>
    <Typography variant="body2" color="text.secondary">保存後可在 Wire Wear Records 依路線、分支、方向及 TL 查閱，並匯出 Excel。</Typography>
    <Paper variant="outlined" sx={{ p: 2 }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy && !exporting) addFiles(Array.from(event.dataTransfer.files)); }}>
      <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <Button variant="outlined" disabled={Boolean(busy) || exporting} onClick={() => fileInput.current?.click()}>加入 Exception Report</Button>
        <TextField label="TOV1050 計算日期" type="date" size="small" value={cycleDate} disabled={Boolean(busy) || exporting} InputLabelProps={{ shrink: true }} onChange={event => { invalidate(); setCycleDate(event.target.value); }} />
      </Stack>
      <input ref={fileInput} type="file" aria-label="TOV1050 Exception Report" accept=".xlsx" multiple hidden onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
      <Typography variant="caption" color="text.secondary">可拖放報表至此；最多 24 個檔案，每檔 256 MB，合計 512 MB。檔名推測僅供預填，請確認任務。</Typography>
      <Stack spacing={2} sx={{ mt: 2 }}>{inputs.map(input => <Box key={input.id} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', borderTop: '1px solid', borderColor: 'divider', pt: 2 }}>
        <Box sx={{ flex: '1 1 220px', minWidth: 0 }}><Typography sx={{ overflowWrap: 'anywhere' }}>{input.file.name}</Typography><Typography variant="caption">{numeric(input.file.size / (1024 * 1024), 1)} MB</Typography></Box>
        <FormControl size="small" sx={{ minWidth: 0, width: { xs: '100%', sm: 300 }, flex: '1 1 240px' }} disabled={Boolean(busy) || exporting}><InputLabel id={`${scopeId}-run-${input.id}`}>任務：{input.file.name}</InputLabel>
          <Select labelId={`${scopeId}-run-${input.id}`} label={`任務：${input.file.name}`} value={input.preset < 0 ? '' : input.preset} onChange={event => { invalidate(); setInputs(rows => rows.map(row => row.id === input.id ? { ...row, preset: Number(event.target.value) } : row)); }}>
            {TOV1050_RUN_PRESETS.map((preset, index) => <MenuItem key={`${preset.line}-${preset.taskNo}-${preset.section}`} value={index}>{preset.line}／{preset.section}／{preset.track}／{preset.taskNo}（{preset.stationStart}–{preset.stationEnd}）</MenuItem>)}
          </Select></FormControl>
        <TextField size="small" label={`量測日期：${input.file.name}`} type="date" InputLabelProps={{ shrink: true }} value={input.acquisitionDate} disabled={Boolean(busy) || exporting} onChange={event => { invalidate(); setInputs(rows => rows.map(row => row.id === input.id ? { ...row, acquisitionDate: event.target.value } : row)); }} />
        <Button color="error" disabled={Boolean(busy) || exporting} aria-label={`移除 ${input.file.name}`} onClick={() => { invalidate(); setInputs(rows => rows.filter(row => row.id !== input.id)); }}>移除</Button>
      </Box>)}</Stack>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}><Button variant="contained" disabled={Boolean(busy) || exporting || !cycleDate || !inputs.length || inputs.some(input => input.preset < 0)} onClick={() => void process()} startIcon={busy === 'preview' ? <CircularProgress size={16} color="inherit" /> : undefined}>{busy === 'preview' ? '正在讀取報表…' : '預覽 TOV1050 計算'}</Button><Button disabled={!inputs.length} onClick={() => { invalidate(); setInputs([]); setCycleDate(''); }}>清除此分頁</Button></Stack>
    </Paper>
    <WireJobStatus owner={jobOwner} />
    {error && <Alert severity="error">{error}</Alert>}
    {savedMessage && <Alert severity="success">{savedMessage}</Alert>}
    {preview && <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6">報表預覽：{preview.records.length} 個 TL</Typography>
      <Coverage rows={preview.coverage} />
      {preview.sources.map((source, index) => <Box key={index} sx={{ my: 1 }}>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{source.filename}：報表列 {numeric(source.audit.input_rows, 0)}；已接受 {numeric(source.audit.accepted_rows, 0)}；重疊點 {numeric(source.audit.overlap_rows, 0)}；無效磨耗 {numeric(source.audit.invalid_wear_rows, 0)}；未命中 TL {numeric(source.audit.unmapped_rows, 0)}</Typography>
        {(source.audit.unmapped_rows > 0 || source.audit.invalid_wear_rows > 0) && <Alert severity="warning">未命中 TL 或無效磨耗樣本不計入平均，請核對來源及 metadata 覆蓋範圍。</Alert>}
      </Box>)}
      <Results rows={preview.records} />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}><Button variant="contained" disabled={!preview.can_save || Boolean(busy) || exporting} onClick={() => void process(true)}>{busy === 'save' ? '正在重新核對及保存…' : '保存 TOV1050 結果'}</Button><Button disabled={Boolean(busy) || exporting || exporting || !preview.records.length} onClick={() => void downloadExcel()}>{exporting ? '匯出中…' : '匯出預覽 Excel'}</Button><Button disabled={Boolean(busy) || exporting || !preview.records.length} onClick={() => exportCsv(preview.records, `${cycleDate}_TOV1050_Wear_Preview.csv`)}>匯出預覽 CSV</Button></Stack>
    </Paper>}
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" spacing={2} alignItems="center"><Typography variant="h6">TOV1050 保存紀錄</Typography><Button disabled={recordsLoading || Boolean(busy)} onClick={() => void refreshRecords()}>{recordsLoading ? '讀取中…' : '重新整理紀錄'}</Button></Stack>
      {recordsError && <Alert severity="error">{recordsError}</Alert>}
      {!recordsLoading && !cycles.length && !recordsError && <Typography color="text.secondary">尚無 TOV1050 保存紀錄。</Typography>}
      {cycles.map(cycle => <Box key={cycle.id} sx={{ borderTop: '1px solid', borderColor: 'divider', mt: 2, pt: 1 }}>
        <Typography variant="subtitle2">{cycle.cycle_date} · #{cycle.id} · {cycle.records.length} 個 TL</Typography>
        <Typography variant="body2">統計來源：{cycle.statistics_mode === 'report_chainage_median' ? '報表每里程中位數' : '完整 raw（歷史紀錄）'}</Typography>
        <Coverage rows={cycle.coverage ?? []} />
        {cycle.sources?.map((source, index) => <Typography key={index} variant="body2" sx={{ overflowWrap: 'anywhere', mt: 0.5 }}>{source.filename}：已接受 {numeric(source.audit.accepted_rows, 0)}；重疊樣本 {numeric(source.audit.overlap_rows, 0)}；無效磨耗 {numeric(source.audit.invalid_wear_rows, 0)}；未命中 TL {numeric(source.audit.unmapped_rows, 0)}</Typography>)}
        <Button disabled={exporting || Boolean(busy)} onClick={() => void downloadExcel(cycle)}>匯出已保存 Excel</Button><Button onClick={() => exportCsv(cycle.records, `${cycle.cycle_date}_TOV1050_Wear_${cycle.id}.csv`)}>匯出已保存 CSV</Button>
        <Results rows={cycle.records} />
      </Box>)}
    </Paper>
  </Stack>;
};

export default Tov1050WearPanel;
