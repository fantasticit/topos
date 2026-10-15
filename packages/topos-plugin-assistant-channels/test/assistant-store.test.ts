import { describe, expect, it } from 'vitest';
import { assistantRoutingStore, assistantStore } from '@/assistant-store.js';
import { createConnectorStore } from '@/store.js';
import type { Connection } from '@/types.js';

const connection: Connection = {
  id: 'old',
  name: '助理',
  provider: 'feishu',
  revision: 3,
  workspaceId: 'workspace',
  sandboxMode: 'read-only',
  receive: true,
  send: true,
  health: 'ready',
  allowedSenders: ['sender'],
  allowedGroups: [],
};
function setup() {
  const memory = new Map<string, string>();
  const docs = {
    read: async (key: string) => memory.get(key) ?? null,
    write: async (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  return {
    docs,
    store: assistantStore(docs, 'local'),
    channels: createConnectorStore(docs, 'local'),
  };
}
describe('助理持久配置与迁移', () => {
  it('损坏的权限配置不能被读取为有效助理', async () => {
    const { docs, store } = setup();
    await docs.write(
      'users/local/assistants/state.json',
      JSON.stringify({
        version: 1,
        assistants: [
          {
            id: 'x',
            name: 'x',
            revision: 1,
            workspaceId: 'w',
            sandboxMode: 'danger-full-access',
            enabled: true,
            sessionId: 'assistant-x',
          },
        ],
      }),
    );
    await expect(store.list()).rejects.toThrow();
  });
  it('迁移保持只读，重启与重试复用映射，不合并同名连接', async () => {
    const { docs, store } = setup();
    const connections = [connection, { ...connection, id: 'second' }];
    const first = await store.migrate(connections);
    expect(first).toHaveLength(2);
    expect(first.map((one) => one.sandboxMode)).toEqual(['read-only', 'read-only']);
    expect(await assistantStore(docs, 'local').migrate(connections)).toEqual(first);
  });
  it('路由投影保留游标、身份、会话及用户收发意图', async () => {
    const { store, channels } = setup();
    await channels.update((state) => {
      state.connections.push(connection);
      state.cursors.old = 'cursor';
      state.bindings.push({
        id: 'b',
        connectionId: 'old',
        workspaceId: 'workspace',
        sessionId: 'connector-b',
        sender: 'sender',
        conversation: 'chat',
        group: false,
      });
    });
    const before = await channels.read();
    const route = assistantRoutingStore(channels, store);
    const first = await route.read();
    const profile = (await store.list())[0]!;
    expect(first.connections[0]?.targetSessionId).toBe(profile.sessionId);
    await store.save({ ...profile, workspaceId: 'next', enabled: false }, profile.revision);
    const next = await route.read();
    expect(next.connections[0]).toMatchObject({
      workspaceId: 'next',
      receive: true,
      suspended: true,
      assistantId: first.connections[0]?.assistantId,
      allowedSenders: ['sender'],
    });
    expect(next.bindings).toEqual(before.bindings);
    expect(next.cursors).toEqual(before.cursors);
    expect(await channels.readSecret('old')).toBeUndefined();
  });
  it('版本冲突不能覆盖更新，工作区变化建立新的本地会话', async () => {
    const { store } = setup();
    const first = (await store.migrate([connection]))[0]!;
    const next = await store.save({ ...first, workspaceId: 'other' }, first.revision);
    expect(next.sessionId).not.toBe(first.sessionId);
    await expect(store.save(first, first.revision)).rejects.toThrow();
    expect((await store.list())[0]?.workspaceId).toBe('other');
  });
});

it('最终写入时拒绝已删除助理的迟到通道引用，后续列表仍可读取', async () => {
  const { store, channels } = setup();
  const profile = (await store.migrate([connection]))[0]!;
  const route = assistantRoutingStore(channels, store);
  await store.remove(profile.id, profile.revision);
  await expect(
    route.update((state) => {
      state.connections.push({ ...connection, assistantId: profile.id });
    }),
  ).rejects.toThrow();
  expect((await route.read()).connections).toEqual([]);
});

it('旧版共享配置的通道分开续接，重建后仍复用各自会话并保持原权限', async () => {
  const { store, channels, docs } = setup();
  const original = await store.save({
    id: 'shared',
    name: '旧配置',
    workspaceId: 'workspace',
    sandboxMode: 'read-only',
    enabled: true,
  });
  await channels.update((state) => {
    state.connections.push(
      { ...connection, assistantId: original.id },
      { ...connection, id: 'second', assistantId: original.id },
    );
  });
  const first = await assistantRoutingStore(channels, store).read();
  expect(first.connections[0]?.targetSessionId).toBe(original.sessionId);
  expect(first.connections[1]?.targetSessionId).not.toBe(original.sessionId);
  expect(first.connections[1]?.assistantId).not.toBe(original.id);
  expect(first.connections.map((one) => one.sandboxMode)).toEqual(['read-only', 'read-only']);
  const again = await assistantRoutingStore(channels, assistantStore(docs, 'local')).read();
  expect(again.connections).toEqual(first.connections);
});
