import { expect, it, vi } from 'vitest';
import { channelJson } from '@/channel-http.js';
it('发送结果未知时只执行一次请求，限流与鉴权失败使用明确分类', async () => {
  const signal = new AbortController().signal;
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('transport'));
  await expect(channelJson(send, 'http://127.0.0.1', {}, {}, signal, true)).rejects.toMatchObject({
    kind: 'uncertain',
  });
  expect(send).toHaveBeenCalledTimes(1);
  await expect(
    channelJson(
      async () => new Response('{}', { status: 429 }),
      'http://127.0.0.1',
      {},
      {},
      signal,
      true,
    ),
  ).rejects.toMatchObject({ kind: 'retryable' });
});
