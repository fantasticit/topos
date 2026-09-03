import { describe, expect, it, vi } from 'vitest';

import { runModelAction } from '@/app-flows.js';
import type { HostBridge } from '@/host-bridge.js';

describe('模型管理动作', () => {
  it('写入后刷新模型与能力状态，但不自行切换全局默认模型', async () => {
    const calls: string[] = [];
    const bridge = {
      call: vi.fn(async (method: string) => {
        calls.push(method);
        if (method === 'model.list') {
          return { currentId: 'p1', channels: [], profiles: [] };
        }
        if (method === 'capability.list') {
          return [];
        }
        return {};
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await runModelAction(
      bridge,
      'model.profile.create-many',
      { profiles: [{ displayName: '图像生成' }] },
      () => undefined,
    );

    expect(calls).toEqual(['model.profile.create-many', 'model.list', 'capability.list']);
    expect(calls).not.toContain('model.select');
  });
});
