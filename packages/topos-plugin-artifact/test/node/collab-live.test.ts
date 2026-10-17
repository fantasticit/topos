import { expect, it, vi } from 'vitest';

import { createCollabLive } from '@/node/collab-live.js';

it('断线后重连并重新发出重拉信号，主动取消后不再重连', async () => {
  vi.useFakeTimers();
  const sockets: Array<{ close: () => void; fire: (type: string) => void }> = [];
  const live = createCollabLive(() => {
    const handlers = new Map<string, (event: { data?: unknown }) => void>();
    const socket = {
      readyState: 1,
      addEventListener(type: string, handler: (event: { data?: unknown }) => void) {
        handlers.set(type, handler);
      },
      send() {
        /* 此用例不发送光标 */
      },
      close() {
        handlers.get('close')?.({});
      },
      fire(type: string) {
        handlers.get(type)?.({});
      },
    };
    sockets.push(socket);
    return socket;
  }, 1);
  const controller = new AbortController();
  const events = live.subscribe('account-1', controller.signal)[Symbol.asyncIterator]();
  live.watch('account-1', 'http://127.0.0.1:8787', 'private-token', 'page-1');
  sockets[0]?.fire('close');
  expect((await events.next()).value?.payload.type).toBe('disconnected');
  await vi.runOnlyPendingTimersAsync();
  expect(sockets).toHaveLength(2);
  sockets[1]?.fire('open');
  expect((await events.next()).value?.payload.type).toBe('resync');
  live.unwatch('account-1', 'page-1');
  await vi.runOnlyPendingTimersAsync();
  expect(sockets).toHaveLength(2);
  controller.abort();
  vi.useRealTimers();
});

it('实时连接把服务端更新交给当前账号的订阅者，并用独立通道发送光标', async () => {
  const handlers = new Map<string, (event: { data: string }) => void>();
  const sent: string[] = [];
  const socket = {
    readyState: 1,
    addEventListener(type: string, handler: (event: { data: string }) => void) {
      handlers.set(type, handler);
    },
    send(value: string) {
      sent.push(value);
    },
    close() {
      /* 测试关闭路径 */
    },
  };
  const live = createCollabLive(() => socket);
  const controller = new AbortController();
  const iterator = live.subscribe('account-1', controller.signal)[Symbol.asyncIterator]();
  live.watch('account-1', 'http://127.0.0.1:8787', 'private-token', 'page-1');
  handlers.get('message')?.({ data: JSON.stringify({ type: 'version', version: 2 }) });
  expect((await iterator.next()).value).toMatchObject({
    payload: { pageId: 'page-1', type: 'version', version: 2 },
  });
  live.cursor('account-1', 'page-1', 'node-1', 3, 8);
  expect(JSON.parse(sent[0] ?? '{}')).toMatchObject({
    type: 'cursor',
    nodeId: 'node-1',
    offset: 3,
    endOffset: 8,
  });
  controller.abort();
  live.unwatch('account-1', 'page-1');
});

it('权限撤销关闭实时连接后停止重连', async () => {
  vi.useFakeTimers();
  let close: ((event: { code: number }) => void) | undefined;
  let created = 0;
  const live = createCollabLive(() => {
    created += 1;
    return {
      readyState: 1,
      addEventListener(type: string, handler: (event: { code: number }) => void) {
        if (type === 'close') {
          close = handler;
        }
      },
      send() {
        /* 此用例不发送光标 */
      },
      close() {
        /* 主动关闭无需再触发事件 */
      },
    };
  }, 1);
  const controller = new AbortController();
  const events = live.subscribe('account', controller.signal)[Symbol.asyncIterator]();
  live.watch('account', 'http://127.0.0.1:8787', 'private-token', 'page');
  close?.({ code: 4003 });
  expect((await events.next()).value?.payload.type).toBe('disconnected');
  expect((await events.next()).value?.payload.type).toBe('access-revoked');
  await vi.runOnlyPendingTimersAsync();
  expect(created).toBe(1);
  controller.abort();
  vi.useRealTimers();
});
