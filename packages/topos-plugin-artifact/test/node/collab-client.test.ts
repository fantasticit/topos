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
