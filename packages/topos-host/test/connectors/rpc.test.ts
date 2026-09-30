import { expect, it, vi } from 'vitest';

import { handleConnector } from '@/connectors/rpc.js';
import { connectorManagerFor, startConnectorServices } from '@/connectors/wiring.js';

import { openWorkspace, provisionModel, withHost } from '../support.js';
import { withFixtureConnectorHost } from './provider-fixture.js';

it('客户端未指定连接器权限时按工作区可写保存', async () => {
  await withFixtureConnectorHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const manager = connectorManagerFor(host);
    const configure = vi.spyOn(manager, 'configure').mockImplementation(async (id, draft) => ({
      ...draft,
      id,
      provider: 'weixin',
      revision: 1,
      health: 'ready',
    }));
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth-1',
        draft: {
          name: '微信',
          workspaceId: 'w1',
          receive: true,
          send: true,
          allowedSenders: [],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({ sandboxMode: 'workspace-write' });
    } finally {
      await stop();
    }
  });
});

it('客户端明确选择只读时保持只读', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const manager = connectorManagerFor(host);
    const configure = vi.spyOn(manager, 'configure').mockImplementation(async (id, draft) => ({
      ...draft,
      id,
      provider: 'weixin',
      revision: 1,
      health: 'ready',
    }));
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth-1',
        draft: {
          name: '微信',
          workspaceId: 'w1',
          sandboxMode: 'read-only',
          receive: true,
          send: true,
          allowedSenders: [],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({ sandboxMode: 'read-only' });
    } finally {
      await stop();
    }
  });
});

it('连接器控制面把授权、状态、更新、重试、测试发送与删除交给管理器', async () => {
  await withFixtureConnectorHost(async (host) => {
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const manager = connectorManagerFor(host);
    const begin = vi.spyOn(manager, 'begin').mockResolvedValue({
      id: 'auth-1',
      provider: 'fixture',
      status: 'waiting',
      expiresAt: Date.now() + 60_000,
    });
    const poll = vi.spyOn(manager, 'poll').mockResolvedValue({
      id: 'auth-1',
      provider: 'fixture',
      status: 'confirmed',
      expiresAt: Date.now() + 60_000,
    });
    const cancel = vi.spyOn(manager, 'cancel').mockImplementation(() => undefined);
    const update = vi.spyOn(manager, 'update').mockResolvedValue(undefined);
    const retry = vi.spyOn(manager, 'retry').mockResolvedValue(undefined);
    const remove = vi.spyOn(manager, 'remove').mockResolvedValue(undefined);
    const queue = vi.spyOn(manager.engine, 'queueDelivery').mockResolvedValue('delivery-1');
    const flush = vi.spyOn(manager.engine, 'flush').mockResolvedValue(undefined);
    try {
      const listed = await handleConnector(host, 'connector.list', {});
      expect(listed).toMatchObject({ catalog: expect.any(Array), workspaces: expect.any(Array) });
      await handleConnector(host, 'connector.auth.begin', {
        provider: 'fixture',
        credential: { ignored: 'secret' },
        connectionId: 'c1',
      });
      expect(begin).toHaveBeenCalledWith('fixture', {}, 'c1');
      await handleConnector(host, 'connector.auth.status', { id: 'auth-1', code: '123456' });
      expect(poll).toHaveBeenCalledWith('auth-1', '123456');
      await handleConnector(host, 'connector.auth.cancel', { id: 'auth-1' });
      expect(cancel).toHaveBeenCalledWith('auth-1');
      await handleConnector(host, 'connector.update', {
        id: 'c1',
        revision: 2,
        receive: false,
        send: true,
      });
      expect(update).toHaveBeenCalledWith('c1', 2, { receive: false, send: true });
      await handleConnector(host, 'connector.retry', { id: 'delivery-1', confirmed: true });
      expect(retry).toHaveBeenCalledWith('delivery-1', true);
      await handleConnector(host, 'connector.test-send', { id: 'c1', bindingId: 'b1' });
      expect(queue).toHaveBeenCalledWith('b1', expect.any(String), 'test:c1');
      expect(flush).toHaveBeenCalled();
      await handleConnector(host, 'connector.remove', { id: 'c1', revision: 3 });
      expect(remove).toHaveBeenCalledWith('c1', 3);
    } finally {
      await stop();
    }
  });
});

it('连接器控制面拒绝未知提供方、非法权限、非法成员和非法版本', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const draft = {
      name: '微信',
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: [],
      allowedGroups: [],
    };
    try {
      await expect(
        handleConnector(host, 'connector.auth.begin', { provider: 'missing' }),
      ).rejects.toThrow('此连接器当前不可用');
      await expect(
        handleConnector(host, 'connector.configure', {
          id: 'auth-1',
          draft: { ...draft, sandboxMode: 'unrestricted' },
        }),
      ).rejects.toThrow('请选择只读或工作区写入权限');
      await expect(
        handleConnector(host, 'connector.configure', {
          id: 'auth-1',
          draft: { ...draft, allowedSenders: [''] },
        }),
      ).rejects.toThrow('成员或群标识格式无效');
      await expect(
        handleConnector(host, 'connector.update', {
          id: 'c1',
          revision: 0,
          receive: true,
          send: true,
        }),
      ).rejects.toThrow('连接版本无效');
      await expect(handleConnector(host, 'connector.unknown', { id: 'c1' })).rejects.toThrow(
        '无法识别连接器操作',
      );
    } finally {
      await stop();
    }
  });
});
