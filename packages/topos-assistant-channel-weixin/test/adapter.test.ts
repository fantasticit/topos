import { expect, it, vi } from 'vitest';
import { ConnectorAuthenticationError } from '@topos/plugin-assistant-channels';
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

it('下载微信图片写入宿主媒体库，并把附件随消息交给运行时', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const put = vi.fn().mockResolvedValue({ locator: 'sha256:image', bytes: png.byteLength });
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('getupdates')) {
      return new Response(
        JSON.stringify({
          ret: 0,
          msgs: [
            {
              message_id: 5,
              from_user_id: 'u1',
              message_type: 1,
              context_token: 'context',
              item_list: [
                {
                  type: 2,
                  image_item: {
                    media: { full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/download?id=1' },
                  },
                },
              ],
            },
          ],
        }),
      );
    }
    return new Response(png);
  });
  const adapter = createWeixinAdapter(fetcher as typeof fetch, {
    media: { put, get: vi.fn() },
  });

  const batch = await adapter.receive(
    { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
    '',
    new AbortController().signal,
  );

  expect(put).toHaveBeenCalledWith(png);
  expect(batch.messages[0]).toMatchObject({
    id: '5',
    text: '',
    attachments: [{ locator: 'sha256:image', mediaType: 'image/png', bytes: 7 }],
  });
});

it('附件下载失败时正文留空，另以系统说明字段标注，不把提示当成对方说的话', async () => {
  const put = vi.fn();
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('getupdates')) {
      return new Response(
        JSON.stringify({
          ret: 0,
          msgs: [
            {
              message_id: 6,
              from_user_id: 'u1',
              message_type: 1,
              item_list: [
                {
                  type: 2,
                  image_item: {
                    media: { full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/download?id=2' },
                  },
                },
              ],
            },
          ],
        }),
      );
    }
    return new Response('gone', { status: 500 });
  });
  const adapter = createWeixinAdapter(fetcher as typeof fetch, {
    media: { put, get: vi.fn() },
  });

  const batch = await adapter.receive(
    { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
    '',
    new AbortController().signal,
  );

  expect(put).not.toHaveBeenCalled();
  expect(batch.messages).toHaveLength(1);
  expect(batch.messages[0]).toMatchObject({ id: '6', text: '' });
  expect(batch.messages[0]?.attachments).toBeUndefined();
  expect(typeof batch.messages[0]?.systemNote).toBe('string');
  expect(batch.messages[0]?.systemNote?.length ?? 0).toBeGreaterThan(0);
});

it('加密上传图片后与说明文字一起发送', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46]);
  const video = Uint8Array.from([0, 0, 0, 1]);
  const bodies: unknown[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('getuploadurl')) {
      return new Response(
        JSON.stringify({
          ret: 0,
          upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/upload?id=1',
        }),
      );
    }
    if (url.includes('/c2c/upload')) {
      return new Response('', { headers: { 'x-encrypted-param': 'download-param' } });
    }
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ret: 0 }));
  });
  const adapter = createWeixinAdapter(fetcher as typeof fetch, {
    media: {
      put: vi.fn(),
      get: vi.fn(
        async (locator: string) =>
          new Map([
            ['sha256:image', png],
            ['sha256:file', pdf],
            ['sha256:video', video],
          ]).get(locator) ?? Uint8Array.from([]),
      ),
    },
  });

  await adapter.send(
    { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
    { sender: 'u1', conversation: 'u1', group: false },
    '图片结果',
    'context',
    new AbortController().signal,
    [
      { locator: 'sha256:image', mediaType: 'image/png', bytes: png.byteLength, name: '结果.png' },
      {
        locator: 'sha256:file',
        mediaType: 'application/pdf',
        bytes: pdf.byteLength,
        name: '报告.pdf',
      },
      {
        locator: 'sha256:video',
        mediaType: 'video/mp4',
        bytes: video.byteLength,
        name: '演示.mp4',
      },
    ],
  );

  expect(fetcher).toHaveBeenCalledTimes(10);
  expect(bodies).toHaveLength(4);
  expect(bodies[0]).toMatchObject({
    msg: {
      item_list: [{ type: 1, text_item: { text: '图片结果' } }],
    },
  });
  expect(bodies[1]).toMatchObject({
    msg: {
      item_list: [{ type: 2, image_item: { media: { encrypt_query_param: 'download-param' } } }],
    },
  });
  expect(bodies[2]).toMatchObject({
    msg: {
      item_list: [{ type: 4, file_item: { file_name: '报告.pdf', len: '4' } }],
    },
  });
  expect(bodies[3]).toMatchObject({
    msg: {
      item_list: [{ type: 5, video_item: { video_size: 16 } }],
    },
  });
});

it('平台明确拒绝发送时返回失败而不是等待用户操作', async () => {
  const adapter = createWeixinAdapter(
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ ret: 400, errmsg: 'invalid item' }))),
  );

  await expect(
    adapter.send(
      { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
      { sender: 'u1', conversation: 'u1', group: false },
      '结果',
      'context',
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ kind: 'failed' });
});

/**
 * **发送回执要和接收一样两个字段都看。**
 *
 * `receive` 对 `ret` 与 `errcode` 都判，`send` 一度只判 `ret`。一次只返回
 * `errcode !== 0` 的发送会被判成成功，投递记录写「平台已接受」——用户以为消息发出去了，
 * 实际对方什么也没收到。
 */
it('平台只用 errcode 报错时同样按失败处理', async () => {
  const adapter = createWeixinAdapter(
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 40003, errmsg: 'invalid' }))),
  );

  await expect(
    adapter.send(
      { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
      { sender: 'u1', conversation: 'u1', group: false },
      '结果',
      'context',
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ kind: 'failed' });
});

/** 令牌失效在发送侧也必须走重新授权，而不是当成一次普通失败去耗重试次数。 */
it('发送时令牌失效按需要重新授权上报', async () => {
  const adapter = createWeixinAdapter(
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: -14 }))),
  );

  await expect(
    adapter.send(
      { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
      { sender: 'u1', conversation: 'u1', group: false },
      '结果',
      'context',
      new AbortController().signal,
    ),
  ).rejects.toBeInstanceOf(ConnectorAuthenticationError);
});

/**
 * **一次发送里已经发出去的那几条收不回来。**
 *
 * 文字与每个附件各是一次 `sendmessage`，而进度只记在引擎的分片粒度上，表达不了
 * 「前两条成功、第三条失败」。此时若报 `failed`，用户在投递记录里点重试，
 * 文字和第一张图会在对方会话里再出现一次。
 *
 * 正确的说法是**结果不确定**——那一档在界面上要求先核对收件端再确认重试。
 */
it('多条目发送中途失败时报结果不确定，避免重试重复投递', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  let sends = 0;
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('getuploadurl')) {
      return new Response(
        JSON.stringify({
          ret: 0,
          upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/upload?id=1',
        }),
      );
    }
    if (url.includes('/c2c/upload')) {
      return new Response('', { headers: { 'x-encrypted-param': 'download-param' } });
    }
    sends += 1;
    return new Response(JSON.stringify(sends === 1 ? { ret: 0 } : { ret: 400 }));
  });
  const adapter = createWeixinAdapter(fetcher as typeof fetch, {
    media: { put: vi.fn(), get: vi.fn(async () => png) },
  });

  await expect(
    adapter.send(
      { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
      { sender: 'u1', conversation: 'u1', group: false },
      '图片结果',
      'context',
      new AbortController().signal,
      [{ locator: 'sha256:image', mediaType: 'image/png', bytes: png.byteLength, name: '一.png' }],
    ),
  ).rejects.toMatchObject({ kind: 'uncertain' });
  expect(sends).toBe(2);
});

/**
 * **令牌失效这条门不许绕过防重复那道闸。**
 *
 * 文字发出去之后令牌才到期，图那一次拿到 `-14`：连接确实要重新授权，但**本条投递
 * 已经有内容送到对方了**。若只报"需要重新授权"，用户重新授权后一点重试，`waiting-user`
 * 那一档不要求先核对收件端，文字会在对方会话里第二次出现。
 */
it('已经发出去一条之后才令牌失效时，同时报出这次投递是部分完成的', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  let sends = 0;
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('getuploadurl')) {
      return new Response(
        JSON.stringify({
          ret: 0,
          upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/upload?id=1',
        }),
      );
    }
    if (url.includes('/c2c/upload')) {
      return new Response('', { headers: { 'x-encrypted-param': 'download-param' } });
    }
    sends += 1;
    return new Response(JSON.stringify(sends === 1 ? { ret: 0 } : { errcode: -14 }));
  });
  const adapter = createWeixinAdapter(fetcher as typeof fetch, {
    media: { put: vi.fn(), get: vi.fn(async () => png) },
  });

  await expect(
    adapter.send(
      { token: 'token', baseUrl: 'https://ilinkai.weixin.qq.com' },
      { sender: 'u1', conversation: 'u1', group: false },
      '图片结果',
      'context',
      new AbortController().signal,
      [{ locator: 'sha256:image', mediaType: 'image/png', bytes: png.byteLength, name: '一.png' }],
    ),
  ).rejects.toMatchObject({ partial: true });
});
