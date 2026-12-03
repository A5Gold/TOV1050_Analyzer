import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import DeleteOutlineOutlinedIcon from '@mui/icons-material/DeleteOutlineOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import FilterListOutlinedIcon from '@mui/icons-material/FilterListOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { monthlyError, wearMonthlyApi } from './wearMonthlyApi';
import { numberText, wearDisplayTrack, type MonthlyMatrix, type MonthlySync } from './wearMonthlyTypes';

type Cell = { rowId: string; month: string };
type Props = { line: string; onChanged: () => void; onExport: () => void; exporting: boolean };
const PAGE_SIZE = 25;
const frozenColumns = [
  { title: '線路', width: 58 }, { title: 'Track', width: 60 },
  { title: '張力段', width: 76 }, { title: '線型', width: 66 }, { title: '顯示', width: 94 },
];
const monthWidth = 84;
const frozenCell = (index: number, header = false) => {
  const { width } = frozenColumns[index];
  return {
    position: 'sticky', left: frozenColumns.slice(0, index).reduce((sum, column) => sum + column.width, 0),
    boxSizing: 'border-box', width, minWidth: width, maxWidth: width,
    px: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    bgcolor: 'background.paper', zIndex: header ? 4 : 1,
    borderRight: index === frozenColumns.length - 1 ? 1 : 0, borderColor: 'divider',
  } as const;
};
const rowId = (row: MonthlyMatrix['rows'][number]) => row.row_id ?? row.series_id;

export default function WearMonthlyDatabase({ line, onChanged, onExport, exporting }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [matrix, setMatrix] = useState<MonthlyMatrix | null>(null);
  const [reload, setReload] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState('');
  const [wire, setWire] = useState('');
  const [sort, setSort] = useState('tl');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [cells, setCells] = useState<Record<string, Cell>>({});
  const [showHidden, setShowHidden] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [operation, setOperation] = useState<'edit' | 'delete' | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [sync, setSync] = useState<{ file: File; preview: MonthlySync } | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!line) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const load = async () => {
      const result = await wearMonthlyApi.matrix({ line_group: line === 'all' ? undefined : line, complete: true }, controller.signal);
      if (!controller.signal.aborted) {
        setMatrix(result);
        setCells({});
      }
    };
    void load().catch(reason => {
      if (!controller.signal.aborted) {
        setMatrix(null);
        setError(monthlyError(reason));
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [line, reload]);

  const tracks = [...new Set(['UT', 'DT', ...(matrix?.rows ?? []).map(wearDisplayTrack)])].filter(Boolean);
  const months = (matrix?.months ?? []).filter(month => (!from || month >= from) && (!to || month <= to));
  const rows = useMemo(() => (matrix?.rows ?? []).filter(row =>
    (showHidden || !hidden.has(rowId(row))) &&
    (!direction || wearDisplayTrack(row) === direction) &&
    (!wire || (row.wire_type ?? 'unknown') === wire) &&
    row.tension_length.toLowerCase().includes(query.trim().toLowerCase())
  ).sort((a, b) => {
    const first = sort === 'track' ? wearDisplayTrack(a).localeCompare(wearDisplayTrack(b)) :
      sort === 'wire' ? String(a.wire_type).localeCompare(String(b.wire_type)) : 0;
    const tl = a.tension_length.localeCompare(b.tension_length, undefined, { numeric: true });
    return first || (sort === 'reverse' ? -tl : tl);
  }), [matrix, showHidden, hidden, direction, wire, query, sort]);
  const selectableRows = new Map(rows.map(row => [rowId(row), row]));
  const selected = Object.values(cells).filter(cell => selectableRows.has(cell.rowId) && months.includes(cell.month));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
  const update = async () => {
    if (!operation || !matrix || !selected.length) return;
    if (operation === 'edit' && (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 13.2)) {
      setError('厚度須介於 0 至 13.2 mm。'); return;
    }
    setBusy(true); setError('');
    try {
      await wearMonthlyApi.reviseMatrix(selected.flatMap(cell => {
        const row = selectableRows.get(cell.rowId)!;
        const sources = row.source_series_by_month?.[cell.month] ?? [row.series_id];
        return sources.map(series_id => ({
          series_id, month: cell.month, delete: operation === 'delete',
          value: operation === 'edit' ? Number(value) : undefined,
        }));
      }), matrix.revision);
      setMessage(operation === 'delete' ? '選取月值已刪除。' : '選取月值已更新。');
      setCells({}); setOperation(null); setReload(n => n + 1); onChanged();
    } catch (reason) { setError(monthlyError(reason)); } finally { setBusy(false); }
  };

  const previewSync = async (file: File) => {
    setSync(null); setChoices({}); setBusy(true); setError(''); setMessage('');
    try { setSync({ file, preview: await wearMonthlyApi.syncPreview(file) }); }
    catch (reason) { setError(monthlyError(reason)); } finally { setBusy(false); }
  };
  const applySync = async () => {
    if (!sync) return;
    setBusy(true); setError('');
    try {
      await wearMonthlyApi.syncApply(sync.file, sync.preview, choices);
      setSync(null); setCells({}); setMessage('矩陣 Excel 同步完成。'); setReload(n => n + 1); onChanged();
    } catch (reason) { setError(monthlyError(reason)); } finally { setBusy(false); }
  };

  return <Stack spacing={2}>
    <Stack direction="row" gap={2} flexWrap="wrap">
      <Stack role="group" aria-label="矩陣 Excel" direction="row" gap={1} flexWrap="wrap">
        <Button variant="contained" startIcon={<FileDownloadOutlinedIcon />} onClick={onExport} disabled={busy || exporting}>匯出全線矩陣 Excel</Button>
        <Button variant="outlined" startIcon={<UploadFileOutlinedIcon />} disabled={busy} onClick={() => fileInput.current?.click()}>匯入矩陣 Excel</Button>
        <input ref={fileInput} hidden type="file" accept=".xlsx" aria-label="匯入矩陣 Excel" onChange={event => {
          const file = event.target.files?.[0];
          if (file) void previewSync(file);
          event.target.value = '';
        }} />
      </Stack>
      <Stack role="group" aria-label="矩陣檢視" direction="row" gap={1} flexWrap="wrap">
        <Button variant="outlined" startIcon={<FilterListOutlinedIcon />} aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(open => !open)} sx={{ '&[aria-expanded="true"]': { bgcolor: 'action.selected' } }}>篩選與排序</Button>
        <Button variant="outlined" startIcon={<VisibilityOutlinedIcon />} aria-pressed={showHidden}
          onClick={() => setShowHidden(value => !value)} sx={{ '&[aria-pressed="true"]': { bgcolor: 'action.selected' } }}>
          {showHidden ? '收起隱藏列' : '顯示隱藏列'}
        </Button>
      </Stack>
      <Stack role="group" aria-label="所選月值" direction="row" gap={1} flexWrap="wrap">
        <Button variant="outlined" startIcon={<EditOutlinedIcon />} disabled={busy || loading || !selected.length}
          onClick={() => { setValue(''); setOperation('edit'); }}>批次編輯</Button>
        <Button variant="outlined" startIcon={<DeleteOutlineOutlinedIcon />} color="error" disabled={busy || loading || !selected.length}
          onClick={() => setOperation('delete')}>批次刪除</Button>
        <Button variant="outlined" color="inherit" disabled={!Object.keys(cells).length} onClick={() => setCells({})}>清除選取</Button>
      </Stack>
    </Stack>
    {filtersOpen && <Stack direction="row" gap={1} flexWrap="wrap">
      <TextField size="small" label="搜尋張力段" value={query} onChange={e => setQuery(e.target.value)} />
      <TextField select size="small" label="Track" value={direction} onChange={e => setDirection(e.target.value)} sx={{ minWidth: 100 }}>
        <MenuItem value="">全部</MenuItem>
        {tracks.map(track => <MenuItem key={track} value={track}>{track}</MenuItem>)}
      </TextField>
      <TextField select size="small" label="線型" value={wire} onChange={e => setWire(e.target.value)} sx={{ minWidth: 110 }}>
        <MenuItem value="">全部</MenuItem><MenuItem value="OCS">OCS</MenuItem><MenuItem value="ORCR">ORCR</MenuItem><MenuItem value="unknown">待核實</MenuItem>
      </TextField>
      <TextField select size="small" label="排序" value={sort} onChange={e => setSort(e.target.value)} sx={{ minWidth: 140 }}>
        <MenuItem value="tl">張力段升序</MenuItem><MenuItem value="reverse">張力段降序</MenuItem>
        <MenuItem value="track">Track</MenuItem><MenuItem value="wire">線型</MenuItem>
      </TextField>
      <TextField size="small" type="month" label="開始月份" InputLabelProps={{ shrink: true }} value={from} onChange={e => setFrom(e.target.value)} />
      <TextField size="small" type="month" label="結束月份" InputLabelProps={{ shrink: true }} value={to} onChange={e => setTo(e.target.value)} />
    </Stack>}
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
    {message && <Alert severity="success" onClose={() => setMessage('')}>{message}</Alert>}
    {sync && <Stack spacing={1}>
      <Typography>{sync.file.name} · {sync.preview.conflicts.length} 項需人工核對</Typography>
      {!!sync.preview.warnings?.length && <details>
        <summary>{sync.preview.warnings.length} 項 Metadata 提示</summary>
        <ul>{sync.preview.warnings.map((warning, index) =>
          <li key={index}>{warning.line_group} · {warning.message}</li>
        )}</ul>
      </details>}
      {sync.preview.conflicts.map(item => <Stack key={item.key} direction="row" gap={1} alignItems="center">
        <Typography variant="body2">{item.series_id} · {item.month} · {numberText((item.local as { value?: number }).value)} → {numberText((item.incoming as { value?: number }).value)}</Typography>
        <TextField select size="small" label="處理方式" value={choices[item.key] ?? ''} onChange={event => setChoices(prev => ({ ...prev, [item.key]: event.target.value }))} sx={{ minWidth: 125 }}>
          <MenuItem value="local">保留本機</MenuItem><MenuItem value="incoming">採用匯入</MenuItem><MenuItem value="min">採用較低值</MenuItem>
        </TextField>
      </Stack>)}
      <Stack direction="row" gap={1} flexWrap="wrap">
        {sync.preview.conflicts.length > 0 && <Button variant="outlined" disabled={busy} onClick={() => setChoices(Object.fromEntries(sync.preview.conflicts.map(conflict => [conflict.key, 'incoming'])))}>全部採用匯入</Button>}
        <Button variant="contained" onClick={() => void applySync()} disabled={busy || sync.preview.conflicts.some(c => !choices[c.key])}>確認同步</Button>
        <Button variant="outlined" color="inherit" disabled={busy} onClick={() => setSync(null)}>取消</Button>
      </Stack>
    </Stack>}
    {loading && <Skeleton animation={false} variant="rounded" height={220} aria-label="載入月度矩陣" />}
    {matrix && !loading && <>
      <Typography variant="body2" color="text.secondary">選取月值後可批次操作。已選 {selected.length} 格 · 厚度 mm</Typography>
      <TableContainer sx={{ maxHeight: 540 }}><Table size="small" stickyHeader aria-label="月度矩陣"
        sx={{ tableLayout: 'fixed', width: frozenColumns.reduce((sum, column) => sum + column.width, 0) + months.length * monthWidth }}>
        <colgroup>
          {frozenColumns.map(({ title, width }) => <col key={title} style={{ width }} />)}
          {months.map(month => <col key={month} style={{ width: monthWidth }} />)}
        </colgroup>
        <TableHead><TableRow>{frozenColumns.map(({ title }, index) => <TableCell key={title} sx={frozenCell(index, true)}>{title}</TableCell>)}
          {months.map(month => <TableCell key={month} align="right" sx={{ whiteSpace: 'nowrap' }}>{month}</TableCell>)}
        </TableRow></TableHead>
        <TableBody>{rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(row => <TableRow key={rowId(row)}>
          <TableCell sx={frozenCell(0)}>{row.line_group}</TableCell><TableCell sx={frozenCell(1)}>{wearDisplayTrack(row)}</TableCell>
          <TableCell sx={frozenCell(2)} title={row.tension_length}>{row.tension_length}</TableCell><TableCell sx={frozenCell(3)}>{row.wire_type ?? '—'}</TableCell>
          <TableCell sx={frozenCell(4)}><Button size="small" variant="outlined" color="inherit" sx={{ whiteSpace: 'nowrap' }}
            startIcon={hidden.has(rowId(row)) ? <VisibilityOutlinedIcon /> : <VisibilityOffOutlinedIcon />}
            onClick={() => setHidden(previous => {
            const next = new Set(previous);
            if (next.has(rowId(row))) next.delete(rowId(row)); else next.add(rowId(row));
            return next;
          })}>{hidden.has(rowId(row)) ? '顯示' : '隱藏'}</Button></TableCell>
          {months.map(month => {
            const key = rowId(row) + '|' + month;
            const thickness = row.values[month];
            return <TableCell key={month} align="right" padding="none">{thickness == null ? '—' :
              <Button size="small" aria-pressed={Boolean(cells[key])} aria-label={row.tension_length + ' ' + month + ' ' + numberText(thickness)}
                variant={cells[key] ? 'contained' : 'text'} sx={{ fontVariantNumeric: 'tabular-nums' }}
                onClick={() => setCells(previous => {
                  const next = { ...previous };
                  if (next[key]) delete next[key]; else next[key] = { rowId: rowId(row), month };
                  return next;
                })}>{numberText(thickness)}</Button>}</TableCell>;
          })}
        </TableRow>)}</TableBody>
      </Table></TableContainer>
      <TablePagination component="div" count={rows.length} rowsPerPage={PAGE_SIZE} rowsPerPageOptions={[PAGE_SIZE]} page={currentPage} onPageChange={(_, next) => setPage(next)} />
    </>}
    <Dialog open={Boolean(operation)} onClose={() => !busy && setOperation(null)}>
      <DialogTitle>{operation === 'delete' ? '確認批次刪除' : '批次修訂厚度'}</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
        <Typography>{selected.length} 個已選月值</Typography>
        {operation === 'edit' && <TextField autoFocus type="number" label="新剩餘厚度 mm" value={value} onChange={event => setValue(event.target.value)} />}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button variant="outlined" color="inherit" disabled={busy} onClick={() => setOperation(null)}>取消</Button>
        <Button variant="contained" color={operation === 'delete' ? 'error' : 'primary'} disabled={busy} onClick={() => void update()}>確認{operation === 'delete' ? '刪除' : '修訂'}</Button>
      </DialogActions>
    </Dialog>
  </Stack>;
}
