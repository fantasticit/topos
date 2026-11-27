import { expect, it, vi } from 'vitest';
import { createAdapter } from '@/adapter.js';
it('真实提供方接口验证身份、规范化收件与游标、明确发送对象', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('{"ok":true,"result":{"id":1,"username":"bot"}}'))
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          result: [
            {
              update_id: 12,
              message: {
                message_id: 5,
                from: { id: 2 },
                chat: { id: 3, type: 'private' },
                text: 'message',
              },
            },
          ],
        }),
      ),
    )
    .mockResolvedValueOnce(new Response('{"ok":true,"result":{}}'));
  const adapter = createAdapter(undefined, send);
  const credential = { token: '1:key' };
  const signal = new AbortController().signal;
  expect((await adapter.authorize('auth', credential, signal)).state).toMatchObject({
    status: 'confirmed',
    account: '1',
  });
  const batch = await adapter.receive(credential, '12', signal);
  expect(batch).toMatchObject({
    cursor: '13',
    messages: [{ sender: '2', conversation: '3', group: false, context: '5' }],
  });
  await adapter.send(
    credential,
    { sender: '2', conversation: '3', group: false },
    'reply',
    '5',
    signal,
  );
  expect(JSON.parse(send.mock.calls[2]![1]!.body as string)).toEqual({
    chat_id: '3',
    text: 'reply',
    reply_parameters: { message_id: 5 },
  });
});
it('取消不发出请求，错误不泄漏 token', async () => {
  const send = vi.fn<typeof fetch>();
  const adapter = createAdapter(undefined, send);
  const abort = new AbortController();
  abort.abort();
  await expect(adapter.authorize('auth', { token: '1:key' }, abort.signal)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
