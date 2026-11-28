const exceptionMeasurementFields = new Set([
  'fromm', 'tom', 'length', 'maxvalue', 'maxlocation', 'thresholdvalue',
]);

const exceptionNumber = new Intl.NumberFormat('en', {
  maximumFractionDigits: 3,
  useGrouping: false,
});

export function isExceptionMeasurementField(field: string): boolean {
  return exceptionMeasurementFields.has(field.toLowerCase().replace(/[ _]/g, ''));
}

export function formatExceptionNumber(value: unknown): string {
  if (value == null) return '';
  const numeric = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) return String(value);
  const formatted = exceptionNumber.format(numeric);
  return formatted === '-0' ? '0' : formatted;
}
