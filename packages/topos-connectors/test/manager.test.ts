import { expect, it, vi } from 'vitest';
import { ConnectorManager } from '@/manager.js';
import { ConnectorEngine } from '@/engine.js';
import { createConnectorStore } from '@/store.js';
import type { ConnectorAdapter } from '@/types.js';

it('已取消授权的迟到结果不能保存连接凭据', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (k) => files.get(k) ?? null,
      write: async (k, v) => {
        files.set(k, v);
      },
    },
    'u1',
  );
  let finish!: (value: { status: 'confirmed'; credential: { token: string } }) => void;
  const adapter = {
    definition: { id: 'test' },
    authorize: async (id: string) => ({
      state: { id, provider: 'test', status: 'waiting', expiresAt: Date.now() + 1000 },
      poll: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      close: vi.fn(),
    }),
  } as unknown as ConnectorAdapter;
  const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));
  const auth = await manager.begin('test', {});
  const polling = manager.poll(auth.id);
  manager.cancel(auth.id);
  finish({ status: 'confirmed', credential: { token: 'secret' } });
  expect((await polling).status).toBe('cancelled');
  expect((await store.read()).connections).toHaveLength(0);
  expect(await store.readSecret(auth.id)).toBeUndefined();
});

it('保存期间取消授权，不残留凭据或启用连接', async () => {
  const files = new Map<string, string>();
  let release!: () => void;
  let entered!: () => void;
  const writing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let firstWrite = true;
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        if (key === 'secrets.json' && firstWrite) {
          firstWrite = false;
          entered();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        files.set(key, text);
      },
    },
    'u1',
  );
  const adapter = {
    definition: { id: 'test', auth: 'credentials', capabilities: { groups: true } },
    authorize: async (id: string) => ({
      state: {
        id,
        provider: 'test',
        status: 'confirmed',
        account: 'u1',
        expiresAt: Date.now() + 300000,
      },
      poll: async () => ({ status: 'confirmed', account: 'u1', credential: { token: 'secret' } }),
      close: vi.fn(),
    }),
  } as unknown as ConnectorAdapter;
  const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));
  const auth = await manager.begin('test', {});
  const pending = manager.configure(auth.id, {
    name: '测试',
    workspaceId: 'w1',
    receive: true,
    send: true,
    allowedSenders: ['u1'],
    allowedGroups: [],
    sandboxMode: 'read-only',
  });
  await writing;
  manager.cancel(auth.id);
  release();
  await expect(pending).rejects.toThrow();
  expect((await store.read()).connections).toHaveLength(0);
  expect(files.get('secrets.json')).not.toContain('secret');
});

it('暂停接收时关闭适配器通道，恢复时记录拒收边界', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u1',
  );
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider: 'test',
      name: '测试',
      revision: 1,
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    });
  });
  await store.writeSecret('c1', { token: 'secret' });
  const close = vi.fn();
  const adapter = { definition: { id: 'test' }, close } as unknown as ConnectorAdapter;
  const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));
  await manager.update('c1', 1, { receive: false, send: true });
  expect(close).toHaveBeenCalledWith({ token: 'secret' });
  await manager.update('c1', 2, { receive: true, send: true });
  expect((await store.read()).connections[0]?.receiveAfter).toEqual(expect.any(Number));
});

/**
 * **提供方插件被停用之后，这条连接仍然必须删得掉。**
 *
 * `retireAdapters` 把这类连接置为 `configuration-required`，而界面上对它唯一的补救
 * 就是删除。`removeNow` 一度先提交删除、再无条件 `engine.adapter(provider)` 去关通道，
 * 而这个查找在提供方不在注册表时是抛异常的：抛出之后，连接记录已经没了，
 * `writeSecret(id, undefined)` 与 `context:*` 的清理却都不会执行——**凭据留在磁盘上**。
 */
it('提供方插件已停用时仍能删除连接，并清干净凭据与会话上下文', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u1',
  );
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider: 'retired',
      name: '已停用的连接器',
      revision: 1,
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'configuration-required',
    });
    state.bindings.push({
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 'connector-b1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
  await store.writeSecret('c1', { token: 'secret' });
  await store.writeSecret('context:b1', { token: 'context' });
  // 注册表里只剩另一个提供方：这正是插件被关掉之后的形态。
  const adapter = { definition: { id: 'test' }, close: vi.fn() } as unknown as ConnectorAdapter;
  const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));

  await manager.remove('c1', 1);

  expect((await store.read()).connections).toHaveLength(0);
  expect(await store.readSecret('c1')).toBeUndefined();
  expect(await store.readSecret('context:b1')).toBeUndefined();
});

/** 同一形态的第二处：停用之后暂停接收，状态已经改了，不许再从关通道那一步抛出来。 */
it('提供方插件已停用时仍能暂停接收', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u1',
  );
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider: 'retired',
      name: '已停用的连接器',
      revision: 1,
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'configuration-required',
    });
  });
  await store.writeSecret('c1', { token: 'secret' });
  const manager = new ConnectorManager(new ConnectorEngine(store, [], vi.fn()));

  await manager.update('c1', 1, { receive: false, send: true });

  expect((await store.read()).connections[0]?.receive).toBe(false);
});
