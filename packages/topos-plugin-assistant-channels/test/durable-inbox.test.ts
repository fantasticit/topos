import { expect, it } from 'vitest';
import { createDurableInbox } from '@/durable-inbox.js';
import type { ConnectorDocumentStore } from '@/types.js';
it('先持久化再确认，未提交游标重放，重启后去重且取消等待可退出', async () => {
  const values = new Map<string, string>();
  const docs: ConnectorDocumentStore = {
    read: async (key) => values.get(key) ?? null,
    write: async (key, value) => {
      values.set(key, value);
    },
  };
  const message = { id: 'remote', sender: 's', conversation: 'c', text: 'text', group: false };
  const inbox = createDurableInbox(docs, 'provider/connection');
  await inbox.push(message);
  const first = await inbox.receive('', new AbortController().signal);
  expect(first.messages).toEqual([message]);
  const restarted = createDurableInbox(docs, 'provider/connection');
  await restarted.push(message);
  expect(await restarted.receive('', new AbortController().signal)).toEqual(first);
  const abort = new AbortController();
  const pending = restarted.receive(first.cursor, abort.signal);
  abort.abort();
  await expect(pending).rejects.toThrow();
});
