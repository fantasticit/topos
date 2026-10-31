import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFeishuTransport } from '@/channel-transport.js';

const sdk = vi.hoisted(() => ({
  request: vi.fn(),
  start: vi.fn(),
  close: vi.fn(),
  callbacks: undefined as { onReady(): void; onError(): void } | undefined,
  handlers: {} as Record<string, (event: unknown) => Promise<void>>,
}));
vi.mock('@larksuiteoapi/node-sdk', () => ({
  Domain: { Feishu: 'feishu' },
  Client: class {
    request = sdk.request;
  },
  WSClient: class {
    constructor(callbacks: { onReady(): void; onError(): void }) {
      sdk.callbacks = callbacks;
    }
    start = sdk.start;
    close = sdk.close;
  },
  EventDispatcher: class {
    register(handlers: typeof sdk.handlers) {
      sdk.handlers = handlers;
      return this;
    }
  },
}));
beforeEach(() => {
  sdk.request.mockReset();
  sdk.start.mockReset().mockResolvedValue(undefined);
  sdk.close.mockReset();
  sdk.callbacks = undefined;
  sdk.handlers = {};
});
afterEach(() => vi.useRealTimers());
const make = () => createFeishuTransport({ appId: 'app', appSecret: 'secret' });
const signal = () => new AbortController().signal;
// SDK 用到才载入，`listen` 返回时长连接还没有创建。
const connecting = () =>
  vi.waitFor(() => {
    expect(sdk.callbacks).toBeDefined();
  });

it('验证机器人身份，拒绝成功码但缺少稳定身份的响应', async () => {
  sdk.request.mockResolvedValueOnce({ code: 0, bot: { open_id: 'bot-id' } });
  const transport = make();
  expect(await transport.identity(signal())).toBe('bot-id');
  expect(sdk.request.mock.calls[0]?.[0]).toMatchObject({ method: 'GET', timeout: 15000 });
  sdk.request.mockResolvedValueOnce({ code: 0 });
  await expect(transport.identity(signal())).rejects.toThrow();
});

it('就绪前保持等待，消息处理返回持久化回执后才完成', async () => {
  const transport = make();
  let persisted!: () => void;
  const saving = new Promise<void>((resolve) => {
    persisted = resolve;
  });
  const receive = vi.fn(() => saving);
  const ready = transport.listen(receive, signal());
  await connecting();
  sdk.callbacks!.onReady();
  await ready;
  const event = { event_id: 'event-1' };
  const receipt = sdk.handlers['im.message.receive_v1']!(event);
  expect(receipt).toBe(saving);
  expect(receive).toHaveBeenCalledWith(event);
  persisted();
  await receipt;
  expect(() => transport.check()).not.toThrow();
  transport.close();
  expect(sdk.close).toHaveBeenCalledWith({ force: true });
});

it('事件持久化失败向 SDK 传播，不能误确认消息', async () => {
  const transport = make();
  const ready = transport.listen(async () => {
    throw new Error('disk-full');
  }, signal());
  await connecting();
  sdk.callbacks!.onReady();
  await ready;
  await expect(sdk.handlers['im.message.receive_v1']!({})).rejects.toThrow('disk-full');
  transport.close();
});

it.each(['abort', 'timeout', 'error', 'start-error'] as const)(
  '连接初始化 %s 后关闭并记录失败',
  async (kind) => {
    vi.useFakeTimers();
    if (kind === 'start-error') {
      sdk.start.mockRejectedValue(new Error('start'));
    }
    const controller = new AbortController();
    const transport = make();
    const ready = transport.listen(async () => undefined, controller.signal);
    const failed = expect(ready).rejects.toThrow();
    await connecting();
    if (kind === 'abort') {
      controller.abort();
    }
    if (kind === 'timeout') {
      await vi.advanceTimersByTimeAsync(15000);
    }
    if (kind === 'error') {
      sdk.callbacks!.onError();
    }
    await failed;
    expect(sdk.close).toHaveBeenCalled();
    expect(() => transport.check()).toThrow();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('已经中止的监听不创建长连接', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(make().listen(async () => undefined, controller.signal)).rejects.toThrow();
  expect(sdk.start).not.toHaveBeenCalled();
});

it('就绪后的致命错误使下一次轮询检查失败', async () => {
  const transport = make();
  const ready = transport.listen(async () => undefined, signal());
  await connecting();
  sdk.callbacks!.onReady();
  await ready;
  sdk.callbacks!.onError();
  expect(() => transport.check()).toThrow();
  expect(sdk.close).toHaveBeenCalled();
});

it('发送按群身份编码；拒绝与网络结果不确定使用不同状态', async () => {
  const transport = make();
  sdk.request.mockResolvedValueOnce({ code: 0 });
  await transport.send('chat', 'hello', signal());
  expect(sdk.request.mock.calls[0]?.[0]).toMatchObject({
    method: 'POST',
    params: { receive_id_type: 'chat_id' },
    data: { receive_id: 'chat', msg_type: 'text', content: JSON.stringify({ text: 'hello' }) },
  });
  sdk.request.mockResolvedValueOnce({ code: 42 });
  await expect(transport.send('chat', 'hello', signal())).rejects.toMatchObject({ kind: 'failed' });
  sdk.request.mockRejectedValueOnce(new Error('network-with-secret'));
  await expect(transport.send('chat', 'hello', signal())).rejects.toMatchObject({
    kind: 'uncertain',
  });
});
