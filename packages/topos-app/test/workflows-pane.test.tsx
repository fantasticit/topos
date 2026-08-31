/**
 * 工作流的取数还在：宿主 `workflow.list` 仍然要问。
 *
 * 连接器页**不再摆流程这一档**。产线甚至没把 `workflows` 传进面板，页签点开永远是
 * 空态——一个骗人的入口比没有更糟。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import { loadWorkspaceScope } from '@/host-commands.js';
import type { HostBridge } from '@/host-bridge.js';

afterEach(() => {
  cleanup();
});

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    call: vi.fn(async (method: string) => {
      calls.push(method);
      return rows[method] ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('工作流的取数', () => {
  it('工作区加载只取宿主会话，不预取没有消费者的流程目录', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['look-first'] });

    const dispatch = vi.fn();
    await loadWorkspaceScope(bridge, 'w1', dispatch);

    expect(bridge.calls).toContain('session.list');
    expect(bridge.calls).not.toContain('workflow.list');
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'hydrate', openedWorkspaceId: 'w1' }),
    );
  });

  it('宿主不认这个方法时给空表，不让整页崩掉', async () => {
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'workflow.list') {
          throw new Error('未知方法');
        }
        return [];
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(loadWorkspaceScope(bridge, 'w1', () => undefined)).resolves.toBeUndefined();
  });
});

describe('工作流的展示', () => {
  it('连接器页不再摆流程这一档——空壳页签比没有更糟', () => {
    render(<ConnectorsPane />);

    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(document.querySelector('[data-connector-kind="workflow"]')).toBeNull();
  });
});
