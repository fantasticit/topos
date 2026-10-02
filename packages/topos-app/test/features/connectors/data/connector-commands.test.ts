import { connectorPort } from '@/features/connectors/data/connector-commands.js';
import { expect, it, vi } from 'vitest';

it('授权凭据仅通过宿主 RPC 提交，返回目录缺字段时拒绝', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce([
      { id: '@fixture/channels', controls: ['connector.auth.begin', 'connector.list'] },
    ])
    .mockResolvedValueOnce({ id: 'a1', status: 'waiting', provider: 'weixin', expiresAt: 42 });
  const port = connectorPort({ call });
  await port.begin('wecom', { botId: 'b1', secret: 'secret' });
  expect(call).toHaveBeenNthCalledWith(2, 'plugin.call', {
    pluginId: '@fixture/channels',
    method: 'connector.auth.begin',
    params: { provider: 'wecom', credential: { botId: 'b1', secret: 'secret' } },
  });
  call.mockResolvedValueOnce([
    { id: '@fixture/channels', controls: ['connector.auth.begin', 'connector.list'] },
  ]);
  call.mockResolvedValueOnce({});
  await expect(port.load()).rejects.toThrow();
});

it('全部消息通道操作只经目录发现的通用 control 入口调用', async () => {
  const controls = [
    'connector.list',
    'connector.auth.begin',
    'connector.auth.status',
    'connector.auth.cancel',
    'connector.configure',
    'connector.update',
    'connector.remove',
    'connector.test-send',
    'connector.retry',
  ];
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.list') {
      return [{ id: '@fixture/channels', controls }];
    }
    const control = (params?.method as string | undefined) ?? '';
    return control === 'connector.list'
      ? { catalog: [], connections: [], bindings: [], deliveries: [], workspaces: [] }
      : {};
  });
  const port = connectorPort({ call });
  const connection = {
    id: 'c1',
    provider: 'fixture',
    name: '测试通道',
    revision: 2,
    workspaceId: 'w1',
    receive: true,
    send: true,
    allowedSenders: [],
    allowedGroups: [],
    sandboxMode: 'workspace-write' as const,
    health: 'ready' as const,
  };

  await port.load();
  await port.begin('fixture', { token: 'secret' }, 'c1');
  await port.poll('auth-1', '1234');
  await port.cancel('auth-1');
  await port.configure('c1', { name: '测试通道' } as never, 2);
  await port.update(connection, false, true);
  await port.remove(connection);
  await port.testSend('b1', 'delivery-1');
  await port.retry('delivery-1', true);

  expect(
    call.mock.calls
      .filter(([method]) => method === 'plugin.call')
      .map(([, params]) => (params as { method: string }).method),
  ).toEqual(controls);
  expect(call.mock.calls.some(([method]) => method.startsWith('connector.'))).toBe(false);
});

it('默认助理按目录声明发现 control 所有者并经通用入口调用', async () => {
  const profile = { id: 'local', name: '本地助理', workspaceId: 'w1' };
  const call = vi.fn(async (method: string) => {
    if (method === 'plugin.list') {
      return [{ id: '@fixture/assistant', controls: ['assistant.local'] }];
    }
    return profile;
  });
  const port = connectorPort({ call });
  const assistants = port.assistants;
  const local = assistants?.local;
  if (local === undefined) {
    throw new Error('测试夹具缺少助理端口');
  }

  await expect(local('w1')).resolves.toEqual(profile);
  expect(call).toHaveBeenNthCalledWith(1, 'plugin.list');
  expect(call).toHaveBeenNthCalledWith(2, 'plugin.call', {
    pluginId: '@fixture/assistant',
    method: 'assistant.local',
    params: { workspaceId: 'w1' },
  });
});

it('打开助理经目录驱动的通用 control 调用', async () => {
  const call = vi.fn(async (method: string) =>
    method === 'plugin.list'
      ? [{ id: '@fixture/assistant', controls: ['assistant.open'] }]
      : { id: 'selected' },
  );
  const open = connectorPort({ call }).assistants?.open;
  if (open === undefined) {
    throw new Error('测试夹具缺少助理端口');
  }

  await open('selected');

  expect(call).toHaveBeenNthCalledWith(2, 'plugin.call', {
    pluginId: '@fixture/assistant',
    method: 'assistant.open',
    params: { id: 'selected' },
  });
});

it('列举与删除助理均经目录驱动的通用 control 调用', async () => {
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/assistant',
          controls: ['assistant.list', 'assistant.remove'],
        },
      ];
    }
    return params?.method === 'assistant.list'
      ? { assistants: [], workspaces: [] }
      : { removed: true };
  });
  const assistants = connectorPort({ call }).assistants;
  if (assistants === undefined) {
    throw new Error('测试夹具缺少助理端口');
  }

  await assistants.load();
  await assistants.remove('removed', 3);

  expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toEqual([
    [
      'plugin.call',
      {
        pluginId: '@fixture/assistant',
        method: 'assistant.list',
      },
    ],
    [
      'plugin.call',
      {
        pluginId: '@fixture/assistant',
        method: 'assistant.remove',
        params: { id: 'removed', revision: 3 },
      },
    ],
  ]);
});

it('保存助理经目录驱动的通用 control 调用', async () => {
  const draft = { id: 'saved', name: '助理', workspaceId: 'w1' };
  const call = vi.fn(async (method: string) =>
    method === 'plugin.list' ? [{ id: '@fixture/assistant', controls: ['assistant.save'] }] : draft,
  );
  const save = connectorPort({ call }).assistants?.save;
  if (save === undefined) {
    throw new Error('测试夹具缺少助理端口');
  }

  await save(draft);

  expect(call).toHaveBeenNthCalledWith(2, 'plugin.call', {
    pluginId: '@fixture/assistant',
    method: 'assistant.save',
    params: draft,
  });
});
