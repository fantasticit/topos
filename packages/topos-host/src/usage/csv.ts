import type { UsageRow } from './types.js';

function cell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  const protectedText = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${protectedText.replaceAll('"', '""')}"`;
}

export function usageCsv(rows: readonly UsageRow[]): string {
  const header = [
    'workspaceId',
    'sessionId',
    'runId',
    'title',
    'settledAt',
    'model',
    'source',
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'quality',
  ];
  const lines = [
    header.map(cell).join(','),
    ...rows.map((row) =>
      [
        row.workspaceId,
        row.sessionId,
        row.runId,
        row.title,
        row.settledAt,
        row.model,
        row.source.title,
        row.tokens?.inputTokens,
        row.tokens?.outputTokens,
        row.tokens?.cacheReadTokens,
        row.tokens?.cacheWriteTokens,
        row.quality,
      ]
        .map(cell)
        .join(','),
    ),
  ];
  return `${lines.join('\r\n')}\r\n`;
}
