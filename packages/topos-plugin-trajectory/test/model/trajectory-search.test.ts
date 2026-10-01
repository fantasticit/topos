import { describe, expect, it } from 'vitest';
import { filterTrajectory } from '@/model/trajectory-search.js';
import type { TrajectoryRecord } from '@/model/trajectory-model.js';

const records: readonly TrajectoryRecord[] = [
  {
    id: 'a',
    runKey: 'run',
    lane: 'tool',
    kind: 'tool',
    title: '读取文件',
    summary: 'brief.md',
    status: 'error',
    sourceSeq: 4,
    detail: { code: 'NOT_FOUND' },
  },
  {
    id: 'b',
    runKey: 'run',
    lane: 'model',
    kind: 'assistant',
    title: '助手',
    summary: '正在整理资料',
    status: 'completed',
    sourceSeq: 5,
    detail: {},
  },
];

describe('轨迹搜索', () => {
  it('按摘要、标题和错误码过滤，并保留原始顺序', () => {
    expect(filterTrajectory(records, 'brief').map((record) => record.id)).toEqual(['a']);
    expect(filterTrajectory(records, 'not_found').map((record) => record.id)).toEqual(['a']);
    expect(filterTrajectory(records, '整理').map((record) => record.id)).toEqual(['b']);
  });

  it('空查询不复制数组', () => {
    expect(filterTrajectory(records, '  ')).toBe(records);
  });
});
