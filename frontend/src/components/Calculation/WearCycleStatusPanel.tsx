import React from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import type { WearCyclePreview } from '../../types/api';

interface Props { preview: WearCyclePreview; onAcceptConflict: (id: string) => void; onSave: () => void; isSaving?: boolean }
export default function WearCycleStatusPanel({ preview, onAcceptConflict, onSave, isSaving = false }: Props) {
  const hardBlockingReasons = preview.blockingReasons.filter(reason => reason !== 'segment_missing');
  const uploaded = preview.segments.filter(segment => segment.isPresent || segment.sourceFileNames.length > 0 || Boolean(segment.uploadedRanges?.length));
  const missing = [...new Set(uploaded.flatMap(segment => segment.missingTensionLengths ?? segment.diagnosticGaps.filter(gap => gap !== 'metadata_denominator_empty')))];

  return <Stack spacing={2}>
    <Box><Typography variant="subtitle2">上傳範圍的張力段覆蓋</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>僅檢查本次上傳里程範圍；未上傳的任務或方向不列為缺漏。</Typography><Stack spacing={1} sx={{ mt: 1 }}>{uploaded.map(segment => <Box key={segment.segmentName}>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{segment.sourceFileNames.join('、')}</Typography>
      <Typography variant="body2" color="text.secondary">{segment.uploadedRanges?.map(range => `${range.fromM.toLocaleString()}–${range.toM.toLocaleString()} m`).join('、') || '來源里程範圍'}；{segment.expectedTensionLengths?.length ? `已取得 ${segment.detectedTensionLengths?.length ?? 0}／${segment.expectedTensionLengths.length} 個 TL` : '無可比較的預期 TL'}</Typography>
    </Box>)}</Stack></Box>
    {preview.conflicts.map(conflict => <Alert key={conflict.conflictId} severity="warning" action={!conflict.isAccepted && <Button size="small" color="warning" disabled={isSaving} onClick={() => onAcceptConflict(conflict.conflictId)}>Accept Lower Value</Button>}><Typography variant="subtitle2">Data Conflict</Typography><Typography variant="body2">{conflict.sourceValues.map(([file, value]) => `${file}: ${value}`).join(' | ')}. Proposed: {conflict.selectedWearMin}</Typography></Alert>)}
    {!!missing.length && <Alert severity="warning">上傳里程範圍內缺少 TL：{missing.join('、')}。可先保存已取得的有效結果。</Alert>}
    {hardBlockingReasons.length > 0 && <Alert severity="error">{hardBlockingReasons.join('; ')}</Alert>}
    <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="contained" startIcon={<SaveIcon />} disabled={!preview.canSave || isSaving} onClick={onSave}>{isSaving ? 'Saving...' : 'Save Records'}</Button></Box>
  </Stack>;
}
