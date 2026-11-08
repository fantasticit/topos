import { expect, it, vi } from 'vitest';
import { createConnectorStore } from '@/store.js';
import { ConnectorEngine } from '@/engine.js';
import { ConnectorManager } from '@/manager.js';
import { ConnectorAuthenticationError } from '@/outbox.js';
import type { ConnectorAdapter } from '@/types.js';

it.each([false, true])(
  '先持久化入站和游标再执行，且重复消息不执行两次（空名单群聊：%s）',
  async (openGroup) => {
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
        allowedSenders: openGroup ? [] : ['u1'],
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
        capabilities: {
          receiveTasks: true,
          reply: true,
          sendProactive: 'supported',
          groups: openGroup,
        },
      },
      textLimit: 2048,
      authorize: vi.fn(),
      receive: vi.fn(),
      send: vi.fn().mockResolvedValue(undefined),
    };
    const dispatch = vi.fn(async () => {
      expect((await store.read()).cursors.c1).toBe('cursor');
      return '结果';
    });
    const engine = new ConnectorEngine(store, [adapter], dispatch);
    const message = {
      id: 'm1',
      sender: 'u1',
      conversation: openGroup ? 'g1' : 'u1',
      text: '任务',
      group: openGroup,
    };
    await engine.ingest('c1', [message], 'cursor');
    await engine.ingest('c1', [message], 'cursor');
    await engine.drain();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect((await store.read()).deliveries[0]?.state).toBe('accepted');
    expect(adapter.send).toHaveBeenCalledTimes(1);
  },
);

it('输入落盘后上下文写入中断，重放仍能恢复回复上下文', async () => {
  const files = new Map<string, string>();
  let rejectSecret = true;
  const store = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        if (key === 'secrets.json' && rejectSecret) {
          rejectSecret = false;
          throw new Error('断电');
        }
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
  const engine = new ConnectorEngine(store, [], async () => '');
  const message = {
    id: 'm1',
    sender: 'u1',
    conversation: 'u1',
    text: '任务',
    group: false,
    context: 'context',
  };
  await expect(engine.ingest('c1', [message], 'next')).rejects.toThrow();
  expect((await store.read()).cursors.c1).toBeUndefined();
  await engine.ingest('c1', [message], 'next');
  const binding = (await store.read()).bindings[0]!;
  expect(await store.readSecret(`context:${binding.id}`)).toEqual({ value: 'context' });
});

it('发送已发生但响应丢失时，不在后续轮次自动重发', async () => {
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
    s.bindings.push({
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 's1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
  await store.writeSecret('c1', { token: 'token' });
  const send = vi.fn().mockRejectedValue(new Error('ACK 丢失'));
  const adapter = {
    definition: { id: 'test' },
    textLimit: 2000,
    send,
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());
  const manager = new ConnectorManager(engine);
  await engine.queueDelivery('b1', '结果', 'd1');
  await engine.flush();
  await engine.flush();
  expect((await store.read()).deliveries[0]?.state).toBe('uncertain');
  expect(send).toHaveBeenCalledTimes(1);
  await expect(manager.retry('d1')).rejects.toThrow();
  send.mockResolvedValueOnce(undefined);
  await manager.retry('d1', true);
  expect((await store.read()).deliveries[0]?.state).toBe('accepted');
});

it('恢复接收时忽略平台补发的暂停期消息', async () => {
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
      revision: 2,
      workspaceId: 'w1',
      receive: true,
      receiveAfter: 200,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    });
  });
  const engine = new ConnectorEngine(store, [], vi.fn());
  await engine.ingest(
    'c1',
    [
      {
        id: 'paused',
        sender: 'u1',
        conversation: 'u1',
        text: '暂停期间',
        group: false,
        receivedAt: 199,
      },
      {
        id: 'fresh',
        sender: 'u1',
        conversation: 'u1',
        text: '恢复以后',
        group: false,
        receivedAt: 201,
      },
    ],
    'next',
  );
  expect((await store.read()).inbox.map((one) => one.message.id)).toEqual(['fresh']);
});

it('替换提供方时停止已移除渠道，并保留连接等待插件恢复', async () => {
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
      provider: 'removable',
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
  await store.update((state) => {
    state.deliveries.push({
      id: 'd1',
      connectionId: 'c1',
      bindingId: 'b1',
      text: '待投递',
      parts: ['待投递'],
      acceptedParts: 0,
      attempts: 0,
      nextAttemptAt: Date.now() + 100_000,
      state: 'pending',
      createdAt: 1,
    });
  });
  let receiveSignal: AbortSignal | undefined;
  const receive = vi.fn(async (_credential, _cursor, signal: AbortSignal) => {
    receiveSignal = signal;
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    return { messages: [], cursor: '' };
  });
  const close = vi.fn();
  const removable = {
    definition: { id: 'removable' },
    close,
    receive,
  } as unknown as ConnectorAdapter;
  const replacement = {
    definition: { id: 'replacement' },
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [removable], vi.fn());

  await engine.start();
  for (let attempt = 0; attempt < 50 && receiveSignal === undefined; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(receiveSignal).toBeDefined();
  await engine.replaceAdapters([replacement]);

  expect(() => engine.adapter('removable')).toThrow();
  expect(engine.adapter('replacement')).toBe(replacement);
  expect(close).toHaveBeenCalledWith({ token: 'secret' });
  expect((await store.read()).connections[0]?.health).toBe('configuration-required');
  expect((await store.read()).deliveries[0]?.state).toBe('paused');
  expect(receiveSignal?.aborted).toBe(true);
  await engine.stop();
});

it('提供方标识冲突时拒绝替换，原有适配器保持可用', async () => {
  const store = createConnectorStore(
    { read: async () => null, write: async () => undefined },
    'u1',
  );
  const original = { definition: { id: 'same' } } as unknown as ConnectorAdapter;
  const duplicate = { definition: { id: 'same' } } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [original], vi.fn());

  await expect(engine.replaceAdapters([original, duplicate])).rejects.toThrow();
  expect(engine.adapter('same')).toBe(original);
});

it('会话等待远程答复时直接消费下一条消息，不把它排成新任务', async () => {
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
  const run = vi.fn(async () => '不应执行');
  const answer = vi.fn(async () => undefined);
  const pendingAnswerId = vi.fn(() => 'q1');
  const dispatch = Object.assign(run, {
    pendingAnswerId,
    answer,
  });
  const engine = new ConnectorEngine(store, [], dispatch);
  await engine.ingest(
    'c1',
    [{ id: 'reply', sender: 'u1', conversation: 'u1', text: '同意', group: false }],
    'next',
  );
  await engine.drain();
  const item = (await store.read()).inbox[0];
  expect(item).toMatchObject({ purpose: 'answer', answerRequestId: 'q1', state: 'completed' });
  expect(pendingAnswerId).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'c1' }),
    expect.objectContaining({ connectionId: 'c1' }),
  );
  expect(answer).toHaveBeenCalledTimes(1);
  expect(run).not.toHaveBeenCalled();
});

it('并发排水只认领并消费一次远程答复', async () => {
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
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const answer = vi.fn(async () => {
    entered();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const dispatch = Object.assign(
    vi.fn(async () => ''),
    {
      pendingAnswerId: vi.fn(() => 'q1'),
      answer,
    },
  );
  const engine = new ConnectorEngine(store, [], dispatch);
  const ingesting = engine.ingest(
    'c1',
    [{ id: 'reply', sender: 'u1', conversation: 'u1', text: '答案', group: false }],
    'next',
  );
  await started;
  const draining = engine.drain();
  release();
  await Promise.all([ingesting, draining]);
  expect(answer).toHaveBeenCalledTimes(1);
});

it('任务结束时取消尚未发出的进度心跳', async () => {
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
      send: false,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'read-only',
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
  const adapter = { definition: { id: 'test' }, textLimit: 2000 } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());
  await engine.queueDelivery('b1', '仍在处理', 'task:progress:1');
  await store.update((state) => {
    state.deliveries[0]!.state = 'waiting-user';
  });
  await engine.cancelDeliveries('b1', 'task:progress:');
  expect((await store.read()).deliveries[0]?.state).toBe('cancelled');
});

it('取消与发送认领交错时，已取消的心跳不会被改回发送中', async () => {
  const files = new Map<string, string>();
  const base = createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u1',
  );
  let release!: () => void;
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const store = {
    ...base,
    readSecret: async (key: string) => {
      if (key === 'c1') {
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return base.readSecret(key);
    },
  };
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
  await base.writeSecret('c1', { token: 'token' });
  const send = vi.fn(async () => undefined);
  const adapter = {
    definition: { id: 'test' },
    textLimit: 2000,
    send,
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());
  await engine.queueDelivery('b1', '仍在处理', 'task:progress:1');
  const flushing = engine.flush();
  await reading;
  await engine.cancelDeliveries('b1', 'task:progress:');
  release();
  await flushing;
  expect(send).not.toHaveBeenCalled();
  expect((await store.read()).deliveries[0]?.state).toBe('cancelled');
});

it('发件箱把附件持久化，并只随最后一个文本分片发送', async () => {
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
  await store.writeSecret('c1', { token: 'token' });
  const send = vi.fn().mockResolvedValue(undefined);
  const adapter = {
    definition: { id: 'test' },
    textLimit: 4,
    send,
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());
  const attachments = [{ locator: 'blob:1', mediaType: 'image/png', bytes: 3 }];

  await engine.queueDelivery('b1', 'abcde', 'd1', attachments);
  await engine.flush();

  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]?.[5]).toBeUndefined();
  expect(send.mock.calls[1]?.[5]).toEqual(attachments);
  expect((await store.read()).deliveries[0]?.attachments).toEqual(attachments);
});

/**
 * **发送侧的令牌失效也要走重新授权。**
 *
 * 接收那条路认得 `ConnectorAuthenticationError`（置 `auth-required` 并停轮询），
 * 发送这条路一度不认：它会被当成一次来路不明的失败，按指数退避一次次重投——
 * 而令牌不会因为重投自己回来，连接在界面上也始终显示正常。
 */
it.each(['auth', 'waiting-user'] as const)(
  '发行目录中来自独立模块的投递错误可被识别（%s）',
  async (kind) => {
    vi.resetModules();
    const providerErrors = await import('@/outbox.js');
    expect(providerErrors.ConnectorAuthenticationError).not.toBe(ConnectorAuthenticationError);
    const problem =
      kind === 'auth'
        ? new providerErrors.ConnectorAuthenticationError()
        : new providerErrors.DeliveryError('waiting-user');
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
      s.bindings.push({
        id: 'b1',
        connectionId: 'c1',
        workspaceId: 'w1',
        sessionId: 'connector-b1',
        sender: 'u1',
        conversation: 'u1',
        group: false,
      });
    });
    await store.writeSecret('c1', { token: 'token' });
    const adapter = {
      definition: { id: 'test' },
      textLimit: 2048,
      send: vi.fn().mockRejectedValue(problem),
    } as unknown as ConnectorAdapter;
    const engine = new ConnectorEngine(store, [adapter], vi.fn());

    await engine.queueDelivery('b1', '结果');
    await engine.flush();

    const state = await store.read();
    expect(state.deliveries[0]?.state).toBe('waiting-user');
    expect(state.connections[0]?.health).toBe(kind === 'auth' ? 'auth-required' : 'ready');
  },
);

/** 建一个只有一条连接的库，省得每个用例抄一遍。 */
function seededStore(): ReturnType<typeof createConnectorStore> {
  const files = new Map<string, string>();
  return createConnectorStore(
    {
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => {
        files.set(key, text);
      },
    },
    'u1',
  );
}

async function seedConnection(store: ReturnType<typeof createConnectorStore>): Promise<void> {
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
}

/**
 * **提供方在这一轮跑到一半被摘掉，收件项也必须落地。**
 *
 * `execute` 一度在 `store.update` 的回调里查适配器（要它的 `textLimit`）。提供方随
 * 插件停用被摘掉之后这一句会抛，而它在事务回调里——整笔更新连同 `state = 'completed'`
 * 一起回滚。`runBinding` 不接这个异常，`drain` 用 `void … .catch()` 吞掉，`busy` 又已在
 * `finally` 清空：下一拍 `maintain` 重新挑到同一条 `running`，无限空转。
 */
it('执行期间提供方被摘掉时收件项照常落地，不会卡在执行中', async () => {
  const store = seededStore();
  await seedConnection(store);
  const adapter = {
    definition: { id: 'test' },
    textLimit: 2048,
    send: vi.fn().mockResolvedValue(undefined),
  } as unknown as ConnectorAdapter;
  const engines: ConnectorEngine[] = [];
  const dispatch = vi.fn(async () => {
    // 插件在这一轮跑到一半被停用。
    await engines[0]!.replaceAdapters([]);
    return '结果';
  });
  const engine = new ConnectorEngine(store, [adapter], dispatch);
  engines.push(engine);

  await engine.ingest(
    'c1',
    [{ id: 'm1', sender: 'u1', conversation: 'u1', text: '任务', group: false }],
    'cursor',
  );
  await engine.drain();

  const state = await store.read();
  expect(state.inbox[0]?.state).toBe('completed');
  // 提供方不在了，这一条不排投递——但状态必须已经落地。
  expect(state.deliveries).toHaveLength(0);
});

/**
 * **任务结果的附件也要卡在同一个上限上。**
 *
 * `queueDelivery` 用 `validAttachments` 卡 ≤10 项，而 `execute` 直接构造投递、
 * 绕过了这一层；`inputResult` 又把整轮运行里所有 `tool.result` 的附件全收下。
 * 一次产出几十个媒体文件的任务，会在收件端变成几十条独立消息。
 */
it('任务结果附件超过上限时只发前十个，并在正文里说明其余去哪儿看', async () => {
  const store = seededStore();
  await seedConnection(store);
  const adapter = {
    definition: { id: 'test' },
    textLimit: 2048,
    send: vi.fn().mockResolvedValue(undefined),
  } as unknown as ConnectorAdapter;
  const attachments = [
    ...Array.from({ length: 15 }, (_, index) => ({
      locator: `sha256:${String(index)}`,
      mediaType: 'image/png',
      bytes: 3,
    })),
    // 这两个本来就发不出去；"没发出去几个"这句话必须把它们也算进来。
    { locator: '', mediaType: 'image/png', bytes: 3 },
    { locator: 'sha256:x', mediaType: '', bytes: 3 },
  ];
  const engine = new ConnectorEngine(store, [adapter], async () => ({
    text: '结果',
    attachments,
  }));

  await engine.ingest(
    'c1',
    [{ id: 'm1', sender: 'u1', conversation: 'u1', text: '任务', group: false }],
    'cursor',
  );
  await engine.drain();

  const delivery = (await store.read()).deliveries[0];
  expect(delivery?.attachments).toHaveLength(10);
  // 判据是"没发出去的那个数出现在正文里"（15 + 2 - 10），不是那句话怎么写。
  expect(delivery?.parts.join('')).toContain('7');
});

/** 令牌失效但本条已经发出去一部分时，停在需要人工核对的那一档，而不是可以直接重试的那一档。 */
it('部分发出之后才令牌失效的投递停在结果不确定', async () => {
  const store = seededStore();
  await seedConnection(store);
  await store.update((s) => {
    s.bindings.push({
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 'connector-b1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
  const adapter = {
    definition: { id: 'test' },
    textLimit: 2048,
    send: vi.fn().mockRejectedValue(new ConnectorAuthenticationError(true)),
  } as unknown as ConnectorAdapter;
  const engine = new ConnectorEngine(store, [adapter], vi.fn());

  await engine.queueDelivery('b1', '结果');
  await engine.flush();

  const state = await store.read();
  expect(state.deliveries[0]?.state).toBe('uncertain');
  expect(state.connections[0]?.health).toBe('auth-required');
});
