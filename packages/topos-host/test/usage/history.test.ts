import { expect, it } from 'vitest';
import { usageHistory } from '@/usage/history.js';
import type { UsageRow } from '@/usage/types.js';
const row = (at: string, model: string, tokens = true): UsageRow => ({
  workspaceId: 'w',
  sessionId: 's',
  runId: at + model,
  settledSeq: 1,
  settledAt: Date.parse(at),
  model,
  profileId: null,
  source: { key: 'a', title: null, provenance: 'recorded' },
  status: 'ok',
  requests: 1,
  quality: 'unknown',
  tokens: tokens
    ? { runs: 1, inputTokens: 10, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 1 }
    : null,
});
it('按本地日期聚合全部记录，未知用量不当作零，连续日跨夏令时成立', () => {
  const result = usageHistory(
    [
      row('2026-03-08T07:00:00Z', 'a'),
      row('2026-03-08T11:00:00Z', 'a'),
      row('2026-03-09T11:00:00Z', 'b'),
      row('2026-03-09T12:00:00Z', 'b', false),
    ],
    'America/Los_Angeles',
    Date.parse('2026-03-09T13:00:00Z'),
  );
  expect(result.days.map((d) => d.day)).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
  expect(result.streak).toEqual({ current: 3, longest: 3 });
  expect(result.days[2]).toMatchObject({
    unknownRuns: 1,
    models: [{ model: 'b', sourceKey: 'a', tokens: { inputTokens: 10 } }],
  });
  expect(result.coverage.basis).toBe('retained-events');
  expect(usageHistory([], 'UTC', Date.now()).streak).toEqual({ current: 0, longest: 0 });
});
