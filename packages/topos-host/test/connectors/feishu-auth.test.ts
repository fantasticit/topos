import { afterEach, expect, it, vi } from 'vitest';
import { authorizeFeishu } from '@/connectors/feishu-auth.js';

const begin = {
  device_code: 'private-device',
  verification_uri_complete: 'https://accounts.feishu.cn/verify?code=public',
  interval: 5,
  expire_in: 600,
};
function fixture(results: unknown[]) {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(results.shift()), { status: 200 }));
  return {
    fetcher,
    open: () => authorizeFeishu(fetcher as typeof fetch, 'attempt', new AbortController().signal),
  };
}
afterEach(() => vi.useRealTimers());
it('申请扫码并仅把确认者 Open ID 作为允许成员，凭据不进入公开状态', async () => {
  vi.useFakeTimers();
  const f = fixture([
    { supported_auth_methods: ['client_secret'] },
    begin,
    {
      client_id: 'app',
      client_secret: 'private-secret',
      user_info: { open_id: 'owner', tenant_brand: 'feishu' },
    },
  ]);
  const session = await f.open();
  expect(session.state).toMatchObject({ provider: 'feishu', status: 'waiting' });
  expect(session.state.qr).toContain('https://accounts.feishu.cn/verify');
  vi.advanceTimersByTime(5000);
  expect(await session.poll(new AbortController().signal)).toMatchObject({
    status: 'confirmed',
    account: 'owner',
    credential: { appId: 'app', appSecret: 'private-secret' },
  });
  expect(JSON.stringify(session.state)).not.toContain('private');
});
it('遵守平台轮询间隔，slow_down 后延迟下一次请求', async () => {
  vi.useFakeTimers();
  const f = fixture([
    { supported_auth_methods: ['client_secret'] },
    begin,
    { error: 'slow_down' },
    { error: 'authorization_pending' },
  ]);
  const session = await f.open();
  await session.poll(new AbortController().signal);
  expect(f.fetcher).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5000);
  await session.poll(new AbortController().signal);
  vi.advanceTimersByTime(5000);
  await session.poll(new AbortController().signal);
  expect(f.fetcher).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(5000);
  await session.poll(new AbortController().signal);
  expect(f.fetcher).toHaveBeenCalledTimes(4);
});
it.each([
  [{ error: 'access_denied' }, 'cancelled'],
  [{ error: 'expired_token' }, 'expired'],
  [{ client_id: 'app', client_secret: 'private-secret' }, 'failed'],
  [
    {
      client_id: 'app',
      client_secret: 'private-secret',
      user_info: { open_id: 'owner', tenant_brand: 'lark' },
    },
    'failed',
  ],
])('拒绝、不完整身份及不支持的租户不建立连接', async (result, status) => {
  vi.useFakeTimers();
  const f = fixture([{ supported_auth_methods: ['client_secret'] }, begin, result]);
  const session = await f.open();
  vi.advanceTimersByTime(5000);
  expect(await session.poll(new AbortController().signal)).toEqual({ status });
});
it('关闭和过期后不再请求授权结果', async () => {
  vi.useFakeTimers();
  const f = fixture([{ supported_auth_methods: ['client_secret'] }, begin]);
  const session = await f.open();
  vi.advanceTimersByTime(600000);
  expect(await session.poll(new AbortController().signal)).toEqual({ status: 'expired' });
  session.close();
  expect(await session.poll(new AbortController().signal)).toEqual({ status: 'cancelled' });
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});
it('不显示第三方返回的不可信二维码地址', async () => {
  const f = fixture([
    { supported_auth_methods: ['client_secret'] },
    { ...begin, verification_uri_complete: 'http://localhost/verify' },
  ]);
  await expect(f.open()).rejects.toThrow();
});

it('识别服务端 expires_in，不把过期设备凭据继续当成有效授权', async () => {
  vi.useFakeTimers();
  const f = fixture([{ supported_auth_methods: ['client_secret'] }, { ...begin, expires_in: 30 }]);
  const session = await f.open();
  vi.advanceTimersByTime(30000);
  expect(await session.poll(new AbortController().signal)).toEqual({ status: 'expired' });
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});
it('关闭期间迟到的授权响应不能交付凭据', async () => {
  vi.useFakeTimers();
  const f = fixture([{ supported_auth_methods: ['client_secret'] }, begin]);
  const session = await f.open();
  let finish!: (response: Response) => void;
  f.fetcher.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  vi.advanceTimersByTime(5000);
  const pending = session.poll(new AbortController().signal);
  session.close();
  finish(
    new Response(
      JSON.stringify({
        client_id: 'app',
        client_secret: 'private-secret',
        user_info: { open_id: 'owner' },
      }),
    ),
  );
  expect(await pending).toEqual({ status: 'cancelled' });
});
