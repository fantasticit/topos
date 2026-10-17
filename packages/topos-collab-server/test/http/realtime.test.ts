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
  first.send(JSON.stringify({ type: 'cursor', nodeId: 'n1', offset: 4, endOffset: 9 }));
  expect(await cursor).toMatchObject({
    type: 'cursor',
    userId: owner.id,
    nodeId: 'n1',
    offset: 4,
    endOffset: 9,
  });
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
  const ownerClosed = once(first, 'close');
  await fetch(`${server.url}/v1/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  await ownerClosed;
});

it('服务端会话失效后，旧实时连接在下次广播前关闭', async () => {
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
  const socket = new WebSocket(endpoint, ['topos-v1', `token.${editorToken}`]);
  closers.unshift(async () => socket.terminate());
  await once(socket, 'open');
  store.logout(editorToken);
  const closed = once(socket, 'close');
  const committed = await fetch(`${server.url}/v1/pages/${page.id}/commits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseVersion: 1,
      operationId: 'expiry',
      changes: { 'index.html': '<p>v2</p>' },
    }),
  });
  expect(committed.status).toBe(200);
  const [code] = (await closed) as [number];
  expect(code).toBe(4003);
});

it('同一账号保留第二台设备时不广播离开', async () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const reader = store.createAccount('reader@localhost', 'long-secret-reader');
  const page = store.createPage(owner.id, '方案', { 'index.html': '<p>v1</p>' });
  store.invite(owner.id, page.id, reader.id, 'reader');
  const server = await startCollaborationServer(store, { port: 0 });
  closers.push(async () => {
    await server.close();
    store.close();
  });
  const ownerToken = store.login('owner@localhost', 'long-secret-owner');
  const readerToken = store.login('reader@localhost', 'long-secret-reader');
  const endpoint = `${server.url.replace('http:', 'ws:')}/v1/pages/${page.id}/live`;
  const observer = new WebSocket(endpoint, ['topos-v1', `token.${readerToken}`]);
  await once(observer, 'open');
  const first = new WebSocket(endpoint, ['topos-v1', `token.${ownerToken}`]);
  const second = new WebSocket(endpoint, ['topos-v1', `token.${ownerToken}`]);
  closers.unshift(async () => {
    observer.terminate();
    first.terminate();
    second.terminate();
  });
  await Promise.all([once(first, 'open'), once(second, 'open')]);
  const leftEvents: string[] = [];
  observer.on('message', (raw) => {
    const value = JSON.parse(raw.toString()) as { type?: string; userId?: string };
    if (value.type === 'left' && value.userId !== undefined) {
      leftEvents.push(value.userId);
    }
  });
  const firstClosed = once(first, 'close');
  first.close();
  await firstClosed;
  const cursor = nextMessage(observer, 'cursor');
  second.send(JSON.stringify({ type: 'cursor', nodeId: 'n1', offset: 1 }));
  await cursor;
  expect(leftEvents).not.toContain(owner.id);
  const left = nextMessage(observer, 'left');
  second.close();
  expect(await left).toMatchObject({ userId: owner.id });
});
