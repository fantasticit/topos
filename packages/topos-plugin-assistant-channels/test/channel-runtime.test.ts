import { describe, expect, it, vi } from 'vitest';

import {
  createAssistantChannelRuntimeContributions,
  pendingDeliveryKey,
} from '@/channel-runtime.js';
import { createConnectorStore } from '@/store.js';
import type { ConnectorAdapter, ConnectorProvider } from '@/index.js';

function context(provider?: ConnectorProvider) {
  const files = new Map<string, string>();
  return {
    home: '/fixture-home',
    userId: 'u1',
    runtime: {
      docs: {
        read: async (key: string) => files.get(key) ?? null,
        write: async (key: string, value: string) => void files.set(key, value),
        delete: async (key: string) => void files.delete(key),
        list: async (prefix: string) => [...files.keys()].filter((key) => key.startsWith(prefix)),
      },
      blobs: {
        get: vi.fn(async () => new Uint8Array()),
        put: vi.fn(async () => ({ locator: 'blob:one', bytes: 0 })),
      },
      workspaceFs: { readBytes: vi.fn(async () => new Uint8Array()) },
      pathResolver: { realpath: (value: string) => value, readlink: vi.fn() },
    },
    extensionSlots: {
      consumers: () =>
        provider === undefined
          ? []
          : [
              {
                owner: { id: 'fixture', version: '1.0.0', generation: 1 },
                value: () => provider,
                release() {},
              },
            ],
    },
    workspace: {
      list: async () => [],
      rootOf: async () => '/workspace',
      saveFile: vi.fn(async () => ({ path: 'files/one.txt', bytes: 1 })),
      deleteFile: vi.fn(),
      renameFile: vi.fn(),
    },
    models: { require: vi.fn(async () => undefined) },
    agent: {
      session: vi.fn(),
      createSession: vi.fn(async () => undefined),
      submit: vi.fn(async () => undefined),
      readInputOutcome: vi.fn(),
      listPending: vi.fn(() => []),
      pending: vi.fn(),
      answer: vi.fn(() => false),
      cancel: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
    },
  };
}

function provider(send = vi.fn(async () => undefined)): ConnectorProvider {
  const definition = {
    id: 'fixture',
    name: '测试消息通道',
    description: '用于验证消息通道运行时。',
    auth: 'credentials' as const,
    capabilities: {
      receiveTasks: true,
      reply: true,
      sendProactive: 'supported' as const,
      groups: false,
    },
  };
  return {
    version: '1.0.0',
    definition,
    createAdapter: () =>
      ({
        definition,
        textLimit: 2_000,
        authorize: vi.fn(),
        receive: vi.fn(),
        send,
      }) as unknown as ConnectorAdapter,
  };
}

describe('消息通道 activation 运行时', () => {
  it('摘要 control 经过真实后台实例观察公开终态并投递到受控适配器', async () => {
    const send = vi.fn(async () => undefined);
    const runtime = context(provider(send));
    const cursor = { version: 1 as const, workspaceId: 'w1', positions: {} };
    const readTerminals = vi.fn(async () => ({
      terminals: [] as {
        workspaceId: string;
        sessionId: string;
        runId: string;
        inputId: string;
        seq: number;
        status: string;
      }[],
      cursor,
      hasMore: false,
    }));
    Object.assign(runtime.agent, { readTerminals });
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push(connection('fixture'));
      state.bindings.push(binding('b1', 'c1', 'u1'));
    });
    await store.writeSecret('c1', { token: 'credential' });
    const contributions = createAssistantChannelRuntimeContributions();
    const service = await contributions.background.start(runtime as never);
    try {
      await contributions.control.handle({ home: '' }, 'connector.summary.save', {
        id: 'p1',
        expectedRevision: 0,
        workspaceId: 'w1',
        bindingId: 'b1',
        enabled: true,
        events: ['completed'],
      });
      readTerminals.mockResolvedValue({
        terminals: [
          { workspaceId: 'w1', sessionId: 's1', inputId: 'i1', runId: 'r1', seq: 5, status: 'ok' },
        ],
        cursor,
        hasMore: false,
      });
      await waitFor(async () => send.mock.calls.length === 1, 1000);
      expect(
        await contributions.control.handle({ home: '' }, 'connector.summary.list', {}),
      ).toMatchObject({ policies: [{ id: 'p1', enabled: true, revision: 1 }] });
      expect((await store.read()).deliveries[0]).toMatchObject({
        summary: { policyId: 'p1', source: { inputId: 'i1' } },
        state: 'accepted',
      });
    } finally {
      await service.close();
    }
  });

  it('后台、控制与运行贡献共享同一实例，关闭后失效且可重新启动', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const first = await contributions.background.start(context() as never);

    await expect(contributions.control.handle({ home: '' }, 'connector.list', {})).resolves.toEqual(
      {
        catalog: [],
        connections: [],
        bindings: [],
        deliveries: [],
        workspaces: [],
      },
    );
    await expect(
      contributions.run.materialize({
        workspace: { workspaceId: 'w1' },
        model: {},
        policy: {},
      } as never),
    ).resolves.toEqual({});

    await first.close();
    await expect(contributions.control.handle({ home: '' }, 'connector.list', {})).rejects.toThrow(
      '尚未启动',
    );

    const second = await contributions.background.start(context() as never);
    await expect(contributions.control.handle({ home: '' }, 'connector.list', {})).resolves.toEqual(
      expect.objectContaining({ catalog: [] }),
    );
    await second.close();
  });

  it('启动后接管自动化待投递请求，结算后入队并删除请求', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const runtime = context(provider());
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '测试通道',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'configuration-required',
      });
      state.bindings.push({
        id: 'b1',
        connectionId: 'c1',
        workspaceId: 'w1',
        sessionId: 's1',
        sender: 'u1',
        conversation: 'u1',
        group: false,
      });
    });
    await store.writeSecret('c1', { token: 'credential' });
    const key = pendingDeliveryKey('u1', 'i1');
    await runtime.runtime.docs.write(
      key,
      JSON.stringify({ sessionId: 's1', workspaceId: 'w1', bindingId: 'b1', inputId: 'i1' }),
    );
    runtime.agent.readInputOutcome.mockResolvedValue({
      seen: true,
      settled: true,
      text: '完成',
      attachments: [],
    });

    const service = await contributions.background.start(runtime as never);
    await waitFor(async () => (await runtime.runtime.docs.read(key)) === null);

    expect((await store.read()).deliveries).toEqual([
      expect.objectContaining({ id: 'i1', bindingId: 'b1' }),
    ]);
    await service.close();
  });

  it('提供方暂时缺席时保留待投递记录，等待插件恢复', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const runtime = context();
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push(connection('retired'));
      state.bindings.push(binding('b1', 'c1', 'u1'));
    });
    const key = pendingDeliveryKey('u1', 'i1');
    const request = { sessionId: 's1', workspaceId: 'w1', bindingId: 'b1', inputId: 'i1' };
    await runtime.runtime.docs.write(key, JSON.stringify(request));
    runtime.agent.readInputOutcome.mockResolvedValue({
      seen: true,
      settled: true,
      text: '完成',
      attachments: [],
    });

    const service = await contributions.background.start(runtime as never);
    await waitFor(async () => runtime.agent.readInputOutcome.mock.calls.length > 0);

    expect(JSON.parse((await runtime.runtime.docs.read(key))!)).toEqual(request);
    await service.close();
  });

  it('单条目标不可用时标记原因，并继续投递同一轮的其他结果', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const runtime = context(provider());
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push(connection('fixture'));
      state.bindings.push(binding('blocked', 'c1', 'blocked'));
      state.bindings.push(binding('allowed', 'c1', 'u1'));
    });
    await store.writeSecret('c1', { token: 'credential' });
    const blockedKey = pendingDeliveryKey('u1', 'blocked-input');
    const allowedKey = pendingDeliveryKey('u1', 'allowed-input');
    await runtime.runtime.docs.write(
      blockedKey,
      JSON.stringify({
        sessionId: 's1',
        workspaceId: 'w1',
        bindingId: 'blocked',
        inputId: 'blocked-input',
      }),
    );
    await runtime.runtime.docs.write(
      allowedKey,
      JSON.stringify({
        sessionId: 's1',
        workspaceId: 'w1',
        bindingId: 'allowed',
        inputId: 'allowed-input',
      }),
    );
    runtime.agent.readInputOutcome.mockResolvedValue({
      seen: true,
      settled: true,
      text: '完成',
      attachments: [],
    });

    const service = await contributions.background.start(runtime as never);
    await waitFor(async () => (await runtime.runtime.docs.read(allowedKey)) === null);

    expect(JSON.parse((await runtime.runtime.docs.read(blockedKey))!)).toMatchObject({
      status: 'unavailable',
      output: '完成',
      reason: expect.any(String),
    });
    expect((await store.read()).deliveries).toEqual([
      expect.objectContaining({ id: 'allowed-input', bindingId: 'allowed' }),
    ]);
    await service.close();
  });

  it('提供方刷新失败时后台检查仍结算待投递结果', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const runtime = context(provider());
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push(connection('fixture'));
      state.bindings.push(binding('b1', 'c1', 'u1'));
    });
    await store.writeSecret('c1', { token: 'credential' });
    runtime.agent.readInputOutcome.mockResolvedValue({
      seen: true,
      settled: true,
      text: '完成',
      attachments: [],
    });
    const list = vi.spyOn(runtime.runtime.docs, 'list');
    const service = await contributions.background.start(runtime as never);
    try {
      await waitFor(async () => list.mock.calls.length > 0);
      const key = pendingDeliveryKey('u1', 'i1');
      await runtime.runtime.docs.write(
        key,
        JSON.stringify({ sessionId: 's1', workspaceId: 'w1', bindingId: 'b1', inputId: 'i1' }),
      );
      runtime.extensionSlots.consumers = () => {
        throw new Error('槽读取失败');
      };
      await waitFor(async () => (await runtime.runtime.docs.read(key)) === null, 500);
      expect((await store.read()).deliveries.map((one) => one.id)).toContain('i1');
    } finally {
      await service.close();
    }
  });

  it('运行物化只在当前工作区有绑定时贡献 connector_send', async () => {
    const contributions = createAssistantChannelRuntimeContributions();
    const runtime = context();
    const service = await contributions.background.start(runtime as never);
    const store = createConnectorStore(runtime.runtime.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'missing-provider',
        name: '测试通道',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'configuration-required',
      });
      state.bindings.push({
        id: 'b1',
        connectionId: 'c1',
        workspaceId: 'w1',
        sessionId: 's1',
        sender: 'u1',
        conversation: 'u1',
        group: false,
      });
    });
    const materialized = await contributions.run.materialize({
      workspace: { workspaceId: 'w1' },
      model: {},
      policy: {},
    } as never);
    const tools = contributions.tool.toolExtension({
      run: {
        signal: new AbortController().signal,
        session: { sessionId: 's1', workspace: { workspaceId: 'w1' } },
      },
      config: { extensions: materialized.extensions, ask: vi.fn() },
      knownToolNames: () => [],
      expertToolNames: () => undefined,
    } as never);

    expect(tools.map((tool) => tool.name)).toEqual(['connector_send']);
    expect(tools[0]?.uiPresentation).toEqual({
      title: '发送消息',
      tone: 'blue',
      icon: 'messages-square',
    });
    await service.close();
  });
});

function connection(providerId: string) {
  return {
    id: 'c1',
    provider: providerId,
    name: '测试通道',
    revision: 1,
    workspaceId: 'w1',
    receive: false,
    send: true,
    allowedSenders: ['u1'],
    allowedGroups: [] as string[],
    sandboxMode: 'workspace-write' as const,
    health: 'ready' as const,
  };
}

function binding(id: string, connectionId: string, sender: string) {
  return {
    id,
    connectionId,
    workspaceId: 'w1',
    sessionId: 's1',
    sender,
    conversation: sender,
    group: false,
  };
}

async function waitFor(predicate: () => Promise<boolean>, attempts = 50): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('等待条件未满足');
}
