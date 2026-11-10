import { PARENT_LINES } from '../../config/lineCatalog';

type Identity = { seriesId?: string; matrixKey?: string; namespace?: string; lineGroup?: string; lineClass?: string; branch?: string; track?: string | null; tensionLength?: string; statisticsMode?: string };
export const wearSeriesKey = (row: Identity): string => row.seriesId || JSON.stringify([row.namespace ?? '', row.lineGroup ?? '', row.lineClass ?? '', row.branch ?? '', row.track ?? '', row.tensionLength ?? '', row.statisticsMode ?? '']);
export const wearMatrixKey = (row: Identity): string => row.matrixKey || row.seriesId || row.tensionLength || '';
const modeLabel = (mode?: string): string => ({ report_chainage_median: '報表中位數', full_raw: '完整樣本', legacy_unknown: '舊紀錄', manual: '手動紀錄', legacy: '舊紀錄' }[mode ?? ''] ?? (mode ? '其他統計來源' : ''));
export const wearSeriesLabel = (row: Identity): string => row.seriesId || row.branch ? [row.lineGroup, row.branch, row.track, row.tensionLength, modeLabel(row.statisticsMode)].filter(Boolean).join(' · ') : [row.lineGroup, row.tensionLength].filter(Boolean).join(' ');
export const wearLineColor = (line: string): string => ({ EAL: '#64b5f6', TML: '#8d6e63' }[line] ?? ['#00897b', '#7e57c2', '#ef6c00', '#c2185b', '#546e7a'][Math.max(0, PARENT_LINES.indexOf(line)) % 5]);

export const wearColumnLabel = (row: Identity): string => row.seriesId ? [row.branch, row.track, row.tensionLength, modeLabel(row.statisticsMode)].filter(Boolean).join(' · ') : row.tensionLength || '';
