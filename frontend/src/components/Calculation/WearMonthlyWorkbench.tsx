import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress, List, ListItemButton, ListItemText, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { API_BASE_URL } from '../../api/client';
import { batchForm, downloadMonthly, monthlyError, wearMonthlyApi } from './wearMonthlyApi';
import { MONTHLY_PAGES, monthlyLabel, numberText, type MonthlyBatch, type MonthlyCatalog, type MonthlyPage, type MonthlySnapshot } from './wearMonthlyTypes';
import { BatchCharts, MonthlyAnnualCharts, MonthlyThresholdCharts } from './WearMonthlyCharts';
import { WearMonthlyAnalysis, WearMonthlyDashboard } from './WearMonthlyAnalytics';
import WearMonthlyDatabase from './WearMonthlyDatabase';

function Diagnostic({ title, value }: { title: string; value: unknown }) {
  const structured = value && typeof value === 'object' && !Array.isArray(value) && 'records' in value ? value as { records: unknown[]; reason?: string; status?: string } : null;
  const items = structured ? [...(structured.reason ? [{ reason: structured.reason, status: structured.status }] : []), ...(Array.isArray(structured.records) ? structured.records : [])] : Array.isArray(value) ? value : value == null ? [] : [value];
  const display = (item: unknown) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') {
      if ('tension_length' in item) return monthlyLabel(item as Parameters<typeof monthlyLabel>[0]);
      if ('message' in item) return `${'filename' in item ? `${String(item.filename)}：` : ''}${String(item.message)}`;
      if ('reason' in item) return `${'status' in item && item.status === 'unknown' ? '無法判定：' : ''}${String(item.reason)}`;
    }
    return JSON.stringify(item);
  };
  return <Box><Typography fontWeight={700}>{title}</Typography>{!items.length ? <Typography variant="body2">無</Typography> : <Box component="ul" sx={{ m: 0, pl: 2.5, maxHeight: 180, overflow: 'auto' }}>{items.map((item, index) => <li key={index}><Typography variant="body2">{display(item)}</Typography></li>)}</Box>}</Box>;
}

function LegacyReadonly({ line, onClose }: { line: string; onClose: () => void }) {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null); const [error, setError] = useState('');
  useEffect(() => { const controller = new AbortController();
    axios.get(`${API_BASE_URL}/calculation/wear-records/workbench`, { params: { line_group: line, summary_only: true }, signal: controller.signal })
      .then(r => setRows(r.data.latest_summary ?? [])).catch(e => { if (!controller.signal.aborted) setError(monthlyError(e)); });
    return () => controller.abort();
  }, [line]);
  return <Dialog open onClose={onClose} fullWidth maxWidth="lg"><DialogTitle>{line} 舊版紀錄（唯讀）</DialogTitle><DialogContent><Stack spacing={2}><Alert severity="info">保留舊模型結果供核對；尚未轉為新月度資料，兩者不混算。</Alert>{error && <Alert severity="error">{error}</Alert>}{!rows && !error && <LinearProgress />}{rows?.length === 0 && <Typography>此線路沒有舊版紀錄。</Typography>}{rows && rows.length > 0 && <TableContainer sx={{ maxHeight: 500 }}><Table size="small" stickyHeader><TableHead><TableRow>{['線路／路段／方向／張力段', '最新日期', '剩餘厚度 mm', '舊模型 mm/year', '模式'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{rows.map((r, i) => <TableRow key={i}><TableCell>{[r.line_group, r.branch, r.track, r.tension_length].filter(Boolean).join(' / ')}</TableCell><TableCell>{String(r.latest_cycle_date ?? '—')}</TableCell><TableCell>{String(r.latest_avg_wear_min ?? 'N/A')}</TableCell><TableCell>{String(r.wear_rate_mm_per_year ?? r.mm_per_year ?? 'N/A')}</TableCell><TableCell>{String(r.statistics_mode ?? '—')}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}</Stack></DialogContent><DialogActions><Button onClick={onClose}>關閉</Button></DialogActions></Dialog>;
}

export default function WearMonthlyWorkbench() {
  const [page, setPage] = useState<MonthlyPage>('batch');
  const [catalog, setCatalog] = useState<MonthlyCatalog | null>(null); const [catalogError, setCatalogError] = useState('');
  const [line, setLine] = useState(''); const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [files, setFiles] = useState<File[]>([]); const [batch, setBatch] = useState<MonthlyBatch | null>(null);
  const [saved, setSaved] = useState(false); const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState(''); const [saveConfirm, setSaveConfirm] = useState(false);
  const [snapshot, setSnapshot] = useState<MonthlySnapshot | null>(null); const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(''); const [selected, setSelected] = useState('');
  const [pendingPage, setPendingPage] = useState<MonthlyPage | null>(null); const [legacy, setLegacy] = useState(false);
  const [exporting, setExporting] = useState(false); const [exportMessage, setExportMessage] = useState('');
  const exportController = useRef<AbortController | null>(null); const previewController = useRef<AbortController | null>(null);
  const snapshotController = useRef<AbortController | null>(null);
  const lines = catalog?.lines.map(r => r.line) ?? [];
  const ready = catalog?.lines.find(r => r.line === line);
  const loadCatalog = async () => {
    setCatalogError('');
    try { const c = await wearMonthlyApi.catalog(); setCatalog(c); setLine(old => old || c.lines.find(r => r.ready)?.line || c.lines[0]?.line || ''); }
    catch (e) { setCatalogError(monthlyError(e)); }
  };
  const refresh = async () => {
    snapshotController.current?.abort(); const controller = new AbortController(); snapshotController.current = controller;
    setLoading(true); setLoadError('');
    try {
      const result = await wearMonthlyApi.snapshot(controller.signal);
      if (!controller.signal.aborted) setSnapshot({ ...result, analyses: result.analyses ?? [], annual: result.annual ?? [], monthly_points: result.monthly_points ?? [], records: result.records ?? [], roster: result.roster ?? [] });
    } catch (e) { if (!controller.signal.aborted) { setLoadError(monthlyError(e)); setSnapshot(null); } }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  useEffect(() => { void loadCatalog(); return () => { previewController.current?.abort(); snapshotController.current?.abort(); exportController.current?.abort(); }; }, []);
  useEffect(() => { if (page !== 'batch' && !snapshot && !loading && !loadError) void refresh(); }, [page, snapshot, loading, loadError]);
  useEffect(() => {
    if (!batch || saved) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler); return () => window.removeEventListener('beforeunload', handler);
  }, [batch, saved]);
  const invalidate = () => { previewController.current?.abort(); setBatch(null); setSaved(false); setBatchError(''); setExportMessage(''); };
  const changePage = (next: MonthlyPage) => {
    if (page === 'batch' && next !== page && batch && !saved) setPendingPage(next);
    else setPage(next);
  };
  const preview = async () => {
    previewController.current?.abort(); const controller = new AbortController(); previewController.current = controller;
    setBatchBusy(true); setBatchError(''); setBatch(null); setSaved(false);
    try { const result = await wearMonthlyApi.preview(batchForm(files, line, date), controller.signal); if (!controller.signal.aborted) setBatch(result); }
    catch (e) { if (!controller.signal.aborted) setBatchError(monthlyError(e)); }
    finally { if (!controller.signal.aborted) setBatchBusy(false); }
  };
  const save = async () => {
    if (!batch) return; setSaveConfirm(false); setBatchBusy(true); setBatchError('');
    try { await wearMonthlyApi.save(batchForm(files, line, date, batch, true)); setSaved(true); setSnapshot(null); }
    catch (e) { setBatchError(monthlyError(e)); } finally { setBatchBusy(false); }
  };
  const exportFile = async (kind: 'database' | 'matrix' | 'analysis' | 'batch', exportLine?: string, from?: string, to?: string) => {
    if (exporting) return; const controller = new AbortController(); exportController.current = controller;
    setExporting(true); setExportMessage('正在產生 Excel，可繼續使用其他頁面。');
    try {
      const result = kind === 'batch' ? await wearMonthlyApi.exportBatch(batchForm(files, line, date, batch ?? undefined), controller.signal) : await wearMonthlyApi.export({ kind, line_group: exportLine, from_month: from, to_month: to }, controller.signal);
      if (!controller.signal.aborted) { downloadMonthly(result.blob, `Wear_${kind}_${exportLine || (kind === 'batch' ? line : 'all')}_r${result.revision}.xlsx`); setExportMessage(`Excel 已產生並開始下載（資料版本 ${result.revision}）。`); }
    } catch (e) {
      if (!controller.signal.aborted) {
        let message = monthlyError(e);
        if (axios.isAxiosError(e) && e.response?.data instanceof Blob) {
          try { const data = JSON.parse(await e.response.data.text()); message = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail ?? data); } catch { /* Preserve the HTTP error when no structured diagnostic exists. */ }
        }
        setExportMessage(`匯出失敗：${message}`);
      }
    }
    finally { if (exportController.current === controller) { setExporting(false); exportController.current = null; } }
  };
  const openAnalysis = (id: string) => { setSelected(id); setPage('analysis'); };
  return <Box sx={{ display: 'flex', gap: 2, minHeight: 620, alignItems: 'flex-start', flexDirection: { xs: 'column', md: 'row' } }}>
    <Paper component="nav" aria-label="Wear Calculator 功能" variant="outlined" sx={{ width: { xs: '100%', md: 165 }, flexShrink: 0, position: { md: 'sticky' }, top: 12 }}>
      <Typography fontWeight={700} sx={{ p: 2 }}>Wear Calculator</Typography><Divider />
      <List disablePadding sx={{ display: { xs: 'flex', md: 'block' }, overflowX: 'auto' }}>{MONTHLY_PAGES.map(item => <ListItemButton key={item.id} selected={page === item.id} onClick={() => changePage(item.id)} disabled={batchBusy} sx={{ minWidth: { xs: 125, md: 0 } }}><ListItemText primary={item.label} primaryTypographyProps={{ fontSize: 14, fontWeight: page === item.id ? 700 : 400 }} /></ListItemButton>)}</List>
    </Paper>
    <Stack component="section" aria-label="Wear Calculator 工作區" spacing={2} sx={{ minWidth: 0, flex: 1, width: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap"><Typography variant="h5" fontWeight={700}>{MONTHLY_PAGES.find(p => p.id === page)?.label}</Typography><Stack direction="row" spacing={1}>{snapshot && <Chip size="small" variant="outlined" label={`版本 ${snapshot.revision} · ${snapshot.model_version}`} />}{page !== 'batch' && <><Button onClick={() => void refresh()} disabled={loading}>重新載入</Button><Button disabled={exporting || !snapshot} onClick={() => void exportFile('analysis')}>匯出分析 Excel</Button></>}</Stack></Stack>
      {!catalog && !catalogError && <><LinearProgress /><Typography variant="body2">正在讀取線路 Metadata，首次載入可能需要較長時間。</Typography></>}
      {catalogError && <Alert severity="error" action={<Button onClick={() => void loadCatalog()}>重試</Button>}>{catalogError}</Alert>}
      {exportMessage && <Alert severity={exportMessage.startsWith('匯出失敗') ? 'error' : 'info'} action={exporting ? <Button onClick={() => { exportController.current?.abort(); setExportMessage('匯出已取消。'); }}>取消匯出</Button> : <Button onClick={() => setExportMessage('')}>關閉</Button>}>{exportMessage}</Alert>}
      {page === 'batch' ? <Stack spacing={2}>
        <Typography variant="body2">上傳 Exception Report，先核對計算及缺漏，再保存為月度歷史。</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center"><TextField select size="small" label="線路" value={line} disabled={!catalog || batchBusy} onChange={e => { invalidate(); setLine(e.target.value); }} sx={{ minWidth: 140 }}>{catalog ? catalog.lines.map(l => <MenuItem key={l.line} value={l.line}>{l.line}</MenuItem>) : <MenuItem value="" disabled>載入線路…</MenuItem>}</TextField><TextField size="small" type="date" label="週期日期" InputLabelProps={{ shrink: true }} value={date} disabled={batchBusy} onChange={e => { invalidate(); setDate(e.target.value); }} /><Button onClick={() => setLegacy(true)} disabled={!line}>舊版紀錄（唯讀）</Button></Stack>
        {ready && !ready.ready && <Alert severity="warning">{ready.message || 'Metadata 尚未就緒'}</Alert>}
        <Paper variant="outlined" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!batchBusy && ready?.ready) { const added = Array.from(e.dataTransfer.files); invalidate(); setFiles(old => [...old, ...added]); } }} sx={{ p: 3, borderStyle: 'dashed', textAlign: 'center' }}>
          <Button component="label" variant="outlined" disabled={batchBusy || !ready?.ready}>選擇 Exception Report<input hidden multiple type="file" accept=".xlsx" aria-label="Exception Report 檔案" onChange={e => { if (e.target.files) { const added = Array.from(e.target.files); invalidate(); setFiles(old => [...old, ...added]); e.target.value = ''; } }} /></Button><Typography variant="body2" sx={{ mt: 1 }}>可拖放一個或多個 .xlsx 報表</Typography>
        </Paper>
        {files.length > 0 && <Stack spacing={0.5}>{files.map((f, i) => <Stack direction="row" key={`${f.name}-${i}`} alignItems="center" gap={1}><Typography sx={{ flex: 1, overflowWrap: 'anywhere' }} variant="body2">{f.name} · {(f.size / 1024 / 1024).toFixed(1)} MB</Typography><Button size="small" disabled={batchBusy} aria-label={`移除 ${f.name}`} onClick={() => { invalidate(); setFiles(old => old.filter((_, index) => i !== index)); }}>移除</Button></Stack>)}</Stack>}
        <Stack direction="row" gap={1} flexWrap="wrap"><Button variant="contained" disabled={!files.length || !date || !ready?.ready || batchBusy} onClick={() => void preview()}>預覽計算</Button>{batch && <><Button variant="contained" color="success" disabled={batchBusy || saved || batch.can_save === false} onClick={() => setSaveConfirm(true)}>{saved ? '已保存' : '保存本批次'}</Button><Button variant="outlined" disabled={exporting || batchBusy} onClick={() => void exportFile('batch')}>匯出本批 Excel</Button></>}</Stack>
        {batchBusy && <><LinearProgress /><Typography variant="body2">正在核對來源及計算，請稍候…</Typography></>}
        {batchError && <Alert severity="error">{batchError}</Alert>}{saved && <Alert severity="success">批次已保存至月度資料庫，相關分析會使用更新後版本。</Alert>}
        {batch && <><Paper variant="outlined" sx={{ p: 2 }}><Stack spacing={2}><Diagnostic title="路段內缺漏" value={batch.missing_inside} /><Diagnostic title="全線尚未上傳" value={batch.missing_line} />{batch.diagnostics != null && <Diagnostic title="資料診斷" value={batch.diagnostics} />}</Stack></Paper><Typography variant="body2">{batch.records.length} 個張力段 · 資料版本 {batch.expected_revision ?? batch.revision} · {batch.model_version}</Typography><BatchCharts rows={batch.records} /><Box component="details"><Box component="summary" sx={{ cursor: 'pointer' }}>來源及計算版本</Box><Box component="pre" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(batch.sources, null, 2)}</Box></Box></>}
      </Stack> : <>
        {loading && <><LinearProgress /><Typography>正在載入分析快照…</Typography></>}{loadError && <Alert severity="error" action={<Button onClick={() => void refresh()}>重試</Button>}>{loadError}</Alert>}
        {!loading && snapshot && <>
          {snapshot.warnings?.map((warning, i) => <Alert key={i} severity="warning">{warning.line_group}：{warning.message}</Alert>)}
          {page === 'database' && <WearMonthlyDatabase snapshot={snapshot} lines={lines} onChanged={refresh} onExport={(kind, l, f, t) => void exportFile(kind, l, f, t)} />}
          {page === 'analysis' && <WearMonthlyAnalysis analyses={snapshot.analyses} selected={selected} onSelect={setSelected} />}
          {page === 'dashboard' && <WearMonthlyDashboard analyses={snapshot.analyses} onSelect={openAnalysis} />}
          {page === 'thresholds' && <MonthlyThresholdCharts analyses={snapshot.analyses} />}
          {page === 'annual' && <MonthlyAnnualCharts rows={snapshot.annual} details={snapshot.annual_details} onSelect={openAnalysis} />}
        </>}
      </>}
    </Stack>
    <Dialog open={saveConfirm} onClose={() => setSaveConfirm(false)} fullWidth maxWidth="md"><DialogTitle>確認保存本批次</DialogTitle><DialogContent><Typography>{line} · {date} · {batch?.records.length ?? 0} 個張力段</Typography><Typography sx={{ my: 1 }}>同月採新週期內最低批次平均；來源及原始週期日期會保留。請核對保存後月值及更換起點。</Typography>
      {!!batch?.reactivation_needed?.length && <Alert severity="warning" sx={{ mb: 2 }}>本批將恢復 {batch.reactivation_needed.length} 個已刪月份；確認保存即重新啟用這些月值。</Alert>}
      {batch?.save_impact && <TableContainer sx={{ maxHeight: 350 }}><Table size="small" stickyHeader aria-label="保存後月值預覽"><TableHead><TableRow>{['張力段', '月份', '目前月值 mm', '保存後月值 mm', '新週期起點'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{batch.save_impact.map(r => <TableRow key={`${r.series_id}-${r.month}`}><TableCell>{monthlyLabel(r)}</TableCell><TableCell>{r.month}</TableCell><TableCell>{r.current_value == null ? '未保存' : numberText(r.current_value)}</TableCell><TableCell>{numberText(r.new_value)}</TableCell><TableCell>{r.replacement_date ?? '未辨識'}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}
    </DialogContent><DialogActions><Button onClick={() => setSaveConfirm(false)}>返回核對</Button><Button variant="contained" onClick={() => void save()}>確認保存</Button></DialogActions></Dialog>
    <Dialog open={pendingPage !== null} onClose={() => setPendingPage(null)}><DialogTitle>此批次尚未保存</DialogTitle><DialogContent>可保留預覽後切換頁面，或捨棄此預覽。</DialogContent><DialogActions><Button onClick={() => setPendingPage(null)}>留在此頁</Button><Button onClick={() => { setBatch(null); setFiles([]); setPage(pendingPage!); setPendingPage(null); }}>捨棄並切換</Button><Button variant="contained" onClick={() => { setPage(pendingPage!); setPendingPage(null); }}>保留並切換</Button></DialogActions></Dialog>
    {legacy && <LegacyReadonly line={line} onClose={() => setLegacy(false)} />}
  </Box>;
}

