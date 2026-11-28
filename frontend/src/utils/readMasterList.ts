import * as XLSX from 'xlsx';

const dayFields = new Set([
  'run_date', 'date_str', 'task_run_date', 'check_date', 'verify_deadline',
  'verify_date', 'adjust_deadline', 'adjust_date',
]);
const timestampFields = new Set(['saved_at', 'last_updated']);

function hasRecordHeaders(sheet: XLSX.WorkSheet): boolean {
  if (!sheet['!ref']) return false;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  range.e.r = range.s.r;
  const [headers = []] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, range });
  const fields = new Set(headers.map(value => String(value).trim().toLowerCase()));
  return (fields.has('id') || fields.has('exception_id')) && fields.has('line');
}

export function readMasterList(workbook: XLSX.WorkBook): Record<string, unknown>[] {
  const candidates = workbook.SheetNames.filter(name => hasRecordHeaders(workbook.Sheets[name]));
  const sheetName = candidates.find(name => name.trim().toLowerCase() === 'follow-up action master list')
    ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!sheetName) {
    throw new Error(candidates.length ? '找到多張記錄工作表，請指定 Follow-up Action Master List。' : '找不到包含 ID 及 Line 欄位的記錄工作表。');
  }
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown> & { __rowNum__: number }>(workbook.Sheets[sheetName]);
  const date1904 = workbook.Workbook?.WBProps?.date1904;
  const records: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (!Object.values(row).some(value => String(value ?? '').trim())) continue;
    const record: Record<string, unknown> = {};
    for (const [header, value] of Object.entries(row)) {
      const field = header.trim().toLowerCase().replace(/ /g, '_');
      if (typeof value === 'number' && (dayFields.has(field) || timestampFields.has(field))) {
        const packedDate = /^\d{8}$/.test(String(value));
        const dateFormat = timestampFields.has(field) ? 'yyyy/mm/dd hh:mm:ss' : 'yyyy/mm/dd';
        const formatted = packedDate ? String(value) : XLSX.SSF.format(dateFormat, value, { date1904 });
        if (!formatted) throw new Error(`第 ${row.__rowNum__ + 1} 列的 ${header} 日期無效。`);
        record[header.trim()] = formatted;
      } else {
        record[header.trim()] = value;
      }
    }
    record.__excel_row = row.__rowNum__ + 1;
    records.push(record);
  }
  if (!records.length) throw new Error('記錄工作表沒有可匯入的資料。');
  return records;
}
