export interface MonthlyIdentity {
  series_id: string;
  line_group: string;
  branch?: string;
  track?: string;
  tension_length: string;
  wire_type?: string;
}
export interface MonthlyPoint extends MonthlyIdentity {
  month?: string;
  cycle_date: string;
  avg_wear_min: number;
  wear_percentage?: number | null;
  source_lineage?: unknown;
  observed_intervals?: unknown;
  coverage_warning?: string;
  replacement?: boolean;
  [key: string]: unknown;
}
export interface MonthlyFit {
  status: string;
  mm_per_year: number | null;
  pp_per_year: number | null;
  residual_sd: number | null;
  origin?: string;
  intercept?: number | null;
  slope?: number | null;
  last_date?: string;
  [key: string]: unknown;
}
export interface MonthlyHistoryFilter {
  line_groups: string[];
  track?: string;
  wire_type?: string;
  from_year?: number;
  to_year?: number;
}
export interface MonthlyHistoryIdentity extends MonthlyIdentity {
  statistics_mode: string;
  geometry_version?: string;
  model_version?: string;
}
export interface MonthlyHistoryPoint {
  cycle_date: string;
  source_cycle_date: string | null;
  date_precision?: 'month' | 'day';
  avg_wear_min: number;
  wear_percentage: number | null;
  replacement_date: string | null;
}
export interface MonthlyHistoryResult {
  revision: number;
  model_version: string;
  series: (MonthlyHistoryIdentity & { fit: MonthlyFit; points: MonthlyHistoryPoint[] })[];
}
export interface MonthlyThreshold {
  threshold_mm: number;
  status: string;
  crossing_date?: string | null;
  year?: number | null;
  years?: number | null;
}
export interface MonthlyAnalysis extends MonthlyIdentity {
  history: MonthlyPoint[];
  current_points: MonthlyPoint[];
  fit: MonthlyFit;
  thresholds: MonthlyThreshold[];
  coverage_warning?: string;
  replacement_date?: string;
  cycle_start_unknown?: boolean;
  [key: string]: unknown;
}
export interface MonthlyAnnual {
  line_group: string;
  year: number;
  wire_type: string;
  mm_per_year: number | null;
  pp_per_year: number | null;
  valid_mm: number;
  valid_pp: number;
  total: number;
}
export interface MonthlySnapshot {
  revision: number;
  model_version: string;
  records: MonthlyPoint[];
  monthly_points: MonthlyPoint[];
  analyses: MonthlyAnalysis[];
  annual: MonthlyAnnual[];
  annual_details?: (MonthlyAnalysis & { year: number })[];
  roster: MonthlyIdentity[];
  warnings?: { line_group: string; message: string }[];
}
export interface MonthlyBatch {
  revision?: number;
  expected_revision?: number;
  preview_digest: string;
  cycle_date?: string;
  cycle_month?: string;
  cycle_date_source?: 'manual' | 'latest_measurement';
  observed_ranges?: {
    branch: string; track: string; section: string; from_m: number; to_m: number; source_count: number;
    statistics_mode?: string;
    sources?: { filename: string; first_m: number; last_m: number; from_m: number; to_m: number }[];
    gaps?: { from_m: number; to_m: number; tension_lengths: string[] }[];
  }[];
  records: MonthlyPoint[];
  missing_inside?: unknown;
  missing_line?: unknown;
  sources?: unknown;
  diagnostics?: unknown;
  can_save?: boolean;
  model_version?: string;
  save_impact?: (MonthlyIdentity & { month: string; current_value: number | null; new_value: number; replacement_date: string | null; reactivates_deleted?: boolean; ambiguous_chronology?: boolean })[];
  reactivation_needed?: unknown[];
  [key: string]: unknown;
}
export interface MonthlyMatrix {
  revision: number;
  months: string[];
  rows: (MonthlyIdentity & { values: Record<string, number | null> })[];
  total: number;
}
export interface MonthlySync {
  digest: string;
  expected_revision: number;
  conflicts: { key: string; series_id: string; month: string; local: unknown; incoming: unknown }[];
  [key: string]: unknown;
}
export interface MonthlyRevisionPreview { revision: number; before: MonthlyAnalysis | null; after: MonthlyAnalysis | null }
export interface MonthlyCatalog { lines: { line: string; ready: boolean; message?: string }[] }
export const LINE_COLORS: Record<string, string> = {
  KTL: '#00AB4E', TWL: '#ED1D24', ISL: '#007DC5', TKL: '#7D499D',
  TCL: '#F7943E', AEL: '#00888A', DRL: '#F173AC', EAL: '#53B7E8',
  SIL: '#BAC429', TML: '#923011',
};
export const lineColor = (line: string) => LINE_COLORS[line] ?? '#596B80';
export const HISTORY_START_YEAR: Record<string, number> = {
  AEL: 2012, TCL: 2012, TWL: 2012, KTL: 2012,
  EAL: 2017, TML: 2017, ISL: 2019, TKL: 2019, DRL: 2019,
};
export const wearSegmentLabel = (row: MonthlyIdentity) =>
  [row.line_group, row.track, row.tension_length, row.wire_type].filter(Boolean).join(' / ');
export const monthlyLabel = (row: MonthlyIdentity) => [row.line_group, row.branch, row.track, row.tension_length].filter(Boolean).join(' / ');
export const numberText = (value: unknown, digits = 3) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : 'N/A';
export const monthlyStatus = (value: unknown) => {
  const text = String(value);
  const labels: Record<string, string> = {
    replacement_origin_unknown: '更換起點未知，使用全部可比歷史。',
    ambiguous_chronology: '同日來源時序有衝突，請核對來源。',
    metadata_classification_unknown: 'Metadata 需檢查：缺少可靠的 OCS／ORCR 分類。',
    geometry_out_of_range: '厚度超出幾何公式適用範圍，分析結果不可用。',
    insufficient_data: '量測不足', non_declining: '無下降趨勢',
    observed_reached: '最新實測已達門檻', model_already_crossed: '模型交點已過，待實測確認',
    over_100_years: 'Over 100 years', future: '預測達標', ok: '有效',
  };
  return labels[text] ?? text.replace(/^incompatible_multiple_series:\s*/, '');
};
export const pointDate = (point: MonthlyPoint) => point.cycle_date || `${point.month}-01`;
export const wearPercent = (h: number): number | null => {
  if (!Number.isFinite(h) || h < 0 || h > 13.2) return null;
  const q = h - 6.6;
  return 100 * (6.6 ** 2 * Math.acos(q / 6.6) - q * Math.sqrt(Math.max(0, 6.6 ** 2 - q ** 2))) / 120;
};
export const remainingAreaPercent = (h: number): number | null => {
  const wear = wearPercent(h);
  return wear === null ? null : Math.max(0, 100 - wear);
};
