import { expect, it } from 'vitest';

import { createCollabClient } from '@/node/collab-client.js';
import { createCollabLive } from '@/node/collab-live.js';
import { collabTopicFor } from '@/node/collab-topic.js';

it('插件实时主题只把当前账号页面的变化送入界面', async () => {
  const listeners = new Map<string, (event: { data: string }) => void>();
  const live = createCollabLive(() => ({
    readyState: 1,
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    send() {},
    close() {},
  }));
  const client = createCollabClient(async () => Response.json({ token: 'private-token' }), live);
  const context = { home: '/tmp/topos-collab-test', userId: 'user-1' };
  const key = `${context.home}\0${context.userId}`;
  await client.login(key, 'http://127.0.0.1:8787', 'me@localhost', 'long-secret-password');
  const controller = new AbortController();
  const topic = collabTopicFor(client);
  const stream = await topic.subscribe(context, { signal: controller.signal });
  const iterator = stream[Symbol.asyncIterator]();
  client.watch(key, 'page-1');
  listeners.get('message')?.({ data: JSON.stringify({ type: 'comment', commentId: 'comment-1' }) });
  expect((await iterator.next()).value).toMatchObject({
    payload: { pageId: 'page-1', type: 'comment' },
  });
  controller.abort();
});
