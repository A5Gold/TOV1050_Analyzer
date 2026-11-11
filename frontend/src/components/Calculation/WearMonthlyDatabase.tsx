import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { monthlyError, wearMonthlyApi } from './wearMonthlyApi';
import { monthlyLabel, numberText, pointDate, wearPercent, type MonthlyAnalysis, type MonthlyMatrix, type MonthlyPoint, type MonthlyRevisionPreview, type MonthlySnapshot, type MonthlySync } from './wearMonthlyTypes';

interface Props {
  snapshot: MonthlySnapshot; lines: string[]; onChanged: () => Promise<void>;
  onExport: (kind: 'database' | 'matrix' | 'analysis', line?: string, from?: string, to?: string) => void;
}
export default function WearMonthlyDatabase({ snapshot, lines, onChanged, onExport }: Props) {
  const [line, setLine] = useState(lines[0] ?? '');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [query, setQuery] = useState(''); const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<MonthlyPoint | null>(null); const [remove, setRemove] = useState(false);
  const [value, setValue] = useState(''); const [busy, setBusy] = useState(false);
  const [impact, setImpact] = useState<MonthlyRevisionPreview | null>(null);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [source, setSource] = useState<MonthlyPoint | null>(null);
  const [matrixOpen, setMatrixOpen] = useState(false); const [matrixPage, setMatrixPage] = useState(0);
  const [matrix, setMatrix] = useState<MonthlyMatrix | null>(null); const [matrixBusy, setMatrixBusy] = useState(false);
  const [matrixError, setMatrixError] = useState(''); const [matrixUnit, setMatrixUnit] = useState<'mm' | '%'>('mm');
  const [syncFile, setSyncFile] = useState<File | null>(null); const [sync, setSync] = useState<MonthlySync | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  useEffect(() => { if (!line && lines.length) setLine(lines[0]); }, [line, lines]);
  const validPeriod = !from || !to || from <= to;
  const points = useMemo(() => snapshot.monthly_points.filter(p => (!line || p.line_group === line) && (!from || pointDate(p).slice(0, 7) >= from) && (!to || pointDate(p).slice(0, 7) <= to) && monthlyLabel(p).toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a, b) => pointDate(b).localeCompare(pointDate(a)) || monthlyLabel(a).localeCompare(monthlyLabel(b))), [snapshot, line, from, to, query]);
  useEffect(() => { setPage(0); setMatrixPage(0); }, [line, from, to, query]);
  useEffect(() => {
    if (!matrixOpen || !line || !validPeriod) { setMatrix(null); return; }
    const controller = new AbortController();
    setMatrix(null); setMatrixBusy(true); setMatrixError('');
    wearMonthlyApi.matrix({ line_group: line, from_month: from || undefined, to_month: to || undefined, offset: matrixPage * 50, limit: 50 }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setMatrix(result); })
      .catch(e => { if (!controller.signal.aborted) setMatrixError(monthlyError(e)); })
      .finally(() => { if (!controller.signal.aborted) setMatrixBusy(false); });
    return () => controller.abort();
  }, [matrixOpen, line, from, to, matrixPage, snapshot.revision, validPeriod]);
  const update = async () => {
    if (!edit) return;
    if (!remove && (!value.trim() || !Number.isFinite(Number(value)))) { setError('請輸入有限數值。'); return; }
    setBusy(true); setError('');
    try {
      const body = { series_id: edit.series_id, month: pointDate(edit).slice(0, 7), value: remove ? undefined : Number(value), delete: remove, expected_revision: impact?.revision ?? snapshot.revision };
      if (!impact) { setImpact(await wearMonthlyApi.revisePreview(body)); return; }
      await wearMonthlyApi.revise(body);
      setEdit(null); setMessage(remove ? '月值已刪除，來源仍保留供稽核。' : '月值修訂已保存，分析已重新計算。');
      await onChanged();
    } catch (e) { setError(monthlyError(e)); } finally { setBusy(false); }
  };
  const impactMetrics = (analysis: MonthlyAnalysis | null) => {
    const month = edit && pointDate(edit).slice(0, 7);
    const p = analysis?.history.find(point => pointDate(point).slice(0, 7) === month);
    const replacements = Array.isArray(analysis?.replacements) ? analysis!.replacements as string[] : [];
    return [p ? `${numberText(p.avg_wear_min)} mm` : '本月已排除', replacements.slice(-1)[0] ?? '更換起點未知', numberText(analysis?.fit.mm_per_year), numberText(analysis?.fit.pp_per_year), numberText(analysis?.fit.residual_sd), String(analysis?.current_points.length ?? 0)];
  };
  const prepareSync = async (file: File) => {
    setSyncFile(file); setSync(null); setChoices({}); setBusy(true); setError(''); setMessage('');
    try { setSync(await wearMonthlyApi.syncPreview(file)); } catch (e) { setError(monthlyError(e)); } finally { setBusy(false); }
  };
  const applySync = async () => {
    if (!sync || !syncFile) return;
    setBusy(true); setError('');
    try { await wearMonthlyApi.syncApply(syncFile, sync, choices); setSync(null); setSyncFile(null); setMessage('Excel 同步已完成。'); await onChanged(); }
    catch (e) { setError(monthlyError(e)); } finally { setBusy(false); }
  };
  return <Stack spacing={2}>
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
      <TextField select size="small" label="線路" value={line} onChange={e => setLine(e.target.value)} sx={{ minWidth: 130 }}>{lines.map(l => <MenuItem key={l} value={l}>{l}</MenuItem>)}</TextField>
      <TextField size="small" type="month" label="開始月份" InputLabelProps={{ shrink: true }} value={from} onChange={e => setFrom(e.target.value)} />
      <TextField size="small" type="month" label="結束月份" InputLabelProps={{ shrink: true }} value={to} onChange={e => setTo(e.target.value)} />
      <TextField size="small" label="搜尋張力段／方向" value={query} onChange={e => setQuery(e.target.value)} />
      <Button component="label" variant="outlined" disabled={busy}>匯入同步 Excel<input hidden type="file" accept=".xlsx" aria-label="匯入同步 Excel" onChange={e => { const f = e.target.files?.[0]; if (f) void prepareSync(f); e.target.value = ''; }} /></Button>
      <Button variant="outlined" onClick={() => onExport('database', line || undefined)} disabled={busy}>匯出同步 Excel</Button>
    </Stack>
    {!validPeriod && <Alert severity="error">開始月份不可晚於結束月份。</Alert>}
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}{message && <Alert severity="success" onClose={() => setMessage('')}>{message}</Alert>}
    {busy && <Alert severity="info">正在處理，請稍候…</Alert>}
    {sync && <Paper variant="outlined" sx={{ p: 2 }}><Stack spacing={2}>
      <Typography variant="h6">同步差異預覽 · {syncFile?.name}</Typography>
      <Typography>版本 {sync.expected_revision} · {sync.conflicts.length} 項差異。選擇後才會寫入資料庫。</Typography>
      {sync.conflicts.length > 0 && <Stack direction="row" gap={1} flexWrap="wrap">{[['local', '全部保留本機'], ['incoming', '全部採用匯入'], ['min', '全部取較低值']].map(([v, label]) => <Button key={v} onClick={() => setChoices(Object.fromEntries(sync.conflicts.map(c => [c.key, v])))}>{label}</Button>)}</Stack>}
      <TableContainer sx={{ maxHeight: 400 }}><Table size="small" aria-label="同步差異"><TableHead><TableRow>{['身份／月份', '本機', '匯入', '處理方式'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{sync.conflicts.map(c => <TableRow key={c.key}><TableCell sx={{ overflowWrap: 'anywhere' }}>{c.series_id} / {c.month}</TableCell><TableCell><Box component="pre" sx={{ whiteSpace: 'pre-wrap', m: 0 }}>{JSON.stringify(c.local, null, 2)}</Box></TableCell><TableCell><Box component="pre" sx={{ whiteSpace: 'pre-wrap', m: 0 }}>{JSON.stringify(c.incoming, null, 2)}</Box></TableCell><TableCell><TextField select size="small" label="處理方式" value={choices[c.key] ?? ''} onChange={e => setChoices(p => ({ ...p, [c.key]: e.target.value }))} sx={{ minWidth: 130 }}><MenuItem value="local">保留本機</MenuItem><MenuItem value="incoming">採用匯入</MenuItem><MenuItem value="min">較低值</MenuItem></TextField></TableCell></TableRow>)}</TableBody></Table></TableContainer>
      <Stack direction="row" spacing={1}><Button variant="contained" disabled={busy || sync.conflicts.some(c => !choices[c.key])} onClick={() => void applySync()}>確認同步</Button><Button disabled={busy} onClick={() => { setSync(null); setSyncFile(null); }}>取消同步</Button></Stack>
    </Stack></Paper>}
    {validPeriod && <><TableContainer sx={{ maxHeight: 480 }}><Table size="small" stickyHeader aria-label="月度紀錄"><TableHead><TableRow>{['張力段（完整身份）', '類型', '月份', '厚度 mm', '磨耗 %', '操作'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{points.slice(page * 50, page * 50 + 50).map(p => <TableRow key={`${p.series_id}-${pointDate(p)}`}>
      <TableCell>{monthlyLabel(p)}</TableCell><TableCell>{p.wire_type ?? 'Metadata 需檢查'}</TableCell><TableCell>{pointDate(p).slice(0, 7)}</TableCell><TableCell>{numberText(p.avg_wear_min)}</TableCell><TableCell>{numberText(p.wear_percentage ?? wearPercent(p.avg_wear_min), 2)}</TableCell><TableCell><Stack direction="row"><Button size="small" onClick={() => setSource(p)}>來源</Button><Button size="small" disabled={busy} onClick={() => { setImpact(null); setEdit(p); setRemove(false); setValue(String(p.avg_wear_min)); }}>編輯</Button><Button size="small" color="error" disabled={busy} onClick={() => { setImpact(null); setEdit(p); setRemove(true); }}>刪除</Button></Stack></TableCell>
    </TableRow>)}</TableBody></Table></TableContainer><TablePagination component="div" count={points.length} rowsPerPage={50} rowsPerPageOptions={[50]} page={page} onPageChange={(_, p) => setPage(p)} labelDisplayedRows={({ from: f, to: t, count }) => `${f}–${t} / ${count}`} /></>}
    {!points.length && validPeriod && <Alert severity="info">此篩選下沒有月度紀錄。請先預覽並保存 Exception Report。</Alert>}
    <Paper variant="outlined" sx={{ p: 2 }}><Stack spacing={2}>
      <Stack direction="row" gap={1} flexWrap="wrap"><Button aria-expanded={matrixOpen} aria-controls="wear-monthly-matrix" onClick={() => setMatrixOpen(v => !v)}>{matrixOpen ? '收起' : '展開'} 全線張力段 × 月份矩陣</Button><Button disabled={!line || !validPeriod} onClick={() => onExport('matrix', line, from || undefined, to || undefined)}>直接匯出矩陣 Excel</Button></Stack>
      {matrixOpen && <Box id="wear-monthly-matrix">
        <ToggleButtonGroup exclusive size="small" value={matrixUnit} onChange={(_, v) => v && setMatrixUnit(v)}><ToggleButton value="mm">厚度 mm</ToggleButton><ToggleButton value="%">磨耗 %</ToggleButton></ToggleButtonGroup>
        {matrixBusy && <Alert severity="info">正在載入本頁矩陣…</Alert>}{matrixError && <Alert severity="error">{matrixError}</Alert>}
        {matrix && <><Typography variant="caption">資料版本 {matrix.revision} · 缺測保留空白</Typography><TableContainer sx={{ maxHeight: 500 }}><Table size="small" stickyHeader aria-label="月度矩陣"><TableHead><TableRow><TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, bgcolor: 'background.paper', minWidth: 220 }}>張力段</TableCell>{matrix.months.map(m => <TableCell key={m} sx={{ minWidth: 100 }}>{m}</TableCell>)}</TableRow></TableHead><TableBody>{matrix.rows.map(r => <TableRow key={r.series_id}><TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper' }}>{monthlyLabel(r)}</TableCell>{matrix.months.map(m => <TableCell key={m} align="right">{r.values[m] == null ? '—' : numberText(matrixUnit === 'mm' ? r.values[m] : wearPercent(r.values[m]!), matrixUnit === 'mm' ? 3 : 2)}</TableCell>)}</TableRow>)}</TableBody></Table></TableContainer><TablePagination component="div" count={matrix.total} rowsPerPage={50} rowsPerPageOptions={[50]} page={matrixPage} onPageChange={(_, p) => setMatrixPage(p)} /></>}
      </Box>}
    </Stack></Paper>
    <Dialog open={Boolean(edit)} onClose={() => !busy && setEdit(null)} maxWidth="md" fullWidth><DialogTitle>{remove ? '確認刪除月值' : '修訂月值'}</DialogTitle><DialogContent><Stack spacing={2} sx={{ pt: 1 }}><Typography>{edit && monthlyLabel(edit)} · {edit && pointDate(edit).slice(0, 7)}</Typography><Typography>原值：{numberText(edit?.avg_wear_min)} mm</Typography>{!remove && <TextField label="新剩餘厚度 mm" type="number" disabled={busy} value={value} onChange={e => { setValue(e.target.value); setImpact(null); }} inputProps={{ step: 0.001 }} />}<Alert severity="warning">{remove ? '本月將從分析排除；原始來源及修訂歷史保留。' : '修改會重新辨識更換週期及計算所有相關趨勢；13.20 mm 可成為新週期起點。'}</Alert>
      {impact && <TableContainer><Table size="small" aria-label="月值修訂影響預覽"><TableHead><TableRow><TableCell>項目</TableCell><TableCell>目前</TableCell><TableCell>修訂後</TableCell></TableRow></TableHead><TableBody>{['本月有效值', '目前週期起點', 'mm/year', '百分點/year', '趨勢殘差 SD', '目前週期月份數'].map((label, i) => <TableRow key={label}><TableCell>{label}</TableCell><TableCell>{impactMetrics(impact.before)[i]}</TableCell><TableCell>{impactMetrics(impact.after)[i]}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}
      {busy && <Alert severity="info">正在核對修訂影響…</Alert>}{error && <Alert severity="error">{error}</Alert>}</Stack></DialogContent><DialogActions><Button disabled={busy} onClick={() => setEdit(null)}>取消</Button><Button disabled={busy} color={remove ? 'error' : 'primary'} variant="contained" onClick={() => void update()}>{impact ? remove ? '確認刪除' : '保存修訂' : remove ? '預覽刪除影響' : '預覽修訂影響'}</Button></DialogActions></Dialog>
    <Dialog open={Boolean(source)} onClose={() => setSource(null)} fullWidth maxWidth="md"><DialogTitle>月值來源與週期證據</DialogTitle><DialogContent><Box component="pre" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(source, null, 2)}</Box></DialogContent><DialogActions><Button onClick={() => setSource(null)}>關閉</Button></DialogActions></Dialog>
  </Stack>;
}

