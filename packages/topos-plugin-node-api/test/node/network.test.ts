import { describe, expect, it, vi } from 'vitest';
import { createPluginNetwork } from '@/node/network.js';

const url = 'https://localhost/data';
function make(
  hosts: readonly string[] | undefined,
  fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok')),
) {
  return { fetcher, port: createPluginNetwork({ hosts, fetch: fetcher }) };
}
describe('插件出网权限与有界响应', () => {
  it('未声明与越域在发送前拒绝', async () => {
    const missing = make(undefined);
    await expect(missing.port.fetch({ url })).rejects.toMatchObject({ code: 'NETWORK_UNDECLARED' });
    expect(missing.fetcher).not.toHaveBeenCalled();
    const denied = make(['127.0.0.1']);
    await expect(denied.port.fetch({ url })).rejects.toMatchObject({ code: 'NETWORK_HOST_DENIED' });
    expect(denied.fetcher).not.toHaveBeenCalled();
  });
  it('逐块计算大小，超限取消响应', async () => {
    const cancel = vi.fn();
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(8));
            },
            cancel,
          }),
        ),
    );
    const { port } = make(['localhost'], fetcher);
    await expect(port.fetch({ url, maxBytes: 4 })).rejects.toMatchObject({
      code: 'NETWORK_RESPONSE_LIMIT',
    });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('重定向目标必须重新经过允许域校验', async () => {
    const { port, fetcher } = make(
      ['localhost'],
      vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://127.0.0.1/private' },
          }),
      ),
    );
    await expect(port.fetch({ url })).rejects.toMatchObject({ code: 'NETWORK_REDIRECT_BLOCKED' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('请求全程超时包含响应体读取', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(
        async (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      );
      const port = createPluginNetwork({ hosts: ['localhost'], fetch: fetcher });
      const pending = expect(port.fetch({ url, timeoutMs: 20 })).rejects.toMatchObject({
        code: 'NETWORK_TIMEOUT',
      });
      await vi.advanceTimersByTimeAsync(21);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
  it('白名单头且不携带宿主 cookie，跨域不转发授权', async () => {
    const { port, fetcher } = make(['localhost']);
    const reply = await port.fetch({ url, headers: { accept: 'application/json' } });
    expect(new TextDecoder().decode(reply.bytes)).toBe('ok');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    await expect(port.fetch({ url, headers: { cookie: 'private' } })).rejects.toMatchObject({
      code: 'NETWORK_HEADER_DENIED',
    });
  });
});

it('允许域之间的重定向剥离授权头；非本机明文地址在发送前被拒绝', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const port = createPluginNetwork({
    hosts: ['localhost', '127.0.0.1'],
    fetch: async (url, init) => {
      calls.push({ url, init: { ...init, headers: { ...init.headers } } });
      return calls.length === 1
        ? new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/file' } })
        : new Response('ok');
    },
  });
  await port.fetch({ url: 'https://localhost/file', headers: { authorization: 'Bearer private' } });
  expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer private' });
  expect(calls[1]?.init.headers).not.toHaveProperty('authorization');
  expect(calls.every((call) => call.init.credentials === 'omit')).toBe(true);
  const denied = createPluginNetwork({ hosts: ['192.0.2.1'] });
  await expect(denied.fetch({ url: 'http://192.0.2.1/file' })).rejects.toMatchObject({
    code: 'NETWORK_PROTOCOL_DENIED',
  });
});
