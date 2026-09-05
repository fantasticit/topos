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
