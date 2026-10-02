import { describe, expect, it, vi } from 'vitest';

import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/catalog-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge {
  return {
    call: vi.fn(async (method: string) => rows[method] ?? []),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('资产清单的取数', () => {
  it('专家描述一路带回来', async () => {
    const bridge = fakeBridge({
      'expert.list': [{ name: 'researcher', description: '调研员，只读不改' }],
    });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.experts).toEqual([{ name: 'researcher', description: '调研员，只读不改' }]);
  });

  it('工作流仍是名字数组', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['走查'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.workflows).toEqual(['走查']);
  });
});

describe('描述接到发射台条目上', () => {
  it('assetsOf 把专家描述带成 summary', () => {
    const listed = assetsOf(
      [{ name: 'researcher', description: '调研员' }, { name: '手写的' }],
      'w1',
    );

    expect(listed).toEqual([
      { kind: 'expert', id: 'researcher', workspaceId: 'w1', summary: '调研员' },
      { kind: 'expert', id: '手写的', workspaceId: 'w1' },
    ]);
  });
});
