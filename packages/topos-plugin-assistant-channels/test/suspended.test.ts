import { expect, it, vi } from 'vitest';
import { ConnectorEngine } from '@/engine.js';
import { createConnectorStore } from '@/store.js';
import type { ConnectorAdapter } from '@/types.js';

it('暂停期间保存运行结果，恢复后发送且不重复执行任务', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, value) => {
        files.set(key, value);
      },
    },
    'local',
  );
  await store.update((state) =>
    state.connections.push({
      id: 'c',
      name: 'c',
      provider: 'fake',
      revision: 1,
      workspaceId: 'w',
      receive: true,
      send: true,
      allowedSenders: ['u'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    }),
  );
  await store.writeSecret('c', { token: 'token' });
  let finish!: (value: string) => void;
  const result = new Promise<string>((resolve) => {
    finish = resolve;
  });
  let started!: () => void;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const dispatch = vi.fn(() => {
    started();
    return result;
  });
  const send = vi.fn().mockResolvedValue(undefined);
  const adapter: ConnectorAdapter = {
    definition: {
      id: 'fake',
      name: 'fake',
      description: '',
      auth: 'credentials',
      capabilities: { receiveTasks: true, reply: true, groups: false, sendProactive: 'supported' },
    },
    textLimit: 1000,
    authorize: vi.fn(),
    receive: vi.fn(),
    send,
  };
  const engine = new ConnectorEngine(store, [adapter], dispatch);
  await engine.ingest(
    'c',
    [{ id: 'message', sender: 'u', conversation: 'chat', text: 'task', group: false }],
    'cursor',
  );
  const drained = engine.drain();
  await running;
  await store.update((state) => {
    state.connections[0]!.suspended = true;
  });
  finish('result');
  await drained;
  await engine.flush();
  expect((await store.read()).deliveries).toHaveLength(1);
  expect(send).not.toHaveBeenCalled();
  await store.update((state) => {
    state.connections[0]!.suspended = false;
  });
  await engine.drain();
  await engine.flush();
  expect(send).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledOnce();
});

it('分片之间暂停后保留进度，恢复仅发送剩余分片', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, value) => {
        files.set(key, value);
      },
    },
    'local',
  );
  await store.update((state) =>
    state.connections.push({
      id: 'c',
      name: 'c',
      provider: 'fake',
      revision: 1,
      workspaceId: 'w',
      receive: true,
      send: true,
      allowedSenders: ['u'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    }),
  );
  await store.writeSecret('c', { token: 'token' });
  const send = vi.fn(async () => {
    if (send.mock.calls.length === 1) {
      await store.update((state) => {
        state.connections[0]!.suspended = true;
      });
    }
  });
  const engine = new ConnectorEngine(
    store,
    [
      {
        definition: {
          id: 'fake',
          name: 'fake',
          description: '',
          auth: 'credentials',
          capabilities: {
            receiveTasks: true,
            reply: true,
            groups: false,
            sendProactive: 'supported',
          },
        },
        textLimit: 4,
        authorize: vi.fn(),
        receive: vi.fn(),
        send,
      },
    ],
    async () => 'abcdefghijkl',
  );
  await engine.ingest(
    'c',
    [{ id: 'm', sender: 'u', conversation: 'chat', text: 'task', group: false }],
    'cursor',
  );
  await engine.drain();
  await engine.flush();
  expect(send).toHaveBeenCalledOnce();
  const [delivery] = (await store.read()).deliveries;
  expect(delivery).toMatchObject({ state: 'pending', acceptedParts: 1 });
  await store.update((state) => {
    state.connections[0]!.suspended = false;
  });
  await engine.flush();
  expect(send).toHaveBeenCalledTimes(delivery!.parts.length);
  expect((await store.read()).deliveries[0]?.state).toBe('accepted');
});
