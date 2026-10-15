import { describe, expect, it, vi } from 'vitest';

import {
  assistantChannelSurfacePort,
  loadAssistantChannelSurfaceContext,
} from '@/surface/surface-service.js';

function clientWith(reply: unknown = {}) {
  const call = vi.fn(async (_method: string, _params?: Readonly<Record<string, unknown>>) => reply);
  const callControl = vi.fn(
    async (_method: string, _params?: Readonly<Record<string, unknown>>) => reply,
  );
  return {
    client: {
      call,
      callControl,
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    },
    call,
    callControl,
  };
}

const listing = {
  catalog: [],
  connections: [],
  bindings: [],
  deliveries: [],
  workspaces: [],
};

describe('消息通道界面服务', () => {
  it('通道与助理动作只调用本插件声明的 control', async () => {
    const profile = { id: 'assistant-one', workspaceId: 'workspace-one', sessionId: 'session-one' };
    const { client, callControl } = clientWith();
    callControl.mockImplementation(async (method) => {
      if (method === 'connector.list') {
        return listing;
      }
      if (method === 'assistant.list') {
        return { assistants: [], workspaces: [] };
      }
      if (method.startsWith('assistant.')) {
        return profile;
      }
      return {};
    });
    const port = assistantChannelSurfacePort(client);

    await port.load();
    await port.assistants?.load();
    await port.assistants?.open('assistant-one');
    await port.begin('feishu', { appId: 'id', appSecret: 'secret' });
    const draft = {
      name: '销售消息',
      workspaceId: 'workspace-one',
      receive: true,
      send: true,
      allowedSenders: [],
      allowedGroups: [],
      sandboxMode: 'workspace-write' as const,
    };
    await port.configure('connection-one', draft, 3);
    await port.testSend('binding-one', 'connection-one');

    expect(callControl.mock.calls).toEqual([
      ['connector.list', {}],
      ['assistant.list', {}],
      ['assistant.open', { id: 'assistant-one' }],
      [
        'connector.auth.begin',
        { provider: 'feishu', credential: { appId: 'id', appSecret: 'secret' } },
      ],
      ['connector.configure', { id: 'connection-one', draft, revision: 3 }],
      ['connector.test-send', { id: 'connection-one', bindingId: 'binding-one' }],
    ]);
  });

  it('上下文只读取平台模型目录与导航句柄', async () => {
    const { client, call } = clientWith();
    call.mockImplementation(async (method) => {
      if (method === 'catalog.read') {
        return { items: [{ id: 'model-one', displayName: '主模型' }] };
      }
      return method === 'appearance.tokens'
        ? { scheme: 'dark' }
        : { targets: { configureModel: 'opaque:model' } };
    });

    await expect(loadAssistantChannelSurfaceContext(client)).resolves.toEqual({
      models: [{ id: 'model-one', displayName: '主模型' }],
      scheme: 'dark',
      targets: { configureModel: 'opaque:model' },
    });
    expect(call.mock.calls).toEqual([
      ['catalog.read', { kind: 'models' }],
      ['navigation.targets'],
      ['appearance.tokens'],
    ]);
  });

  it('拒绝把旧宿主的残缺响应当成插件数据使用', async () => {
    const { client } = clientWith({ connections: [] });
    const port = assistantChannelSurfacePort(client);

    await expect(port.load()).rejects.toThrow('消息通道数据格式无效');
  });
});
