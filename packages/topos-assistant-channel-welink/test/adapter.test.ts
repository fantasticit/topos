import { once } from 'node:events';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWelinkAdapter } from '@/adapter.js';
import { inboundOf } from '@/messages.js';

const credential = { ak: 'test-key', sk: 'test-secret' };
const signal = new AbortController().signal;
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function gateway({
  autoPong = true,
  ...options
}: { handshakeMs?: number; heartbeatMs?: number; autoPong?: boolean } = {}) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, autoPong });
  await once(server, 'listening');
  const address = server.address();
  if (typeof address !== 'object' || address === null) {
    throw new Error('测试网关未启动');
  }
  const clients: WebSocket[] = [];
  const received: Record<string, unknown>[] = [];
  server.on('connection', (client) => {
    clients.push(client);
    client.on('message', (frame) => received.push(JSON.parse(String(frame))));
  });
  cleanups.push(async () => {
    for (const client of server.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const adapter = createWelinkAdapter({ gatewayUrl: `ws://127.0.0.1:${address.port}`, ...options });
  cleanups.push(() => adapter.close?.(credential));
  return { adapter, clients, received };
}

async function waitForRegister(
  server: Awaited<ReturnType<typeof gateway>>,
  count: number,
): Promise<WebSocket> {
  await vi.waitFor(() => {
    expect(server.received.filter((one) => one.type === 'register')).toHaveLength(count);
  });
  const socket = server.clients[count - 1];
  if (socket === undefined) {
    throw new Error('测试网关未收到注册');
  }
  return socket;
}

function chat(socket: WebSocket, messageId: string, overrides: Record<string, unknown> = {}): void {
  socket.send(
    JSON.stringify({
      type: 'invoke',
      action: 'chat',
      welinkSessionId: 'remote-thread',
      payload: {
        messageId,
        toolSessionId: 'tool-thread',
        sendUserAccount: 'member-one',
        imGroupId: 'group-one',
        mentioned: true,
        text: '请整理本周任务',
        ...overrides,
      },
    }),
  );
}

describe('WeLink 扫码和网关连接', () => {
  it('扫码请求只把凭据留在授权结果，取消后不再轮询', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          code: '200',
          data: { qrcode: 'scan/id', accessToken: 'temporary', weUrl: 'welink://scan' },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          code: '200',
          data: { status: 2, ak: credential.ak, sk: credential.sk },
        }),
      );
    const auth = await createWelinkAdapter({ fetcher }).authorize('test', {}, signal);
    expect(auth.state).toMatchObject({ status: 'waiting', qr: 'welink://scan' });
    expect(await auth.poll(signal)).toEqual({
      status: 'confirmed',
      account: 'welink-user',
      credential: { ...credential, environment: 'prod' },
    });
    expect(fetcher.mock.calls[1]?.[0]).toMatch(/scan%2Fid$/u);
    auth.close();
    expect(await auth.poll(signal)).toEqual({ status: 'cancelled' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('注册前的心跳不会确认连接，收到拒绝后关闭连接', async () => {
    const server = await gateway();
    const sending = server.adapter.send(
      credential,
      { conversation: 'group-one', sender: 'member-one', group: true },
      '整理完成',
      JSON.stringify({ session: 'tool-thread' }),
      signal,
    );
    const result = sending.then(
      () => 'sent',
      () => 'rejected',
    );
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'heartbeat' }));
    client.send(JSON.stringify({ type: 'register_rejected' }));
    await expect(result).resolves.toBe('rejected');
    expect(server.received.some((one) => one.type === 'tool_event')).toBe(false);
  });

  it('响应网关状态和创建会话请求并回传关联标识', async () => {
    const server = await gateway();
    const receiving = server.adapter.receive(credential, '', signal);
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'register_ok' }));
    client.send(JSON.stringify({ type: 'invoke', action: 'queryStatus', traceId: 'status' }));
    client.send(
      JSON.stringify({
        type: 'invoke',
        action: 'createSession',
        welinkSessionId: 'remote-thread',
        traceId: 'create',
      }),
    );
    chat(client, 'message-one');
    await receiving;
    await vi.waitFor(() => {
      expect(server.received).toContainEqual({
        type: 'status_response',
        opencodeOnline: true,
        traceId: 'status',
      });
      expect(server.received).toContainEqual(
        expect.objectContaining({
          type: 'session_created',
          welinkSessionId: 'remote-thread',
          traceId: 'create',
        }),
      );
    });
  });

  it('网关直接请求创建会话时先确认会话，再接收首条消息', async () => {
    const server = await gateway({ handshakeMs: 1_000 });
    const receiving = server.adapter.receive(credential, '', signal);
    // 让失败时的注册超时在检查服务端响应期间也有处理器。
    void receiving.catch(() => {});
    const client = await waitForRegister(server, 1);
    client.send(
      JSON.stringify({
        type: 'invoke',
        action: 'create_session',
        welinkSessionId: 'remote-thread',
        traceId: 'create',
      }),
    );
    await vi.waitFor(
      () => {
        expect(server.received).toContainEqual(
          expect.objectContaining({ type: 'session_created', traceId: 'create' }),
        );
      },
      { timeout: 500 },
    );
    const response = server.received.find((one) => one.type === 'session_created');
    expect(response).toMatchObject({
      welinkSessionId: 'remote-thread',
      toolSessionId: expect.any(String),
      session: { sessionId: response?.toolSessionId },
    });
    chat(client, 'message-one', { toolSessionId: response?.toolSessionId });
    await expect(receiving).resolves.toMatchObject({
      messages: [
        { id: 'message-one', context: JSON.stringify({ session: response?.toolSessionId }) },
      ],
    });
  });

  it('群聊清理 Unicode 提及前缀并保留真实成员、群和回复会话', async () => {
    const server = await gateway();
    const receiving = server.adapter.receive(credential, '', signal);
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'register_ok' }));
    chat(client, 'empty-mention', { mentioned: undefined, text: '@小搭' });
    chat(client, 'group-message', { mentioned: undefined, text: '@小搭\u2005请整理本周任务' });
    expect((await receiving).messages).toMatchObject([
      {
        id: 'group-message',
        sender: 'member-one',
        conversation: 'group-one',
        context: JSON.stringify({ session: 'tool-thread' }),
        group: true,
        mentioned: true,
        text: '请整理本周任务',
      },
    ]);
  });

  it('握手超时关闭旧连接，并发收发只建立一个替代连接', async () => {
    const server = await gateway({ handshakeMs: 500 });
    const rejected = expect(server.adapter.receive(credential, '', signal)).rejects.toThrow();
    const old = await waitForRegister(server, 1);
    const closed = once(old, 'close');
    old.send('无效帧');
    await Promise.all([closed, rejected]);

    const incoming = server.adapter.receive(credential, '', signal);
    const sending = server.adapter.send(
      credential,
      { conversation: 'group-one', sender: 'member-one', group: true },
      '整理完成',
      JSON.stringify({ session: 'tool-thread' }),
      signal,
    );
    const live = await waitForRegister(server, 2);
    live.send(JSON.stringify({ type: 'register_ok' }));
    chat(live, 'message-one');
    expect((await incoming).messages).toMatchObject([
      {
        id: 'message-one',
        sender: 'member-one',
        conversation: 'group-one',
        group: true,
        mentioned: true,
      },
    ]);
    await sending;
    await vi.waitFor(() => {
      expect(server.received.filter((one) => one.toolSessionId === 'tool-thread')).toMatchObject([
        { type: 'tool_event' },
        { type: 'tool_done' },
      ]);
    });
    expect(server.clients).toHaveLength(2);
  });

  it('同一条任务重传时保留消息标识', () => {
    const frame = {
      type: 'invoke',
      action: 'startRequestRun',
      welinkSessionId: 'remote-thread',
      payload: {
        runId: 'run-one',
        toolSessionId: 'first-tool-session',
        sendUserAccount: 'member-one',
        text: '请整理本周任务',
      },
    };
    const first = inboundOf({ ...frame, traceId: 'first' }, false);
    const retried = inboundOf(
      {
        ...frame,
        traceId: 'retry',
        payload: { ...frame.payload, toolSessionId: 'new-tool-session' },
      },
      false,
    );
    const next = inboundOf({ ...frame, payload: { ...frame.payload, runId: 'run-two' } }, false);
    expect(first).toBeDefined();
    expect(retried?.id).toBe(first?.id);
    expect(retried?.conversation).toBe(first?.conversation);
    expect(retried?.context).not.toBe(first?.context);
    expect(next?.id).not.toBe(first?.id);
  });

  it('断线后保留未确认批次，确认后接收重连的新消息', async () => {
    const server = await gateway();
    const receiving = server.adapter.receive(credential, '', signal);
    const first = await waitForRegister(server, 1);
    first.send(JSON.stringify({ type: 'register_ok' }));
    chat(first, 'message-one');
    const batch = await receiving;
    first.close();
    await once(first, 'close');

    const reconnect = waitForRegister(server, 2).then((second) => {
      second.send(JSON.stringify({ type: 'register_ok' }));
      chat(second, 'message-two');
    });
    const replay = await server.adapter.receive(credential, '', signal);
    expect(replay).toEqual(batch);

    const receiveNext = () => server.adapter.receive(credential, batch.cursor, signal);
    // TCP 的关闭通知可能在这一轮接收刚开始后才抵达，宿主收到错误后会重试。
    const [next] = await Promise.all([receiveNext().catch(receiveNext), reconnect]);
    expect(next.messages).toMatchObject([{ id: 'message-two' }]);
  });

  it('旧扫码凭据沿用已保存的成员及会话标识', async () => {
    const server = await gateway();
    const legacy = {
      ...credential,
      gatewayUrl: 'wss://api.inner.welink.huawei.com/appstore-gateway/ws/agent',
    };
    cleanups.push(() => server.adapter.close?.(legacy));
    const receiving = server.adapter.receive(legacy, '', signal);
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'register_ok' }));
    chat(client, 'old-message');
    expect((await receiving).messages).toMatchObject([
      { id: 'old-message', sender: 'welink-user', conversation: 'tool-thread', group: false },
    ]);
  });

  it('网关停止回应心跳后主动断开，唤醒接收循环', async () => {
    const server = await gateway({ autoPong: false, heartbeatMs: 100 });
    const rejected = expect(server.adapter.receive(credential, '', signal)).rejects.toThrow();
    const client = await waitForRegister(server, 1);
    const closed = once(client, 'close');
    client.send(JSON.stringify({ type: 'register_ok' }));
    await Promise.all([rejected, closed]);
    expect(server.received.some((one) => one.type === 'heartbeat')).toBe(true);
  });

  it('接收批次返回后，停止轮询仍会关闭网关', async () => {
    const server = await gateway();
    const controller = new AbortController();
    const receiving = server.adapter.receive(credential, '', controller.signal);
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'register_ok' }));
    chat(client, 'message-one');
    await receiving;

    const closed = once(client, 'close');
    controller.abort();
    await closed;
  });

  it('取消接收唤醒等待并关闭连接', async () => {
    const server = await gateway();
    const controller = new AbortController();
    const rejected = expect(
      server.adapter.receive(credential, '', controller.signal),
    ).rejects.toThrow();
    const client = await waitForRegister(server, 1);
    client.send(JSON.stringify({ type: 'register_ok' }));
    const closed = once(client, 'close');
    controller.abort();
    await Promise.all([rejected, closed]);
  });
});
