/**
 * 工作流的取数还在：宿主 `workflow.list` 仍然要问。
 *
 * 连接器页**不再摆流程这一档**。产线甚至没把 `workflows` 传进面板，页签点开永远是
 * 空态——一个骗人的入口比没有更糟。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/catalog-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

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
  it('拉工作区资料时把工作流一起拉回来', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['look-first'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(bridge.calls).toContain('workflow.list');
    expect(assets.workflows).toEqual(['look-first']);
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

    await expect(loadWorkspaceAssets(bridge, 'w1')).resolves.toMatchObject({ workflows: [] });
  });
});

describe('工作流的展示', () => {
  it('连接器页不再摆流程这一档——空壳页签比没有更糟', () => {
    render(<ConnectorsPane workflows={['look-first', 'review-loop']} />);

    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(document.querySelector('[data-connector-kind="workflow"]')).toBeNull();
  });
});
