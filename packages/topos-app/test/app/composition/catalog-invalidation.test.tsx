import { act, renderHook, waitFor } from '@testing-library/react';
import { useReducer } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { useCatalogInvalidation } from '@/app/composition/use-catalog-invalidation.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeOf(call: ReturnType<typeof vi.fn>): HostBridge {
  return {
    call,
    attach: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}

const FRESH_COMMAND = {
  pluginId: '@fixture/fresh',
  name: 'fresh',
  summary: '目录变更后新出现的命令',
  action: { kind: 'insert', template: '新命令' },
};

describe('插件资产目录失效 Wire', () => {
  it.each(['user-skills', 'assets'])('收到兼容主题 %s 后真实重读当前工作区资产', async (change) => {
    const call = vi.fn(async (method: string) => {
      if (method === 'expert.list') {
        return [{ name: 'fresh', source: 'workspace' }];
      }
      if (method === 'plugin.commands') {
        return { commands: [FRESH_COMMAND], rejected: [] };
      }
      throw new Error(`不应调用 ${method}`);
    });
    const bridge = bridgeOf(call);
    const { result } = renderHook(() => {
      const [state, dispatch] = useReducer(reduceLive, emptyLive());
      useCatalogInvalidation(bridge, 'w1', state.catalogRevision, dispatch);
      return { state, dispatch };
    });

    act(() => {
      result.current.dispatch({
        type: 'envelope',
        envelope: { type: 'catalog', change } as AgentEnvelope,
      });
    });

    await waitFor(() => expect(result.current.state.experts[0]?.name).toBe('fresh'));
    await waitFor(() =>
      expect(result.current.state.pluginCommands.commands.map((one) => one.name)).toEqual([
        'fresh',
      ]),
    );
    expect(call.mock.calls).toEqual([['plugin.commands'], ['expert.list', { workspaceId: 'w1' }]]);
  });

  it('没有打开工作区时也重读插件命令表——命令表是进程级的', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.commands') {
        return { commands: [FRESH_COMMAND], rejected: [] };
      }
      throw new Error(`不应调用 ${method}`);
    });
    const bridge = bridgeOf(call);
    const { result } = renderHook(() => {
      const [state, dispatch] = useReducer(reduceLive, emptyLive());
      useCatalogInvalidation(bridge, '', state.catalogRevision, dispatch);
      return { state, dispatch };
    });

    act(() => {
      result.current.dispatch({
        type: 'envelope',
        envelope: { type: 'catalog', change: 'installed' } as AgentEnvelope,
      });
    });

    await waitFor(() => expect(result.current.state.pluginCommandsRead).toBe('ok'));
    expect(result.current.state.pluginCommands.commands.map((one) => one.name)).toEqual(['fresh']);
    expect(call.mock.calls).toEqual([['plugin.commands']]);
  });
});
