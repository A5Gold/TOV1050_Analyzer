import React from 'react';
import { Box, Paper, Skeleton, Stack, Typography } from '@mui/material';

/** An idle workspace outline; it never represents an active request. */
export default function AnalysisWorkspaceSkeleton({ comparison = false }: { comparison?: boolean }) {
  return <Stack role="region" spacing={2} aria-label={comparison ? 'Comparison results placeholder' : 'Analysis results placeholder'} aria-busy={false} sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
    <Typography variant="body2" color="text.secondary">{comparison ? '加入報表並執行比較後，結果會顯示於此。' : '設定左側輸入並開始分析後，結果會顯示於此。'}</Typography>
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Skeleton animation={false} width="35%" height={28} />
      <Box aria-hidden="true" sx={{ mt: 2, borderBottom: 1, borderLeft: 1, borderColor: 'divider', p: 2, height: comparison ? 180 : 280 }}>
        {[0, 1, 2].map(index => <Skeleton key={index} animation={false} height={28} sx={{ mb: 3 }} />)}
      </Box>
    </Paper>
    <Paper variant="outlined" sx={{ p: 2 }} aria-hidden="true">{[0, 1, 2, 3].map(index => <Skeleton key={index} animation={false} height={32} />)}</Paper>
  </Stack>;
}
