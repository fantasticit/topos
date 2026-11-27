import { expect, it } from 'vitest';
import { deriveMessages } from '@/session/derive.js';
import { replayEvents } from '@/session/replay.js';
import { filterHistoryRecords, historyRevisionEvent } from '@/session/history-revision.js';
import type { SessionEvent } from '@/session/types.js';

const original: SessionEvent[] = [
  { type: 'user.message', text: '第一轮提问' },
  { type: 'assistant.message', text: '不应继续投影的回答' },
  { type: 'user.message', text: '第二轮提问' },
  { type: 'assistant.message', text: '保留的回答' },
];
it('修订同时影响模型历史与重放，但原记录不变，旧截止点保持旧投影', () => {
  const records = [...original, historyRevisionEvent('op', [2])].map((value, i) => ({
    seq: i + 1,
    value,
  }));
  expect(filterHistoryRecords(records).map((r) => r.seq)).toEqual([1, 3, 4, 5]);
  expect(deriveMessages('s', records).messages.map((m) => m.origin.seq)).toEqual([1, 3, 4]);
  expect(deriveMessages('s', records, { upToSeq: 4 }).messages.map((m) => m.origin.seq)).toEqual([
    1, 2, 3, 4,
  ]);
  expect(JSON.stringify([...replayEvents(records)])).not.toContain('不应继续投影的回答');
  expect(records[1]!.value).toEqual(original[1]);
});
it('拒绝向未来、记账与修订记录的非法引用，不能靠损坏修订静默隐藏内容', () => {
  const records = original.map((value, i) => ({ seq: i + 1, value }));
  expect(() =>
    filterHistoryRecords([...records, { seq: 5, value: historyRevisionEvent('op', [6]) }]),
  ).toThrow();
  expect(() =>
    filterHistoryRecords([...records, { seq: 5, value: historyRevisionEvent('op', [5]) }]),
  ).toThrow();
});

it('保留的持久摘要覆盖已删除原文时拒绝不安全修订，不让摘要泄漏旧内容', () => {
  const records = original.map((value, i) => ({ seq: i + 1, value }));
  const summary: SessionEvent = {
    type: 'extension',
    extType: 'summary',
    payload: {},
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: 4,
        content: [{ kind: 'text', text: '含有原文的持久摘要' }],
      },
    },
  };
  expect(() =>
    filterHistoryRecords([
      ...records,
      { seq: 5, value: summary },
      { seq: 6, value: historyRevisionEvent('op', [2]) },
    ]),
  ).toThrow(TypeError);
  expect(
    filterHistoryRecords([
      ...records,
      { seq: 5, value: summary },
      { seq: 6, value: historyRevisionEvent('op', [2, 5]) },
    ]).map((r) => r.seq),
  ).toEqual([1, 3, 4, 6]);
});
