/**
 * Comparison Filter Panel Component
 * ===================================
 * Collapsible client-side filter panel for ComparisonDataGrid.
 * Filters data already in memory (no API calls needed).
 *
 * Filters:
 * - Chainage (FromM to ToM) — partial overlap logic
 * - Exception Type — Select dropdown
 * - Track Type — Select dropdown
 * - Level — Select dropdown
 * - ACTION — Select dropdown
 *
 * Phase 12 Issue 2
 * Version: 1.0
 * Date: 2026-02-10
 */

import React, { useState, useCallback, useMemo, useEffect, useId } from 'react';
import {
  Box,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  TextField,
  Button,
  Stack,
  Typography,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Chip,
  Tooltip,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import FilterListIcon from '@mui/icons-material/FilterList';
import ClearIcon from '@mui/icons-material/Clear';
import { ComparisonRow } from './ComparisonDataGrid';
import { getFieldValue } from '../../utils/fieldNormalizer';

// =============================================================================
// CONSTANTS
// =============================================================================

const SELECT_FIELDS = {
  track: 'Track',
  task_no: 'Task Number',
  exception_type: 'Exception Type',
  track_type: 'Track Type',
  level: 'Level',
  action: 'Action',
} as const;
type SelectField = keyof typeof SELECT_FIELDS;
const SELECT_KEYS = Object.keys(SELECT_FIELDS) as SelectField[];

// =============================================================================
// TYPES
// =============================================================================

interface ComparisonFilterPanelProps {
  data: ComparisonRow[];
  onFilteredDataChange: (filtered: ComparisonRow[]) => void;
}

interface FilterState {
  track: string;
  task_no: string;
  exception_type: string;
  track_type: string;
  level: string;
  action: string;
  chainage_from: string;
  chainage_to: string;
}

const INITIAL_FILTERS: FilterState = {
  track: 'All',
  task_no: 'All',
  exception_type: 'All',
  track_type: 'All',
  level: 'All',
  action: 'All',
  chainage_from: '',
  chainage_to: '',
};

// =============================================================================
// HELPERS
// =============================================================================

function countActiveFilters(filters: FilterState): number {
  return SELECT_KEYS.filter(field => filters[field] !== 'All').length +
    Number(filters.chainage_from !== '' && filters.chainage_to !== '');
}

function selectValue(row: ComparisonRow, field: SelectField) {
  return String(getFieldValue(row, field, '') ?? '').trim();
}

function applyFilters(data: ComparisonRow[], filters: FilterState): ComparisonRow[] {
  const activeFields = SELECT_KEYS.filter(field => filters[field] !== 'All');
  const chainageFrom = parseFloat(filters.chainage_from);
  const chainageTo = parseFloat(filters.chainage_to);
  const filterChainage = Number.isFinite(chainageFrom) && Number.isFinite(chainageTo);
  return data.filter(row => activeFields.every(field => selectValue(row, field) === filters[field]) &&
    (!filterChainage || (row.FromM <= chainageTo && row.ToM >= chainageFrom)));
}

// =============================================================================
// COMPONENT
// =============================================================================

const ComparisonFilterPanel: React.FC<ComparisonFilterPanelProps> = ({
  data,
  onFilteredDataChange,
}) => {
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const filterId = useId();
  const filterOptions = useMemo(() => Object.fromEntries(SELECT_KEYS.map(field => [
    field,
    [...new Set(data.map(row => selectValue(row, field)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  ])) as Record<SelectField, string[]>, [data]);

  // Apply filters whenever data or filters change
  const filteredData = useMemo(() => applyFilters(data, filters), [data, filters]);

  useEffect(() => {
    onFilteredDataChange(filteredData);
  }, [filteredData, onFilteredDataChange]);

  const handleChange = useCallback(
    (key: keyof FilterState, value: string) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const handleClear = useCallback(() => {
    setFilters(INITIAL_FILTERS);
  }, []);

  const activeCount = useMemo(() => countActiveFilters(filters), [filters]);

  const showChainageHint =
    (filters.chainage_from !== '' && filters.chainage_to === '') ||
    (filters.chainage_from === '' && filters.chainage_to !== '');

  return (
    <Accordion defaultExpanded={false} disableGutters elevation={0} sx={{ mb: 1, flexShrink: 0, minWidth: 0 }}>
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        aria-label="Toggle filters panel"
        sx={{
          minHeight: 40,
          px: 1.5,
          '& .MuiAccordionSummary-content': { my: 0.5 },
        }}
      >
        <Stack
          direction="row"
          alignItems="center"
          spacing={1}
          sx={{ width: '100%', minWidth: 0 }}
        >
          <FilterListIcon color="action" fontSize="small" />
          <Typography variant="body2" fontWeight={600}>Filters</Typography>
          {activeCount > 0 && (
            <Chip
              label={`${activeCount} active`}
              size="small"
              color="primary"
              variant="outlined"
              sx={{ height: 20, fontSize: '0.7rem' }}
            />
          )}
          <Box sx={{ flexGrow: 1 }} />
          <Tooltip title="Clear all filters">
            <span>
              <Button
                size="small"
                startIcon={<ClearIcon fontSize="small" />}
                onClick={(e) => { e.stopPropagation(); handleClear(); }}
                disabled={activeCount === 0}
                sx={{ minWidth: 'auto', px: 1 }}
              >
                Clear
              </Button>
            </span>
          </Tooltip>
        </Stack>
      </AccordionSummary>

      <AccordionDetails sx={{ pt: 0, pb: 1.5 }}>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))' }}>
          {SELECT_KEYS.map(field => (
            <FormControl key={field} size="small" fullWidth sx={{ minWidth: 0 }}>
              <InputLabel id={`${filterId}-${field}`}>{SELECT_FIELDS[field]}</InputLabel>
              <Select
                labelId={`${filterId}-${field}`}
                label={SELECT_FIELDS[field]}
                value={filters[field]}
                onChange={event => handleChange(field, event.target.value)}
              >
                {['All', ...new Set([...filterOptions[field], filters[field]].filter(value => value !== 'All'))].map(option => (
                  <MenuItem key={option} value={option}>{option}</MenuItem>
                ))}
              </Select>
            </FormControl>
          ))}

          <Box sx={{ minWidth: 0 }}>
            <TextField
              fullWidth
              size="small"
              label="Chainage From"
              type="number"
              InputLabelProps={{ shrink: true }}
              value={filters.chainage_from}
              onChange={(e) => handleChange('chainage_from', e.target.value)}
              placeholder="e.g. 100000"
            />
          </Box>

          <Box sx={{ minWidth: 0 }}>
            <TextField
              fullWidth
              size="small"
              label="Chainage To"
              type="number"
              InputLabelProps={{ shrink: true }}
              value={filters.chainage_to}
              onChange={(e) => handleChange('chainage_to', e.target.value)}
              placeholder="e.g. 200000"
              helperText={showChainageHint ? 'Enter both From and To' : undefined}
              FormHelperTextProps={{ sx: { fontSize: '0.65rem', mt: 0.25 } }}
            />
          </Box>
        </Box>
      </AccordionDetails>
    </Accordion>
  );
};

export default ComparisonFilterPanel;
