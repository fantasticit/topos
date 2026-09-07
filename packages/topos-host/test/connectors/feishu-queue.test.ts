import { describe, expect, it } from 'vitest';
import { feishuQueue } from '@/connectors/feishu-queue.js';

describe('飞书持久接收队列', () => {
  it('重启保留未确认批次，游标确认只移除旧批次', async () => {
    const values = new Map<string, string>();
    const docs = {
      read: async (key: string) => values.get(key) ?? null,
      write: async (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const queue = feishuQueue(docs, 'queue');
    const message = { id: 'a', sender: 'user', conversation: 'chat', text: 'a', group: false };
    await queue.push(message);
    const batch = await queue.read('');
    await queue.push({ ...message, id: 'b' });
    const reopened = feishuQueue(docs, 'queue');
    expect(await reopened.read('')).toEqual(batch);
    expect((await reopened.read(batch.cursor)).messages.map((one) => one.id)).toEqual(['b']);
  });
  it('空轮询不写盘，同一队列的并发实例不会覆盖消息', async () => {
    const values = new Map<string, string>();
    let writes = 0;
    const docs = {
      read: async (key: string) => values.get(key) ?? null,
      write: async (key: string, value: string) => {
        writes++;
        values.set(key, value);
      },
    };
    const first = feishuQueue(docs, 'queue');
    const second = feishuQueue(docs, 'queue');
    await first.read('');
    expect(writes).toBe(0);
    const message = { sender: 'u', conversation: 'c', text: 'a', group: false };
    await Promise.all([first.push({ ...message, id: 'a' }), second.push({ ...message, id: 'b' })]);
    expect((await first.read('')).messages.map((one) => one.id)).toEqual(['a', 'b']);
  });
  it('持久化失败不能向调用方确认成功', async () => {
    const queue = feishuQueue(
      {
        read: async () => null,
        write: async () => {
          throw new Error('disk');
        },
      },
      'queue',
    );
    await expect(
      queue.push({ id: 'a', sender: 'u', conversation: 'c', text: 'a', group: false }),
    ).rejects.toThrow('disk');
  });
});
