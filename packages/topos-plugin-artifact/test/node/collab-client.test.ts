import { expect, it, vi } from 'vitest';

import { createCollabClient } from '@/node/collab-client.js';

it('协作连接只接受安全端点，凭据留在宿主且请求自动附带会话', async () => {
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, authorization: new Headers(init?.headers).get('Authorization') });
    return Response.json(
      url.endsWith('/v1/login') ? { token: 'secret-token' } : [{ id: 'page-1' }],
    );
  });
  const client = createCollabClient(fetcher);
  await expect(
    client.login('owner', 'http://192.168.1.5', 'me@localhost', 'password'),
  ).rejects.toThrow();
  await client.login('owner', 'http://127.0.0.1:8787', 'me@localhost', 'password');
  const pages = await client.request('owner', 'GET', '/v1/pages');
  expect(pages).toEqual([{ id: 'page-1' }]);
  expect(requests).toMatchObject([
    { url: 'http://127.0.0.1:8787/v1/login', authorization: null },
    { url: 'http://127.0.0.1:8787/v1/pages', authorization: 'Bearer secret-token' },
  ]);
  expect(client.status('owner')).toEqual({ connected: true, url: 'http://127.0.0.1:8787' });
  await client.disconnect('owner');
  expect(requests.at(-1)).toMatchObject({
    url: 'http://127.0.0.1:8787/v1/logout',
    authorization: 'Bearer secret-token',
  });
  expect(client.status('owner')).toEqual({ connected: false });
});

it('同一连接键切换账号时撤销旧会话并关闭旧实时订阅', async () => {
  let logins = 0;
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, authorization: new Headers(init?.headers).get('Authorization') });
    return Response.json(url.endsWith('/v1/login') ? { token: `token-${++logins}` } : {});
  });
  const live = {
    disconnect: vi.fn(),
    watch: vi.fn(),
    unwatch: vi.fn(),
    cursor: vi.fn(),
    subscribe: vi.fn(),
  } as unknown as Parameters<typeof createCollabClient>[1];
  const client = createCollabClient(fetcher, live);
  await client.login('same-key', 'http://127.0.0.1:8787', 'first@localhost', 'password');
  client.watch('same-key', 'page-1');
  await client.login('same-key', 'http://127.0.0.1:8787', 'second@localhost', 'password');
  expect(live?.disconnect).toHaveBeenCalledWith('same-key');
  expect(requests).toContainEqual({
    url: 'http://127.0.0.1:8787/v1/logout',
    authorization: 'Bearer token-1',
  });
  await client.request('same-key', 'GET', '/v1/pages');
  expect(requests.at(-1)?.authorization).toBe('Bearer token-2');
});

it('服务端拒绝过期会话后撤销本地连接状态', async () => {
  const live = {
    disconnect: vi.fn(),
    watch: vi.fn(),
    unwatch: vi.fn(),
    cursor: vi.fn(),
    subscribe: vi.fn(),
  } as unknown as Parameters<typeof createCollabClient>[1];
  const fetcher = vi.fn(async (input: string | URL | Request) =>
    Response.json(
      String(input).endsWith('/v1/login')
        ? { token: 'expired' }
        : {
            code: 'UNAUTHORIZED',
            message: '会话已过期。',
          },
      { status: String(input).endsWith('/v1/login') ? 200 : 401 },
    ),
  );
  const client = createCollabClient(fetcher, live);
  await client.login('owner', 'http://127.0.0.1:8787', 'me@localhost', 'password');
  await expect(client.request('owner', 'GET', '/v1/files')).rejects.toThrow('会话已过期');
  expect(client.status('owner')).toEqual({ connected: false });
  expect(live?.disconnect).toHaveBeenCalledWith('owner');
});

it('旧请求的过期响应不能撤销随后建立的新会话', async () => {
  let releaseOld: ((response: Response) => void) | undefined;
  let logins = 0;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/login')) {
      return Response.json({ token: `token-${++logins}` });
    }
    if (
      url.endsWith('/v1/files') &&
      new Headers(init?.headers).get('Authorization') === 'Bearer token-1'
    ) {
      return new Promise<Response>((resolve) => {
        releaseOld = resolve;
      });
    }
    return Response.json({ items: [] });
  });
  const client = createCollabClient(fetcher);
  await client.login('owner', 'http://127.0.0.1:8787', 'me@localhost', 'password');
  const oldRequest = client.request('owner', 'GET', '/v1/files');
  await client.login('owner', 'http://127.0.0.1:8787', 'me@localhost', 'password');
  releaseOld?.(Response.json({ code: 'UNAUTHORIZED', message: '会话已过期。' }, { status: 401 }));
  await expect(oldRequest).rejects.toThrow('会话已过期');
  expect(client.status('owner')).toEqual({ connected: true, url: 'http://127.0.0.1:8787' });
  await client.request('owner', 'GET', '/v1/files');
  expect(new Headers(fetcher.mock.calls.at(-1)?.[1]?.headers).get('Authorization')).toBe(
    'Bearer token-2',
  );
});
