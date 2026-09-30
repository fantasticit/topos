import { describe, expect, it, vi } from 'vitest';
import { createFeishuAdapter } from '@/channel-adapter.js';
import type { FeishuTransport } from '@/channel-transport.js';

const event = {
  sender: { sender_type: 'user', sender_id: { open_id: 'member' } },
  message: {
    message_id: 'message',
    chat_id: 'chat',
    chat_type: 'p2p',
    message_type: 'text',
    content: JSON.stringify({ text: 'task' }),
    create_time: '1750000000000',
  },
};
const credential = { appId: 'app', appSecret: 'secret' };
describe('飞书机器人接收链路', () => {
  it('回调持久化成功后返回，重建适配器仍交付同一批次', async () => {
    const memory = new Map<string, string>();
    const docs = {
      read: async (key: string) => memory.get(key) ?? null,
      write: async (key: string, value: string) => {
        memory.set(key, value);
      },
    };
    const transport: FeishuTransport = {
      identity: async () => 'bot',
      check: () => undefined,
      close: vi.fn(),
      send: vi.fn(),
      listen: async (handler) => {
        await handler(event);
        expect(memory.size).toBe(1);
      },
    };
    const adapter = createFeishuAdapter(docs, 'users/local/channels', () => transport);
    const batch = await adapter.receive(credential, '', new AbortController().signal);
    expect(batch.messages).toHaveLength(1);
    adapter.close?.(credential);
    const reopened = createFeishuAdapter(docs, 'users/local/channels', () => transport);
    expect(await reopened.receive(credential, '', new AbortController().signal)).toEqual(batch);
  });
  it('连接轮询取消后关闭长连接，同凭据重启建立新连接', async () => {
    const values = new Map<string, string>();
    const docs = {
      read: async (key: string) => values.get(key) ?? null,
      write: async (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const closes: ReturnType<typeof vi.fn>[] = [];
    const adapter = createFeishuAdapter(docs, 'users/local/channels', () => {
      const close = vi.fn();
      closes.push(close);
      return {
        identity: async () => 'bot',
        check: () => undefined,
        close,
        send: vi.fn(),
        listen: async (handler) => handler(event),
      };
    });
    const first = new AbortController();
    await adapter.receive(credential, '', first.signal);
    first.abort();
    expect(closes[0]).toHaveBeenCalledOnce();
    const second = new AbortController();
    await adapter.receive(credential, '', second.signal);
    expect(closes).toHaveLength(2);
    second.abort();
    expect(closes[1]).toHaveBeenCalledOnce();
  });
  it('磁盘失败向平台回调传播失败，不能确认丢失的消息', async () => {
    const close = vi.fn();
    const adapter = createFeishuAdapter(
      {
        read: async () => null,
        write: async () => {
          throw new Error('disk');
        },
      },
      'users/local/channels',
      () => ({
        identity: async () => 'bot',
        check: () => undefined,
        close,
        send: vi.fn(),
        listen: async (handler) => handler(event),
      }),
    );
    await expect(adapter.receive(credential, '', new AbortController().signal)).rejects.toThrow(
      'disk',
    );
    expect(close).toHaveBeenCalledOnce();
  });
});
