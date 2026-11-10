import runPresets from '../../../config/tov1050_runs.json';
import runRegistry from '../../../config/run_presets.json';

export const TOV1050_LINES = ['AEL', 'TCL', 'DRL', 'KTL', 'ISL', 'TWL', 'TKL'] as const;
export type Tov1050Line = typeof TOV1050_LINES[number];
export type Tov1050Direction = typeof TOV1050_DIRECTIONS[number];
export type Tov1050Session = 'Mainline' | 'PL' | 'TKS';

export const TOV1050_SESSIONS: Record<Tov1050Line, readonly string[]> = {
  AEL: ['Mainline'],
  TCL: ['Mainline'],
  DRL: ['Mainline', 'PL'],
  KTL: ['Mainline'],
  ISL: ['Mainline'],
  TWL: ['Mainline'],
  TKL: ['Mainline', 'TKS'],
};

export const TOV1050_DIRECTIONS = ['UT', 'DT'] as const;

export interface Tov1050RunPreset {
  line: string;
  taskNo: string;
  track: Tov1050Direction;
  section: string;
  stationStart: string;
  stationEnd: string;
  taskCode: string;
}

// Source: 00 Reference Document/TOV1050 and TOV640 Run List.xlsx. These are quick-fill
// suggestions only; every field remains editable for special cases.
export const TOV1050_RUN_PRESETS: readonly Tov1050RunPreset[] = runPresets.map(
  preset => ({ ...preset, track: preset.track as Tov1050Direction }),
);

export interface RunPreset extends Tov1050RunPreset {
  id: string;
  sourceSystem: 'TOV640' | 'TOV1050';
  sourceLine: string;
  sourceSheet: string;
  sourceRow: number;
  supported: boolean;
  unsupportedReason: string | null;
}

// taskCode deliberately is not an identity: shared codes are valid source data.
export const RUN_PRESETS: readonly RunPreset[] = runRegistry.runs.map(preset => ({
  ...preset, sourceSystem: preset.sourceSystem as RunPreset['sourceSystem'],
  track: preset.track as Tov1050Direction,
}));
export const TOV640_RUN_PRESETS = RUN_PRESETS.filter(preset => preset.sourceSystem === 'TOV640');
export const ALL_TOV1050_RUN_PRESETS = RUN_PRESETS.filter(preset => preset.sourceSystem === 'TOV1050');
export const RUN_LIST_SOURCE = runRegistry.sourceWorkbook;

/** Adapt the workbook's Track to the established analysis request contract. */
export const analysisContextForRun = (preset: RunPreset) => ({
  line: preset.line,
  section: preset.section,
  track: preset.sourceSystem === 'TOV640' ? (preset.track === 'UT' ? 'UP' : 'DN') : preset.track,
  taskNo: preset.taskNo,
  stationStart: preset.stationStart,
  stationEnd: preset.stationEnd,
});

export const TOV1050_METADATA_FILES = [
  'LAR_AEL metadata.xlsx',
  'LAR_TCL metadata.xlsx',
  'DRL metadata.xlsx',
  'KTL metadata.xlsx',
  'ISL metadata.xlsx',
  'TWL metadata.xlsx',
  'TKL metadata.xlsx',
  'TKS metadata.xlsx',
] as const;

export const TOV1050_SECTION_OPTIONS = Array.from(
  new Set(Object.values(TOV1050_SESSIONS).flat()),
);

export const sessionsForLine = (line: string): readonly string[] =>
  TOV1050_SESSIONS[line as Tov1050Line] ?? ['Mainline'];

export const isTov1050Line = (value: string): value is Tov1050Line =>
  (TOV1050_LINES as readonly string[]).includes(value);

export const isTov1050Direction = (value: string): value is Tov1050Direction =>
  (TOV1050_DIRECTIONS as readonly string[]).includes(value);
