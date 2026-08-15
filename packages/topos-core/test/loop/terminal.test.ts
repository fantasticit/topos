import { describe, expect, it } from 'vitest';

import { createTerminalGate } from '@/loop/terminal';
import { emptyUsage, type AgentEvent, type RunFinishedEvent } from '@/protocol/events';

function finished(status: RunFinishedEvent['status']): RunFinishedEvent {
  return { type: 'run.finished', status, usage: emptyUsage() };
}

describe('loop/terminal 终态闭锁', () => {
  it('第一个到的赢，之后的调用是空操作且明确回报没发出去', () => {
    const seen: AgentEvent[] = [];
    const gate = createTerminalGate((event) => seen.push(event));

    const first = gate.settle(finished('interrupted'));
    const second = gate.settle(finished('ok'));
    const third = gate.settle(finished('error'));

    expect([first, second, third]).toEqual([true, false, false]);
    expect(seen.map((event) => event.type === 'run.finished' && event.status)).toEqual([
      'interrupted',
    ]);
  });

  it('闭锁状态可读，收尾路径据它判断该不该做后续清理', () => {
    const gate = createTerminalGate(() => {});

    expect(gate.fired).toBe(false);
    gate.settle(finished('ok'));
    expect(gate.fired).toBe(true);
  });

  it('出口抛错时闭锁仍然算已合上——否则一个写坏的界面能骗出第二个终态', () => {
    const gate = createTerminalGate(() => {
      throw new Error('界面挂了');
    });

    expect(() => gate.settle(finished('ok'))).toThrow();
    expect(gate.fired).toBe(true);
    expect(gate.settle(finished('error'))).toBe(false);
  });
});
