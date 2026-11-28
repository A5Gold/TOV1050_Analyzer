import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Stack, TextField,
} from '@mui/material';
import ViewColumnIcon from '@mui/icons-material/ViewColumn';
import { GridColDef, GridColumnVisibilityModel, useGridApiRef } from '@mui/x-data-grid';

const AUTOSIZE_OPTIONS = { includeHeaders: true, includeOutliers: true };

export function useTableColumns(
  columns: GridColDef[],
  visibility: GridColumnVisibilityModel | undefined,
  rows: readonly unknown[],
  loading = false,
  freezeThrough = '',
  onFreezeThroughChange?: (field: string) => void,
  onVisibilityChange?: (model: GridColumnVisibilityModel) => void,
) {
  const apiRef = useGridApiRef();
  const freezeId = useId();
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [viewportWidth, setViewportWidth] = useState(0);
  const [draftVisibility, setDraftVisibility] = useState<GridColumnVisibilityModel | null>(null);
  const visible = useMemo(() => columns.filter(column => visibility?.[column.field] !== false), [columns, visibility]);
  const visibleFields = visible.map(column => column.field).join(',');
  const end = visible.findIndex(column => column.field === freezeThrough);
  const freezing = end >= 0;
  const hasRows = rows.length > 0;
  const freezingRef = useRef(freezing);
  freezingRef.current = freezing;

  const syncWidths = useCallback(() => {
    const actual = apiRef.current?.getVisibleColumns?.();
    if (!actual) return;
    const next = Object.fromEntries(actual.map(column => [column.field, column.computedWidth]));
    setWidths(previous => (
      Object.keys(previous).length === actual.length &&
      actual.every(column => previous[column.field] === column.computedWidth)
    ) ? previous : next);
  }, [apiRef]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api?.subscribeEvent) return;
    syncWidths();
    return api.subscribeEvent('columnsChange', syncWidths);
  }, [apiRef, hasRows, loading, syncWidths]);

  useEffect(() => {
    const api = apiRef.current;
    if (!hasRows || loading || !api?.autosizeColumns) return;
    const frame = requestAnimationFrame(() => {
      void api.autosizeColumns({ ...AUTOSIZE_OPTIONS, disableColumnVirtualization: !freezingRef.current })
        .catch(() => {})
        .finally(() => {
          syncWidths();
          apiRef.current?.unstable_setColumnVirtualization?.(!freezingRef.current);
        });
    });
    return () => cancelAnimationFrame(frame);
  }, [apiRef, columns, rows, hasRows, loading, visibleFields, syncWidths]);

  useEffect(() => {
    const api = apiRef.current;
    if (!hasRows || !api?.unstable_setColumnVirtualization) return;
    api.unstable_setColumnVirtualization(!freezing);
    return () => api.unstable_setColumnVirtualization(true);
  }, [apiRef, freezing, hasRows, loading]);

  const onColumnWidthChange = useCallback(() => {
    syncWidths();
    if (freezingRef.current) {
      queueMicrotask(() => {
        if (freezingRef.current) apiRef.current?.unstable_setColumnVirtualization?.(false);
      });
    }
  }, [apiRef, syncWidths]);
  const onResize = useCallback(({ width }: { width: number }) => {
    setViewportWidth(width);
    syncWidths();
  }, [syncWidths]);

  let left = 0;
  const frozenStyles: Record<string, object> = {};
  const freezeOptions = visible.map((column, index) => {
    const width = widths[column.field] ?? column.width ?? 100;
    const fits = !viewportWidth || left + width <= viewportWidth - 120;
    if (fits && index <= end) {
      const selector = `[data-field="${column.field.replace(/[\\"]/g, '\\$&')}"]`;
      frozenStyles[`& .MuiDataGrid-cell${selector}, & .MuiDataGrid-columnHeader${selector}`] = {
        position: 'sticky',
        left,
        bgcolor: 'background.paper',
        zIndex: 2,
      };
      frozenStyles[`& .MuiDataGrid-columnHeader${selector}`] = { zIndex: 5 };
    }
    left += width;
    return { ...column, fits };
  });
  const visibleEnd = freezeOptions.slice(0, end + 1).reverse().find(column => column.fits && column.headerName);
  const freezeControl = (
    <TextField
      id={freezeId}
      select
      size="small"
      label="Freeze through column"
      value={visibleEnd?.field ?? ''}
      onChange={event => onFreezeThroughChange?.(event.target.value)}
      sx={{ width: 205 }}
    >
      <MenuItem value="">No frozen columns</MenuItem>
      {freezeOptions.filter(column => column.headerName).map(column => (
        <MenuItem key={column.field} value={column.field} disabled={!column.fits}>
          {column.headerName}
        </MenuItem>
      ))}
    </TextField>
  );
  const manageableColumns = columns.filter(column => column.headerName && column.hideable !== false);
  const visibleCount = manageableColumns.filter(column => draftVisibility?.[column.field] !== false).length;
  const visibilityControls = onVisibilityChange && (
    <>
      <Button size="small" variant="outlined" startIcon={<ViewColumnIcon />}
        onClick={() => setDraftVisibility({ ...visibility })}>
        Show/Hide Columns
      </Button>
      <Dialog open={draftVisibility !== null} onClose={() => setDraftVisibility(null)} maxWidth="sm" fullWidth aria-labelledby={freezeId + '-column-dialog'}>
        <DialogTitle id={freezeId + '-column-dialog'}>Show/Hide Columns</DialogTitle>
        <DialogContent dividers>
          <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
            <Button size="small" onClick={() => setDraftVisibility(previous => ({
              ...previous, ...Object.fromEntries(manageableColumns.map(column => [column.field, true])),
            }))}>Show all</Button>
            <Button size="small" onClick={() => setDraftVisibility(previous => ({
              ...previous, ...Object.fromEntries(manageableColumns.map(column => [column.field, false])),
            }))}>Hide all</Button>
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {manageableColumns.map(column => (
              <FormControlLabel key={column.field} label={column.headerName}
                control={<Checkbox size="small" checked={draftVisibility?.[column.field] !== false}
                  onChange={(_, checked) => setDraftVisibility(previous => ({ ...previous, [column.field]: checked }))} />}
              />
            ))}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDraftVisibility(null)}>Cancel</Button>
          <Button variant="contained" disabled={!visibleCount} onClick={() => {
            if (draftVisibility) onVisibilityChange(draftVisibility);
            setDraftVisibility(null);
          }}>OK</Button>
        </DialogActions>
      </Dialog>
    </>
  );
  return {
    apiRef,
    controls: <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">{freezeControl}{visibilityControls}</Stack>,
    frozenStyles,
    onColumnWidthChange,
    onResize,
  };
}
