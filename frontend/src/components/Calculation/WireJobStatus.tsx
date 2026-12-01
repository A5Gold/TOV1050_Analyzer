import React from 'react';
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { cancelWireJob, retryWireJob, subscribeWireJobs, wireJobSnapshot } from '../../api/wireJobs';
const labels: Record<string, string> = { queued: '等候處理', identifying_reports: '核對報表身分與量測日期', parsing_reports: '讀取及核對報表', resolving_tension_lengths: '對應張力段', writing_report: '產生 Excel', reading: '讀取報表', validating: '核對來源', saving: '重新核對及保存', exporting: '產生 Excel', finalizing: '完成處理', aggregating: '計算張力段平均' };
export default function WireJobStatus({ owner }: { owner: string }) {
  const state = React.useSyncExternalStore(subscribeWireJobs, () => wireJobSnapshot(owner));
  if (!state) return null;
  const { job } = state;
  const stage = job?.stage ?? 'queued';
  const total = job?.total;
  const processed = job?.processed;
  return <Stack spacing={1} sx={{ my: 2 }} aria-live="polite">
    <Typography variant="body2">{state.submitting ? '正在提交工作…' : job?.status === 'cancelling' ? '正在等待安全取消…' : labels[stage] ?? stage}{job ? ` · 已用 ${Math.floor(job.elapsed_seconds)} 秒` : ''}</Typography>
    {!state.paused && <LinearProgress aria-label="Wire 工作處理中" />}
    {typeof total === 'number' && total > 0 && typeof processed === 'number' && <Typography variant="caption">本階段：{processed}／{total} {job?.unit ?? ''}</Typography>}
    {state.error && <Alert severity="warning">{state.error}</Alert>}
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {state.paused && <Button onClick={() => retryWireJob(owner)}>重試查詢</Button>}
      {job && ['queued', 'running', 'cancelling'].includes(job.status) && <Button color="warning" disabled={job.status === 'cancelling'} onClick={() => void cancelWireJob(owner)}>取消工作</Button>}
    </Box>
  </Stack>;
}
