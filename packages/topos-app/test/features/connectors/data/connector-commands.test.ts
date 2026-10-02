import { connectorPort } from '@/features/connectors/data/connector-commands.js';
import { expect, it, vi } from 'vitest';

it('授权凭据仅通过宿主 RPC 提交，返回目录缺字段时拒绝', async () => {
  const call = vi
    .fn()
    .mockResolvedValue({ id: 'a1', status: 'waiting', provider: 'weixin', expiresAt: 42 });
  const port = connectorPort({ call });
  await port.begin('wecom', { botId: 'b1', secret: 'secret' });
  expect(call).toHaveBeenCalledWith('connector.auth.begin', {
    provider: 'wecom',
    credential: { botId: 'b1', secret: 'secret' },
  });
  call.mockResolvedValue({});
  await expect(port.load()).rejects.toThrow();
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
