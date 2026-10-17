import { expect, it, vi } from 'vitest';

import { createCollabClient } from '@/node/collab-client.js';
import { createCollabLive } from '@/node/collab-live.js';
import { handleCollabControl } from '@/node/collab-control.js';

it('宿主控制面登录后只返回页面数据，不把会话令牌交给界面', async () => {
  const fetcher = vi.fn(async (input: string | URL | Request) =>
    Response.json(
      String(input).endsWith('/login') ? { token: 'private-token' } : [{ id: 'page-1' }],
    ),
  );
  const client = createCollabClient(fetcher);
  const context = { home: '/tmp/topos-collab-test', userId: 'user-1' };
  const login = await handleCollabControl(client, context, 'collab.login', {
    url: 'http://127.0.0.1:8787',
    email: 'me@localhost',
    password: 'long-secret-password',
  });
  expect(login).toEqual({ connected: true, url: 'http://127.0.0.1:8787' });
  const pages = await handleCollabControl(client, context, 'collab.pages', {});
  expect(pages).toEqual([{ id: 'page-1' }]);
  expect(JSON.stringify([login, pages])).not.toContain('private-token');
});

it('数据表控制面只组合当前页面的受控路径', async () => {
  const urls: string[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    return Response.json(
      url.endsWith('/login') ? { token: 'private-token' } : [{ id: 'record-1' }],
    );
  });
  const client = createCollabClient(fetcher);
  const context = { home: '/tmp/topos-collab-test', userId: 'user-1' };
  await handleCollabControl(client, context, 'collab.login', {
    url: 'http://127.0.0.1:8787',
    email: 'me@localhost',
    password: 'long-secret-password',
  });
  const rows = await handleCollabControl(client, context, 'collab.table.query', {
    pageId: 'page-1',
    tableId: 'table-1',
  });
  expect(rows).toEqual([{ id: 'record-1' }]);
  expect(urls.at(-1)).toBe('http://127.0.0.1:8787/v1/pages/page-1/tables/table-1/records');
});

it('页面控制面通过宿主保持实时连接', async () => {
  const endpoints: string[] = [];
  const live = createCollabLive((url) => {
    endpoints.push(url);
    return { readyState: 1, addEventListener() {}, send() {}, close() {} };
  });
  const fetcher = vi.fn(async () => Response.json({ token: 'private-token' }));
  const client = createCollabClient(fetcher, live);
  const context = { home: '/tmp/topos-collab-test', userId: 'user-1' };
  await handleCollabControl(client, context, 'collab.login', {
    url: 'http://127.0.0.1:8787',
    email: 'me@localhost',
    password: 'long-secret-password',
  });
  await handleCollabControl(client, context, 'collab.watch', { pageId: 'page-1' });
  expect(endpoints).toEqual(['ws://127.0.0.1:8787/v1/pages/page-1/live']);
});

it('云端资料控制面使用受控路径与当前账号会话，上传内容不回传令牌', async () => {
  const requests: Array<{ url: string; method: string; body: string | undefined }> = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: init?.body?.toString(),
    });
    return Response.json(
      String(input).endsWith('/login') ? { token: 'private-token' } : { id: 'file-1' },
    );
  });
  const client = createCollabClient(fetcher);
  const context = { home: '/tmp/topos-file-control', userId: 'user-1' };
  await handleCollabControl(client, context, 'collab.login', {
    url: 'http://127.0.0.1:8787',
    email: 'me@localhost',
    password: 'long-secret-password',
  });
  await handleCollabControl(client, context, 'collab.files.list', {
    parentId: 'folder-1',
    query: '简报',
    page: 2,
  });
  const uploaded = await handleCollabControl(client, context, 'collab.files.upload', {
    parentId: 'folder-1',
    name: '简报.txt',
    mediaType: 'text/plain',
    data: 'aGk=',
    onConflict: 'replace',
  });
  expect(requests.at(-2)?.url).toContain('/v1/files?parentId=folder-1&query=');
  expect(requests.at(-1)).toMatchObject({ url: 'http://127.0.0.1:8787/v1/files', method: 'POST' });
  expect(JSON.parse(requests.at(-1)?.body ?? '{}') as unknown).toMatchObject({
    parentId: 'folder-1',
    data: 'aGk=',
    onConflict: 'replace',
  });
  expect(JSON.stringify(uploaded)).not.toContain('private-token');
});
