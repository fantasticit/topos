import { expect, it, vi } from 'vitest';
import { createUiSessionEvents } from '@/ui-session-events.js';
import type { HostBridge } from '@/host-bridge.js';
import { createFakeHost } from '@/../test/fake-host.js';

it('只转交目标会话的有效事实事件，冻结副本且释放订阅', () => {
  const bridge = createFakeHost();
  const events = createUiSessionEvents(bridge);
  const listener = vi.fn();
  const off = events.subscribe('s1', listener);
  const frame = {
    v: 1,
    runId: 'r1',
    ts: 1,
    seq: 1,
    kind: 'event',
    event: { type: 'extension', namespace: 'fixture', payload: { x: 1 } },
  };
  bridge.emit({ type: 'frame', sessionId: 's2', frame });
  bridge.emit({ type: 'status', sessionId: 's1', phase: 'running' });
  expect(listener).not.toHaveBeenCalled();
  bridge.emit({ type: 'frame', sessionId: 's1', frame });
  expect(listener).toHaveBeenCalledOnce();
  expect(Object.isFrozen(listener.mock.calls[0]?.[0])).toBe(true);
  expect(Object.isFrozen(listener.mock.calls[0]?.[0].event)).toBe(true);
  off();
  bridge.emit({ type: 'frame', sessionId: 's1', frame: { ...frame, seq: 2 } });
  expect(listener).toHaveBeenCalledOnce();
});
it('没有连接时可订阅和释放，但不制造事件', () => {
  const listener = vi.fn();
  createUiSessionEvents(undefined as HostBridge | undefined).subscribe('s1', listener)();
  expect(listener).not.toHaveBeenCalled();
});

it('坏插件监听器不阻断同一个传输上的其他消费者', () => {
  const bridge = createFakeHost();
  const report = vi.fn();
  const next = vi.fn();
  createUiSessionEvents(bridge, report).subscribe('s1', () => {
    throw new Error('plugin');
  });
  bridge.subscribe(next);
  expect(() =>
    bridge.emit({
      type: 'frame',
      sessionId: 's1',
      frame: {
        v: 1,
        runId: 'r1',
        ts: 1,
        seq: 1,
        kind: 'event',
        event: { type: 'extension', namespace: 'fixture', payload: {} },
      },
    }),
  ).not.toThrow();
  expect(next).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
});
