import { expect, it, vi } from 'vitest';
import { createAdapter } from '@/adapter.js';
import type { ConnectorAdapterContext } from '@topos/plugin-assistant-channels/transport';
class Socket extends EventTarget {
  sent: string[] = [];
  send(value: string) {
    this.sent.push(value);
  }
  close() {
    this.dispatchEvent(new Event('close'));
  }
  message(value: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }));
  }
}
it('本机提供方真实接口经过鉴权、持久收件和回复协议', async () => {
  const values = new Map<string, string>();
  const context = {
    documents: {
      read: async (key: string) => values.get(key) ?? null,
      write: async (key: string, value: string) => {
        values.set(key, value);
      },
    },
    documentNamespace: 'provider',
  } as unknown as ConnectorAdapterContext;
  const socket = new Socket();
  const factory = () => {
    queueMicrotask(() => {
      socket.dispatchEvent(new Event('open'));
      queueMicrotask(() => {
        socket.message({ op: 10, d: { heartbeat_interval: 60000 } });
        socket.message({ op: 0, t: 'READY', s: 1, d: {} });
      });
    });
    return socket as unknown as WebSocket;
  };
  const send = vi.fn<typeof fetch>();
  send
    .mockResolvedValueOnce(new Response('{"id":"bot"}'))
    .mockResolvedValueOnce(new Response('{"url":"wss://gateway.discord.gg"}'))
    .mockResolvedValueOnce(new Response('{}'));
  const adapter = createAdapter(context, send, factory);
  const credential = { token: 'key' };
  const signal = new AbortController().signal;
  const auth = await adapter.authorize('auth', credential, signal);
  expect(auth.state.status).toBe('confirmed');
  socket.message({
    op: 0,
    t: 'MESSAGE_CREATE',
    s: 2,
    d: { id: 'event', author: { id: 'sender' }, channel_id: 'conversation', content: 'body' },
  });
  const batch = await adapter.receive(credential, '', signal);
  expect(batch.messages).toMatchObject([
    { sender: 'sender', conversation: 'conversation', text: 'body' },
  ]);
  expect(values.size).toBe(1);
  await adapter.send(
    credential,
    { sender: 'sender', conversation: 'conversation', group: false },
    'reply',
    undefined,
    signal,
  );
  expect(send.mock.calls.length).toBe(3);
  adapter.close?.(credential);
});
