import { describe, expect, it, vi } from 'vitest';

import { readAsset, writeAsset } from '@/features/skill-catalog/data/asset-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      const reply = rows[method];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? {};
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('资产正文的读写', () => {
  it('读专家正文时带上工作区标识', async () => {
    const bridge = fakeBridge({ 'expert.read': { name: 'researcher', body: '# 专家' } });

    const body = await readAsset(bridge, 'expert', 'researcher', 'w1');

    expect(body).toBe('# 专家');
    expect(bridge.calls).toEqual([
      { method: 'expert.read', params: { name: 'researcher', workspaceId: 'w1' } },
    ]);
  });

  it('没有工作区标识时不带该字段', async () => {
    const bridge = fakeBridge({ 'expert.write': { name: 'researcher' } });

    await writeAsset(bridge, 'expert', 'researcher', '# 新正文', '');

    expect(bridge.calls[0]?.params).toEqual({ name: 'researcher', body: '# 新正文' });
  });

  it('写失败时返回失败', async () => {
    const bridge = fakeBridge({ 'expert.write': new Error('写不进去') });

    expect(await writeAsset(bridge, 'expert', 'researcher', '# 新正文', 'w1')).toBe(false);
  });
});
