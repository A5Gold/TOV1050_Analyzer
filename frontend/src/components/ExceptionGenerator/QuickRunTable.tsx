import { useState } from 'react';
import {
  Box, Button, Stack, Table, TableBody, TableCell, TableContainer, TableRow, Typography,
} from '@mui/material';
import { RUN_PRESETS, RunPreset } from '../../config/tov1050';

const lineColors: Record<string, string> = {
  EAL: '#53B7E8',
  TML: '#923011',
  KTL: '#00AB4E',
  ISL: '#007DC5',
  TWL: '#ED1D24',
  TKL: '#7D499D',
  AEL: '#00888A',
  TCL: '#F7943E',
  DRL: '#F173AC',
};

const groupNames = ['System', 'Line', 'Track', 'Section', 'Task Number'];
const groupOrders: ReadonlyArray<readonly string[]> = [
  ['TOV640', 'TOV1050'],
  Object.keys(lineColors),
  ['UP', 'DN', 'S1'],
  ['Mainline', 'LMC', 'RAC', 'TKS', 'LOW S1'],
  [],
];

function groupPath(preset: RunPreset): string[] {
  // The same run retains the source system's existing analysis context when applied.
  const track = preset.line === 'EAL' && preset.section === 'LOW S1' && preset.taskNo === 'S1'
    ? 'S1'
    : preset.track === 'UT' ? 'UP' : 'DN';
  return [preset.sourceSystem, preset.line, track, preset.section, preset.taskNo];
}

const entries = RUN_PRESETS.map(preset => ({ preset, path: groupPath(preset) }));

function matchingEntries(prefix: string[]) {
  return entries.filter(({ path }) => prefix.every((value, index) => value === path[index]));
}

function optionsAt(prefix: string[]) {
  const index = prefix.length;
  const byValue = new Map<string, { supported: boolean; reason: string | null }>();
  for (const { preset, path } of matchingEntries(prefix)) {
    const value = path[index];
    if (!byValue.has(value) || preset.supported) {
      byValue.set(value, { supported: preset.supported, reason: preset.unsupportedReason });
    }
  }
  const order = groupOrders[index] ?? [];
  const indexOf = (value: string) => {
    const position = order.indexOf(value);
    return position === -1 ? order.length : position;
  };
  return [...byValue].sort(([left], [right]) =>
    indexOf(left) - indexOf(right) || left.localeCompare(right, undefined, { numeric: true }),
  );
}

interface QuickRunTableProps {
  selected: RunPreset | null;
  disabled: boolean;
  onSelect: (preset: RunPreset) => void;
}

export default function QuickRunTable({ selected, disabled, onSelect }: QuickRunTableProps) {
  const [selection, setSelection] = useState<string[] | null>(null);
  const path = selection ?? (selected ? groupPath(selected) : []);
  const matches = path.length === groupNames.length ? matchingEntries(path) : [];

  const selectGroup = (index: number, value: string) => {
    const next = [...path.slice(0, index), value];
    while (next.length < groupNames.length) {
      const options = optionsAt(next).filter(([, option]) => option.supported);
      if (options.length !== 1) break;
      next.push(options[0][0]);
    }
    setSelection(next);
  };

  const cellSx = { py: 0.75, px: 1.25 };
  const groupCellSx = { ...cellSx, width: '34%', pl: 1.25, pr: 0.5, verticalAlign: 'top', fontWeight: 700 };
  const buttonSx = { minWidth: 0, minHeight: 32, px: 1, py: 0.5, textTransform: 'none', textAlign: 'left', lineHeight: 1.25 };

  return (
    <Box>
      <Typography component="h3" variant="subtitle2" sx={{ mb: 0.75 }}>Quick select run</Typography>
      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
        <Table size="small" aria-label="Quick select run">
          <TableBody>
            {groupNames.map((label, index) => (
              <TableRow key={label}>
                <TableCell component="th" scope="row" sx={groupCellSx}>{label}</TableCell>
                <TableCell sx={cellSx}>
                  {index <= path.length ? (
                    <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.5}>
                      {optionsAt(path.slice(0, index)).map(([value, option]) => (
                        <Button
                          key={value}
                          size="small"
                          aria-pressed={path[index] === value}
                          disabled={disabled || !option.supported}
                          title={option.reason ?? undefined}
                          onClick={() => selectGroup(index, value)}
                          sx={{
                            ...buttonSx,
                            ...(path[index] === value && {
                              bgcolor: 'primary.light',
                              '&:hover': { bgcolor: 'primary.light' },
                            }),
                          }}
                        >
                          {label === 'Line' && lineColors[value] && (
                            <Box component="span" aria-hidden="true" sx={{
                              display: 'inline-block', width: 10, height: 10, mr: 0.75,
                              flexShrink: 0, bgcolor: lineColors[value], border: 1, borderColor: 'divider', borderRadius: '2px',
                            }} />
                          )}
                          {value}{option.supported ? '' : '（未支援）'}
                        </Button>
                      ))}
                    </Stack>
                  ) : (
                    <Typography aria-hidden="true" variant="body2" color="text.secondary">—</Typography>
                  )}
                </TableCell>
              </TableRow>
            ))}
            <TableRow sx={{ '& th, & td': { borderBottom: 0 } }}>
              <TableCell component="th" scope="row" sx={groupCellSx}>Station Start → End</TableCell>
              <TableCell sx={cellSx}>
                {matches.length ? (
                  <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.5}>
                    {matches.map(({ preset }) => (
                      <Button
                        key={preset.id}
                        size="small"
                        variant={selected?.id === preset.id ? 'contained' : 'outlined'}
                        aria-pressed={selected?.id === preset.id}
                        aria-label={`套用 ${preset.stationStart} → ${preset.stationEnd}`}
                        disabled={disabled || !preset.supported}
                        disableElevation
                        onClick={() => onSelect(preset)}
                        sx={buttonSx}
                      >
                        {preset.stationStart} → {preset.stationEnd}
                      </Button>
                    ))}
                  </Stack>
                ) : (
                  <Typography aria-hidden="true" variant="body2" color="text.secondary">—</Typography>
                )}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
