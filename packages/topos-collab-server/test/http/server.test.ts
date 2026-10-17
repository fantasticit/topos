import { afterEach, expect, it } from 'vitest';

import { startCollaborationServer } from '@/http/server.js';
import { createCollaborationStore } from '@/store/collaboration-store.js';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

it('HTTP 控制面逐次鉴权并把过期基线作为冲突返回', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const reader = store.createAccount('reader@localhost', 'long-secret-reader');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  store.invite(owner.id, page.id, reader.id, 'reader');
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const unauthenticated = await fetch(`${server.url}/v1/pages/${page.id}`);
  expect(unauthenticated.status).toBe(401);
  const token = store.login('owner@localhost', 'long-secret-owner');
  const readerToken = store.login('reader@localhost', 'long-secret-reader');
  const read = await fetch(`${server.url}/v1/pages/${page.id}`, {
    headers: { Authorization: `Bearer ${readerToken}` },
  });
  expect(((await read.json()) as { version: number }).version).toBe(1);
  const denied = await fetch(`${server.url}/v1/pages/${page.id}/commits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${readerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseVersion: 1,
      operationId: 'reader-edit',
      changes: { 'index.html': 'wrong' },
    }),
  });
  expect(denied.status).toBe(403);
  const first = await fetch(`${server.url}/v1/pages/${page.id}/commits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion: 1, operationId: 'first', changes: { 'index.html': 'v2' } }),
  });
  expect(first.status).toBe(200);
  const stale = await fetch(`${server.url}/v1/pages/${page.id}/commits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseVersion: 1,
      operationId: 'stale',
      changes: { 'index.html': 'wrong' },
    }),
  });
  expect(stale.status).toBe(409);
  expect(store.readPage(owner.id, page.id).files['index.html']).toBe('v2');
  const history = await fetch(`${server.url}/v1/pages/${page.id}/versions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(
    ((await history.json()) as Array<{ version: number }>).map((item) => item.version),
  ).toEqual([2, 1]);
  const original = await fetch(`${server.url}/v1/pages/${page.id}/versions/1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect((await original.json()) as unknown).toMatchObject({ files: { 'index.html': 'v1' } });
});

it('登录账号只能列出自己的页面与有权页面的成员', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const other = store.createAccount('other@localhost', 'long-secret-other');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const token = store.login('owner@localhost', 'long-secret-owner');
  const otherToken = store.login('other@localhost', 'long-secret-other');
  const pages = await fetch(`${server.url}/v1/pages`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect((await pages.json()) as unknown[]).toMatchObject([{ id: page.id }]);
  const hidden = await fetch(`${server.url}/v1/pages`, {
    headers: { Authorization: `Bearer ${otherToken}` },
  });
  expect(await hidden.json()).toEqual([]);
  const denied = await fetch(`${server.url}/v1/pages/${page.id}/members`, {
    headers: { Authorization: `Bearer ${otherToken}` },
  });
  expect(denied.status).toBe(403);
  const members = await fetch(`${server.url}/v1/pages/${page.id}/members`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect((await members.json()) as unknown[]).toMatchObject([{ userId: owner.id }]);
  expect(other.id).not.toBe(owner.id);
});

it('退出账号立即撤销会话令牌', async () => {
  const store = createCollaborationStore(':memory:');
  store.createAccount('owner@localhost', 'long-secret-owner');
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const token = store.login('owner@localhost', 'long-secret-owner');
  const headers = { Authorization: `Bearer ${token}` };
  expect((await fetch(`${server.url}/v1/logout`, { method: 'POST', headers })).status).toBe(204);
  expect((await fetch(`${server.url}/v1/pages`, { headers })).status).toBe(401);
});

it('已发布页面只向受邀成员返回冻结版本，未发布时给出专门错误码', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const reader = store.createAccount('reader@localhost', 'long-secret-reader');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  store.invite(owner.id, page.id, reader.id, 'reader');
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerHeaders = {
    Authorization: `Bearer ${store.login('owner@localhost', 'long-secret-owner')}`,
  };
  const readerHeaders = {
    Authorization: `Bearer ${store.login('reader@localhost', 'long-secret-reader')}`,
  };
  const before = await fetch(`${server.url}/v1/pages/${page.id}/published`, {
    headers: readerHeaders,
  });
  expect(before.status).toBe(404);
  expect((await before.json()) as unknown).toMatchObject({ code: 'PAGE_NOT_PUBLISHED' });
  const published = await fetch(`${server.url}/v1/pages/${page.id}/publish`, {
    method: 'POST',
    headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion: 1 }),
  });
  expect(published.status).toBe(200);
  store.commitPage(owner.id, page.id, 1, 'new-draft', { 'index.html': 'v2' });
  const frozen = await fetch(`${server.url}/v1/pages/${page.id}/published`, {
    headers: readerHeaders,
  });
  expect((await frozen.json()) as unknown).toMatchObject({
    version: 1,
    files: { 'index.html': 'v1' },
  });
});

it('邀请通过账号邮箱接受后才授予页面权限', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const invited = store.createAccount('invited@localhost', 'long-secret-invited');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerToken = store.login('owner@localhost', 'long-secret-owner');
  const invitedToken = store.login('invited@localhost', 'long-secret-invited');
  const create = await fetch(`${server.url}/v1/pages/${page.id}/invitations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: JSON.stringify({ email: 'invited@localhost', role: 'reader' }),
  });
  expect(create.status).toBe(201);
  const pending = await fetch(`${server.url}/v1/invitations`, {
    headers: { Authorization: `Bearer ${invitedToken}` },
  });
  const invitations = (await pending.json()) as Array<{ id: string }>;
  expect(invitations).toHaveLength(1);
  expect(() => store.readPage(invited.id, page.id)).toThrow();
  const accept = await fetch(`${server.url}/v1/invitations/${invitations[0]?.id}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${invitedToken}` },
  });
  expect(accept.status).toBe(204);
  expect(store.readPage(invited.id, page.id).id).toBe(page.id);
});

it('所有者可经 HTTP 撤销待接受邀请', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  store.createAccount('invited@localhost', 'long-secret-invited');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerToken = store.login('owner@localhost', 'long-secret-owner');
  const invitedToken = store.login('invited@localhost', 'long-secret-invited');
  const create = await fetch(`${server.url}/v1/pages/${page.id}/invitations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: JSON.stringify({ email: 'invited@localhost', role: 'reader' }),
  });
  expect(create.status).toBe(201);
  const invitation = (await create.json()) as { id: string };
  const list = await fetch(`${server.url}/v1/pages/${page.id}/invitations`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  expect((await list.json()) as Array<{ id: string }>).toMatchObject([{ id: invitation.id }]);
  const revoke = await fetch(`${server.url}/v1/pages/${page.id}/invitations/${invitation.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  expect(revoke.status).toBe(204);
  const accept = await fetch(`${server.url}/v1/invitations/${invitation.id}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${invitedToken}` },
  });
  expect(accept.status).toBe(404);
});

it('页面绑定的数据表和单条记录可由受邀只读账号访问', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const reader = store.createAccount('reader@localhost', 'long-secret-reader');
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  store.invite(owner.id, page.id, reader.id, 'reader');
  const table = store.createTable(owner.id, page.id, '事项', { title: 'text' });
  const record = store.addRecord(owner.id, page.id, table.id, { title: { text: '任务' } });
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const token = store.login('reader@localhost', 'long-secret-reader');
  const options = { headers: { Authorization: `Bearer ${token}` } };
  const tables = await fetch(`${server.url}/v1/pages/${page.id}/tables`, options);
  expect(await tables.json()).toMatchObject([{ id: table.id }]);
  const one = await fetch(
    `${server.url}/v1/pages/${page.id}/tables/${table.id}/records/${record.id}`,
    options,
  );
  expect(await one.json()).toMatchObject({
    id: record.id,
    properties: { title: { text: '任务' } },
  });
});
