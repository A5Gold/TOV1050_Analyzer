import { Box, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { BackgroundJob } from '../types/api';

export type TaskStage = 'queued' | 'reading' | 'cleaning' | 'metadata_mapping' | 'detecting' | 'preparing_chart' | 'exporting' | 'finalizing' | 'uploading_report' | 'reading_report';

const STAGE_LABELS: Record<TaskStage, string> = {
  queued: 'Queued',
  reading: 'Reading source data',
  cleaning: 'Cleaning measurements',
  metadata_mapping: 'Mapping metadata',
  detecting: 'Detecting exceptions',
  preparing_chart: 'Preparing chart',
  exporting: 'Writing workbook',
  finalizing: 'Finalizing workbook',
  uploading_report: '上傳 Excel 報表',
  reading_report: '讀取 Excel 報表',
};

interface TaskLoadingStateProps {
  stage: TaskStage;
  exportMode?: boolean;
  progress?: BackgroundJob | null;
  reportReview?: boolean;
  upload?: { processed: number; total?: number };
}

const TaskLoadingState = ({ stage, exportMode = false, progress, reportReview = false, upload }: TaskLoadingStateProps) => {
  const currentStage = progress?.stage || stage;
  const label = reportReview && currentStage === 'preparing_chart' ? '準備圖表'
    : reportReview && currentStage === 'queued' ? '等待讀取報表'
    : reportReview && currentStage === 'ready' ? '載入報表結果'
    : currentStage.startsWith('exporting_') ? `Writing ${currentStage.slice(10)}`
    : currentStage === 'aggregating_chainage' ? 'Calculating chainage means'
    : STAGE_LABELS[currentStage as TaskStage] || currentStage;
  const total = progress?.total ?? upload?.total;
  const processed = progress?.processed ?? upload?.processed;
  const percent = typeof total === 'number' && total > 0 && typeof processed === 'number'
    ? Math.max(0, Math.min(100, processed / total * 100)) : null;
  const unit = upload ? 'bytes' : progress?.unit || '';
  const elapsed = Math.floor(progress?.elapsed_seconds || 0);
  return (
  <Paper elevation={0} variant="outlined" sx={{ p: 2, width: '100%', maxWidth: 680 }} aria-live="polite">
    <Stack spacing={1.25}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2 }}>
        <Typography variant="subtitle2">{reportReview ? '正在開啟 Excel 例外報表' : exportMode ? 'Preparing export' : 'Analysis in progress'}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Box>
      <LinearProgress aria-label={label} variant={percent === null ? 'indeterminate' : 'determinate'} value={percent ?? undefined} />
      {(progress || upload) && <Typography variant="body2">
        {progress?.status === 'cancelling' ? '正在取消，等待安全停止點 · ' : ''}
        {percent !== null ? `${processed!.toLocaleString()} / ${total!.toLocaleString()} ${unit}（本階段 ${percent.toFixed(1)}%）`
          : processed ? `已處理 ${processed.toLocaleString()} ${unit}` : '處理中'}
        {progress && ` · 已用 ${Math.floor(elapsed / 60).toString().padStart(2, '0')}:${(elapsed % 60).toString().padStart(2, '0')}`}
      </Typography>}
      <Typography variant="caption" color="text.secondary">
        {reportReview ? '報表讀取與圖表準備完成後，結果會顯示在此分頁。'
          : exportMode ? '工作完成後才開始下載；寫入列數完成後仍需封存 Excel。' : '例外偵測使用完整資料；圖表可顯示同里程平均值及原始極值。'}
      </Typography>
    </Stack>
  </Paper>
  );
};

export default TaskLoadingState;
