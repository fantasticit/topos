import { expect, it, vi } from 'vitest';
import { createConnectorStore } from '@/store.js';
import { ConnectorEngine } from '@/engine.js';
import type { ConnectorAdapter } from '@/types.js';

it('新任务从答复队列恢复执行，被取代运行不产生投递', async () => {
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
  await store.update((s) => {
    s.connections.push({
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
  await store.writeSecret('c1', { token: 'token' });
  const adapter: ConnectorAdapter = {
    definition: {
      id: 'test',
      name: '测试',
      description: '',
      auth: 'credentials',
      capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: false },
    },
    textLimit: 2048,
    authorize: vi.fn(),
    receive: vi.fn(),
    send: vi.fn().mockResolvedValue(undefined),
  };

  const run = vi.fn(async () => ({ text: '', suppressReply: true }));
  const answer = vi.fn(async () => 'task' as const);
  const engine = new ConnectorEngine(
    store,
    [adapter],
    Object.assign(run, { pendingAnswerId: () => 'old', answer }),
  );
  await engine.ingest(
    'c1',
    [{ id: 'new', sender: 'u1', conversation: 'u1', group: false, text: '现在几点' }],
    'cursor',
  );
  await engine.drain();
  const state = await store.read();
  expect(answer).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(state.inbox[0]).toMatchObject({ purpose: 'task', state: 'completed' });
  expect(state.inbox[0]?.answerRequestId).toBeUndefined();
  expect(state.deliveries).toHaveLength(0);
  expect(adapter.send).not.toHaveBeenCalled();
});

it('答复快照取出后被重分类，不能再认领为旧答复', async () => {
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
  await store.update((s) => {
    s.connections.push({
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
  await store.writeSecret('c1', { token: 'token' });
  const adapter: ConnectorAdapter = {
    definition: {
      id: 'test',
      name: '测试',
      description: '',
      auth: 'credentials',
      capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: false },
    },
    textLimit: 2048,
    authorize: vi.fn(),
    receive: vi.fn(),
    send: vi.fn().mockResolvedValue(undefined),
  };

  const dispatch = vi.fn(async () => '结果');
  const answer = vi.fn(async () => undefined);
  const initial = new ConnectorEngine(store, [adapter], dispatch);
  await initial.ingest(
    'c1',
    [{ id: 'new', sender: 'u1', conversation: 'u1', group: false, text: '新问题' }],
    'cursor',
  );
  await store.update((state) => {
    state.inbox[0]!.purpose = 'answer';
    state.inbox[0]!.answerRequestId = 'old';
  });
  const originalUpdate = store.update.bind(store);
  let interleave = true;
  store.update = async (change) => {
    if (interleave) {
      interleave = false;
      await originalUpdate((state) => {
        state.inbox[0]!.purpose = 'task';
        delete state.inbox[0]!.answerRequestId;
      });
    }
    return originalUpdate(change);
  };
  const engine = new ConnectorEngine(store, [adapter], Object.assign(dispatch, { answer }));
  await engine.drain();
  expect(answer).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect((await store.read()).inbox[0]?.state).toBe('completed');
});
