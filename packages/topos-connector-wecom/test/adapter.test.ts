import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createWecomAdapter } from '@/adapter.js';

it('通过官方客户端认证并接收稳定成员与群标识', async () => {
  const client = Object.assign(new EventEmitter(), {
    connect: () => {
      queueMicrotask(() => {
        client.emit('authenticated');
      });
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  });
  const adapter = createWecomAdapter(() => client);
  const signal = new AbortController().signal;
  const credential = { botId: 'b1', secret: 'secret' };
  const auth = await adapter.authorize('a1', credential, signal);
  expect((await auth.poll(signal)).status).toBe('confirmed');
  const receiving = adapter.receive(credential, '', signal);
  client.emit('message.text', {
    body: {
      msgid: 'm1',
      chattype: 'group',
      chatid: 'g1',
      from: { userid: 'u1' },
      text: { content: '任务' },
    },
  });
  const batch = await receiving;
  expect(batch.messages[0]).toMatchObject({
    id: 'm1',
    conversation: 'g1',
    sender: 'u1',
    group: true,
    mentioned: true,
  });
  await adapter.send(
    credential,
    { conversation: 'g1', sender: 'u1', group: true },
    '结果',
    undefined,
    signal,
  );
  expect(client.sendMessage).toHaveBeenCalledWith('g1', {
    msgtype: 'markdown',
    markdown: { content: '结果' },
  });
  adapter.close?.(credential);
  expect(client.disconnect).toHaveBeenCalledTimes(1);
});

it('上一批尚未确认持久化时重放原批，不提前移除消息', async () => {
  const client = Object.assign(new EventEmitter(), {
    connect: () => {
      queueMicrotask(() => client.emit('authenticated'));
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn(),
  });
  const adapter = createWecomAdapter(() => client);
  const credential = { botId: 'b1', secret: 'secret' };
  const signal = new AbortController().signal;
  await adapter.authorize('a1', credential, signal);
  client.emit('message.text', {
    body: { msgid: 'm1', chattype: 'single', from: { userid: 'u1' }, text: { content: '任务' } },
  });
  const first = await adapter.receive(credential, '', signal);
  const replay = await adapter.receive(credential, '', signal);
  expect(replay.messages).toEqual(first.messages);
  expect(first.messages).toHaveLength(1);
  adapter.close?.(credential);
});

it('关闭通道后丢弃迟到消息，恢复时只接收新通道消息', async () => {
  const oldClient = Object.assign(new EventEmitter(), {
    connect() {
      queueMicrotask(() => oldClient.emit('authenticated'));
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn(),
  });
  const activeClient = Object.assign(new EventEmitter(), {
    connect() {
      queueMicrotask(() => activeClient.emit('authenticated'));
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn(),
  });
  const clients = [oldClient, activeClient];
  const adapter = createWecomAdapter(() => clients.shift()!);
  const credential = { botId: 'b1', secret: 'secret' };
  await adapter.authorize('a1', credential, new AbortController().signal);
  adapter.close?.(credential);
  oldClient.emit('message.text', {
    body: {
      msgid: 'paused',
      chattype: 'single',
      from: { userid: 'u1' },
      text: { content: '暂停期间' },
    },
  });
  const signal = new AbortController().signal;
  const receiving = adapter.receive(credential, '', signal);
  activeClient.emit('message.text', {
    body: {
      msgid: 'fresh',
      chattype: 'single',
      from: { userid: 'u1' },
      text: { content: '恢复以后' },
    },
  });
  expect((await receiving).messages.map((one) => one.id)).toEqual(['fresh']);
  adapter.close?.(credential);
});

it('把 SDK 明确拒绝的发送回执标记为可人工重试失败', async () => {
  const client = Object.assign(new EventEmitter(), {
    connect() {
      queueMicrotask(() => client.emit('authenticated'));
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn().mockRejectedValue({ errcode: 40001, errmsg: 'rejected' }),
  });
  const adapter = createWecomAdapter(() => client);
  const credential = { botId: 'b1', secret: 'secret' };
  const signal = new AbortController().signal;
  await adapter.authorize('a1', credential, signal);
  await expect(
    adapter.send(
      credential,
      { conversation: 'u1', sender: 'u1', group: false },
      '结果',
      undefined,
      signal,
    ),
  ).rejects.toMatchObject({ kind: 'failed' });
  adapter.close?.(credential);
});

it('认证事件晚于本轮宏任务到达时仍然完成认证', async () => {
  const client = Object.assign(new EventEmitter(), {
    // 真实 WSClient 的 authenticated 要走一次网络往返；这里刻意排到下一个宏任务。
    connect: () => {
      setTimeout(() => client.emit('authenticated'), 0);
    },
    disconnect: vi.fn(),
    sendMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  });
  const adapter = createWecomAdapter(() => client);
  const credential = { botId: 'b1', secret: 'secret' };
  const signal = new AbortController().signal;
  const auth = await adapter.authorize('a1', credential, signal);
  expect((await auth.poll(signal)).status).toBe('confirmed');
  expect(client.disconnect).not.toHaveBeenCalled();
  adapter.close?.(credential);
});

it('认证事件迟迟不到时按超时中止并断开连接', async () => {
  vi.useFakeTimers();
  try {
    const client = Object.assign(new EventEmitter(), {
      connect: vi.fn(),
      disconnect: vi.fn(),
      sendMessage: vi.fn(),
    });
    const adapter = createWecomAdapter(() => client);
    const signal = new AbortController().signal;
    const authorizing = adapter.authorize('a1', { botId: 'b1', secret: 'secret' }, signal);
    const settled = expect(authorizing).rejects.toThrowError();
    await vi.advanceTimersByTimeAsync(15_000);
    await settled;
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
