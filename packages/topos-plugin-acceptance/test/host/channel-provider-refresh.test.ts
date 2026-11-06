import {
  ASSISTANT_CONNECTOR_SLOT,
  createAssistantChannelRuntimeContributions,
  createConnectorStore,
  type ConnectorProvider,
} from '@topos/plugin-assistant-channels';
import {
  createPluginContributionRegistry,
  createPluginExtensionSlotAccess,
} from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

const owner = { id: '@fixture/channels', version: '1.0.0', generation: 1 };
const contributor = { id: '@fixture/provider', version: '1.0.0', generation: 1 };

function provider(
  id = 'fixture',
  send = vi.fn(async () => undefined),
  close = vi.fn(),
): ConnectorProvider {
  const definition = {
    id,
    name: '测试通道',
    description: '用于验证提供方变化。',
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
    createAdapter: () => ({
      definition,
      textLimit: 2_000,
      authorize: vi.fn(),
      receive: vi.fn(),
      send,
      close,
    }),
  };
}

function fixture() {
  const registry = createPluginContributionRegistry();
  registry.register(owner, 'provided-slot', ASSISTANT_CONNECTOR_SLOT, {
    cardinality: 'many',
    scope: 'process',
  });
  const files = new Map<string, string>();
  const docs = {
    read: async (key: string) => files.get(key) ?? null,
    write: async (key: string, value: string) => void files.set(key, value),
    delete: async (key: string) => void files.delete(key),
    list: async (prefix: string) => [...files.keys()].filter((key) => key.startsWith(prefix)),
  };
  const context = {
    home: '/fixture-home',
    userId: 'u1',
    runtime: {
      docs,
      blobs: { get: vi.fn(async () => new Uint8Array()), put: vi.fn() },
      workspaceFs: { readBytes: vi.fn() },
      pathResolver: { realpath: (value: string) => value, readlink: vi.fn() },
    },
    extensionSlots: createPluginExtensionSlotAccess(registry),
    workspace: {
      list: async () => [],
      rootOf: async () => '/workspace',
      saveFile: vi.fn(),
    },
    models: { require: vi.fn() },
    agent: {
      session: vi.fn(),
      createSession: vi.fn(),
      submit: vi.fn(),
      readInputOutcome: vi.fn(),
      listPending: vi.fn(() => []),
      pending: vi.fn(),
      answer: vi.fn(),
      cancel: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
    },
  };
  const runtime = createAssistantChannelRuntimeContributions();
  const catalog = async () => {
    const result = await runtime.control.handle({ home: '' }, 'connector.list', {});
    return (result as { catalog: readonly { id: string }[] }).catalog.map((one) => one.id);
  };
  return { registry, docs, context, runtime, catalog };
}

describe('消息通道提供方目录', () => {
  it('拥有方先启动时，后到提供方进入目录，撤销后退出且保留已有连接', async () => {
    const test = fixture();
    const service = await test.runtime.background.start(test.context as never);
    try {
      expect(await test.catalog()).toEqual([]);
      const revoke = test.registry.register(
        contributor,
        'consumed-slot',
        ASSISTANT_CONNECTOR_SLOT,
        provider(),
      );
      expect(await test.catalog()).toEqual(['fixture']);
      const store = createConnectorStore(test.docs, 'u1');
      await store.update((state) => {
        state.connections.push({
          id: 'c1',
          provider: 'fixture',
          name: '已有连接',
          revision: 1,
          workspaceId: 'w1',
          receive: false,
          send: true,
          allowedSenders: ['u1'],
          allowedGroups: [],
          sandboxMode: 'workspace-write',
          health: 'ready',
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
        state.deliveries.push({
          id: 'd1',
          connectionId: 'c1',
          bindingId: 'b1',
          text: '待投递消息',
          parts: ['待投递消息'],
          acceptedParts: 0,
          attempts: 0,
          nextAttemptAt: 0,
          state: 'pending',
          createdAt: 1,
        });
      });
      revoke();
      expect(await test.catalog()).toEqual([]);
      const state = await store.read();
      expect(state.connections.map((one) => one.id)).toEqual(['c1']);
      expect(state.bindings.map((one) => one.id)).toEqual(['b1']);
      expect(state.deliveries.map((one) => one.id)).toEqual(['d1']);
    } finally {
      await service.close();
    }
  });

  it('提供方先到时，拥有方启动后立即列出提供方', async () => {
    const test = fixture();
    test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
    const service = await test.runtime.background.start(test.context as never);
    try {
      expect(await test.catalog()).toEqual(['fixture']);
    } finally {
      await service.close();
    }
  });

  it('其他提供方后到时，正在发送的消息仍由原适配器完成', async () => {
    const test = fixture();
    let signalSending: () => void = () => undefined;
    let finishSending: () => void = () => undefined;
    const sending = new Promise<void>((resolve) => {
      signalSending = resolve;
    });
    const release = new Promise<void>((resolve) => {
      finishSending = resolve;
    });
    const send = vi.fn(async () => {
      signalSending();
      await release;
    });
    test.registry.register(
      contributor,
      'consumed-slot',
      ASSISTANT_CONNECTOR_SLOT,
      provider('fixture', send),
    );
    const service = await test.runtime.background.start(test.context as never);
    try {
      const store = createConnectorStore(test.docs, 'u1');
      await store.update((state) => {
        state.connections.push({
          id: 'c1',
          provider: 'fixture',
          name: '已有连接',
          revision: 1,
          workspaceId: 'w1',
          receive: false,
          send: true,
          allowedSenders: ['u1'],
          allowedGroups: [],
          sandboxMode: 'workspace-write',
          health: 'ready',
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
      const delivery = test.runtime.control.handle({ home: '' }, 'connector.test-send', {
        id: 'c1',
        bindingId: 'b1',
      });
      await sending;
      test.registry.register(
        { id: '@fixture/second', version: '1.0.0', generation: 1 },
        'consumed-slot',
        ASSISTANT_CONNECTOR_SLOT,
        provider('second'),
      );
      expect(await test.catalog()).toEqual(['fixture', 'second']);
      finishSending();
      await delivery;
      expect((await store.read()).deliveries.map((one) => one.state)).toEqual(['accepted']);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      finishSending();
      await service.close();
    }
  });
  it('退役状态写入失败后，下一轮刷新仍可复用剩余提供方', async () => {
    const test = fixture();
    const first = test.registry.register(
      contributor,
      'consumed-slot',
      ASSISTANT_CONNECTOR_SLOT,
      provider('first'),
    );
    const second = test.registry.register(
      { id: '@fixture/second', version: '1.0.0', generation: 1 },
      'consumed-slot',
      ASSISTANT_CONNECTOR_SLOT,
      provider('second'),
    );
    const store = createConnectorStore(test.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'first',
        name: '已有连接',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'ready',
      });
    });
    const service = await test.runtime.background.start(test.context as never);
    try {
      expect(await test.catalog()).toEqual(['first', 'second']);
      const write = test.docs.write;
      let fail = true;
      test.docs.write = async (key, value) => {
        if (fail) {
          fail = false;
          throw new Error('写入失败');
        }
        return write(key, value);
      };
      first();
      await test.catalog().catch(() => undefined);
      expect(await test.catalog()).toEqual(['second']);
      expect((await store.read()).connections[0]?.health).toBe('configuration-required');
      second();
      expect(await test.catalog()).toEqual([]);
    } finally {
      await service.close();
    }
  });

  it('提供方先到时，已有待配置连接在启动后恢复为离线', async () => {
    const test = fixture();
    test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
    const store = createConnectorStore(test.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '已有连接',
        revision: 1,
        workspaceId: 'w1',
        receive: true,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'configuration-required',
      });
    });
    const service = await test.runtime.background.start(test.context as never);
    try {
      await test.catalog();
      expect((await store.read()).connections[0]?.health).toBe('offline');
    } finally {
      await service.close();
    }
  });

  it('同一提供方换代时关闭旧适配器且保留连接状态', async () => {
    const test = fixture();
    const close = vi.fn();
    const revoke = test.registry.register(
      contributor,
      'consumed-slot',
      ASSISTANT_CONNECTOR_SLOT,
      provider('fixture', vi.fn(), close),
    );
    const store = createConnectorStore(test.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '已有连接',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'ready',
      });
    });
    await store.writeSecret('c1', { token: 'credential' });
    const service = await test.runtime.background.start(test.context as never);
    try {
      await test.catalog();
      revoke();
      test.registry.register(
        { ...contributor, generation: 2 },
        'consumed-slot',
        ASSISTANT_CONNECTOR_SLOT,
        provider(),
      );
      expect(await test.catalog()).toEqual(['fixture']);
      expect(close).toHaveBeenCalledTimes(1);
      expect((await store.read()).connections[0]?.health).toBe('ready');
    } finally {
      await service.close();
    }
  });

  it('槽中混入非法提供方时仍列出其余有效提供方', async () => {
    const test = fixture();
    const service = await test.runtime.background.start(test.context as never);
    try {
      test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
      test.registry.register(
        { id: '@fixture/bad', version: '1.0.0', generation: 1 },
        'consumed-slot',
        ASSISTANT_CONNECTOR_SLOT,
        { invalid: true },
      );
      expect(await test.catalog()).toEqual(['fixture']);
    } finally {
      await service.close();
    }
  });

  it('拥有方关闭期间槽暂时变空时不改标已有连接', async () => {
    const test = fixture();
    test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
    const store = createConnectorStore(test.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '已有连接',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'ready',
      });
    });
    const service = await test.runtime.background.start(test.context as never);
    await test.catalog();
    const access = test.context.extensionSlots;
    let closing: Promise<void> | undefined;
    test.context.extensionSlots = {
      ...access,
      consumers: (_id) => {
        closing = Promise.resolve(service.close());
        return [];
      },
    };
    await test.catalog();
    await closing;
    expect((await store.read()).connections[0]?.health).toBe('ready');
  });

  it('后台检查持续刷新后到提供方，无需读取目录', async () => {
    const test = fixture();
    const store = createConnectorStore(test.docs, 'u1');
    await store.update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '已有连接',
        revision: 1,
        workspaceId: 'w1',
        receive: false,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'workspace-write',
        health: 'configuration-required',
      });
    });
    const list = vi.spyOn(test.docs, 'list');
    const service = await test.runtime.background.start(test.context as never);
    try {
      for (let attempt = 0; attempt < 40 && list.mock.calls.length === 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(list).toHaveBeenCalled();
      test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
      let health = '';
      for (let attempt = 0; attempt < 120; attempt += 1) {
        health = (await store.read()).connections[0]?.health ?? '';
        if (health === 'offline') {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(health).toBe('offline');
    } finally {
      await service.close();
    }
  });

  it('重复提供方标识只保留首个有效贡献', async () => {
    const test = fixture();
    const service = await test.runtime.background.start(test.context as never);
    try {
      test.registry.register(contributor, 'consumed-slot', ASSISTANT_CONNECTOR_SLOT, provider());
      test.registry.register(
        { id: '@fixture/duplicate', version: '1.0.0', generation: 1 },
        'consumed-slot',
        ASSISTANT_CONNECTOR_SLOT,
        provider(),
      );
      expect(await test.catalog()).toEqual(['fixture']);
    } finally {
      await service.close();
    }
  });
});
