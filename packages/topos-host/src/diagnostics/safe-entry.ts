const FIELDS = [
  'count',
  'durationMs',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
] as const;
const CODES = ['summary', 'unavailable', 'run-settled', 'run-unsettled'] as const;
export interface SafeDiagnosticEntry {
  readonly at: number | null;
  readonly level: 'info' | 'warning' | 'error';
  readonly sourceKey: string;
  readonly code: (typeof CODES)[number];
  readonly fields: Readonly<Record<string, number>>;
}

/** 只复制闭集字段；任意正文和未知错误码不能靠正则脱敏进入报告。 */
export function safeEntryOf(raw: unknown, sourceKey: string): SafeDiagnosticEntry | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const item = raw as Record<string, unknown>;
  if (
    !CODES.includes(item.code as (typeof CODES)[number]) ||
    !['info', 'warning', 'error'].includes(item.level as string)
  ) {
    return null;
  }
  const fields: Record<string, number> = {};
  const input =
    typeof item.fields === 'object' && item.fields !== null
      ? (item.fields as Record<string, unknown>)
      : {};
  for (const key of FIELDS) {
    const value = input[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
      fields[key] = value;
    }
  }
  const at =
    typeof item.at === 'number' && Number.isFinite(item.at) && Math.abs(item.at) <= 8.64e15
      ? item.at
      : null;
  return {
    at,
    level: item.level as SafeDiagnosticEntry['level'],
    code: item.code as SafeDiagnosticEntry['code'],
    sourceKey,
    fields,
  };
}
