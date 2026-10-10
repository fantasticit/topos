import { describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  hostConnectorPortOf,
  loadAutomationSurfaceContext,
  surfaceConnectorPortOf,
} from '@/surface/standalone-context.js';

function clientOf(call: PluginSurfaceClient['call']): PluginSurfaceClient {
  return {
    call,
    callControl: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  };
}

describe('定时任务独立界面上下文', () => {
  it('只经固定平台能力取得编辑器所需目录与偏好', async () => {
    const call = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      if (method === 'workspace.list') {
        return { currentWorkspaceId: 'one', workspaces: [{ id: 'one', name: '一号工作区' }] };
      }
      if (method === 'preference.read') {
        return { key: 'keepAwake', value: true };
      }
      if (method === 'navigation.targets') {
        return { targets: { configureModel: 'opaque:model', skills: 'opaque:skills' } };
      }
      if (method === 'catalog.read' && params?.kind === 'models') {
        return {
          items: [
            {
              id: 'model-one',
              channelId: 'channel-one',
              displayName: '模型一',
              channelDisplayName: '渠道一',
              remoteModelId: 'remote-one',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: { purpose: 'chat' },
              references: [],
            },
          ],
        };
      }
      if (method === 'catalog.read' && params?.kind === 'assets') {
        return { items: [{ kind: 'skill', id: 'skill-one', workspaceId: 'one' }] };
      }
      return {
        items: [
          {
            kind: 'expert',
            id: 'expert-one',
            lead: 'expert-one',
            members: ['expert-one'],
            skills: [],
            provider: 'expert-package',
          },
        ],
      };
    });

    const context = await loadAutomationSurfaceContext(clientOf(call));

    expect(context.workspaces).toEqual([{ id: 'one', name: '一号工作区' }]);
    expect(context.models.map((model) => model.id)).toEqual(['model-one']);
    expect(context.assets.map((asset) => asset.id)).toEqual(['skill-one']);
    expect(context.summons.map((summon) => summon.id)).toEqual(['expert-one']);
    expect(context.keepAwake).toBe(true);
    expect(context.targets).toEqual({
      configureModel: 'opaque:model',
      skills: 'opaque:skills',
    });
  });

  it('连接器端口按需读取目录并剔除无效记录', async () => {
    const call = vi.fn(async () => ({
      bindings: [
        {
          id: 'binding-one',
          workspaceId: 'one',
          connectionId: 'connection-one',
          conversation: 'room-one',
        },
        { id: 3 },
      ],
      connections: [
        { id: 'connection-one', name: '连接一', send: true },
        { id: 'broken', name: '损坏记录' },
      ],
    }));

    const result = await surfaceConnectorPortOf(clientOf(call)).load();

    expect(call).toHaveBeenCalledWith('catalog.read', { kind: 'plugin', id: 'connectors' });
    expect(result.bindings.map((binding) => binding.id)).toEqual(['binding-one']);
    expect(result.connections.map((connection) => connection.id)).toEqual(['connection-one']);
  });

  it('进程内界面经 Host 通用插件目录方法读取连接器', async () => {
    const call = vi.fn(async () => ({ bindings: [], connections: [] }));

    await hostConnectorPortOf({ call }).load();

    expect(call).toHaveBeenCalledWith('plugin.catalog.read', { id: 'connectors' });
  });
});
