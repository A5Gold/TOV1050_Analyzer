/** ACTION shown to the reviewer, including unsaved edits and legacy report headings. */
export function effectiveComparisonAction(row: Record<string, any>, changes?: Record<string, any>): string {
  return String(changes?.action ?? row.action ?? row.ACTION ?? '').trim() || 'Pending';
}

export const KEEP_MONITORING_ACTION = 'Keep monitoring';

export function shouldKeepMonitoring(type: unknown, level: unknown, action: string): boolean {
  const alarm = String(type ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  const embeddedLevel = alarm.match(/\bl\s*([123])(?: alarm)?$/);
  const alarmType = alarm.replace(/ l\s*[123](?: alarm)?$/, '').replace(/ alarm$/, '');
  const severity = String(level ?? '').match(/\bl\s*([123])\b/i)?.[1] || embeddedLevel?.[1];
  if (embeddedLevel && severity !== embeddedLevel[1]) return false;
  const currentAction = action.toLowerCase();
  const wear = alarmType === 'wire wear' || alarmType === 'wirewear';
  if (wear && severity === '2') return currentAction === 'pending' || currentAction === 'calculation';
  return currentAction === 'pending' && severity === '3' &&
    (alarmType === 'stagger left' || alarmType === 'stagger right');
}
