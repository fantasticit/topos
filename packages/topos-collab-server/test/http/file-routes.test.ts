import { afterEach, expect, it } from 'vitest';

import { startCollaborationServer } from '@/http/server.js';
import { createCollaborationStore } from '@/store/collaboration-store.js';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) {await close();}
});

it('文件路由逐次鉴权并完成上传、版本读取、恢复与删除', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const other = store.createAccount('other@localhost', 'long-secret-other');
  const server = await startCollaborationServer(store);
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerHeaders = {
    Authorization: `Bearer ${store.login('owner@localhost', 'long-secret-owner')}`,
    'Content-Type': 'application/json',
  };
  const otherHeaders = {
    Authorization: `Bearer ${store.login('other@localhost', 'long-secret-other')}`,
  };
  expect((await fetch(`${server.url}/v1/files`)).status).toBe(401);
  const created = await fetch(`${server.url}/v1/files`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      kind: 'file',
      parentId: null,
      name: '说明.txt',
      mediaType: 'text/plain',
      data: 'aGk=',
      onConflict: 'error',
    }),
  });
  expect(created.status).toBe(201);
  const file = (await created.json()) as { id: string };
  const list = await fetch(`${server.url}/v1/files?sort=name&pageSize=10`, {
    headers: ownerHeaders,
  });
  expect((await list.json()) as unknown).toMatchObject({ total: 1, items: [{ id: file.id }] });
  const hidden = await fetch(`${server.url}/v1/files/${file.id}/content`, {
    headers: otherHeaders,
  });
  expect(hidden.status).toBe(404);
  const replaced = await fetch(`${server.url}/v1/files`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({
      kind: 'file',
      name: '说明.txt',
      mediaType: 'text/plain',
      data: 'Ynll',
      onConflict: 'replace',
    }),
  });
  expect((await replaced.json()) as unknown).toMatchObject({ id: file.id, version: 2 });
  const versions = await fetch(`${server.url}/v1/files/${file.id}/versions`, {
    headers: ownerHeaders,
  });
  expect(
    ((await versions.json()) as Array<{ version: number }>).map((item) => item.version),
  ).toEqual([2, 1]);
  const restored = await fetch(`${server.url}/v1/files/${file.id}/restore`, {
    method: 'POST',
    headers: ownerHeaders,
    body: JSON.stringify({ version: 1 }),
  });
  expect((await restored.json()) as unknown).toMatchObject({ version: 3 });
  const content = await fetch(`${server.url}/v1/files/${file.id}/content`, {
    headers: ownerHeaders,
  });
  expect((await content.json()) as unknown).toMatchObject({ data: 'aGk=', version: 3 });
  expect(
    (await fetch(`${server.url}/v1/files/${file.id}`, { method: 'DELETE', headers: ownerHeaders }))
      .status,
  ).toBe(204);
  expect((await fetch(`${server.url}/v1/files/${file.id}`, { headers: ownerHeaders })).status).toBe(
    404,
  );
  expect(owner.id).not.toBe(other.id);
});
