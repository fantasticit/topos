import { expect, it, vi } from 'vitest';
import { createConnectorStore } from '@/store.js';
import { ConnectorEngine } from '@/engine.js';
import type { Binding, ConnectorAdapter, TaskDispatch } from '@/types.js';

it('多个通道共享宿主任务会话且串行执行，回复仍使用各自绑定', async () => {
  const files = new Map<string, string>();
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u',
  );
  await store.update((state) => {
    for (const id of ['c1', 'c2']) {
      state.connections.push({
        id,
        name: id,
        provider: 'test',
        revision: 1,
        workspaceId: 'w',
        targetSessionId: 'assistant-one',
        receive: true,
        send: true,
        allowedSenders: ['u'],
        allowedGroups: [],
        sandboxMode: 'read-only',
        health: 'ready',
      });
    }
  });
  await store.writeSecret('c1', { token: 'one' });
  await store.writeSecret('c2', { token: 'two' });
  const send = vi.fn().mockResolvedValue(undefined);
  const adapter: ConnectorAdapter = {
    definition: {
      id: 'test',
      name: 'test',
      description: '',
      auth: 'credentials',
      capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: false },
    },
    textLimit: 2048,
    authorize: vi.fn(),
    receive: vi.fn(),
    send,
  };
  let active = 0;
  const seen: Binding[] = [];
  const dispatch: TaskDispatch = async (_connection, binding) => {
    active += 1;
    expect(active).toBe(1);
    seen.push(binding);
    await Promise.resolve();
    active -= 1;
    return binding.connectionId;
  };
  const engine = new ConnectorEngine(store, [adapter], dispatch);
  for (const id of ['c1', 'c2']) {
    await engine.ingest(
      id,
      [{ id, sender: 'u', conversation: id, text: '任务', group: false }],
      id,
    );
  }
  await Promise.all([engine.drain(), engine.drain()]);
  expect(seen.map((one) => one.sessionId)).toEqual(['assistant-one', 'assistant-one']);
  expect(new Set(seen.map((one) => one.id)).size).toBe(2);
  expect((await store.read()).deliveries.map((one) => one.connectionId).sort()).toEqual([
    'c1',
    'c2',
  ]);
  expect(send).toHaveBeenCalledTimes(2);
});
