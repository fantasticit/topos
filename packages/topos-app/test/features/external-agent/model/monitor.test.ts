import { describe, expect, it } from 'vitest';
import {
  executionPhase,
  contextReadingOf,
  mergeMonitorItems,
  type ExternalObservation,
  type MonitorItem,
} from '@/features/external-agent/model/monitor.js';

const observation: ExternalObservation = {
  version: 1,
  generation: 2,
  instructionId: 'new',
  phase: 'running',
  health: 'connected',
  lastActivityAt: 10,
};
const measurement = (value: number) => ({
  value,
  source: 'provider' as const,
  precision: 'reported' as const,
  at: 10,
  generation: 2,
  instructionId: 'new',
});
describe('监控计量', () => {
  it('历史轮观测不能覆盖任务停止或排队状态，当前轮才细分阶段', () => {
    const previous = { ...observation, phase: 'completed' };
    expect(executionPhase('cancelled', previous, 'next')).toBe('cancelled');
    expect(executionPhase('queued', previous, 'next')).toBe('queued');
    expect(executionPhase('running', previous, 'next')).toBe('running');
    expect(executionPhase('running', { ...observation, phase: 'tool' }, 'new')).toBe('tool');
  });
  it('最近输入量不换算成上下文百分比，旧代际观测失效', () => {
    expect(contextReadingOf(undefined)).toEqual({ kind: 'unknown' });
    expect(
      contextReadingOf({
        ...observation,
        latestInput: measurement(80),
        capacity: measurement(100),
      }),
    ).toMatchObject({ kind: 'latest-input', value: 80 });
    expect(
      contextReadingOf({ ...observation, latestInput: measurement(80), capacity: measurement(100) })
        .percent,
    ).toBeUndefined();
    expect(
      contextReadingOf({ ...observation, contextUsed: { ...measurement(80), generation: 1 } }),
    ).toEqual({ kind: 'unknown' });
    expect(
      contextReadingOf({ ...observation, contextUsed: measurement(80), capacity: measurement(100) })
        .percent,
    ).toBe(80);
  });
  it('同档案不同实例独立，旧版本不能覆盖，快照重置清除旧实例', () => {
    const row = (id: string, revision: number) =>
      ({ id, revision, updatedAt: revision, profile: { id: 'codex' } }) as MonitorItem;
    const initial = [row('one', 3), row('two', 1)];
    const snapshot = { epoch: 'epoch', version: 5, reset: false, total: 2, items: [row('one', 2)] };
    expect(mergeMonitorItems(initial, snapshot).map((item) => [item.id, item.revision])).toEqual([
      ['one', 3],
      ['two', 1],
    ]);
    expect(mergeMonitorItems(initial, { ...snapshot, reset: true }).map((item) => item.id)).toEqual(
      ['one'],
    );
  });
});
