import { once } from 'node:events';
import WebSocket from 'ws';
import { afterEach, expect, it } from 'vitest';

import { startCollaborationServer } from '@/http/server.js';
import { createCollaborationStore } from '@/store/collaboration-store.js';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

function nextMessage(socket: WebSocket, kind: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error(`未收到 ${kind}`));
    }, 3000);
    const onMessage = (data: WebSocket.RawData) => {
      const value = JSON.parse(data.toString()) as Record<string, unknown>;
      if (value.type !== kind) {
        return;
      }
      clearTimeout(timeout);
      socket.off('message', onMessage);
      resolve(value);
    };
    socket.on('message', onMessage);
  });
}

it('只向有权成员广播在场与版本变化，撤销权限后断开连接', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const editor = store.createAccount('editor@localhost', 'long-secret-editor');
  const page = store.createPage(owner.id, '方案', { 'index.html': '<p>v1</p>' });
  store.invite(owner.id, page.id, editor.id, 'editor');
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerToken = store.login('owner@localhost', 'long-secret-owner');
  const editorToken = store.login('editor@localhost', 'long-secret-editor');
  const endpoint = `${server.url.replace('http:', 'ws:')}/v1/pages/${page.id}/live`;
  const first = new WebSocket(endpoint, ['topos-v1', `token.${ownerToken}`]);
  const second = new WebSocket(endpoint, ['topos-v1', `token.${editorToken}`]);
  closers.unshift(async () => {
    first.terminate();
    second.terminate();
  });
  await Promise.all([once(first, 'open'), once(second, 'open')]);
  const cursor = nextMessage(second, 'cursor');
  first.send(JSON.stringify({ type: 'cursor', nodeId: 'n1', offset: 4 }));
  expect(await cursor).toMatchObject({ type: 'cursor', userId: owner.id, nodeId: 'n1', offset: 4 });
  const version = nextMessage(second, 'version');
  const committed = await fetch(`${server.url}/v1/pages/${page.id}/commits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseVersion: 1,
      operationId: 'first',
      changes: { 'index.html': '<p>v2</p>' },
    }),
  });
  expect(committed.status).toBe(200);
  expect(await version).toMatchObject({ type: 'version', version: 2 });
  const closed = once(second, 'close');
  await fetch(`${server.url}/v1/pages/${page.id}/members/${editor.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  await closed;
});
