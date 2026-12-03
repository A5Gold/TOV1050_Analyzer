import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useRef } from 'react';
import { monthlyLabel, type MonthlyBatch } from './wearMonthlyTypes';

type Diagnostic = { filename?: string; code?: string; message?: string; source_row?: number; series_id?: string; tension_length?: string };

export default function WearBatchDiagnostics({ batch }: { batch: MonthlyBatch }) {
  const panel = useRef<HTMLDivElement>(null);
  const diagnostics: Diagnostic[] = Array.isArray(batch.diagnostics) ? batch.diagnostics : [];
  const grouped = new Map<string, Diagnostic[]>();
  for (const item of diagnostics) {
    const label = item.filename || '批次及 Metadata';
    const group = grouped.get(label) ?? [];
    group.push(item);
    grouped.set(label, group);
  }
  const undeclared = new Set(diagnostics.filter(item => item.code === 'unverified_legacy_mode').map(item => item.filename)).size;
  const unmatched = diagnostics.filter(item => item.code === 'legacy_tl_resolution').length;
  const pointOnly = diagnostics.filter(item => item.code === 'point_only_metadata').length;
  const descriptions = [undeclared ? `${undeclared} 份報表缺少 ChartData 統計模式` : '', unmatched ? `${unmatched} 筆量測無法對應張力段` : ''].filter(Boolean);
  const recordsById = new Map(batch.records.map(row => [row.series_id, row]));

  if (batch.can_save !== false && diagnostics.length === 0) return null;
  const showDetails = () => {
    const firstFile = panel.current?.querySelector<HTMLDetailsElement>('details[data-source-file]') ?? panel.current?.querySelector<HTMLDetailsElement>('details');
    if (!firstFile) return;
    firstFile.open = true;
    const summary = firstFile.querySelector('summary');
    summary?.focus();
    summary?.scrollIntoView?.({ block: 'nearest' });
  };

  return <Stack spacing={1.5} ref={panel}>
    {batch.can_save === false && <Alert severity="warning" action={grouped.size > 0 && <Button variant="outlined" color="inherit" onClick={showDetails}>查看來源診斷</Button>}>
      <Typography variant="body2" fontWeight={700}>保存受阻</Typography>
      <Typography variant="body2">{descriptions.length ? descriptions.join('，') + '。' : batch.records.length === 0 ? '這批沒有可保存的張力段。' : '請核對資料診斷後重新預覽。'}</Typography>
    </Alert>}
    {batch.can_save !== false && pointOnly > 0 && <Alert severity="warning"
      action={<Button variant="outlined" color="inherit" onClick={showDetails}>查看來源診斷</Button>}>
      {pointOnly} 個張力段缺少有效起訖里程，已排除。其餘張力段仍可保存。
    </Alert>}
    {grouped.size > 0 && <Box component="section" aria-label="來源診斷" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', p: 2 }}>
      <Typography component="h2" variant="h6" sx={{ mb: 1 }}>來源診斷 · {diagnostics.length} 項</Typography>
      {[...grouped.entries()].map(([label, items]) => <Box component="details" key={label} data-source-file={items.some(item => item.filename) ? '' : undefined} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
        <Box component="summary" sx={{ cursor: 'pointer', overflowWrap: 'anywhere', fontWeight: 600 }}>{label} · {items.length} 項</Box>
        <Box component="ul" sx={{ my: 1, pl: 3, maxHeight: 280, overflow: 'auto' }}>
          {items.map((item, index) => {
            const record = item.series_id ? recordsById.get(item.series_id) : undefined;
            return <Typography component="li" variant="body2" key={index} sx={{ mb: 0.5, overflowWrap: 'anywhere' }}>
              {item.source_row != null && `來源列 ${item.source_row} · `}
              {(record || item.tension_length) && `${record ? monthlyLabel(record) : item.tension_length} · `}
              {item.message || item.code || '請核對資料來源。'}
              {item.code === 'unverified_legacy_mode' && ' 請從可確認的原始量測，以 Chainage Median 重新匯出。'}
              {item.code === 'legacy_tl_resolution' && ' 請核對此列的 Chainage、方向及路段 Metadata。'}
              {item.code === 'point_only_metadata' && ' 此張力段的 Metadata 只有單一里程點，已從本批計算排除。請核對起訖里程。'}
            </Typography>;
          })}
        </Box>
      </Box>)}
    </Box>}
  </Stack>;
}
