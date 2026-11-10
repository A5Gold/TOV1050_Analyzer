import { MenuItem, TextField } from '@mui/material';
import { PARENT_LINES } from '../../config/lineCatalog';
import { useWearRecordsStore } from '../../store/useWearRecordsStore';
export default function WearAnalyticsFilter() {
  const line = useWearRecordsStore(state => state.analyticsLineGroup ?? 'All');
  const select = useWearRecordsStore(state => state.setAnalyticsLineGroup);
  return <TextField select size="small" label="Line group" value={line} onChange={event => select(event.target.value)} sx={{ minWidth: 160 }}><MenuItem value="All">All</MenuItem>{PARENT_LINES.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField>;
}
