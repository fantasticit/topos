import { describe, expect, it, vi } from 'vitest';
import type { PluginAgentAccess } from '@topos/plugin-node-api';
import { recoverInterruptedWork } from '@/engine-state.js';
import { createConnectorStore } from '@/store.js';
import { ConnectorEngine } from '@/engine.js';
import { createSummaryService } from '@/summary-policy.js';
import type { ConnectorAdapter } from '@/types.js';

async function setup() {
  const files = new Map<string, string>();
  const docs = {
    read: async (key: string) => files.get(key) ?? null,
    write: async (key: string, text: string) => {
      files.set(key, text);
    },
  };
  const store = createConnectorStore(docs, 'u1');
  await store.update((state) => {
    state.connections.push({
      id: 'c',
      name: '测试',
      provider: 'test',
      revision: 1,
      workspaceId: 'w',
      receive: true,
      send: true,
      allowedSenders: [],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    });
    state.bindings.push({
      id: 'b',
      connectionId: 'c',
      workspaceId: 'w',
      sessionId: 's',
      sender: 'sender',
      conversation: 'chat',
      group: false,
    });
  });
  await store.writeSecret('c', { token: 'private' });
  const send = vi.fn<ConnectorAdapter['send']>(async () => undefined);
  const adapter = {
    definition: { id: 'test', capabilities: { sendProactive: 'supported' } },
    textLimit: 2000,
    send,
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());
  const cursor = { version: 1 as const, workspaceId: 'w', positions: {} };
  const readTerminals = vi.fn<NonNullable<PluginAgentAccess['readTerminals']>>(async () => ({
    terminals: [],
    cursor,
    hasMore: false,
  }));
  const agent = { readTerminals } as unknown as PluginAgentAccess;
  const service = createSummaryService({
    docs,
    userId: 'u1',
    engine,
    agent,
    requireWorkspace: async () => undefined,
  });
  return { service, files, docs, agent, readTerminals, send, store, cursor, engine };
}

describe('状态摘要策略与投递', () => {
  it('先保存明确目标，分类不读正文，重放不重复发送，回执保留来源', async () => {
    const f = await setup();
    await f.service.save({
      id: 'p',
      expectedRevision: 0,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: true,
      events: ['completed', 'failed'],
    });
    f.readTerminals.mockResolvedValue({
      terminals: [
        {
          workspaceId: 'w',
          sessionId: 's',
          seq: 4,
          runId: 'r',
          inputId: 'i',
          status: 'ok',
          text: 'private',
          attachments: ['secret'],
        },
        { workspaceId: 'w', sessionId: 's', seq: 6, runId: 'cancel', status: 'interrupted' },
      ] as never,
      cursor: f.cursor,
      hasMore: false,
    });
    await f.service.tick();
    await f.engine.flush();
    await f.service.tick();
    await f.engine.flush();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]?.[2]).not.toContain('private');
    expect((await f.store.read()).deliveries).toMatchObject([
      { summary: { policyId: 'p', source: { runId: 'r', inputId: 'i' } }, state: 'accepted' },
    ]);
  });

  it('停用注销未发队列', async () => {
    const f = await setup();
    await f.service.save({
      id: 'p',
      expectedRevision: 0,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: true,
      events: ['failed'],
    });
    f.readTerminals.mockResolvedValue({
      terminals: [
        { workspaceId: 'w', sessionId: 's', seq: 3, runId: 'r', status: 'error' },
      ] as never,
      cursor: f.cursor,
      hasMore: false,
    });
    await f.service.tick();
    await f.service.save({
      id: 'p',
      expectedRevision: 1,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: false,
      events: ['failed'],
    });
    await f.engine.flush();
    expect(f.send).not.toHaveBeenCalled();
    expect((await f.store.read()).deliveries[0]?.state).toBe('cancelled');
  });

  it('目标作用域错误、旧 revision 与中止保存均不覆盖策略', async () => {
    const f = await setup();
    await expect(
      f.service.save({
        id: 'p',
        expectedRevision: 0,
        workspaceId: 'other',
        bindingId: 'b',
        enabled: true,
        events: ['completed'],
      }),
    ).rejects.toThrow();
    await f.service.save({
      id: 'p',
      expectedRevision: 0,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: true,
      events: ['completed'],
    });
    await expect(
      f.service.save({
        id: 'p',
        expectedRevision: 0,
        workspaceId: 'w',
        bindingId: 'b',
        enabled: false,
        events: [],
      }),
    ).rejects.toThrow();
    const signal = AbortSignal.abort();
    await expect(f.service.save({ id: 'p', expectedRevision: 1 }, signal)).rejects.toThrow();
    expect((await f.service.list()).policies).toMatchObject([{ enabled: true, revision: 1 }]);
  });
  it('游标落盘失败后重启重放不重复入队，发送中崩溃不自动重发', async () => {
    const f = await setup();
    await f.service.save({
      id: 'p',
      expectedRevision: 0,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: true,
      events: ['completed'],
    });
    f.readTerminals.mockResolvedValue({
      terminals: [{ workspaceId: 'w', sessionId: 's', runId: 'r', seq: 3, status: 'ok' }],
      cursor: f.cursor,
      hasMore: false,
    });
    const write = f.docs.write;
    let fail = true;
    vi.spyOn(f.docs, 'write').mockImplementation(async (key, text) => {
      if (fail && key.endsWith('summary-policies.json')) {
        fail = false;
        throw new Error('磁盘写失败');
      }
      await write(key, text);
    });
    await expect(f.service.tick()).rejects.toThrow();
    const resumed = createSummaryService({
      docs: f.docs,
      userId: 'u1',
      engine: f.engine,
      agent: f.agent,
      requireWorkspace: async () => undefined,
    });
    await resumed.tick();
    expect((await f.store.read()).deliveries).toHaveLength(1);
    await f.store.update((state) => {
      state.deliveries[0]!.state = 'sending';
    });
    await recoverInterruptedWork(f.store);
    await f.engine.flush();
    expect(f.send).not.toHaveBeenCalled();
    expect((await f.store.read()).deliveries[0]?.state).toBe('uncertain');
  });

  it('渠道缺席保留游标和可见问题，损坏策略不覆盖，缺凭据不能启用', async () => {
    const f = await setup();
    await f.service.save({
      id: 'p',
      expectedRevision: 0,
      workspaceId: 'w',
      bindingId: 'b',
      enabled: true,
      events: ['completed'],
    });
    f.readTerminals.mockClear();
    await f.store.writeSecret('c', undefined);
    await f.service.tick();
    expect(f.readTerminals).not.toHaveBeenCalled();
    expect((await f.service.list()).policies[0]).toMatchObject({
      issue: 'target-unavailable',
      cursor: f.cursor,
    });
    const key = [...f.files.keys()].find((one) => one.endsWith('summary-policies.json'))!;
    f.files.set(key, '{broken');
    await expect(f.service.list()).rejects.toThrow();
    await expect(f.service.save({ id: 'p' })).rejects.toThrow();
    expect(f.files.get(key)).toBe('{broken');
  });
});
