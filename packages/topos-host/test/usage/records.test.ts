import { expect, it } from 'vitest';
import { usageRowsOf } from '@/usage/records.js';
import type { SessionRecords } from '@topos/core/observability';

const records = [
  {
    seq: 1,
    value: {
      type: 'run.model',
      runId: 'r1',
      model: 'm',
      source: { sourceKey: 'a', sourceTitle: '甲' },
    },
  },
  {
    seq: 2,
    value: {
      type: 'run.settled',
      runId: 'r1',
      status: 'failed',
      at: 100,
      steps: 2,
      usage: { inputTokens: 10, outputTokens: 3, cacheReadTokens: 6, cacheWriteTokens: 4 },
    },
  },
  { seq: 3, value: { type: 'run.model', runId: 'r2', model: 'm' } },
] as SessionRecords;

it('已失败结算仍计数，未结算为未知，来源取历史事件', () => {
  const result = usageRowsOf('w1', 's1', records);
  expect(result.rows[0]).toMatchObject({
    requests: 2,
    source: { key: 'a' },
    tokens: { inputTokens: 10 },
  });
  expect(result.rows[1]?.tokens).toBeNull();
  expect(result.issues.map((x) => x.code)).toContain('unsettled');
});

it('坏数值不污染总量，重开相同运行标识不能错误绑定来源', () => {
  const bad = structuredClone(records.slice(0, 2)) as unknown as {
    seq: number;
    value: Record<string, unknown>;
  }[];
  (bad[1]!.value.usage as Record<string, unknown>).inputTokens = -1;
  bad[0]!.value.model = { private: '私有正文' };
  const invalid = usageRowsOf('w1', 's1', bad as unknown as SessionRecords);
  expect(invalid.rows[0]?.tokens).toBeNull();
  expect(invalid.rows[0]?.model).toBeNull();
  const reopened = [
    records[0]!,
    { seq: 2, value: { ...records[0]!.value, source: { sourceKey: 'b', sourceTitle: '乙' } } },
    records[1]!,
  ] as SessionRecords;
  const result = usageRowsOf('w1', 's1', reopened);
  expect(result.rows[0]?.source.provenance).toBe('unknown');
  expect(result.issues.map((issue) => issue.code)).toContain('duplicate-conflict');
});

it('分叉复制的种子不成为新消耗，重复结算不双计', () => {
  const fork = [
    {
      seq: 1,
      value: { type: 'session.forked', parentSessionId: 's1', parentSeq: 2, seedCount: 2 },
    },
    ...records.slice(0, 2).map((r) => ({ ...r, seq: r.seq + 1 })),
  ] as SessionRecords;
  expect(usageRowsOf('w1', 's2', fork).rows).toEqual([]);
  const duplicated = [...records.slice(0, 2), { ...records[1]!, seq: 3 }] as SessionRecords;
  expect(usageRowsOf('w1', 's1', duplicated).rows).toHaveLength(1);
  expect(usageRowsOf('w1', 's1', duplicated).issues[0]?.code).toBe('duplicate-conflict');
});

it('插件按轮认领执行的一轮不算模型运行：不出行、不报来源未知', () => {
  const claimed = [
    ...records.slice(0, 2),
    {
      seq: 3,
      value: {
        type: 'run.settled',
        runId: 'turn-1',
        status: 'ok',
        at: 200,
        steps: 0,
        claimedBy: '@fixture/claimer',
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
    },
  ] as SessionRecords;
  const result = usageRowsOf('w1', 's1', claimed);
  expect(result.rows.map((row) => row.runId)).toEqual(['r1']);
  expect(result.issues.map((issue) => issue.code)).not.toContain('source-unknown');
});
