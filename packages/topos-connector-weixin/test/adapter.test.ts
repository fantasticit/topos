import { expect, it, vi } from 'vitest';
import { createWeixinAdapter } from '@/adapter.js';

it('使用账户令牌接收文字并把上下文留在宿主，拒绝向非官方主机发送令牌', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        ret: 0,
        get_updates_buf: 'next',
        msgs: [
          {
            message_id: 4,
            from_user_id: 'u1',
            message_type: 1,
            context_token: 'context',
            create_time_ms: 123,
            item_list: [{ type: 1, text_item: { text: '任务' } }],
          },
        ],
      }),
    ),
  );
  const adapter = createWeixinAdapter(fetcher);
  const batch = await adapter.receive(
    { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
    '',
    new AbortController().signal,
  );
  expect(batch.messages[0]).toMatchObject({
    id: '4',
    sender: 'u1',
    text: '任务',
    context: 'context',
    receivedAt: 123,
  });
  expect(batch.cursor).toBe('next');
  await expect(
    adapter.receive(
      { token: 'token', baseUrl: 'https://localhost' },
      '',
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
