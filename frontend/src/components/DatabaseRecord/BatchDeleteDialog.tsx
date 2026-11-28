import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, TextField,
} from '@mui/material';
import apiClient from '../../api/client';
import { apiErrorMessage } from '../../api/errorMessage';
import { PARENT_LINES, sectionOptionsForLine } from '../../config/lineCatalog';

interface BatchDeleteDialogProps {
  line: string;
  selectedIds: number[];
  onClose: () => void;
  onDeleted: (count: number) => Promise<void>;
}

const ACTION_OPTIONS = [
  'Pending', 'Keep monitoring', 'Calculation', 'Verify on site',
  'Verify by next 1st line PM cycle', 'No action required (Overshoot)',
  'No action required (Verified within 1 year)', 'No action required (Overlapping area)',
  'Adjustment required', 'Completed',
];

const PATH = '/database/repeated-records/batch-delete';

export default function BatchDeleteDialog({ line, selectedIds, onClose, onDeleted }: BatchDeleteDialogProps) {
  const [selectedOnly, setSelectedOnly] = useState(selectedIds.length > 0);
  const [criteria, setCriteria] = useState({ line, section: '', action: '', level: '', date_from: '', date_to: '' });
  const [preview, setPreview] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const previewDeletion = async () => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const ids = selectedOnly ? selectedIds : (await apiClient.post<{ record_ids: number[] }>(
        PATH + '/preview', criteria,
      )).data.record_ids;
      if (ids.length) setPreview([...ids]);
      else setInfo('No records match this selection.');
    } catch (error) {
      setError(apiErrorMessage(error, 'Could not preview the deletion.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmDeletion = async () => {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.post<{ deleted_count: number }>(PATH, { record_ids: preview });
      await onDeleted(response.data.deleted_count);
    } catch (error) {
      setError(apiErrorMessage(error, 'Could not delete records.'));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="batch-delete-title">
      <DialogTitle id="batch-delete-title">Batch Delete Records</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {info && <Alert severity="info" sx={{ mb: 2 }}>{info}</Alert>}
        {preview ? (
          <Alert severity="warning">
            Permanently delete {preview.length.toLocaleString()} {selectedOnly ? 'selected' : criteria.line} records?
            This action cannot be undone.
          </Alert>
        ) : (
          <>
            <FormControlLabel label={`Selected rows only (${selectedIds.length})`}
              control={<Checkbox checked={selectedOnly} disabled={busy || !selectedIds.length}
                onChange={event => {
                  setSelectedOnly(event.target.checked);
                  setError('');
                  setInfo('');
                }} />}
            />
            {!selectedOnly && (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mt: 1 }}>
                <TextField id="batch-delete-line" label="Line" select size="small" disabled={busy} value={criteria.line}
                  onChange={event => setCriteria(previous => ({ ...previous, line: event.target.value, section: '' }))}>
                  {PARENT_LINES.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
                </TextField>
                <TextField id="batch-delete-section" label="Section" select size="small" disabled={busy} value={criteria.section}
                  InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
                  onChange={event => setCriteria(previous => ({ ...previous, section: event.target.value }))}>
                  <MenuItem value="">All sections</MenuItem>
                  {sectionOptionsForLine(criteria.line).map(option => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
                </TextField>
                <TextField id="batch-delete-action" label="Action" select size="small" disabled={busy} value={criteria.action}
                  InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
                  onChange={event => setCriteria(previous => ({ ...previous, action: event.target.value }))}>
                  <MenuItem value="">All actions</MenuItem>
                  {ACTION_OPTIONS.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
                </TextField>
                <TextField id="batch-delete-level" label="Level" select size="small" disabled={busy} value={criteria.level}
                  InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
                  onChange={event => setCriteria(previous => ({ ...previous, level: event.target.value }))}>
                  <MenuItem value="">All levels</MenuItem>
                  {['L1', 'L2', 'L3'].map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
                </TextField>
                <TextField id="batch-delete-from" label="Saved from" type="date" size="small" disabled={busy}
                  InputLabelProps={{ shrink: true }} value={criteria.date_from}
                  onChange={event => setCriteria(previous => ({ ...previous, date_from: event.target.value }))}
                />
                <TextField id="batch-delete-to" label="Saved to" type="date" size="small" disabled={busy}
                  InputLabelProps={{ shrink: true }} value={criteria.date_to}
                  onChange={event => setCriteria(previous => ({ ...previous, date_to: event.target.value }))}
                />
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        {preview ? (
          <>
            <Button disabled={busy} onClick={() => setPreview(null)}>Back</Button>
            <Button disabled={busy} onClick={confirmDeletion} color="error" variant="contained">
              {busy ? 'Deleting…' : `Confirm Delete ${preview.length.toLocaleString()} Records`}
            </Button>
          </>
        ) : (
          <Button disabled={busy || (!selectedOnly && !criteria.line)} onClick={previewDeletion} variant="contained">
            {busy ? 'Preparing…' : 'Preview deletion'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
