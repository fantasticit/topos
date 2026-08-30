import { expect, it } from 'vitest';
import {
  createMemory,
  readMemoryHistory,
  readMemorySnapshot,
  memoryProposalSummaryOf,
} from '@/ui/memory-commands.js';
import { record } from '@/../test/ui/memory-fixture.js';
const malformed = [
  null,
  [],
  12,
  {},
  { ...record, id: 3 },
  { ...record, revision: 1.5 },
  { ...record, scope: 'bad' },
  { ...record, recall: 'bad' },
  { ...record, text: null },
  { ...record, tags: null },
  { ...record, tags: [2] },
  { ...record, source: 'bad' },
  { ...record, createdAt: null },
  { ...record, updatedAt: null },
];
it.each(malformed)('写入结果损坏时不伪造健康记录：%j', async (value) => {
  await expect(createMemory({ call: async () => value }, '', record)).rejects.toThrow();
});
it.each([
  null,
  [],
  {},
  { records: null, problems: [] },
  { records: [null], problems: [] },
  { records: [], problems: [null] },
  { records: [], problems: [{ scope: 'bad', key: 'x', code: 'corrupt-record', message: 'x' }] },
])('坏扫描数据明确报错：%j', async (value) => {
  await expect(readMemorySnapshot({ call: async () => value }, '')).rejects.toThrow();
});
it.each([
  null,
  [],
  {},
  { proposals: [null], problems: [] },
  { proposals: [{}], problems: [] },
  { proposals: [], problems: [null] },
  { proposals: [], problems: [{}] },
  { proposals: [{ id: 'p', reason: 'r', operation: 'unknown', status: 'pending' }], problems: [] },
])('坏候选数据明确报错：%j', async (value) => {
  await expect(
    readMemorySnapshot(
      {
        call: async (method) => {
          if (method.endsWith('.list')) {
            return { records: [], problems: [] };
          }
          return method.endsWith('.proposals-list') ? value : null;
        },
      },
      'w',
    ),
  ).rejects.toThrow();
});
it.each([
  null,
  [],
  {},
  { revisions: [], problems: [null] },
  { revisions: [], problems: [{}] },
  { revisions: [{}], problems: [] },
])('坏历史数据明确报错：%j', async (value) => {
  await expect(readMemoryHistory({ call: async () => value }, '', record)).rejects.toThrow();
});
it('所有候选摘要均保留真实操作，无目标时不发明标识', () => {
  expect(
    memoryProposalSummaryOf({
      id: 'p',
      operation: 'update',
      reason: 'r',
      status: 'pending',
      suggested: { text: 'new' },
    }),
  ).toMatchObject({ operation: 'update', text: 'new', targetId: '', tags: [] });
  expect(
    memoryProposalSummaryOf({ id: 'p', operation: 'remove', reason: 'r', status: 'pending' }),
  ).toEqual({ operation: 'remove', targetId: '', tags: [] });
});
