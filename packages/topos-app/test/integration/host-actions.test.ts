/**
 * **一次改动之后，界面上那份清单要跟着变。**
 *
 * 开关一个插件、保存一份宿主资产，如果只发出去不重问一次，用户看到的仍是改之前的那份：
 * 他会以为没生效，于是再点一次。因此这一层（把宿主能力接到当前工作区上的那一层）
 * 的职责就两条：**每一问带上当前工作区**，**每一次写完重新拉一次受影响的清单**。
 */
import { describe, expect, it, vi } from 'vitest';

import { createHostActions } from '@/app/composition/host-actions.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      if (method === 'plugin.list') {
        return [{ id: 'fixture.artifact', controls: Object.keys(rows) }];
      }
      const controlMethod = typeof params?.method === 'string' ? params.method : method;
      const reply = rows[controlMethod];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('把宿主能力接到当前工作区上', () => {
  it('不暴露宿主没有实现的资产删除动作', () => {
    const actions = createHostActions(fakeBridge({}), 'w1', () => undefined);

    expect(actions).not.toHaveProperty('removeAsset');
  });
});
