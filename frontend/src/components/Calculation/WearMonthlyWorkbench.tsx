import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RefreshIcon from '@mui/icons-material/Refresh';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import AddIcon from '@mui/icons-material/Add';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import CalculateOutlinedIcon from '@mui/icons-material/CalculateOutlined';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined';
import TimelineOutlinedIcon from '@mui/icons-material/TimelineOutlined';
import { alpha } from '@mui/material/styles';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress, List, ListItemButton, ListItemIcon, ListItemText, MenuItem, Paper, Skeleton, Snackbar, Stack, Tab, Tabs, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { API_BASE_URL } from '../../api/client';
import { batchForm, downloadMonthly, monthlyError, wearMonthlyApi } from './wearMonthlyApi';
import { lineColor, monthlyLabel, numberText, wearDisplayTrack, type MonthlyBatch, type MonthlyCatalog, type MonthlySnapshot } from './wearMonthlyTypes';
import WireJobStatus from './WireJobStatus';
import WearBatchDiagnostics from './WearBatchDiagnostics';
import { invalidateWireJob } from '../../api/wireJobs';
import { useBackendReadiness } from '../../api/backendReadiness';

const BatchCharts = lazy(() => import('./WearMonthlyCharts').then(module => ({ default: module.BatchCharts })));
const MonthlyAnnualCharts = lazy(() => import('./WearMonthlyCharts').then(module => ({ default: module.MonthlyAnnualCharts })));
const MonthlyThresholdCharts = lazy(() => import('./WearMonthlyCharts').then(module => ({ default: module.MonthlyThresholdCharts })));
const WearMonthlyAnalysis = lazy(() => import('./WearMonthlyAnalytics').then(module => ({ default: module.WearMonthlyAnalysis })));
const WearMonthlyDashboard = lazy(() => import('./WearMonthlyAnalytics').then(module => ({ default: module.WearMonthlyDashboard })));
const WearMonthlyDatabase = lazy(() => import('./WearMonthlyDatabase'));


const pages = [
  { id: 'batch', label: '批次計算', icon: CalculateOutlinedIcon },
  { id: 'database', label: '月度資料庫', icon: TableChartOutlinedIcon },
  { id: 'history', label: '歷史磨耗', icon: TimelineOutlinedIcon },
] as const;
type MonthlyPage = typeof pages[number]['id'];

function WearLineTabs({ lines, value, includeAll, label, onChange }: {
  lines: string[]; value: string; includeAll?: boolean; label: string; onChange: (value: string) => void;
}) {
  return <Tabs aria-label={label} value={value || false} onChange={(_, next) => onChange(next)}
    variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider' }}>
    {includeAll && <Tab value="all" label="全線" />}
    {lines.map(line => <Tab key={line} value={line} label={line} sx={{
      minWidth: 70,
      '&.Mui-selected': { color: 'text.primary', boxShadow: `inset 0 -3px ${lineColor(line)}` },
    }} iconPosition="start"
      icon={<Box component="span" aria-hidden="true" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: lineColor(line) }} />} />)}
  </Tabs>;
}

function ResultsSkeleton({ label }: { label: string }) {
  return <Stack role="status" aria-label={label} spacing={1}>
    <Skeleton animation={false} width="32%" />
    <Skeleton animation={false} variant="rounded" height={180} />
  </Stack>;
}

let persistentWorkbench: {
  page: MonthlyPage; line: string; date: string; files: File[]; batch: MonthlyBatch | null;
  saved: boolean; batchTabs: { id: number; label: string; line: string; date: string; files: File[]; batch: MonthlyBatch | null; saved: boolean }[];
  activeBatchTab: number; snapshot: MonthlySnapshot | null; selected: string;
  jobOwner: string;
} | null = null;

export function resetWearWorkbenchMemory() {
  persistentWorkbench = null;
}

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

export default function WearMonthlyWorkbench() {
  const backendReadiness = useBackendReadiness();
  const apiReady = backendReadiness === 'ready' || backendReadiness === 'unknown';
  const [page, setPage] = useState<MonthlyPage>(() => persistentWorkbench?.page ?? 'batch');
  const [catalog, setCatalog] = useState<MonthlyCatalog | null>(null); const [catalogError, setCatalogError] = useState('');
  const [line, setLine] = useState(() => persistentWorkbench?.line ?? ''); const [date, setDate] = useState(() => persistentWorkbench?.date ?? '');
  const [files, setFiles] = useState<File[]>(() => persistentWorkbench?.files ?? []); const [batch, setBatch] = useState<MonthlyBatch | null>(() => persistentWorkbench?.batch ?? null);
  const [batchTabs, setBatchTabs] = useState<{ id: number; label: string; line: string; date: string; files: File[]; batch: MonthlyBatch | null; saved: boolean }[]>(() => persistentWorkbench?.batchTabs ?? [{ id: 1, label: '批次 1', line: '', date: '', files: [], batch: null, saved: false }]);
  const [activeBatchTab, setActiveBatchTab] = useState(() => persistentWorkbench?.activeBatchTab ?? 1);
  const [saved, setSaved] = useState(() => persistentWorkbench?.saved ?? false);
  const [batchOperation, setBatchOperation] = useState<'preview' | 'save' | null>(null);
  const [jobOwner] = useState(() => persistentWorkbench?.jobOwner ?? `wear-monthly-${crypto.randomUUID()}`);
  const batchBusy = batchOperation !== null;
  const [batchError, setBatchError] = useState(''); const [saveConfirm, setSaveConfirm] = useState(false);
  const [snapshot, setSnapshot] = useState<MonthlySnapshot | null>(() => persistentWorkbench?.snapshot ?? null); const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(''); const [selected, setSelected] = useState(() => persistentWorkbench?.selected ?? '');
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [historyPanel, setHistoryPanel] = useState<'analysis' | 'annual' | 'thresholds' | null>('analysis');
  const [historyLine, setHistoryLine] = useState('all');
  const [forecastYears, setForecastYears] = useState(50);
  const [databaseLine, setDatabaseLine] = useState('');
  const [matrixReload, setMatrixReload] = useState(0);
  const annualNeeded = page === 'history' && historyPanel === 'annual';
  const [annualLoaded, setAnnualLoaded] = useState(false);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [exporting, setExporting] = useState(false); const [exportMessage, setExportMessage] = useState('');
  const exportController = useRef<AbortController | null>(null);
  const snapshotController = useRef<AbortController | null>(null);
  const catalogController = useRef<AbortController | null>(null);
  const reportInput = useRef<HTMLInputElement>(null);
  const lines = catalog?.lines.map(r => r.line) ?? [];
  const ready = catalog?.lines.find(r => r.line === line);
  const usesSnapshot = (page === 'batch' && dashboardOpen) || (page === 'history' && historyPanel !== null);
  const batchDate = batch?.cycle_date || date;
  const batchMonth = batch?.cycle_month || batchDate.slice(0, 7);
  const dateSource = (batch?.cycle_date_source === 'manual' || (!batch?.cycle_date_source && date)) ? '手動指定' : '批次最新量測';
  const availableLines = [...new Set([...lines, ...(snapshot?.analyses ?? []).map(row => row.line_group)])].filter(line => line !== 'SIL');
  const databaseSelection = availableLines.includes(databaseLine) ? databaseLine : 'all';
  const activeHistoryLine = historyLine === 'all' || availableLines.includes(historyLine) ? historyLine : 'all';
  const historyAnalyses = useMemo(() => {
    const analyses = snapshot?.analyses ?? [];
    return activeHistoryLine === 'all' ? analyses : analyses.filter(row => row.line_group === activeHistoryLine);
  }, [snapshot, activeHistoryLine]);
  const loadCatalog = async () => {
    catalogController.current?.abort();
    const controller = new AbortController();
    catalogController.current = controller;
    setCatalogError('');
    try {
      const c = await wearMonthlyApi.catalog(controller.signal);
      if (!controller.signal.aborted) {
        setCatalog(c);
        setLine(old => old || c.lines.find(r => r.ready)?.line || c.lines[0]?.line || '');
      }
    } catch (e) { if (!controller.signal.aborted) setCatalogError(monthlyError(e)); }
  };
  const refresh = async () => {
    snapshotController.current?.abort(); const controller = new AbortController(); snapshotController.current = controller;
    setLoading(true); setLoadError('');
    try {
      const result = await (annualNeeded ? wearMonthlyApi.annual(controller.signal) : wearMonthlyApi.snapshot(controller.signal));
      if (!controller.signal.aborted) setAnnualLoaded(annualNeeded);
      if (!controller.signal.aborted) setSnapshot({ ...result, analyses: result.analyses ?? [], annual: result.annual ?? [], monthly_points: result.monthly_points ?? [], records: result.records ?? [], roster: result.roster ?? [] });
    } catch (e) { if (!controller.signal.aborted) { setLoadError(monthlyError(e)); setSnapshot(null); } }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  useEffect(() => {
    if (apiReady) void loadCatalog();
  }, [apiReady]);
  useEffect(() => () => { invalidateWireJob(jobOwner); catalogController.current?.abort(); snapshotController.current?.abort(); exportController.current?.abort(); }, [jobOwner]);
  useEffect(() => { setBatchTabs(old => old.map(item => item.id === activeBatchTab && (item.line !== line || item.date !== date) ? { ...item, line, date } : item)); }, [activeBatchTab, line, date]);
  useEffect(() => { persistentWorkbench = { page, line, date, files, batch, saved, batchTabs, activeBatchTab, snapshot, selected, jobOwner }; }, [page, line, date, files, batch, saved, batchTabs, activeBatchTab, snapshot, selected, jobOwner]);
  useEffect(() => { if (usesSnapshot && apiReady && (!snapshot || (annualNeeded && !annualLoaded)) && !loading && !loadError) void refresh(); }, [usesSnapshot, apiReady, snapshot, loading, loadError, annualNeeded, annualLoaded]);
  useEffect(() => {
    if (!batchTabs.some(tab => tab.batch && !tab.saved) && batchOperation !== 'save') return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler); return () => window.removeEventListener('beforeunload', handler);
  }, [batchTabs, batchOperation]);
  const invalidate = () => {
    if (batch?.preview_job_id) void wearMonthlyApi.releasePreview(batch.preview_job_id, jobOwner).catch(() => {});
    setBatch(null); setSaved(false); setBatchError(''); setExportMessage('');
    setBatchTabs(old => old.map(item => item.id === activeBatchTab ? { ...item, batch: null, saved: false } : item));
  };
  const syncActiveBatch = (nextFiles: File[], nextBatch: MonthlyBatch | null, nextSaved: boolean) => setBatchTabs(old => old.map(item => item.id === activeBatchTab ? { ...item, line, date, files: nextFiles, batch: nextBatch, saved: nextSaved } : item));
  const updateFiles = (nextFiles: File[]) => {
    invalidate();
    setFiles(nextFiles);
    syncActiveBatch(nextFiles, null, false);
  };
  const addBatchTab = () => {
    const id = Math.max(0, ...batchTabs.map(item => item.id)) + 1;
    setBatchTabs(old => [...old, { id, label: `批次 ${id}`, line, date: '', files: [], batch: null, saved: false }]);
    setActiveBatchTab(id); setFiles([]); setDate(''); setBatch(null); setSaved(false); setBatchError('');
  };
  const selectBatchTab = (id: number) => {
    const tab = batchTabs.find(item => item.id === id); if (!tab) return;
    setActiveBatchTab(id); setFiles(tab.files); setBatch(tab.batch); setSaved(tab.saved); setLine(tab.line); setDate(tab.date); setBatchError('');
  };
  const preview = async () => {
    invalidate();
    setBatchOperation('preview');
    try { const result = await wearMonthlyApi.preview(batchForm(files, line, date), jobOwner); setBatch(result); syncActiveBatch(files, result, false); }
    catch (e) { setBatchError(monthlyError(e)); }
    finally { setBatchOperation(null); }
  };
  const save = async () => {
    if (!batch || batchBusy) return; setSaveConfirm(false); setBatchOperation('save'); setBatchError('');
    try { await wearMonthlyApi.save(batchForm(batch.preview_job_id ? [] : files, line, date, batch, true), jobOwner, batch.preview_job_id); setSaved(true); syncActiveBatch(files, batch, true); setSnapshot(null); }
    catch (e) { setBatchError(monthlyError(e)); } finally { setBatchOperation(null); }
  };
  const exportFile = async (kind: 'database' | 'matrix' | 'analysis' | 'batch', exportLine?: string, from?: string, to?: string) => {
    if (exporting) return; setExportSuccess(false); const controller = new AbortController(); exportController.current = controller;
    setExporting(true); setExportMessage('正在產生 Excel，可繼續使用其他頁面。');
    try {
      const result = kind === 'batch' ? await wearMonthlyApi.exportBatch(batchForm(batch?.preview_job_id ? [] : files, line, date, batch ?? undefined), controller.signal, batch?.preview_job_id, jobOwner) : await wearMonthlyApi.export({ kind, line_group: exportLine, from_month: from, to_month: to }, controller.signal);
      if (!controller.signal.aborted) { downloadMonthly(result.blob, `Wear_${kind}_${exportLine || (kind === 'batch' ? line : 'all')}_r${result.revision}.xlsx`); setExportMessage(''); setExportSuccess(true); }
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
  const openAnalysis = (id: string) => {
    setSelected(id);
    setHistoryLine(snapshot?.analyses.find(row => row.series_id === id)?.line_group ?? 'all');
    setHistoryPanel('analysis');
    setPage('history');
  };
  const snapshotStatus = <>
    {loading && <ResultsSkeleton label="載入月度資料" />}
    {loadError && <Alert severity="error" action={<Button variant="outlined" color="inherit" onClick={() => void refresh()}>重試</Button>}>{loadError}</Alert>}
    {snapshot?.warnings?.map((warning, i) => <Alert key={i} severity="warning">{warning.line_group}：{warning.message}</Alert>)}
  </>;
  return <Box sx={{ display: 'flex', gap: 2, minHeight: 620, alignItems: 'flex-start', flexDirection: { xs: 'column', md: 'row' } }}>
    <Paper component="nav" aria-label="Wear Calculator 功能" variant="outlined" sx={{ width: { xs: '100%', md: 165 }, flexShrink: 0, position: { md: 'sticky' }, top: 12 }}>
      <Typography fontWeight={700} sx={{ p: 2 }}>Wear Calculator</Typography><Divider />
      <List disablePadding sx={{ p: 1, gap: 0.75, display: 'flex', flexDirection: { xs: 'row', md: 'column' }, overflowX: 'auto' }}>
        {pages.map(({ id, label, icon: Icon }) => <ListItemButton key={id} selected={page === id}
          aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}
          sx={theme => ({
            minHeight: 40, flexShrink: 0, px: 1.25, py: 0.5,
            borderRadius: '6px', border: 1, borderColor: 'divider',
            '&.Mui-selected': { color: 'primary.dark', borderColor: 'primary.main', bgcolor: alpha(theme.palette.primary.main, 0.1) },
            '&.Mui-selected:hover': { bgcolor: alpha(theme.palette.primary.main, 0.16) },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -3 },
          })}>
          <ListItemIcon sx={{ minWidth: 28, color: 'inherit' }}><Icon fontSize="small" /></ListItemIcon>
          <ListItemText primary={label} primaryTypographyProps={{ fontSize: 14, fontWeight: page === id ? 700 : 500, whiteSpace: 'nowrap' }} />
        </ListItemButton>)}
      </List>
    </Paper>
    <Stack component="section" aria-label="Wear Calculator 工作區" spacing={2}
      sx={{
        minWidth: 0, flex: 1, width: '100%',
        '& .MuiButton-root.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
      }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
        <Typography component="h1" variant="h5" fontWeight={700}>{pages.find(p => p.id === page)?.label}</Typography>
        {page !== 'batch' && <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => { if (page === "database") setMatrixReload(n => n + 1); else void refresh(); }} disabled={loading || !apiReady}>重新載入</Button>
          {page === 'history' && <Button startIcon={<FileDownloadOutlinedIcon />} variant="outlined" disabled={exporting || !apiReady} onClick={() => void exportFile('analysis')}>匯出分析 Excel</Button>}
        </Stack>}
      </Stack>
      {page === 'batch' && <Stack direction="row" alignItems="center" gap={1} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs value={activeBatchTab} onChange={(_, value) => selectBatchTab(value)} variant="scrollable" scrollButtons="auto" aria-label="計算批次" sx={{ flex: 1, minWidth: 0 }}>
          {batchTabs.map(item => <Tab key={item.id} id={`wear-batch-tab-${item.id}`} aria-controls={item.id === activeBatchTab ? 'wear-batch-panel' : undefined} value={item.id} disabled={batchBusy} label={[item.label, item.line, item.saved ? '已保存' : item.batch ? '已預覽' : ''].filter(Boolean).join(' · ')} />)}
        </Tabs>
        <Button variant="outlined" startIcon={<AddIcon />} onClick={addBatchTab} disabled={batchBusy} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>新增批次</Button>
      </Stack>}
      {!catalog && !catalogError && backendReadiness !== 'offline' && <><LinearProgress /><Typography variant="body2">{backendReadiness === 'connecting' ? '後端正在啟動，連線後會自動讀取線路 Metadata。' : '正在讀取線路 Metadata，首次載入可能需要較長時間。'}</Typography></>}
      {backendReadiness === 'offline' && !catalog && !catalogError && <Alert severity="warning" action={<Button variant="outlined" color="inherit" onClick={() => void loadCatalog()}>重試連線</Button>}>後端暫時無法連線。確認服務就緒後重試。</Alert>}
      {catalogError && <Alert severity="error" action={<Button variant="outlined" color="inherit" onClick={() => void loadCatalog()}>重試</Button>}>{catalogError}</Alert>}
      {exportMessage && <Alert severity={exportMessage.startsWith('匯出失敗') ? 'error' : 'info'} action={exporting ? <Button variant="outlined" color="inherit" onClick={() => { exportController.current?.abort(); setExportMessage('匯出已取消。'); }}>取消匯出</Button> : <Button variant="outlined" color="inherit" onClick={() => setExportMessage('')}>關閉</Button>}>{exportMessage}</Alert>}
      {batchBusy && <WireJobStatus owner={jobOwner} />}
      {page === 'batch' ? <Stack spacing={2} id="wear-batch-panel" role="tabpanel" aria-labelledby={`wear-batch-tab-${activeBatchTab}`}>
        <Typography variant="body2" color="text.secondary">上傳 Exception Report，先核對計算及缺漏，再保存為月度歷史。</Typography>
        <Stack direction="row" gap={2} flexWrap="wrap" alignItems="flex-start">
          <TextField select id="wear-batch-line" size="small" label="線路" value={line} disabled={!catalog || batchBusy} onChange={e => { invalidate(); setLine(e.target.value); }} sx={{ minWidth: 140 }}>{catalog ? catalog.lines.map(l => <MenuItem key={l.line} value={l.line}><Box component="span" aria-hidden="true" sx={{ display: 'inline-block', width: 12, height: 12, borderRadius: '50%', bgcolor: lineColor(l.line), mr: 1 }} />{l.line}</MenuItem>) : <MenuItem value="" disabled>載入線路…</MenuItem>}</TextField>
          <TextField id="wear-batch-date" size="small" type="date" label="批次歸屬日期" helperText="留空時採用這批報表中最新的量測日期。" InputLabelProps={{ shrink: true }} value={date} disabled={batchBusy} onChange={e => { invalidate(); setDate(e.target.value); }} />
        </Stack>
        {ready && !ready.ready && <Alert severity="warning">{ready.message || 'Metadata 尚未就緒'}</Alert>}
        <Paper variant="outlined" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!batchBusy && ready?.ready && e.dataTransfer.files.length) updateFiles([...files, ...e.dataTransfer.files]); }} sx={{ p: 2, borderStyle: 'dashed' }}>
          <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
            <Button startIcon={<UploadFileOutlinedIcon />} variant="outlined" disabled={batchBusy || !ready?.ready} onClick={() => reportInput.current?.click()}>選擇 Exception Report</Button>
            <Typography variant="body2" color="text.secondary" role="status">{files.length > 0 ? `已加入 ${files.length} 個報表` : '可拖放一個或多個 .xlsx 報表'}</Typography>
          </Stack>
          <input ref={reportInput} hidden multiple type="file" accept=".xlsx" aria-label="Exception Report 檔案" onChange={e => { if (e.target.files?.length) updateFiles([...files, ...e.target.files]); e.target.value = ''; }} />
        </Paper>
        {files.length > 0 && <Stack component="ul" sx={{ p: 0, listStyle: 'none', maxHeight: 184, overflowY: 'auto' }}>{files.map((f, i) => <Stack component="li" direction="row" key={`${f.name}-${i}`} alignItems="center" gap={1} sx={{ borderBottom: 1, borderColor: 'divider' }}><Typography sx={{ flex: 1, overflowWrap: 'anywhere' }} variant="body2">{f.name} · {(f.size / 1024 / 1024).toFixed(1)} MB</Typography><Button size="small" variant="outlined" color="inherit" startIcon={<CloseOutlinedIcon />} disabled={batchBusy} aria-label={`移除 ${f.name}`} onClick={() => updateFiles(files.filter((_, index) => index !== i))}>移除</Button></Stack>)}</Stack>}
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant={batch ? 'outlined' : 'contained'} startIcon={<CalculateOutlinedIcon />}
            disabled={!files.length || !ready?.ready || batchBusy} onClick={() => void preview()}>
            {batch ? '重新預覽' : '預覽計算'}
          </Button>
          {batch && <>
            {!saved && <Button variant="contained" startIcon={<SaveOutlinedIcon />}
              disabled={batchBusy || batch.can_save === false} onClick={() => setSaveConfirm(true)}>保存本批次</Button>}
            <Button variant="outlined" startIcon={<FileDownloadOutlinedIcon />}
              disabled={exporting || batchBusy} onClick={() => void exportFile('batch')}>匯出本批 Excel</Button>
          </>}
        </Stack>
        {batch && <WearBatchDiagnostics batch={batch} />}

        {batchOperation === 'preview' && <ResultsSkeleton label="載入批次結果" />}
        {batchError && <Alert severity="error">{batchError}</Alert>}{saved && <Alert severity="success">批次已保存至月度資料庫，相關分析會使用更新後版本。</Alert>}
        {batch && <>
          <Stack direction="row" gap={1.5} alignItems="baseline" flexWrap="wrap">
            <Typography component="h2" variant="h6">{batch.records.length} 個張力段</Typography>
            {batchDate && <Typography variant="body2" color="text.secondary">批次歸屬 {batchDate}（{dateSource}） · 月份 {batchMonth}</Typography>}
          </Stack>
          <Accordion disableGutters elevation={0} variant="outlined">
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>觀測範圍與缺漏提示</AccordionSummary>
            <AccordionDetails>
              <Stack spacing={1.5}>
                <Typography variant="body2" color="text.secondary">按各報表實測 Chainage 首末值與 Metadata 張力段推算。缺漏僅作提示。</Typography>
                {batch.observed_ranges?.map(range => <Box key={[range.branch, range.track, range.section].join('|')} component="details">
                  <Typography component="summary" variant="body2" sx={{ cursor: 'pointer', fontWeight: 600 }}>
                    {[...new Set([range.branch, wearDisplayTrack({ ...range, line_group: line }), range.section].filter(Boolean))].join(' / ')} · {numberText(range.from_m, 2)}–{numberText(range.to_m, 2)} m · {range.source_count} 份報表
                  </Typography>
                  {range.sources?.map((source, index) => <Typography key={index} variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {source.filename} · {numberText(source.first_m, 2)} → {numberText(source.last_m, 2)} m
                  </Typography>)}
                  {range.gaps?.map(gap => <Typography key={gap.from_m} variant="body2">
                    檔間缺漏 {numberText(gap.from_m, 2)}–{numberText(gap.to_m, 2)} m{gap.tension_lengths.length > 0 && ` · TL ${gap.tension_lengths.join('、')}`}
                  </Typography>)}
                </Box>)}
                <Diagnostic title="觀測範圍內未歸屬的張力段" value={batch.missing_inside} />
              </Stack>
            </AccordionDetails>
          </Accordion>
          <Suspense fallback={<ResultsSkeleton label="載入批次圖表" />}><BatchCharts key={activeBatchTab} rows={batch.records} /></Suspense>
          <Box component="details">
            <Box component="summary" sx={{ cursor: 'pointer' }}>報表來源</Box>
            <Box component="pre" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '0.75rem' }}>{JSON.stringify(batch.sources, null, 2)}</Box>
          </Box>
        </>}
        <Accordion expanded={dashboardOpen} onChange={(_, expanded) => setDashboardOpen(expanded)} disableGutters elevation={0} variant="outlined">
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>Dashboard</AccordionSummary>
          <AccordionDetails>
            {dashboardOpen && <Stack spacing={2}>
              {snapshotStatus}
              {!loading && snapshot && <Suspense fallback={<ResultsSkeleton label="載入 Dashboard" />}>
                <WearMonthlyDashboard analyses={snapshot.analyses} onSelect={openAnalysis} />
              </Suspense>}
            </Stack>}
          </AccordionDetails>
        </Accordion>
      </Stack> : page === 'history' ? <>
        <WearLineTabs lines={availableLines} value={activeHistoryLine} includeAll label="歷史磨耗線路"
          onChange={value => { setHistoryLine(value); setSelected(''); }} />
        {([{ id: 'analysis', label: '張力段分析' }, { id: 'annual', label: '年度比較' }, { id: 'thresholds', label: '達標年份' }] as const).map(panel =>
          <Accordion key={panel.id} expanded={historyPanel === panel.id}
            onChange={(_, expanded) => setHistoryPanel(expanded ? panel.id : null)} disableGutters elevation={0} variant="outlined">
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>{panel.label}</AccordionSummary>
            <AccordionDetails>
              {historyPanel === panel.id && <Stack spacing={2}>
                {snapshotStatus}
                {!loading && snapshot && <Suspense fallback={<ResultsSkeleton label={`載入${panel.label}`} />}>
                  {panel.id === 'analysis' && <WearMonthlyAnalysis key={activeHistoryLine} line={activeHistoryLine}
                    analyses={historyAnalyses}
                    selected={selected} onSelect={setSelected} forecastYears={forecastYears}
                    onForecastYearsChange={setForecastYears}
                    onReturnToAll={() => { setSelected(''); setHistoryLine('all'); }} />}
                  {panel.id === 'annual' && <MonthlyAnnualCharts rows={snapshot.annual} line={activeHistoryLine} />}
                  {panel.id === 'thresholds' && <MonthlyThresholdCharts key={activeHistoryLine} analyses={historyAnalyses} />}
                </Suspense>}
              </Stack>}
            </AccordionDetails>
          </Accordion>
        )}
      </> : <>
        <WearLineTabs lines={availableLines} value={databaseSelection} includeAll label="月度資料庫線路" onChange={setDatabaseLine} />
        {databaseSelection && <Suspense fallback={<ResultsSkeleton label="載入月度資料庫" />}>
          <WearMonthlyDatabase key={databaseSelection + matrixReload} line={databaseSelection} onChanged={() => { setSnapshot(null); setAnnualLoaded(false); }} exporting={exporting} onExport={() => void exportFile('matrix')} />
        </Suspense>}
      </>}
    </Stack>
    <Dialog open={saveConfirm} onClose={() => setSaveConfirm(false)} fullWidth maxWidth="md"><DialogTitle>確認保存本批次</DialogTitle><DialogContent><Typography>{line} · {batch?.records.length ?? 0} 個張力段</Typography>
      <Typography>批次歸屬日期 {batchDate}（{dateSource}） · 歸屬月份 {batchMonth}</Typography>
      <Typography sx={{ my: 1 }}>本批全部量測歸入上述月份。同一換線週期內，同月採最低批次平均。</Typography>
      {!!batch?.reactivation_needed?.length && <Alert severity="warning" sx={{ mb: 2 }}>本批將恢復 {batch.reactivation_needed.length} 個已刪月份；確認保存即重新啟用這些月值。</Alert>}
      {batch?.save_impact && <TableContainer sx={{ maxHeight: 350 }}><Table size="small" stickyHeader aria-label="保存後月值預覽"><TableHead><TableRow>{['張力段', '月份', '目前月值 mm', '保存後月值 mm', '換線起點'].map(t => <TableCell key={t}>{t}</TableCell>)}</TableRow></TableHead><TableBody>{batch.save_impact.map(r => <TableRow key={`${r.series_id}-${r.month}`}><TableCell>{monthlyLabel(r)}</TableCell><TableCell>{r.month}</TableCell><TableCell>{r.current_value == null ? '未保存' : numberText(r.current_value)}</TableCell><TableCell>{numberText(r.new_value)}</TableCell><TableCell>{r.replacement_date ?? '未辨識'}</TableCell></TableRow>)}</TableBody></Table></TableContainer>}
    </DialogContent><DialogActions><Button variant="outlined" color="inherit" onClick={() => setSaveConfirm(false)}>返回核對</Button><Button variant="contained" startIcon={<SaveOutlinedIcon />} onClick={() => void save()}>確認保存</Button></DialogActions></Dialog>
    <Snackbar open={exportSuccess} autoHideDuration={4500} onClose={(_, reason) => { if (reason !== 'clickaway') setExportSuccess(false); }}>
      <Alert severity="success" onClose={() => setExportSuccess(false)}>Excel 已產生並開始下載。</Alert>
    </Snackbar>
  </Box>;
}

