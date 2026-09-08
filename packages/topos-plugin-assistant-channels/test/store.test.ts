import { expect, it } from 'vitest';
import { createConnectorStore } from '@/store.js';

it('原子串行写避免覆盖，并从持久文档恢复状态', async () => {
  const files = new Map<string, string>();
  const docs = {
    read: async (key: string) => files.get(key) ?? null,
    write: async (key: string, text: string) => {
      files.set(key, text);
    },
  };
  const store = createConnectorStore(docs, 'u1');
  await Promise.all([
    store.update((state) => {
      state.cursors.a = '1';
    }),
    store.update((state) => {
      state.cursors.b = '2';
    }),
  ]);
  expect((await createConnectorStore(docs, 'u1').read()).cursors).toEqual({ a: '1', b: '2' });
  await store.writeSecret('c1', { token: 'secret' });
  expect(JSON.stringify(await store.read())).not.toContain('secret');
  expect(await store.readSecret('c1')).toEqual({ token: 'secret' });
});
