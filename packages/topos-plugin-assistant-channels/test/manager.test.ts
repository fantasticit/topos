import { expect, it, vi } from 'vitest';
import { ConnectorManager } from '@/manager.js';
import { ConnectorEngine } from '@/engine.js';
import { createConnectorStore } from '@/store.js';
import type { ConnectorAdapter } from '@/types.js';

it.each([
  { auth: 'qr', account: undefined, mode: undefined, expected: [] },
  { auth: 'qr', account: 'u1', mode: undefined, expected: ['u1'] },
  { auth: 'credentials', account: 'u1', mode: undefined, expected: ['member-1'] },
  { auth: 'qr', account: undefined, mode: 'allowlist', expected: ['member-1'] },
  { auth: 'qr', account: 'u1', mode: 'allowlist', expected: ['member-1'] },
  { auth: 'credentials', account: 'u1', mode: 'authenticated-account', expected: ['u1'] },
] as const)(
  '授权后保存来源名单（$auth，模式 $mode，账号 $account）',
  async ({ auth, account, mode, expected }) => {
    const files = new Map<string, string>();
    const store = createConnectorStore(
      {
        read: async (key) => files.get(key) ?? null,
        write: async (key, value) => {
          files.set(key, value);
        },
      },
      'u1',
    );
    const adapter: ConnectorAdapter = {
      definition: {
        id: 'test',
        name: '测试通道',
        description: '',
        auth,
        ...(mode === undefined
          ? {}
          : {
              setup: {
                title: '测试',
                instructions: '测试',
                credentialFields: [],
                senderMode: mode,
              },
            }),
        capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: true },
      },
      textLimit: 2048,

      authorize: async (id) => ({
        state: { id, provider: 'test', status: 'waiting', expiresAt: Date.now() + 10_000 },
        poll: async () => ({
          status: 'confirmed',
          ...(account === undefined ? {} : { account }),
          credential: { token: 'test' },
        }),
        close: vi.fn(),
      }),
      receive: vi.fn(),
      send: vi.fn(),
    };
    const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));
    const attempt = await manager.begin('test', {});
    await manager.poll(attempt.id);
    await manager.configure(attempt.id, {
      name: '测试',
      workspaceId: 'w1',
      receive: false,
      send: true,
      allowedSenders: ['member-1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
    });
    expect((await store.read()).connections[0]?.allowedSenders).toEqual(expected);
  },
);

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

/**
 * **授权已失效的连接不许重试投递。**
 *
 * 序列：投递因令牌失效停在 `uncertain`，连接标成 `auth-required`。用户不先重新授权
 * 就点"核对后重新发送"——`retry` 从前只看 `send`，于是放行：引擎从未前进的
 * `acceptedParts` 重发该分片，适配器内部把文字重发一遍（**对方会话里第二条重复消息**），
 * 紧接着又拿到令牌失效，回到 `uncertain`。用户既制造了重复、又没发成功。
 */
it('连接需要重新授权时拒绝重试投递，并说清下一步', async () => {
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
      health: 'auth-required',
    });
    state.deliveries.push({
      id: 'd1',
      connectionId: 'c1',
      bindingId: 'b1',
      text: '结果',
      createdAt: 1,
      parts: ['结果'],
      acceptedParts: 0,
      attempts: 1,
      nextAttemptAt: 0,
      state: 'uncertain',
    });
  });
  const adapter = { definition: { id: 'test' }, textLimit: 2048 } as unknown as ConnectorAdapter;
  const manager = new ConnectorManager(new ConnectorEngine(store, [adapter], vi.fn()));

  await expect(manager.retry('d1', true)).rejects.toThrow();

  expect((await store.read()).deliveries[0]?.state).toBe('uncertain');
});
