import { act, renderHook, waitFor } from '@testing-library/react';
import { useReducer } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { bootstrapHost } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { useCatalogInvalidation } from '@/app/composition/use-catalog-invalidation.js';
import { pluginConfigEntries } from '@/features/capabilities/data/plugin-config.js';
import { capabilityRowsOf } from '@/features/capabilities/data/index.js';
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

const PLUGIN_ID = '@fixture/activation';

function listedPlugin(state: 'activating' | 'active') {
  return {
    id: PLUGIN_ID,
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state,
    capability: {
      key: 'fixture-activation',
      title: '夹具',
      description: '合成状态夹具。',
      icon: null,
    },
    enablement: {
      enabled: state === 'active',
      selfEnabled: true,
      ...(state === 'activating' ? { needsConfig: '等待配置' } : {}),
      models: [
        {
          key: 'fixture.model',
          label: '夹具模型',
          requirements: {
            anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
          },
          profileId: state === 'active' ? 'profile-1' : null,
        },
      ],
    },
    surfaces: [],
  };
}

describe('插件资产目录失效 Wire', () => {
  it('首轮激活中、广播后再读：目录与启用配置状态共同切换到新响应', async () => {
    const pending: { resolve: (value: unknown) => void }[] = [];
    const call = vi.fn((method: string) => {
      if (method === 'plugin.list') {
        return new Promise<unknown>((resolve) => pending.push({ resolve }));
      }
      if (method === 'plugin.commands') {
        return Promise.resolve({ commands: [], rejected: [] });
      }
      if (method === 'session.list') {
        return Promise.resolve([]);
      }
      return Promise.resolve(method === 'workspace.list' ? [] : {});
    });
    const bridge = bridgeOf(call);
    const { result } = renderHook(() => {
      const [state, dispatch] = useReducer(reduceLive, emptyLive());
      useCatalogInvalidation(bridge, '', state.catalogRevision, dispatch);
      return { state, dispatch };
    });

    const boot = bootstrapHost(bridge, result.current.dispatch);
    expect(pending).toHaveLength(1);
    await act(async () => {
      pending[0]?.resolve([listedPlugin('activating')]);
      await boot;
    });
    expect(result.current.state.pluginCatalog[0]?.state).toBe('activating');
    expect(result.current.state.capabilities[0]).toMatchObject({
      enabled: false,
      needsConfig: '等待配置',
    });
    expect(
      pluginConfigEntries(result.current.state.pluginCatalog, result.current.state.capabilities)[0]
        ?.active,
    ).toBe(false);

    act(() => {
      result.current.dispatch({
        type: 'envelope',
        envelope: { type: 'catalog', change: 'plugins' } as AgentEnvelope,
      });
    });
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1]?.resolve([listedPlugin('active')]);
    });
    await waitFor(() => expect(result.current.state.pluginCatalog[0]?.state).toBe('active'));
    expect(result.current.state.capabilities[0]).toMatchObject({
      enabled: true,
      selfEnabled: true,
      models: [{ key: 'fixture.model', profileId: 'profile-1' }],
    });
    expect(result.current.state.capabilities[0]?.needsConfig).toBeUndefined();
    expect(
      pluginConfigEntries(result.current.state.pluginCatalog, result.current.state.capabilities)[0]
        ?.active,
    ).toBe(true);
  });

  it.each(['user-skills', 'assets'])('收到兼容主题 %s 后真实重读当前工作区资产', async (change) => {
    const call = vi.fn(async (method: string) => {
      if (method === 'expert.list') {
        return [{ name: 'fresh', source: 'workspace' }];
      }
      if (method === 'plugin.commands') {
        return { commands: [FRESH_COMMAND], rejected: [] };
      }
      if (method === 'plugin.list') {
        return [];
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
    expect(call.mock.calls).toEqual([
      ['plugin.commands'],
      ['plugin.list'],
      ['expert.list', { workspaceId: 'w1' }],
    ]);
  });

  it('没有打开工作区时也重读插件命令表——命令表是进程级的', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.commands') {
        return { commands: [FRESH_COMMAND], rejected: [] };
      }
      if (method === 'plugin.list') {
        return [];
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
    expect(call.mock.calls).toEqual([['plugin.commands'], ['plugin.list']]);
  });

  it('目录变更后重读插件目录：停用插件的界面随之撤下', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.commands') {
        return { commands: [], rejected: [] };
      }
      if (method === 'plugin.list') {
        return [
          {
            id: '@fixture/fresh',
            version: '1.0.0',
            digest: 'sha256:fresh',
            source: 'bundled',
            state: 'disabled',
            capability: { title: '夹具', description: '合成插件夹具。', icon: null },
            surfaces: [],
          },
        ];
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
        envelope: { type: 'catalog', change: 'plugins' } as AgentEnvelope,
      });
    });

    await waitFor(() =>
      expect(result.current.state.pluginCatalog.map((row) => [row.id, row.state])).toEqual([
        ['@fixture/fresh', 'disabled'],
      ]),
    );
  });

  it('插件目录读失败时保留原表，不以空表覆盖', async () => {
    let rejectList: ((error: Error) => void) | undefined;
    let rejected = false;
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.commands') {
        return { commands: [], rejected: [] };
      }
      return new Promise((_resolve, reject) => {
        rejectList = reject;
      }).catch((error: unknown) => {
        rejected = true;
        throw error;
      });
    });
    const oldCatalog = {
      id: PLUGIN_ID,
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled' as const,
      state: 'active' as const,
      capability: { title: '夹具', description: '合成状态夹具。', icon: null },
      surfaces: [],
    };
    const oldCapabilities = capabilityRowsOf([listedPlugin('active')]);
    const bridge = bridgeOf(call);
    const { result } = renderHook(() => {
      const [state, dispatch] = useReducer(reduceLive, {
        ...emptyLive(),
        pluginCatalog: [oldCatalog],
        capabilities: oldCapabilities,
      });
      useCatalogInvalidation(bridge, '', state.catalogRevision, dispatch);
      return { state, dispatch };
    });

    act(() => {
      result.current.dispatch({
        type: 'envelope',
        envelope: { type: 'catalog', change: 'plugins' } as AgentEnvelope,
      });
    });

    await waitFor(() => expect(rejectList).toBeDefined());
    await act(async () => rejectList?.(new Error('plugin.list 不可用')));
    expect(rejected).toBe(true);
    await waitFor(() => expect(result.current.state.pluginCommandsRead).toBe('ok'));
    expect(result.current.state.pluginCatalog).toEqual([oldCatalog]);
    expect(result.current.state.capabilities).toEqual(oldCapabilities);
  });
});
